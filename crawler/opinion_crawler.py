"""
TrustShield Mall External Opinion Crawler
Crawls real online discussions & comments from:
  - PTT (e-shopping, MobileComm, Gossiping, Lifeismoney) including real push comments
  - Dcard (direct API + Bing RSS site search fallback)
  - Threads (direct meta + Bing RSS site search fallback)
  - Mobile01 (Bing RSS site search)
  - Google News Taiwan RSS (台灣新聞)
Supports --dry-run (no Firebase credentials required) and production Firestore mode.
"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import html
import json
import os
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

try:
    from bs4 import BeautifulSoup
except ImportError:
    BeautifulSoup = None

try:
    import requests
except ImportError:
    requests = None


PROFANITY_PATTERNS = re.compile(r'(幹你|靠北|三小|白痴|智障|去死|垃圾店|死全家|操你|王八)', re.IGNORECASE)
LOGISTICS_FAULT_PATTERN = re.compile(
    r'((?:黑貓|超商|物流|宅配|貨運|配送|運送|寄送|快遞|店到店|送貨|取貨).{0,12}'
    r'(?:問題|太慢|延遲|很慢|慢|壓扁|摔到|態度差|搞丟|遺失|未到|沒到|卡住|破損|爛|差)'
    r'|(?:問題|延遲|太慢|壓扁).{0,8}(?:物流|運送|配送|宅配))'
)
PRODUCT_DEFECT_ESCAPE_PATTERN = re.compile(r'(瑕疵|故障|假貨|缺件|壞掉|壞了|寄錯|送錯|不一樣|機身|螢幕|電池|鏡頭|功能|無法開機|斷電)')
OFF_TOPIC_REVIEW_PATTERN = re.compile(r'(還沒拆封|尚未拆封|還沒用|未使用|先給五星|先給好評|為了蝦幣|為了點數|賺點數|隨便打|測試留言|路過簽到|今天天氣|吃午餐|吃晚餐|無關商品)')
PRODUCT_ISSUE_PATTERN = re.compile(r'(有問題|問題很多|問題多|不穩|掉電|當機|發燙|過熱|漏水|雜音|斷線|失靈)')
SARCASM_POSITIVE_PATTERN = re.compile(r'(太爛了吧|好扯喔|氣死).{0,15}(帥到|美到|好用|被問爆|回購|質感爆表)')
WRONG_ITEM_PATTERN = re.compile(r'(我要的是|我買的是|訂的是|下單的是|買的是).{1,20}(給我|寄來|送來|變成|收到)')
SHILL_PHRASES = ('超讚超推大家快買', 'CP值爆表不買後悔', '五星好評大推必買')

PRODUCT_RELEVANCE_TERMS = (
    '商品', '產品', '實品', '實物', '品質', '質感', '材質', '做工', '外觀', '尺寸', '大小', '重量',
    '手感', '螢幕', '電池', '續航', '充電', '拍照', '鏡頭', '畫質', '音質', '降噪', '散熱', '效能',
    '保溫', '保冰', '防風', '防水', '透氣', '容量', '功能', '效果', '開箱', '實測', '使用', '用起來',
    '好穿', '好喝', '好用', '難用', '耐用', '設計', '規格', '顏色', '色差', '刮痕', '圖片', '照片',
    '相符', '符合', '一樣', '瑕疵', '故障', '壞掉', '壞了', '缺件', '寄錯', '正品', '假貨', '序號',
    '保固', '配件', '開機', '運作', '穩定', '流暢', '順暢', '亮麗', '舒適', '機身', '賣家', '賣場',
    '出貨', '包裝', '客服', '退貨', '售後',
)


def _is_gibberish(text: str) -> bool:
    t = (text or '').strip()
    if not t or len(t) < 3:
        return True
    if re.match(r'^(.{1,2})\1{3,}$', t):
        return True
    if re.match(r'^[^a-zA-Z\u4e00-\u9fff]+$', t):
        return True
    if not re.search(r'[\u4e00-\u9fff]', t) and not re.search(r'\s', t) and len(t) >= 6:
        if re.search(r'(asdf|qwer|zxcv|hjkl|12345|00000)', t, re.IGNORECASE):
            return True
        if re.search(r'[a-zA-Z]', t) and re.search(r'\d{3,}', t):
            return True
        if re.search(r'[bcdfghjklmnpqrstvwxyz]{5,}', t, re.IGNORECASE):
            return True
    return False


def _http_get_text(url: str, headers=None, cookies=None, timeout: int = 6):
    hdrs = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 TrustShieldCrawler/2.0'}
    if headers:
        hdrs.update(headers)
    if requests is not None:
        resp = requests.get(url, headers=hdrs, cookies=cookies, timeout=timeout)
        if resp.status_code == 200:
            return resp.text
        return None
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode('utf-8', errors='ignore')


def _strip_html(raw: str) -> str:
    txt = html.unescape(raw or '')
    return re.sub(r'<[^>]+>', ' ', txt).replace('\n', ' ').strip()


_DELETED_OR_MISSING_MARKERS = (
    '404 - not found',
    '404 not found',
    'page not found',
    '文章已被刪除',
    '原文不存在',
    '找不到網頁',
    '此內容目前無法顯示',
    '該文章不存在',
    'sorry, this page',
)

_SEARCH_URL_PATTERNS = (
    '/search?',
    'googlesearch.php',
    'bing.com/search',
    'google.com/search',
)


def _is_article_permalink(url: str) -> bool:
    """Reject empty, non-http, or search-results URLs; only real article/post URLs pass."""
    u = (url or '').strip().lower()
    if not (u.startswith('http://') or u.startswith('https://')):
        return False
    return not any(marker in u for marker in _SEARCH_URL_PATTERNS)


def _url_matches_domain(url: str, domain: str) -> bool:
    """Verify URL host matches or is a subdomain of expected site_domain."""
    if not url or not domain:
        return False
    host = urllib.parse.urlparse(url).netloc.lower().split(':')[0]
    target = domain.lower().lstrip('.')
    return host == target or host.endswith(f'.{target}')


def _extract_core_tokens(keyword: str):
    """Split user keyword into meaningful search tokens (>= 2 chars) for topical matching."""
    kw = (keyword or '').strip()
    if not kw:
        return []
    raw_parts = re.findall(r'[A-Za-z0-9]{2,}|[\u4e00-\u9fff]{2,}', kw)
    stop_tokens = {'台灣', '公司貨', '網購', '推薦', '開箱', '討論', '評價', '旗艦館', '專賣', '嚴選'}
    tokens = [p for p in raw_parts if p not in stop_tokens]
    return tokens or raw_parts


NON_REVIEW_TITLE_TAGS = (
    '[購機]', '[問題]', '[情報]', '[新聞]', '[販售]', '[徵求]', '[交易]', '[公告]',
    '[問卦]', '[爆卦]', '[請益]', '[挑選]', '[協尋]', '[轉錄]', '[閒聊]', '[Live]', '[發錢]',
    '[求救]', '[發問]', '[徵]', '[買賣]',
)
REVIEW_TITLE_TAGS = ('[心得]', '[開箱]', '[實測]', '[評測]', '[使用]', '[反推]', '[抱怨]', '[分享]')

ACCESSORY_TITLE_RE = re.compile(
    r'(保護殼|手機殼|防摔殼|磁吸殼|透明殼|背殼|軍功殼|軍規殼|外殼|皮套|保護套'
    r'|保護貼|螢幕貼|玻璃貼|鏡頭貼|包膜|貼膜|支架|手機架|掛繩|背帶|錶帶'
    r'|casetify|rhinoshield|犀牛盾|惡魔盾|devilcase|uag|spigen|imos|hoda|torras'
    r'|pitaka|jtlegend|skinarma|魚骨牌|catalyst|otterbox|moshi|alto|bitplay)',
    re.IGNORECASE,
)
ACCESSORY_PUSH_RE = re.compile(
    r'(保護殼|手機殼|防摔殼|磁吸殼|透明殼|背殼|套殼|這家的殼|的殼|外殼|皮套|保護套'
    r'|保護貼|螢幕貼|玻璃貼|鏡頭貼|支架|手機架|掛繩|casetify|rhinoshield|犀牛盾'
    r'|惡魔盾|devilcase|uag|spigen|imos|hoda|torras|pitaka|jtlegend|skinarma|魚骨牌)',
    re.IGNORECASE,
)
FOOTWEAR_OTHER_RE = re.compile(r'(軍靴|鞋子|靴子|球鞋|雨鞋|包包|褲子)')
JACKET_FOCUS_RE = re.compile(r'(外套|風衣|衣服|雨衣|拉鍊|版型|防風|保暖)')
MUG_FOCUS_RE = re.compile(r'(馬克杯|杯子|杯款|保溫杯|咖啡杯|陶瓷|釉|把手|杯口|裝水|裝咖啡)')
MUG_NOISE_RE = re.compile(r'(美食|冷藏|好吃|掃貨商|狗狗|週邊)')
IPHONE_MAC_GMS_NOISE_RE = re.compile(r'(中國\s*app|gms|一定要\s*mac|只有\s*mac|區網才能溝通)', re.IGNORECASE)


def _is_accessory_keyword(keyword: str) -> bool:
    return bool(ACCESSORY_TITLE_RE.search(keyword or ''))


def _is_off_subject_for_keyword(text: str, keyword: str) -> bool:
    """Reject pushes/sentences about wrong item categories (phone cases, boots, food haul, Mac sync)."""
    kw = (keyword or '').lower()
    t = text or ''
    if not _is_accessory_keyword(keyword) and ACCESSORY_PUSH_RE.search(t):
        return True
    if '外套' in kw and FOOTWEAR_OTHER_RE.search(t) and not JACKET_FOCUS_RE.search(t):
        return True
    if '馬克杯' in kw and (MUG_NOISE_RE.search(t) or not MUG_FOCUS_RE.search(t)):
        return True
    if 'iphone' in kw and 'mac' not in kw and IPHONE_MAC_GMS_NOISE_RE.search(t):
        return True
    return False

BUYING_ADVICE_TITLE_RE = re.compile(
    r'(預算|換機建議|選哪|哪台好|求推薦|怎麼選|該買|要買哪|等\s*1[78]|再等等|降價|特價|優惠碼|折價|出清|二手價|徵收|收購|如何選|請教|有沒有改|如何設定|怎麼用)'
)
BUYING_ADVICE_BODY_RE = re.compile(
    r'(預算範圍|考慮機種|使用需求|請教各位|大家會選誰|幫挑|求推薦|哪裡買最便宜|該不該等|要買哪一台|在物色|提供一下經驗|求心得|有推薦的嗎|給些建議|給點建議)'
)
PUSH_CHATTER_RE = re.compile(
    r'(等\s*1[78]|直上|捏上|不如不要換|不如買|都不要買|建議買|買不起|去買|別買|不要買|坐等|觀望|再等等|版規|檢舉|水桶|已站內|推一個|幫推|卡一個|同問|借串問|求連結|盤子|業配|葉配|笑死)'
)

PRODUCT_ASPECT_MAP = {
    '電池/續航': ('電池', '續航', '耗電', '充電', '健康度', '掉電', '發燙', '電量'),
    '拍照/鏡頭': ('拍照', '鏡頭', '相機', '夜拍', '畫質', '耀光', '對焦', '錄影', '照片', '成像'),
    '散熱/效能': ('散熱', '發熱', '過熱', '效能', '順暢', '卡頓', '當機', '閃退', '晶片', '流暢', '發燙'),
    '螢幕/外觀': ('螢幕', '顯示', '亮度', '手感', '重量', '質感', '外觀', '色差', '刮痕', '掉漆', '輕巧', '做工'),
    '品質/瑕疵': (
        '瑕疵', '故障', '壞掉', '耐用', '材質', '漏水', '保溫', '保冰', '防風', '防水', '透氣',
        '災情', '死機', '斷電', '音質', '降噪', '收音', '訊號', '藍牙', '連線', '豆腐頭', '沒有附', '沒附', '刮傷',
    ),
    '售後/保固': ('退貨', '保固', '出險', '送修', '維修', '售後', '換貨', '客服', '包裝', '出貨', '正品', '假貨'),
}

EXPERIENCE_CUES = (
    '入手', '買了', '用了', '使用', '開箱', '實測', '雙持', '心得', '評測', '換了', '升級',
    '退貨', '送修', '出險', '拿到', '收到', '我這支', '我的', '用起來', '實際', '滿意', '失望',
    '好用', '難用', '推薦', '反推', '優點', '缺點', '沒問題', '有問題', '穩定', '不錯', '很讚',
    '超雷', '踩雷', '會發熱', '很耗電', '很順', '太重', '很輕', '很吵', '另買', '另外買', '值得',
)

_FILLER_SENTENCE_RE = re.compile(
    r'^(如題|大家好|各位好|謝謝大家|感謝收看|手機排版|請問各位|Sent from|https?://)'
    r'|(系統需求|軟體授權協議|NCC標誌|儲存容量計算說明|廣色域|對比度|像素密度'
    r'|細縫是|麥克風/聽筒|TrueDepth|最高更新頻率|10Gbps|ProRes|外接USB-C|儲存裝置'
    r'|截圖作為紀錄|完工後檢查|拋磚引玉|就不分享|泛光照明|原深感測|降低更新頻率|螢幕解析度'
    r'|萬像素|光學影像穩定|感光元件位移|mm、F\d)',
    re.IGNORECASE,
)

_SPEC_SHEET_RE = re.compile(r'(系統需求|軟體授權協議|NCC標誌|儲存容量計算說明)')

SEVERE_NEG_KW = (
    '假貨', '仿冒', '空包彈', '不能用', '故障', '斷電', '詐騙', '破損', '不給退', '推諉', '螢幕破',
    '災情', '起火', '召回', '不符', '不符合', '寄錯', '送錯', '給錯', '貨不對板',
    '掉包', '調包', '缺件', '少寄', '漏寄', '少件', '瑕疵', '壞掉', '壞了', '裂開', '碎掉',
    '二手', '翻新', '拆封過', '已拆封', '不理人', '已讀不回', '封鎖', '騙人', '欺騙', '盜版', '山寨',
    '鼓包', '膨脹', '撐開', '過熱', '發燙', '燙手', '烙賽', '拉垮', '死機', '當機', '閃退', '黑屏',
    '綠線', '烙印', '進水', '漏水', '掉漆', '刮傷', '刮嘴', '生鏽', '發霉', '斷裂', '脫膠', '失靈',
    '沒反應', '充不進', '無法充電', '無法開機', '悲劇',
)
MILD_NEG_KW = (
    '色差', '偏慢', '普通', '小刮痕', '不太滿意', '不好', '很差', '超雷', '失望', '微卡',
    '缺點', '變貴', '漲價', '不推', '不推薦', '不滿意', '不舒服', '偏貴', '太貴', '粗糙',
    '有待加強', '落差', '偏小', '偏大', '難用', '退貨', '退錢', '很慢', '等很久', '態度差',
    '敷衍', '糟糕', '踩雷', '超爛', '很爛',
    '耗電', '很耗電', '掉電', '噴電', '不夠用', '不是很夠', '不太夠', '續航差', '續航普', '續航爛',
    '會發熱', '容易發熱', '明顯發熱', '有點發熱', '發熱嚴重', '超發熱', '微熱', '挑充電頭', '挑線',
    '卡頓', '會卡', '偏重', '太重', '容易刮', '易刮', '不好用', '不順', '不好按', '偏暗',
    '耀光', '鬼影', '收訊差', '斷線', '連線不穩', '雜音', '底噪', '偏吵', '超慢', '不準', '不一定準',
    '沒附', '沒有附', '要另買', '要另外買', '可惜', '不好看', '太燙', '會燙', '會熱',
)
MISMATCH_DIFF_RE = re.compile(r'(?:與|跟|和|比)?(?:圖片|照片|實際|實品|賣場|預期|想像|原本).{0,6}不一樣|不一樣的商品')
COMPARATIVE_NEG_RE = re.compile(r'(比.{1,8}差|表現.{0,8}差|不如.{1,8}好|明顯.{0,8}不夠)')
NON_FAULT_NORMALIZATION_RE = re.compile(
    r'(?:無瑕疵|沒瑕疵|沒有瑕疵|不會卡|不卡|無刮痕|沒有刮痕|無掉漆|不掉漆|不會漏水|沒漏水'
    r'|超慢動作|行進水|光學影像穩定|影像穩定|不會比[^，。]{1,8}差|發熱也?很?ok|發熱沒啥差|發熱控制)',
    re.IGNORECASE,
)


def _normalize_for_sentiment(text: str) -> str:
    """Strip negated defect phrases and technical nouns (e.g. 超慢動作/行進水/沒瑕疵) before matching negative cues."""
    return NON_FAULT_NORMALIZATION_RE.sub(' ', text or '')


POS_KW = (
    '正品', '質感', '出貨快', '包裝完整', '推薦', '穩定', '安心', '不錯', '好用', '極佳',
    '優質', '相符', '一致', '符合', '滿意', '喜歡', '超棒', '很棒', '很讚', '超讚',
    '實用', '划算', '物超所值', '快速', '用心', '親切', '專業', '回購', '值得', '好評',
    '完美', '無瑕疵', '沒瑕疵', '不會卡', '順暢', '超快', '輕巧', '好握', '流暢', '很穩', '很好', '好穿',
    '好喝', '漂亮', '亮麗', '清晰', '安靜', '省電', '耐用', '沒有刮痕', '無刮痕',
    '很順', '超順', '大推', '很推', '真推', '激推', '發熱也很OK',
)

QUESTION_ONLY_RE = re.compile(
    r'([嗎呢？?]\s*$|請問|有沒有|會消失嗎|值得嗎|推薦嗎|好不好用|有人遇過嗎|該買嗎|能用嗎|會不會|怎麼試得出)'
)
INSURANCE_CHATTER_RE = re.compile(
    r'(AC\+|Apple\s*Care|保險|保底|台灣人習慣|換不到|官網買|蝦皮買|通訊行|分期|折扣|刷卡|回饋|零利率|免運)',
    re.IGNORECASE,
)
INSURANCE_HYPOTHETICAL_RE = re.compile(r'(還防|防止|預防|以免|預期要|保底|怕手殘|貴\d+)')
HARDWARE_DEFECT_ESCAPE_RE = re.compile(
    r'(鼓包|膨脹|撐開|過熱|發燙|耗電|掉電|不是很夠|不太夠|掉漆|漏水|瑕疵|壞掉|死機|當機|閃退|綠線|烙印|烙賽|挑充電頭|刮傷|失靈|進水|斷電|不準|不一定準)'
)
OTHER_MODEL_RE = re.compile(
    r'(fold\s*\d|s2[345]\s*(ultra|edge|\+)?|25\s*edge|17\s*pm|17\s*pro|16\s*pm|16\s*pro|pixel\s*\d|三星|windows|oppo|vivo|小米|華碩)',
    re.IGNORECASE,
)


def _has_evaluative_sentiment(text: str) -> bool:
    """Return True only when text contains explicit positive/negative product evaluation cues."""
    t = (text or '').strip()
    if not t:
        return False
    if SARCASM_POSITIVE_PATTERN.search(t):
        return False
    if LOGISTICS_FAULT_PATTERN.search(t) and not PRODUCT_DEFECT_ESCAPE_PATTERN.search(t):
        return False
    norm = _normalize_for_sentiment(t)
    return bool(
        WRONG_ITEM_PATTERN.search(t)
        or MISMATCH_DIFF_RE.search(norm)
        or PRODUCT_ISSUE_PATTERN.search(norm)
        or COMPARATIVE_NEG_RE.search(norm)
        or any(k in norm for k in SEVERE_NEG_KW)
        or any(k in norm for k in MILD_NEG_KW)
        or any(k in t for k in POS_KW)
    )


def _mentions_target_token(text: str, keyword: str) -> bool:
    """Check whether text explicitly mentions a core token or numeric model alias of keyword."""
    lower = (text or '').lower()
    tokens = _extract_core_tokens(keyword)
    if not tokens:
        return True
    if any(tok.lower() in lower for tok in tokens):
        return True
    num_tokens = [tok for tok in tokens if tok.isdigit() and len(tok) >= 2]
    return any(re.search(rf'(?<![0-9]){re.escape(num)}(?:p|pm|pro|plus)?(?![0-9])', lower) for num in num_tokens)


def evaluate_product_review_relevance(
    text: str,
    keyword: str,
    source_title: str = '',
    comment_type: str = 'article_body',
) -> dict:
    """
    Evaluate whether a scraped post or floor comment genuinely evaluates the product itself
    (hands-on quality/experience/aspects) rather than buying Q&A, deals, or push banter.
    """
    body = (text or '').strip()
    title = (source_title or '').strip()
    if not body:
        return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '內容為空'}

    target_txt = f"{title}\n{body}" if comment_type == 'article_body' else body
    matched_aspects = []
    aspect_kw_hits = 0
    for aspect_name, kws in PRODUCT_ASPECT_MAP.items():
        hits = [kw for kw in kws if kw in target_txt]
        if hits:
            matched_aspects.append(aspect_name)
            aspect_kw_hits += len(set(hits))

    exp_hits = sum(1 for cue in EXPERIENCE_CUES if cue in target_txt)

    if comment_type == 'article_body':
        if any(tag in title for tag in NON_REVIEW_TITLE_TAGS):
            return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '非商品實測分類標題（購機/問題/情報/求救）'}
        if not _is_accessory_keyword(keyword) and ACCESSORY_TITLE_RE.search(title):
            return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '周邊保護殼／支架／貼膜討論，非商品本體評價'}
        has_review_tag = any(tag in title for tag in REVIEW_TITLE_TAGS)
        if BUYING_ADVICE_TITLE_RE.search(title) and not has_review_tag:
            return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '購機詢問／比較／降價情報標題'}

        tokens = _extract_core_tokens(keyword)
        hay_lower = target_txt.lower()
        if tokens and not any(tok.lower() in hay_lower for tok in tokens):
            return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '內容未實質提及目標商品'}

        if BUYING_ADVICE_BODY_RE.search(body) and not (exp_hits >= 2 and len(matched_aspects) >= 2):
            return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '購機預算／請益貼文非實際用後評價'}

        if _SPEC_SHEET_RE.search(body) and exp_hits < 2:
            return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '包裝規格與法規複製貼上（非實際用後評價）'}

        if '馬克杯' in (keyword or '') and MUG_NOISE_RE.search(body) and not (MUG_FOCUS_RE.search(body) and exp_hits >= 2):
            return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '主題偏離馬克杯本體評價'}

        is_review = (
            len(matched_aspects) >= 1
            and (has_review_tag or (exp_hits >= 1 and aspect_kw_hits >= 2))
            and _has_evaluative_sentiment(body)
        )
        if not is_review:
            return {'is_review': False, 'aspects': matched_aspects, 'relevance_score': 0, 'reason': '缺乏具體商品好壞評價與實測結論'}

        score = len(matched_aspects) * 3 + exp_hits * 2 + aspect_kw_hits + (5 if has_review_tag else 0)
        return {
            'is_review': True,
            'aspects': matched_aspects,
            'relevance_score': score,
            'reason': f"涵蓋 {len(matched_aspects)} 項商品實測面向",
        }

    # Floor comment / PTT push evaluation
    no_url = re.sub(r'https?://\S+', '', body).strip()
    clean_len = len(re.sub(r'\s+', '', no_url))
    if clean_len < 10:
        return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '推文過短或僅貼網址，非具體商品評價'}

    if _is_off_subject_for_keyword(no_url, keyword):
        return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '留言討論周邊殼／支架或其他品項，非目標商品本體評價'}

    if QUESTION_ONLY_RE.search(no_url):
        return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '提問／詢問推文，非商品實測評價'}

    if INSURANCE_CHATTER_RE.search(no_url) and (INSURANCE_HYPOTHETICAL_RE.search(no_url) or not HARDWARE_DEFECT_ESCAPE_RE.search(no_url)):
        return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '保險／AC+／購買管道閒聊，非商品本體評價'}

    if OTHER_MODEL_RE.search(no_url) and not _mentions_target_token(no_url, keyword):
        return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '討論其他競品機型，非目標商品評價'}

    ownership_cues = ('我用', '我買', '我的', '我這', '用起來', '實際用', '入手', '買了', '用了')
    has_ownership = any(c in no_url for c in ownership_cues)
    if PUSH_CHATTER_RE.search(no_url) and not (has_ownership and len(matched_aspects) >= 1):
        return {'is_review': False, 'aspects': [], 'relevance_score': 0, 'reason': '閒聊／觀望推文無實際使用評價'}

    if not _has_evaluative_sentiment(no_url):
        return {'is_review': False, 'aspects': matched_aspects, 'relevance_score': 0, 'reason': '僅為一般討論／陳述，未包含明確商品好壞評價'}

    is_review = len(matched_aspects) >= 1 and (exp_hits >= 1 or aspect_kw_hits >= 2 or _has_evaluative_sentiment(no_url))
    if not is_review:
        return {'is_review': False, 'aspects': matched_aspects, 'relevance_score': 0, 'reason': '未提及具體商品使用體驗或品質細節'}

    score = len(matched_aspects) * 4 + exp_hits * 3 + aspect_kw_hits
    return {
        'is_review': True,
        'aspects': matched_aspects,
        'relevance_score': score,
        'reason': f"實測推文涵蓋 {'、'.join(matched_aspects)}",
    }


def summarize_product_review(
    text: str,
    source_title: str = '',
    aspects=None,
    comment_type: str = 'article_body',
    max_chars: int = 140,
    keyword: str = '',
) -> str:
    """
    Create a grounded extractive summary focusing on concrete product-evaluation sentences
    (no hallucinated text); returns clean review sentence(s) <= max_chars.
    """
    cleaned = _clean_multiline_text(text)
    if not cleaned:
        return ''
    if comment_type != 'article_body':
        single = re.sub(r'\s+', ' ', cleaned).strip()
        return single if len(single) <= max_chars else single[: max_chars - 1] + '…'

    raw_sentences = [s.strip() for s in re.split(r'[。！？\n]+', cleaned) if s.strip()]
    candidates = []
    aspect_kws_flat = [kw for kws in PRODUCT_ASPECT_MAP.values() for kw in kws]

    for idx, sent in enumerate(raw_sentences):
        if len(re.sub(r'\s+', '', sent)) < 6:
            continue
        if _FILLER_SENTENCE_RE.search(sent):
            continue
        if QUESTION_ONLY_RE.search(sent):
            continue
        if INSURANCE_CHATTER_RE.search(sent) and not HARDWARE_DEFECT_ESCAPE_RE.search(sent):
            continue
        if keyword and _is_off_subject_for_keyword(sent, keyword):
            continue
        if keyword and OTHER_MODEL_RE.search(sent) and not _mentions_target_token(sent, keyword):
            continue
        a_hits = sum(1 for kw in aspect_kws_flat if kw in sent)
        e_hits = sum(1 for cue in EXPERIENCE_CUES if cue in sent)
        eval_bonus = 6 if _has_evaluative_sentiment(sent) else 0
        len_bonus = 1 if 10 <= len(sent) <= 85 else 0
        sc = a_hits * 3 + e_hits * 2 + eval_bonus + len_bonus
        candidates.append((sc, idx, sent, eval_bonus > 0))

    if not candidates:
        return ''

    eval_pool = [c for c in candidates if c[3]]
    if not eval_pool:
        return ''
    top_picks = sorted(eval_pool, key=lambda x: (-x[0], x[1]))[:3]
    top_picks.sort(key=lambda x: x[1])

    summary = '；'.join(item[2] for item in top_picks)
    if len(summary) > max_chars:
        summary = summary[: max_chars - 1] + '…'
    return summary


def _clean_multiline_text(text: str) -> str:
    """Normalize horizontal whitespace inside each line while preserving 1:1 paragraph breaks."""
    lines = [re.sub(r'[ \t]+', ' ', ln).strip() for ln in (text or '').splitlines()]
    return '\n'.join(ln for ln in lines if ln)


def _extract_targeted_article_body(html_text: str, keyword: str, platform: str = '', max_chars: int = 2400) -> str | None:
    """
    Verify destination HTML loads real, non-empty, keyword-targeted article body text.
    Preserves paragraph breaks and returns verbatim body text (<= max_chars) or None.
    """
    raw = (html_text or '').strip()
    if not raw or len(raw) < 40:
        return None
    lower_raw = raw.lower()
    if any(m in lower_raw for m in _DELETED_OR_MISSING_MARKERS):
        return None

    body_text = ''
    title_text = ''
    if BeautifulSoup is not None:
        soup = BeautifulSoup(raw, 'html.parser')
        title_el = soup.find('title')
        title_text = title_el.get_text(' ', strip=True) if title_el else ''

        # Deep-remove scripts, styles, navs, headers/footers
        for junk in soup.select('script, style, noscript, nav, header, footer'):
            junk.decompose()

        if platform == 'PTT' or soup.select_one('#main-content'):
            mc = soup.select_one('#main-content')
            if mc:
                for meta in mc.select('.article-metaline, .article-metaline-right, .push, .f2'):
                    meta.decompose()
                body_text = mc.get_text('\n', strip=True)
        if not body_text and platform == 'Mobile01':
            m01_el = soup.select_one('div.l-publish__content, [itemprop="articleBody"], div.single-post-content')
            if m01_el:
                body_text = m01_el.get_text('\n', strip=True)
        if not body_text:
            article_el = soup.select_one('article') or soup.select_one('main')
            if article_el:
                body_text = article_el.get_text('\n', strip=True)
        if not body_text:
            paras = [p.get_text(' ', strip=True) for p in soup.find_all(['p', 'h1', 'h2', 'div']) if p.get_text(strip=True)]
            body_text = '\n'.join(paras[:16])
        if not body_text:
            meta_desc = soup.select_one('meta[name="description"], meta[property="og:description"]')
            if meta_desc:
                body_text = (meta_desc.get('content') or '').strip()
    else:
        body_text = _strip_html(re.sub(r'<(script|style)[^>]*>.*?</\1>', ' ', raw, flags=re.S | re.I))

    body_text = _clean_multiline_text(body_text)
    if platform == 'PTT':
        body_text = re.split(r'(?:^|\n)--\s*(?:\n|$)', body_text, maxsplit=1)[0].strip()
    if len(re.sub(r'\s+', '', body_text)) < 30:
        return None

    haystack = f"{title_text} {body_text}".lower()
    if any(m in haystack for m in _DELETED_OR_MISSING_MARKERS):
        return None

    tokens = _extract_core_tokens(keyword)
    if tokens and not any(tok.lower() in haystack for tok in tokens):
        return None

    return body_text[:max_chars]


def _extract_ptt_verbatim(
    art_html: str,
    art_url: str,
    keyword: str,
    board: str = '',
    fallback_title: str = '',
    fallback_author: str = '',
    stats_out: dict | None = None,
) -> list[dict]:
    """
    Verify destination PTT HTML is a genuine evaluation of the target product,
    extract a grounded review summary + verified permalink, and select up to 5
    high-signal product-review push comments (filtering out buying Q&A / banter).
    """
    if BeautifulSoup is None or not art_html:
        return []
    verified_body = _extract_targeted_article_body(art_html, keyword, platform='PTT', max_chars=2400)
    if not verified_body:
        if stats_out is not None:
            stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
        return []

    art_soup = BeautifulSoup(art_html, 'html.parser')
    meta_map = {}
    for line in art_soup.select('div.article-metaline, div.article-metaline-right'):
        tag_el = line.select_one('span.article-meta-tag')
        val_el = line.select_one('span.article-meta-value')
        if tag_el and val_el:
            meta_map[tag_el.get_text(strip=True)] = val_el.get_text(strip=True)

    exact_title = meta_map.get('標題') or fallback_title
    exact_author = meta_map.get('作者') or fallback_author or 'ptt_user'
    exact_board = meta_map.get('看板') or board
    posted_at = meta_map.get('時間') or ''

    pushes = art_soup.select('div.push')
    has_rev_title = any(tag in exact_title for tag in REVIEW_TITLE_TAGS)
    if (
        any(tag in exact_title for tag in NON_REVIEW_TITLE_TAGS)
        or (BUYING_ADVICE_TITLE_RE.search(exact_title) and not has_rev_title)
        or (not _is_accessory_keyword(keyword) and ACCESSORY_TITLE_RE.search(exact_title))
    ):
        if stats_out is not None:
            stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1 + min(len(pushes), 40)
        return []

    rel_main = evaluate_product_review_relevance(
        verified_body, keyword, source_title=exact_title, comment_type='article_body'
    )
    records = []
    if rel_main['is_review']:
        main_summary = summarize_product_review(
            verified_body,
            source_title=exact_title,
            aspects=rel_main['aspects'],
            comment_type='article_body',
            max_chars=140,
            keyword=keyword,
        )
        if main_summary and _has_evaluative_sentiment(main_summary) and not _is_off_subject_for_keyword(main_summary, keyword):
            records.append({
                'platform': 'PTT',
                'url': art_url,
                'source_title': exact_title,
                'board': exact_board,
                'comment_type': 'article_body',
                'push_tag': None,
                'floor': '主文',
                'posted_at': posted_at,
                'raw_text': main_summary,
                'review_summary': main_summary,
                'article_excerpt': verified_body[:1200],
                'evaluated_aspects': rel_main['aspects'],
                'relevance_reason': rel_main['reason'],
                'is_product_review': True,
                'crawler_schema_version': 4,
                'has_verified_content': True,
                'is_verbatim_scraped': True,
                'rating': None,
                'author': exact_author,
            })
        elif stats_out is not None:
            stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
    else:
        if not has_rev_title:
            if stats_out is not None:
                stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1 + min(len(pushes), 40)
            return []
        if stats_out is not None:
            stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1

    qualified_pushes = []
    for idx, push in enumerate(pushes[:40], start=1):
        tag_el = push.select_one('span.push-tag')
        uid_el = push.select_one('span.push-userid')
        content_el = push.select_one('span.push-content')
        time_el = push.select_one('span.push-ipdatetime')
        if not content_el:
            continue
        c_raw = content_el.get_text()
        c_text = re.sub(r'^:\s?', '', c_raw).strip()
        if len(c_text) < 2:
            continue

        rel_push = evaluate_product_review_relevance(
            c_text, keyword, source_title=exact_title, comment_type='push'
        )
        if not rel_push['is_review']:
            if stats_out is not None:
                stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
            continue

        tag_txt = tag_el.get_text(strip=True) if tag_el else '→'
        uid_txt = uid_el.get_text(strip=True) if uid_el else 'ptt_push'
        time_txt = time_el.get_text(strip=True) if time_el else ''
        push_summary = summarize_product_review(
            c_text, source_title=exact_title, aspects=rel_push['aspects'], comment_type='push', max_chars=140, keyword=keyword
        )
        qualified_pushes.append((
            rel_push['relevance_score'],
            idx,
            {
                'platform': 'PTT',
                'url': art_url,
                'source_title': exact_title,
                'board': exact_board,
                'comment_type': 'push',
                'push_tag': tag_txt,
                'floor': f'#{idx}',
                'posted_at': time_txt,
                'raw_text': c_text,
                'review_summary': push_summary or c_text,
                'article_excerpt': verified_body[:1200],
                'evaluated_aspects': rel_push['aspects'],
                'relevance_reason': rel_push['reason'],
                'is_product_review': True,
                'crawler_schema_version': 4,
                'has_verified_content': True,
                'is_verbatim_scraped': True,
                'rating': None,
                'author': uid_txt,
            },
        ))

    if len(qualified_pushes) > 5:
        if stats_out is not None:
            stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + (len(qualified_pushes) - 5)
        top_pushes = sorted(qualified_pushes, key=lambda x: (-x[0], x[1]))[:5]
        top_pushes.sort(key=lambda x: x[1])
    else:
        top_pushes = qualified_pushes

    for _, _, rec in top_pushes:
        records.append(rec)

    return records


def _extract_mobile01_verbatim(
    html_text: str,
    url: str,
    keyword: str,
    fallback_title: str = '',
    stats_out: dict | None = None,
) -> list[dict]:
    """
    Extract verified Mobile01 product-review main post (1F) summary and up to 5
    high-signal reply floors (2F..), dropping non-review threads and chatter replies.
    """
    if BeautifulSoup is None or not html_text:
        return []
    verified_body = _extract_targeted_article_body(html_text, keyword, platform='Mobile01', max_chars=2400)
    if not verified_body:
        if stats_out is not None:
            stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
        return []

    soup = BeautifulSoup(html_text, 'html.parser')
    title_el = soup.select_one('h1') or soup.find('title')
    exact_title = title_el.get_text(' ', strip=True) if title_el else fallback_title
    if not _is_accessory_keyword(keyword) and ACCESSORY_TITLE_RE.search(exact_title):
        if stats_out is not None:
            stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
        return []

    rel_main = evaluate_product_review_relevance(
        verified_body, keyword, source_title=exact_title, comment_type='article_body'
    )
    if not rel_main['is_review']:
        if stats_out is not None:
            stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
        return []

    main_summary = summarize_product_review(
        verified_body, source_title=exact_title, aspects=rel_main['aspects'], comment_type='article_body', max_chars=140, keyword=keyword
    )

    floor_blocks = soup.select('div.l-publish, article.u-gapBottom--max')
    records = []
    reply_candidates = []

    if floor_blocks:
        for idx, block in enumerate(floor_blocks[:16], start=1):
            content_el = block.select_one('div.l-publish__content, [itemprop="articleBody"], div.single-post-content, article') or block
            text_val = _clean_multiline_text(content_el.get_text('\n', strip=True))
            if len(re.sub(r'\s+', '', text_val)) < 2:
                continue
            author_el = block.select_one('.l-publish__name, .fn, a[href*="userinfo"]')
            time_el = block.select_one('.o-fNotes, time, .date')
            author_txt = author_el.get_text(' ', strip=True) if author_el else 'Mobile01 網友'
            time_txt = time_el.get_text(' ', strip=True) if time_el else ''

            if idx == 1:
                f_summary = summarize_product_review(
                    text_val, source_title=exact_title, aspects=rel_main['aspects'], comment_type='article_body', max_chars=140, keyword=keyword
                )
                if f_summary and _has_evaluative_sentiment(f_summary):
                    records.append({
                        'platform': 'Mobile01',
                        'url': url,
                        'source_title': exact_title,
                        'board': 'Mobile01',
                        'comment_type': 'article_body',
                        'push_tag': None,
                        'floor': '1F',
                        'posted_at': time_txt,
                        'raw_text': f_summary,
                        'review_summary': f_summary,
                        'article_excerpt': text_val[:1200],
                        'evaluated_aspects': rel_main['aspects'],
                        'relevance_reason': rel_main['reason'],
                        'is_product_review': True,
                        'crawler_schema_version': 4,
                        'has_verified_content': True,
                        'is_verbatim_scraped': True,
                        'rating': None,
                        'author': author_txt,
                    })
                elif stats_out is not None:
                    stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
            else:
                rel_rep = evaluate_product_review_relevance(
                    text_val, keyword, source_title=exact_title, comment_type='reply'
                )
                if not rel_rep['is_review']:
                    if stats_out is not None:
                        stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
                    continue
                rep_summary = summarize_product_review(
                    text_val, source_title=exact_title, aspects=rel_rep['aspects'], comment_type='reply', max_chars=140, keyword=keyword
                )
                reply_candidates.append((
                    rel_rep['relevance_score'],
                    idx,
                    {
                        'platform': 'Mobile01',
                        'url': url,
                        'source_title': exact_title,
                        'board': 'Mobile01',
                        'comment_type': 'reply',
                        'push_tag': None,
                        'floor': f'{idx}F',
                        'posted_at': time_txt,
                        'raw_text': text_val[:400],
                        'review_summary': rep_summary or text_val[:140],
                        'article_excerpt': verified_body[:1200],
                        'evaluated_aspects': rel_rep['aspects'],
                        'relevance_reason': rel_rep['reason'],
                        'is_product_review': True,
                        'crawler_schema_version': 4,
                        'has_verified_content': True,
                        'is_verbatim_scraped': True,
                        'rating': None,
                        'author': author_txt,
                    },
                ))

    if not records and not floor_blocks and main_summary and _has_evaluative_sentiment(main_summary):
        records.append({
            'platform': 'Mobile01',
            'url': url,
            'source_title': exact_title,
            'board': 'Mobile01',
            'comment_type': 'article_body',
            'push_tag': None,
            'floor': '1F',
            'posted_at': '',
            'raw_text': main_summary,
            'review_summary': main_summary,
            'article_excerpt': verified_body[:1200],
            'evaluated_aspects': rel_main['aspects'],
            'relevance_reason': rel_main['reason'],
            'is_product_review': True,
            'crawler_schema_version': 4,
            'has_verified_content': True,
            'is_verbatim_scraped': True,
            'rating': None,
            'author': 'Mobile01 樓主',
        })

    if len(reply_candidates) > 5:
        if stats_out is not None:
            stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + (len(reply_candidates) - 5)
        reply_candidates = sorted(reply_candidates, key=lambda x: (-x[0], x[1]))[:5]
        reply_candidates.sort(key=lambda x: x[1])
    for _, _, rec in reply_candidates:
        records.append(rec)
    return records


def fetch_ptt_posts(
    keyword: str,
    boards=('MobileComm', 'iOS', 'e-shopping', 'MAC', 'nb-shopping', 'Lifeismoney', 'outdoorgear', 'Coffee'),
    limit: int = 8,
    stats_out: dict | None = None,
):
    """
    Crawl product-review PTT boards across pages 1-2 concurrently, filter candidate titles
    to avoid buying-advice / trade / announcement spam, prioritize [心得]/[開箱]/[實測] threads,
    and extract concise product-review summaries + top 5 genuine product-review pushes per thread.
    """
    posts = []
    if not BeautifulSoup:
        return posts

    cookies = {'over18': '1'}
    tokens = _extract_core_tokens(keyword)
    search_kw = ' '.join(tokens[:2]) if tokens else keyword.strip()
    local_filtered = 0

    def _search_board_page(board_page):
        board, page = board_page
        found = []
        skipped = 0
        try:
            url = f"https://www.ptt.cc/bbs/{board}/search?page={page}&q={urllib.parse.quote(search_kw)}"
            body = _http_get_text(url, cookies=cookies, timeout=6)
            if not body:
                return found, skipped
            soup = BeautifulSoup(body, 'html.parser')
            for entry in soup.select('div.r-ent')[:limit]:
                link_el = entry.select_one('div.title a')
                if not link_el:
                    continue
                title = link_el.get_text(strip=True)
                raw_href = (link_el.get('href') or '').strip()
                if not raw_href:
                    continue
                href = raw_href if raw_href.startswith('http') else f"https://www.ptt.cc{raw_href if raw_href.startswith('/') else '/' + raw_href}"
                if not _is_article_permalink(href):
                    continue

                has_rev_tag = any(tag in title for tag in REVIEW_TITLE_TAGS)
                if (
                    any(tag in title for tag in NON_REVIEW_TITLE_TAGS)
                    or (BUYING_ADVICE_TITLE_RE.search(title) and not has_rev_tag)
                    or (title.startswith('Re:') and not has_rev_tag)
                    or (not _is_accessory_keyword(keyword) and ACCESSORY_TITLE_RE.search(title))
                ):
                    skipped += 1
                    continue

                tier = 0 if has_rev_tag else 1
                author = entry.select_one('div.author').get_text(strip=True) if entry.select_one('div.author') else 'ptt_user'
                found.append((tier, board, href, title, author))
        except Exception:
            pass
        return found, skipped

    board_pages = [(b, p) for b in boards for p in (1, 2)]
    candidate_threads = []
    seen_hrefs = set()
    with ThreadPoolExecutor(max_workers=8) as pool:
        for batch, skipped in pool.map(_search_board_page, board_pages):
            local_filtered += skipped
            for tier, board, href, title, author in batch:
                if href in seen_hrefs:
                    continue
                seen_hrefs.add(href)
                candidate_threads.append((tier, board, href, title, author))

    if stats_out is not None:
        stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + local_filtered

    candidate_threads.sort(key=lambda x: x[0])
    targets = candidate_threads[:10]

    def _fetch_article(cand):
        _, board, art_url, title, author = cand
        thread_stats = {'filtered_irrelevant': 0}
        try:
            art_html = _http_get_text(art_url, cookies=cookies, timeout=6)
            if not art_html:
                return [], 0
            recs = _extract_ptt_verbatim(
                art_html, art_url, keyword, board=board, fallback_title=title, fallback_author=author, stats_out=thread_stats
            )
            return recs, thread_stats['filtered_irrelevant']
        except Exception:
            return [], 0

    if targets:
        with ThreadPoolExecutor(max_workers=6) as pool:
            for recs, art_filtered in pool.map(_fetch_article, targets):
                if stats_out is not None:
                    stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + art_filtered
                posts.extend(recs)

    return posts


def _verify_candidate_link_body(url: str, keyword: str, platform_name: str):
    """Fetch destination URL and verify real targeted article body; returns excerpt or None."""
    if not _is_article_permalink(url):
        return None
    try:
        dest_html = _http_get_text(url, timeout=6)
        return _extract_targeted_article_body(dest_html or '', keyword, platform=platform_name)
    except Exception:
        return None


def fetch_bing_rss_forum_posts(keyword: str, site_domain: str, platform_name: str, limit: int = 6, stats_out: dict | None = None):
    """Fetch indexed forum posts via Bing RSS and keep ONLY genuine product evaluations matching site_domain."""
    posts = []
    try:
        query = f"site:{site_domain} {keyword}"
        url = f"https://www.bing.com/search?q={urllib.parse.quote(query)}&format=rss"
        xml_text = _http_get_text(url, timeout=6)
        if not xml_text or '<item>' not in xml_text:
            return posts
        root = ET.fromstring(xml_text)
        for item in root.findall('.//item')[:limit]:
            title = _strip_html(item.findtext('title') or '')
            link = (item.findtext('link') or '').strip()
            if not _is_article_permalink(link) or not _url_matches_domain(link, site_domain):
                continue
            dest_html = _http_get_text(link, timeout=6)
            if not dest_html:
                continue
            if platform_name == 'Mobile01':
                posts.extend(_extract_mobile01_verbatim(dest_html, link, keyword, fallback_title=title, stats_out=stats_out))
                continue
            verified_body = _extract_targeted_article_body(dest_html, keyword, platform=platform_name)
            if not verified_body:
                if stats_out is not None:
                    stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
                continue
            rel = evaluate_product_review_relevance(verified_body, keyword, source_title=title, comment_type='article_body')
            if not rel['is_review']:
                if stats_out is not None:
                    stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
                continue
            summary = summarize_product_review(verified_body, source_title=title, aspects=rel['aspects'], comment_type='article_body', max_chars=140, keyword=keyword)
            if not summary or not _has_evaluative_sentiment(summary):
                if stats_out is not None:
                    stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
                continue
            posts.append({
                'platform': platform_name,
                'url': link,
                'source_title': title,
                'board': platform_name,
                'comment_type': 'article_body',
                'push_tag': None,
                'floor': '主文',
                'posted_at': '',
                'raw_text': summary,
                'review_summary': summary,
                'article_excerpt': verified_body[:1200],
                'evaluated_aspects': rel['aspects'],
                'relevance_reason': rel['reason'],
                'is_product_review': True,
                'crawler_schema_version': 4,
                'has_verified_content': True,
                'is_verbatim_scraped': True,
                'rating': None,
                'author': f"{platform_name} 原文作者",
            })
    except Exception:
        pass
    return posts


def fetch_dcard_posts(keyword: str, limit: int = 6, stats_out: dict | None = None):
    """Fetch Dcard real product-evaluation posts + high-signal floor comments, falling back to verified Bing RSS."""
    posts = []
    if requests is not None:
        try:
            url = f"https://www.dcard.tw/service/api/v2/search/posts?query={urllib.parse.quote(keyword)}&limit={limit}"
            resp = requests.get(url, headers={'User-Agent': 'Mozilla/5.0'}, timeout=6)
            if resp.status_code == 200:
                data = resp.json()
                if isinstance(data, list):
                    for item in data[:limit]:
                        title = (item.get('title') or '').strip()
                        forum_alias = item.get('forumAlias') or 'buy'
                        post_id = item.get('id')
                        link = f"https://www.dcard.tw/f/{forum_alias}/p/{post_id}" if post_id else ''
                        if not post_id or not _is_article_permalink(link):
                            continue

                        full_body = ''
                        try:
                            detail_resp = requests.get(f"https://www.dcard.tw/service/api/v2/posts/{post_id}", headers={'User-Agent': 'Mozilla/5.0'}, timeout=6)
                            if detail_resp.status_code == 200:
                                detail = detail_resp.json()
                                full_body = _clean_multiline_text(detail.get('content') or '')
                        except Exception:
                            full_body = ''

                        if not full_body:
                            full_body = _verify_candidate_link_body(link, keyword, 'Dcard') or ''
                        if len(re.sub(r'\s+', '', full_body)) < 20:
                            if stats_out is not None:
                                stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
                            continue

                        rel_main = evaluate_product_review_relevance(full_body, keyword, source_title=title, comment_type='article_body')
                        if not rel_main['is_review']:
                            if stats_out is not None:
                                stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
                            continue

                        verbatim_body = full_body[:1200]
                        summary = summarize_product_review(verbatim_body, source_title=title, aspects=rel_main['aspects'], comment_type='article_body', max_chars=140, keyword=keyword)
                        if summary and _has_evaluative_sentiment(summary):
                            posts.append({
                                'platform': 'Dcard',
                                'url': link,
                                'source_title': title,
                                'board': item.get('forumName') or forum_alias,
                                'comment_type': 'article_body',
                                'push_tag': None,
                                'floor': '主文',
                                'posted_at': (item.get('createdAt') or '')[:16].replace('T', ' '),
                                'raw_text': summary,
                                'review_summary': summary,
                                'article_excerpt': verbatim_body,
                                'evaluated_aspects': rel_main['aspects'],
                                'relevance_reason': rel_main['reason'],
                                'is_product_review': True,
                                'crawler_schema_version': 4,
                                'has_verified_content': True,
                                'is_verbatim_scraped': True,
                                'rating': None,
                                'author': item.get('school') or 'Dcard 原PO',
                            })

                        try:
                            c_resp = requests.get(f"https://www.dcard.tw/service/api/v2/posts/{post_id}/comments?limit=15", headers={'User-Agent': 'Mozilla/5.0'}, timeout=6)
                            if c_resp.status_code == 200 and isinstance(c_resp.json(), list):
                                qualified_comments = []
                                for c_idx, c in enumerate(c_resp.json(), start=1):
                                    if c.get('hidden') or c.get('hiddenByAuthor'):
                                        continue
                                    c_body = _clean_multiline_text(c.get('content') or '')
                                    if len(c_body) < 2:
                                        continue
                                    rel_c = evaluate_product_review_relevance(c_body, keyword, source_title=title, comment_type='comment')
                                    if not rel_c['is_review']:
                                        if stats_out is not None:
                                            stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
                                        continue
                                    c_sum = summarize_product_review(c_body, source_title=title, aspects=rel_c['aspects'], comment_type='comment', max_chars=140, keyword=keyword)
                                    qualified_comments.append((
                                        rel_c['relevance_score'],
                                        c_idx,
                                        {
                                            'platform': 'Dcard',
                                            'url': link,
                                            'source_title': title,
                                            'board': item.get('forumName') or forum_alias,
                                            'comment_type': 'comment',
                                            'push_tag': None,
                                            'floor': f"B{c.get('floor', '')}",
                                            'posted_at': (c.get('createdAt') or '')[:16].replace('T', ' '),
                                            'raw_text': c_body,
                                            'review_summary': c_sum or c_body,
                                            'article_excerpt': verbatim_body,
                                            'evaluated_aspects': rel_c['aspects'],
                                            'relevance_reason': rel_c['reason'],
                                            'is_product_review': True,
                                            'crawler_schema_version': 4,
                                            'has_verified_content': True,
                                            'is_verbatim_scraped': True,
                                            'rating': None,
                                            'author': c.get('school') or 'Dcard 卡友',
                                        },
                                    ))
                                if len(qualified_comments) > 5:
                                    qualified_comments = sorted(qualified_comments, key=lambda x: (-x[0], x[1]))[:5]
                                    qualified_comments.sort(key=lambda x: x[1])
                                for _, _, rec in qualified_comments:
                                    posts.append(rec)
                        except Exception:
                            pass
        except Exception:
            pass

    if not posts:
        posts = fetch_bing_rss_forum_posts(keyword, 'dcard.tw', 'Dcard', limit=limit, stats_out=stats_out)
    return posts


def fetch_threads_posts(keyword: str, limit: int = 6, stats_out: dict | None = None):
    """Fetch Threads public posts ONLY when an actual post permalink resolves to targeted product-review body content."""
    return fetch_bing_rss_forum_posts(keyword, 'threads.net', 'Threads', limit=limit, stats_out=stats_out)


def fetch_mobile01_posts(keyword: str, limit: int = 5, stats_out: dict | None = None):
    """Fetch Mobile01 forum discussions via Bing RSS site search with filtered product-review summaries + floors."""
    return fetch_bing_rss_forum_posts(keyword, 'mobile01.com', 'Mobile01', limit=limit, stats_out=stats_out)


def fetch_google_news_rss(keyword: str, limit: int = 6, stats_out: dict | None = None):
    """Fetch public Taiwan news/review reports and emit concise product-evaluation summaries."""
    posts = []
    try:
        url = f"https://news.google.com/rss/search?q={urllib.parse.quote(keyword)}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant"
        xml_text = _http_get_text(url, timeout=6)
        if not xml_text or '<item>' not in xml_text:
            return posts
        root = ET.fromstring(xml_text)
        for item in root.findall('.//item')[:limit]:
            title = _strip_html(item.findtext('title') or '')
            link = (item.findtext('link') or '').strip()
            source_el = item.find('source')
            source_name = source_el.text.strip() if source_el is not None and source_el.text else '台灣新聞'
            if not title or not _is_article_permalink(link):
                continue
            verified_body = _verify_candidate_link_body(link, keyword, '台灣新聞')
            if not verified_body:
                if stats_out is not None:
                    stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
                continue
            rel = evaluate_product_review_relevance(verified_body, keyword, source_title=title, comment_type='article_body')
            if not rel['is_review']:
                if stats_out is not None:
                    stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
                continue
            summary = summarize_product_review(verified_body, source_title=title, aspects=rel['aspects'], comment_type='article_body', max_chars=140, keyword=keyword)
            if not summary or not _has_evaluative_sentiment(summary):
                if stats_out is not None:
                    stats_out['filtered_irrelevant'] = stats_out.get('filtered_irrelevant', 0) + 1
                continue
            posts.append({
                'platform': '台灣新聞',
                'url': link,
                'source_title': title,
                'board': source_name,
                'comment_type': 'article_body',
                'push_tag': None,
                'floor': '報導內文',
                'posted_at': (item.get('pubDate') if isinstance(item, dict) else (item.findtext('pubDate') or ''))[:22],
                'raw_text': summary,
                'review_summary': summary,
                'article_excerpt': verified_body[:1200],
                'evaluated_aspects': rel['aspects'],
                'relevance_reason': rel['reason'],
                'is_product_review': True,
                'crawler_schema_version': 4,
                'has_verified_content': True,
                'is_verbatim_scraped': True,
                'rating': None,
                'author': source_name,
            })
    except Exception:
        pass
    return posts


def crawl_all_sources(keyword: str, limit_per_source: int = 5):
    """Crawl PTT, Dcard, Threads, Mobile01, and Taiwan News RSS concurrently and keep genuine product evaluations."""
    source_jobs = [
        ('PTT', fetch_ptt_posts),
        ('Dcard', fetch_dcard_posts),
        ('Threads', fetch_threads_posts),
        ('Mobile01', fetch_mobile01_posts),
        ('台灣新聞', fetch_google_news_rss),
    ]
    batches = {}
    stats_per_source = {src: {'filtered_irrelevant': 0} for src, _ in source_jobs}

    with ThreadPoolExecutor(max_workers=len(source_jobs)) as pool:
        future_map = {
            src: pool.submit(fn, keyword, limit=max(limit_per_source, 8) if src == 'PTT' else limit_per_source, stats_out=stats_per_source[src])
            for src, fn in source_jobs
        }
        for src, fut in future_map.items():
            try:
                batches[src] = fut.result(timeout=22)
            except Exception:
                batches[src] = []

    seen = set()
    raw_items = []
    source_stats = {}
    for src_name, items in batches.items():
        kept = 0
        for it in items:
            sig = (it.get('url', ''), it.get('raw_text', ''))
            if sig in seen:
                continue
            seen.add(sig)
            raw_items.append(it)
            kept += 1
        source_stats[src_name] = kept

    filtered_irrelevant_count = sum(v.get('filtered_irrelevant', 0) for v in stats_per_source.values())
    return {
        'raw_items': raw_items,
        'source_stats': source_stats,
        'filtered_irrelevant_count': filtered_irrelevant_count,
    }


def classify_opinion_with_gemini(text: str, rating=None):
    """Call Gemini API for semantic filtering when GEMINI_API_KEY is available."""
    api_key = os.getenv('GEMINI_API_KEY', '').strip()
    if not api_key:
        return None

    prompt = (
        "你是電商輿情風控分析師。請分析這則評論/貼文，回傳純 JSON：\n"
        f"星等：{rating if rating is not None else '無（站外貼文）'}\n"
        f"內容：{text}\n"
        "判斷規則：\n"
        "1. 粗俗髒話、無意義亂碼洗版、水軍複製貼上、物流配送延誤非賣家責任、反串內容、純情緒無具體商品事實 -> accepted=false。\n"
        "2. 就算給5星，若內容明確指出商品瑕疵/故障/假貨/推諉售後 -> accepted=true, polarity='negative_severe' 或 'negative_mild'。\n"
        'JSON 格式：{"accepted":true,"polarity":"positive_strong|positive_mild|negative_mild|negative_severe|rejected","score":-1.0到1.0,"reject_reason":"","keywords":["2到4字詞"]}'
    )
    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={urllib.parse.quote(api_key)}"
    body = {
        'contents': [{'parts': [{'text': prompt}]}],
        'generationConfig': {'responseMimeType': 'application/json'},
    }
    try:
        req = urllib.request.Request(
            endpoint,
            data=json.dumps(body).encode('utf-8'),
            headers={'Content-Type': 'application/json'},
            method='POST',
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode('utf-8'))
        return json.loads(data['candidates'][0]['content']['parts'][0]['text'])
    except Exception:
        return None


def _extract_local_keywords(text: str):
    """Extract clean 2-4 character Chinese tokens for Word Cloud fallback."""
    tokens = re.findall(r'[\u4e00-\u9fff]{2,4}', text or '')
    stop = {
        '什麼', '這個', '那個', '可以', '就是', '因為', '所以', '但是', '而且', '如果',
        '大家', '請問', '覺得', '問題', '我要', '的是', '給我', '送來', '實際', '真的',
    }
    clean = []
    for tok in tokens:
        if tok not in stop and tok not in clean:
            clean.append(tok)
            if len(clean) >= 3:
                break
    return clean


def classify_opinion_local(text: str, rating=None, is_product_review: bool = False):
    """Local multi-layer semantic & product-relevance filter (rejects shipping-only & off-topic filler)."""
    t = (text or '').strip()
    if _is_gibberish(t):
        return {'accepted': False, 'polarity': 'rejected', 'score': 0.0, 'reject_reason': '無意義亂碼或過短灌水', 'keywords': [], 'mismatch_warning': False}
    if PROFANITY_PATTERNS.search(t):
        return {'accepted': False, 'polarity': 'rejected', 'score': 0.0, 'reject_reason': '粗俗髒話／純情緒謾罵無具體商品事實', 'keywords': [], 'mismatch_warning': False}
    if any(p in t for p in SHILL_PHRASES):
        return {'accepted': False, 'polarity': 'rejected', 'score': 0.0, 'reject_reason': '疑似水軍高度雷同灌水模板', 'keywords': [], 'mismatch_warning': False}
    if LOGISTICS_FAULT_PATTERN.search(t) and not PRODUCT_DEFECT_ESCAPE_PATTERN.search(t):
        return {'accepted': False, 'polarity': 'rejected', 'score': 0.0, 'reject_reason': '物流／運送配送問題（非賣家商品本體品質責任，不計分）', 'keywords': [], 'mismatch_warning': False}
    if OFF_TOPIC_REVIEW_PATTERN.search(t):
        return {'accepted': False, 'polarity': 'rejected', 'score': 0.0, 'reject_reason': '尚未體驗實物、湊字賺點數或與商品無關之灌水內容（不計分）', 'keywords': [], 'mismatch_warning': False}
    if SARCASM_POSITIVE_PATTERN.search(t):
        return {'accepted': False, 'polarity': 'rejected', 'score': 0.0, 'reject_reason': '反串語氣（文字與字面極度矛盾，隔離不計分）', 'keywords': [], 'mismatch_warning': False}

    severe_neg_kw = SEVERE_NEG_KW
    mild_neg_kw = MILD_NEG_KW
    pos_kw = POS_KW

    wrong_item = bool(WRONG_ITEM_PATTERN.search(t))
    norm_t = _normalize_for_sentiment(t)
    mismatch_diff = bool(MISMATCH_DIFF_RE.search(norm_t))
    found_severe = [k for k in severe_neg_kw if k in norm_t]
    found_mild = [k for k in mild_neg_kw if k in norm_t]
    found_pos = [k for k in pos_kw if k in t]
    has_product_issue = bool(PRODUCT_ISSUE_PATTERN.search(norm_t))
    has_comparative_neg = bool(COMPARATIVE_NEG_RE.search(norm_t))
    has_product_relevance = (
        is_product_review
        or any(k in t for k in PRODUCT_RELEVANCE_TERMS)
        or wrong_item
        or mismatch_diff
        or has_product_issue
    )
    mismatch = rating is not None and rating >= 4

    if wrong_item or mismatch_diff or found_severe:
        kws = ((['寄錯商品'] if wrong_item else []) + (['貨不對板'] if mismatch_diff else []) + found_severe)[:3] or ['商品不符']
        return {'accepted': True, 'polarity': 'negative_severe', 'score': -0.9, 'reject_reason': '', 'keywords': kws, 'mismatch_warning': mismatch}
    if not has_product_relevance and not found_mild and not has_product_issue and not has_comparative_neg:
        return {'accepted': False, 'polarity': 'rejected', 'score': 0.0, 'reject_reason': '內容未提及商品本身品質、功能或實際使用體驗（與商品無關，不計分）', 'keywords': [], 'mismatch_warning': False}
    if found_mild or has_product_issue or has_comparative_neg or re.search(r'(雷品|氣死)', t):
        kws = found_mild[:3] or _extract_local_keywords(t) or ['品質異常']
        return {'accepted': True, 'polarity': 'negative_mild', 'score': -0.5, 'reject_reason': '', 'keywords': kws, 'mismatch_warning': mismatch}
    if found_pos and has_product_relevance:
        if rating is not None and rating <= 2:
            kws = _extract_local_keywords(t) or found_pos[:3]
            return {'accepted': True, 'polarity': 'negative_mild', 'score': -0.45, 'reject_reason': '', 'keywords': kws, 'mismatch_warning': False}
        return {'accepted': True, 'polarity': 'positive_strong' if (rating or 4) >= 5 else 'positive_mild', 'score': 0.9 if rating == 5 else 0.75, 'reject_reason': '', 'keywords': found_pos[:3], 'mismatch_warning': False}

    if len(t) >= 4 and rating is not None and has_product_relevance:
        kws = _extract_local_keywords(t)
        if rating <= 2:
            is_severe = rating == 1 and len(t) >= 8
            return {'accepted': True, 'polarity': 'negative_severe' if is_severe else 'negative_mild', 'score': -0.8 if is_severe else -0.55, 'reject_reason': '', 'keywords': kws or ['體驗欠佳'], 'mismatch_warning': False}
        if rating == 3:
            return {'accepted': True, 'polarity': 'positive_mild', 'score': 0.25, 'reject_reason': '', 'keywords': kws or ['一般評價'], 'mismatch_warning': False}
        if rating >= 4:
            return {'accepted': True, 'polarity': 'positive_strong' if rating >= 5 else 'positive_mild', 'score': 0.85 if rating >= 5 else 0.65, 'reject_reason': '', 'keywords': kws or ['品質穩定'], 'mismatch_warning': False}

    if rating is None:
        return {
            'accepted': False,
            'polarity': 'rejected',
            'score': 0.0,
            'reject_reason': '僅為一般討論／提問／規格敘述，非明確商品好壞評價（不計分）',
            'keywords': [],
            'mismatch_warning': False,
        }

    return {'accepted': False, 'polarity': 'rejected', 'score': 0.0, 'reject_reason': '內容未提及商品本身品質、功能或實際使用體驗（與商品無關，不計分）', 'keywords': [], 'mismatch_warning': False}


SITE_OPINION_WEIGHT = 1.0
EXTERNAL_OPINION_WEIGHT = 0.2
EXTERNAL_DEDUCTION_CAP = 2


def analyze_opinion_batch(items):
    """Aggregate raw items into deduction (-1..-10) with 1.0x site vs 0.2x external weight (capped at -2)."""
    analyzed = []
    kw_counter = Counter()
    kw_polarity = {}
    counts = {'positive_strong': 0, 'positive_mild': 0, 'negative_mild': 0, 'negative_severe': 0}
    weighted_total = 0.0
    site_neg_contrib = 0.0
    ext_neg_contrib = 0.0

    for item in items:
        res = (
            classify_opinion_with_gemini(item['raw_text'], item.get('rating'))
            or classify_opinion_local(
                item['raw_text'],
                item.get('rating'),
                is_product_review=bool(item.get('is_product_review')),
            )
        )
        kws = res.get('keywords') or []
        row = {
            **item,
            'accepted': bool(res.get('accepted')),
            'polarity': res.get('polarity', 'rejected'),
            'score': float(res.get('score', 0.0)),
            'reject_reason': res.get('reject_reason', ''),
            'keywords': kws,
        }
        analyzed.append(row)
        if row['accepted']:
            pol = row['polarity']
            is_site = item.get('platform') == '站內評論'
            weight = SITE_OPINION_WEIGHT if is_site else EXTERNAL_OPINION_WEIGHT
            weighted_total += weight
            if pol in counts:
                counts[pol] += 1
            if pol == 'negative_mild':
                contrib = 0.6 * weight
                if is_site:
                    site_neg_contrib += contrib
                else:
                    ext_neg_contrib += contrib
            elif pol == 'negative_severe':
                contrib = 1.4 * weight
                if is_site:
                    site_neg_contrib += contrib
                else:
                    ext_neg_contrib += contrib
            for kw in kws:
                kw_counter[kw] += 1
                kw_polarity[kw] = 'negative' if pol.startswith('negative') else 'positive'

    accepted_total = sum(counts.values())
    if accepted_total < 3 or weighted_total <= 0:
        deduction = 0
    else:
        site_ded = max(1, round((site_neg_contrib / weighted_total) * 12)) if site_neg_contrib > 0 else 0
        ext_ded = min(EXTERNAL_DEDUCTION_CAP, round((ext_neg_contrib / weighted_total) * 12)) if ext_neg_contrib > 0 else 0
        deduction = min(10, site_ded + ext_ded)

    word_cloud = [
        {'text': k, 'value': v, 'polarity': kw_polarity.get(k, 'positive')}
        for k, v in kw_counter.most_common(25)
    ]

    return {
        'updated_at': datetime.now(timezone.utc).isoformat(),
        'accepted_count': accepted_total,
        'rejected_count': len(analyzed) - accepted_total,
        'deduction': deduction,
        'source_weights': {
            'site': SITE_OPINION_WEIGHT,
            'external': EXTERNAL_OPINION_WEIGHT,
            'external_deduction_cap': EXTERNAL_DEDUCTION_CAP,
        },
        'distribution': counts,
        'word_cloud': word_cloud,
        'raw_records': analyzed,
    }


def write_to_firestore(product_id: str, report: dict):
    """Write analyzed opinion report to Firestore when FIREBASE_SERVICE_ACCOUNT_JSON is provided."""
    sa_json = os.getenv('FIREBASE_SERVICE_ACCOUNT_JSON', '').strip()
    if not sa_json:
        return False
    import firebase_admin
    from firebase_admin import credentials, firestore

    cred_dict = json.loads(sa_json)
    if not firebase_admin._apps:
        firebase_admin.initialize_app(credentials.Certificate(cred_dict))
    db = firestore.client()
    db.collection('products').document(product_id).set({'opinion_report': report}, merge=True)
    return True


def main():
    parser = argparse.ArgumentParser(description='TrustShield Mall Multi-Source Opinion Crawler')
    parser.add_argument('--keyword', default='iPhone 15', help='Product or seller keyword to crawl')
    parser.add_argument('--product-id', default='prod-iphone15', help='Target Firestore product ID')
    parser.add_argument('--dry-run', action='store_true', help='Run without writing to Firestore')
    args = parser.parse_args()

    crawled = crawl_all_sources(args.keyword)
    raw_items = crawled['raw_items']

    if args.dry_run and not raw_items:
        # Strict 1:1 policy: never fabricate external demo comments even in dry-run mode.
        raw_items = []

    report = analyze_opinion_batch(raw_items)
    if args.dry_run:
        out_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'dry_run_output.json')
        with open(out_path, 'w', encoding='utf-8') as f:
            json.dump({'source_stats': crawled['source_stats'], **report}, f, ensure_ascii=False, indent=2)
        print(json.dumps({
            'mode': 'dry-run',
            'keyword': args.keyword,
            'source_stats': crawled['source_stats'],
            'accepted': report['accepted_count'],
            'rejected': report['rejected_count'],
            'deduction': report['deduction'],
            'output_file': out_path,
        }, ensure_ascii=False, indent=2))
    else:
        wrote = write_to_firestore(args.product_id, report)
        print(f"Crawled {len(raw_items)} items ({crawled['source_stats']}) for {args.keyword}; deduction=-{report['deduction']}; firestore_written={wrote}")


if __name__ == '__main__':
    main()
