import { analyzeTextWithGemini } from './apiClient.js';

const PROFANITY_RE = /(幹你|靠北|三小|白痴|智障|去死|垃圾店|死全家|操你|王八)/i;
const LOGISTICS_FAULT_RE =
  /((黑貓|超商|物流|宅配|貨運|配送|運送|寄送|快遞|店到店|送貨|取貨).{0,12}(問題|太慢|延遲|很慢|慢|壓扁|摔到|態度差|搞丟|遺失|未到|沒到|卡住|破損|爛|差)|(問題|延遲|太慢|壓扁).{0,8}(物流|運送|配送|宅配))/;
const PRODUCT_DEFECT_ESCAPE_RE =
  /(瑕疵|故障|假貨|缺件|壞掉|壞了|寄錯|送錯|不一樣|機身|螢幕|電池|鏡頭|功能|無法開機|斷電)/;
const OFF_TOPIC_REVIEW_RE =
  /(還沒拆封|尚未拆封|還沒用|未使用|先給五星|先給好評|為了蝦幣|為了點數|賺點數|隨便打|測試留言|路過簽到|今天天氣|吃午餐|吃晚餐|無關商品)/;
const PRODUCT_ISSUE_RE = /(有問題|問題很多|問題多|不穩|掉電|當機|發燙|過熱|漏水|雜音|斷線|失靈)/;
const SARCASM_POS_RE = /(太爛了吧|好扯喔|氣死).{0,15}(帥到|美到|好用|被問爆|回購|質感爆表)/;
const WRONG_ITEM_RE = /(我要的是|我買的是|訂的是|下單的是|買的是).{1,20}(給我|寄來|送來|變成|收到)/;
const SHILL_PHRASES = ['超讚超推大家快買', 'CP值爆表不買後悔', '五星好評大推必買'];

const PRODUCT_RELEVANCE_KW = [
  '商品', '產品', '實品', '實物', '品質', '質感', '材質', '做工', '外觀', '尺寸', '大小', '重量',
  '手感', '螢幕', '電池', '續航', '充電', '拍照', '鏡頭', '畫質', '音質', '降噪', '散熱', '效能',
  '保溫', '保冰', '防風', '防水', '透氣', '容量', '功能', '效果', '開箱', '實測', '使用', '用起來',
  '好穿', '好喝', '好用', '難用', '耐用', '設計', '規格', '顏色', '色差', '刮痕', '圖片', '照片',
  '相符', '符合', '一樣', '瑕疵', '故障', '壞掉', '壞了', '缺件', '寄錯', '正品', '假貨', '序號',
  '保固', '配件', '開機', '運作', '穩定', '流暢', '順暢', '亮麗', '舒適', '機身', '性價比',
];

const SELLER_SERVICE_RELEVANCE_KW = [
  '賣家', '賣場', '店家', '客服', '服務', '態度', '出貨', '包裝', '回覆', '退貨', '換貨', '售後',
  '效率', '信用', '推薦這家', '這間',
];

function checkProductRelevance(text, context = {}) {
  const t = (text || '').trim();
  if (PRODUCT_RELEVANCE_KW.some((k) => t.includes(k))) return true;
  if (context?.isSellerReview && SELLER_SERVICE_RELEVANCE_KW.some((k) => t.includes(k))) return true;
  if (WRONG_ITEM_RE.test(t) || PRODUCT_ISSUE_RE.test(t)) return true;

  const entityText = `${context?.productName || ''} ${context?.sellerName || ''}`.trim();
  if (entityText) {
    const tokens = (entityText.match(/[A-Za-z0-9]{2,}|[\u4e00-\u9fff]{2,}/g) || []).filter(
      (tok) => !['台灣', '公司貨', '旗艦館', '專賣', '嚴選', '示範'].includes(tok)
    );
    const lowerT = t.toLowerCase();
    if (tokens.some((tok) => lowerT.includes(tok.toLowerCase()))) {
      return true;
    }
  }
  return false;
}

const COMPARATIVE_NEG_RE = /(比.{1,8}差|表現.{0,8}差|不如.{1,8}好|明顯.{0,8}不夠)/;
const MISMATCH_DIFF_RE = /(?:與|跟|和|比)?(?:圖片|照片|實際|實品|賣場|預期|想像|原本).{0,6}不一樣|不一樣的商品/;
const NON_FAULT_NORMALIZATION_RE =
  /(?:無瑕疵|沒瑕疵|沒有瑕疵|不會卡|不卡|無刮痕|沒有刮痕|無掉漆|不掉漆|不會漏水|沒漏水|超慢動作|行進水|光學影像穩定|影像穩定|不會比[^，。]{1,8}差|發熱也?很?ok|發熱沒啥差|發熱控制)/gi;

const SEVERE_NEG_KW = [
  '假貨', '仿冒', '空包彈', '不能用', '故障', '斷電', '詐騙', '破損', '不給退', '推諉', '螢幕破',
  '不符', '不符合', '寄錯', '送錯', '給錯', '貨不對板', '掉包', '調包', '缺件',
  '少寄', '漏寄', '少件', '瑕疵', '壞掉', '壞了', '裂開', '碎掉', '二手', '翻新',
  '拆封過', '已拆封', '不理人', '已讀不回', '封鎖', '騙人', '欺騙', '盜版', '山寨', '災情',
  '鼓包', '膨脹', '撐開', '過熱', '發燙', '燙手', '烙賽', '拉垮', '死機', '當機', '閃退', '黑屏',
  '綠線', '烙印', '進水', '漏水', '掉漆', '刮傷', '刮嘴', '生鏽', '發霉', '斷裂', '脫膠', '失靈',
  '沒反應', '充不進', '無法充電', '無法開機', '悲劇',
];
const MILD_NEG_KW = [
  '色差', '偏慢', '普通', '小刮痕', '不太滿意', '不好', '很差', '超雷', '失望', '微卡',
  '缺點', '變貴', '漲價', '不推', '不推薦', '不滿意', '不舒服', '偏貴', '太貴', '粗糙',
  '有待加強', '落差', '偏小', '偏大', '難用', '退貨', '退錢', '很慢', '等很久', '態度差',
  '敷衍', '糟糕', '踩雷', '超爛', '很爛',
  '耗電', '很耗電', '掉電', '噴電', '不夠用', '不是很夠', '不太夠', '續航差', '續航普', '續航爛',
  '會發熱', '容易發熱', '明顯發熱', '有點發熱', '發熱嚴重', '超發熱', '微熱', '挑充電頭', '挑線',
  '卡頓', '會卡', '偏重', '太重', '容易刮', '易刮', '不好用', '不順', '不好按', '偏暗',
  '耀光', '鬼影', '收訊差', '斷線', '連線不穩', '雜音', '底噪', '偏吵', '超慢', '不準', '不一定準',
  '沒附', '沒有附', '要另買', '要另外買', '可惜', '不好看', '太燙', '會燙', '會熱',
];
const POS_KW = [
  '正品', '質感', '出貨快', '包裝完整', '推薦', '穩定', '安心', '不錯', '好用', '極佳',
  '優質', '相符', '一致', '符合', '滿意', '喜歡', '超棒', '很棒', '很讚', '超讚',
  '實用', '划算', '物超所值', '快速', '用心', '親切', '專業', '回購', '值得', '好評',
  '完美', '無瑕疵', '沒瑕疵', '不會卡', '順暢', '超快',
];

function isGibberish(text) {
  const t = (text || '').trim();
  if (!t || t.length < 3) return true;
  // Whole string is 1-2 characters repeated 4+ times (e.g. aaaaa, 111111, 哈哈哈哈哈)
  if (/^(.{1,2})\1{3,}$/.test(t)) return true;
  // No Chinese characters and no Latin letters (pure symbols/numbers)
  if (/^[^a-zA-Z\u4e00-\u9fff]+$/.test(t)) return true;
  // Pure ASCII without spaces (keyboard mash or alphanumeric spam like asdfgh111111)
  if (!/[\u4e00-\u9fff]/.test(t) && !/\s/.test(t) && t.length >= 6) {
    if (/(asdf|qwer|zxcv|hjkl|12345|00000)/i.test(t)) return true;
    if (/[a-zA-Z]/.test(t) && /\d{3,}/.test(t)) return true;
    if (/[bcdfghjklmnpqrstvwxyz]{5,}/i.test(t)) return true;
  }
  return false;
}

function extractLocalKeywords(text) {
  const stop = new Set([
    '什麼', '這個', '那個', '可以', '就是', '因為', '所以', '但是', '而且', '如果',
    '大家', '請問', '覺得', '問題', '我要', '的是', '給我', '送來', '實際', '真的',
  ]);
  const tokens = (text || '').match(/[\u4e00-\u9fff]{2,4}/g) || [];
  const clean = [];
  for (const tok of tokens) {
    if (!stop.has(tok) && !clean.includes(tok)) {
      clean.push(tok);
      if (clean.length >= 3) break;
    }
  }
  return clean;
}

/**
 * Local multi-layer semantic & product-relevance classifier.
 * Text semantics strictly override star ratings, and non-product/logistics chatter is rejected (0 pts).
 */
export function classifySingleOpinionLocal(text, rating = null, context = {}) {
  const t = (text || '').trim();
  if (isGibberish(t)) {
    return {
      accepted: false,
      polarity: 'rejected',
      score: 0,
      rejectReason: '無意義亂碼、重複字元或過短灌水',
      keywords: [],
      mismatchWarning: false,
    };
  }
  if (PROFANITY_RE.test(t)) {
    return {
      accepted: false,
      polarity: 'rejected',
      score: 0,
      rejectReason: '粗俗髒話／純情緒謾罵（無具體商品事實）',
      keywords: [],
      mismatchWarning: false,
    };
  }
  if (SHILL_PHRASES.some((p) => t.includes(p))) {
    return {
      accepted: false,
      polarity: 'rejected',
      score: 0,
      rejectReason: '疑似水軍高度雷同灌水模板',
      keywords: [],
      mismatchWarning: false,
    };
  }
  if (LOGISTICS_FAULT_RE.test(t) && !PRODUCT_DEFECT_ESCAPE_RE.test(t)) {
    return {
      accepted: false,
      polarity: 'rejected',
      score: 0,
      rejectReason: '物流／運送配送問題（非賣家商品本體品質責任，不計分）',
      keywords: [],
      mismatchWarning: false,
    };
  }
  if (OFF_TOPIC_REVIEW_RE.test(t)) {
    return {
      accepted: false,
      polarity: 'rejected',
      score: 0,
      rejectReason: '尚未體驗實物、湊字賺點數或與商品無關之灌水內容（不計分）',
      keywords: [],
      mismatchWarning: false,
    };
  }
  if (SARCASM_POS_RE.test(t)) {
    return {
      accepted: false,
      polarity: 'rejected',
      score: 0,
      rejectReason: '反串語氣（文字與字面極度矛盾，隔離不計分）',
      keywords: [],
      mismatchWarning: false,
    };
  }

  const wrongItemMatched = WRONG_ITEM_RE.test(t);
  const normT = t.replace(NON_FAULT_NORMALIZATION_RE, ' ');
  const mismatchDiffMatched = MISMATCH_DIFF_RE.test(normT);
  const foundSevere = SEVERE_NEG_KW.filter((k) => normT.includes(k));
  const foundMild = MILD_NEG_KW.filter((k) => normT.includes(k));
  const foundPos = POS_KW.filter((k) => t.includes(k));
  const hasProductIssue = PRODUCT_ISSUE_RE.test(normT);
  const hasComparativeNeg = COMPARATIVE_NEG_RE.test(normT);
  const hasProductRelevance = checkProductRelevance(t, context) || mismatchDiffMatched;

  if (wrongItemMatched || mismatchDiffMatched || foundSevere.length > 0) {
    const kws = [
      ...(wrongItemMatched ? ['寄錯商品'] : []),
      ...(mismatchDiffMatched ? ['貨不對板'] : []),
      ...foundSevere,
    ].slice(0, 3);
    return {
      accepted: true,
      polarity: 'negative_severe',
      score: -0.9,
      rejectReason: '',
      keywords: kws.length > 0 ? kws : ['商品不符'],
      mismatchWarning: rating !== null && rating >= 4,
    };
  }

  if (!hasProductRelevance && foundMild.length === 0 && !hasProductIssue && !hasComparativeNeg) {
    return {
      accepted: false,
      polarity: 'rejected',
      score: 0,
      rejectReason: '內容未提及商品本身品質、功能或實際使用體驗（與商品無關，不計分）',
      keywords: [],
      mismatchWarning: false,
    };
  }

  if (foundMild.length > 0 || hasProductIssue || hasComparativeNeg || /(雷品|氣死)/.test(t)) {
    return {
      accepted: true,
      polarity: 'negative_mild',
      score: -0.5,
      rejectReason: '',
      keywords:
        foundMild.length > 0
          ? foundMild.slice(0, 3)
          : extractLocalKeywords(t).length > 0
          ? extractLocalKeywords(t)
          : ['品質異常'],
      mismatchWarning: rating !== null && rating >= 4,
    };
  }

  if (foundPos.length > 0 && hasProductRelevance) {
    if (rating !== null && rating <= 2) {
      const kws = extractLocalKeywords(t);
      return {
        accepted: true,
        polarity: 'negative_mild',
        score: -0.45,
        rejectReason: '',
        keywords: kws.length > 0 ? kws : foundPos.slice(0, 3),
        mismatchWarning: false,
      };
    }
    return {
      accepted: true,
      polarity: rating === 5 ? 'positive_strong' : 'positive_mild',
      score: rating === 5 ? 0.9 : 0.75,
      rejectReason: '',
      keywords: foundPos.slice(0, 3),
      mismatchWarning: false,
    };
  }

  if (t.length >= 4 && rating !== null && hasProductRelevance) {
    const fallbackKws = extractLocalKeywords(t);
    if (rating <= 2) {
      const isSevere = rating === 1 && t.length >= 8;
      return {
        accepted: true,
        polarity: isSevere ? 'negative_severe' : 'negative_mild',
        score: isSevere ? -0.8 : -0.55,
        rejectReason: '',
        keywords: fallbackKws.length > 0 ? fallbackKws : ['體驗欠佳'],
        mismatchWarning: false,
      };
    }
    if (rating === 3) {
      return {
        accepted: true,
        polarity: 'positive_mild',
        score: 0.25,
        rejectReason: '',
        keywords: fallbackKws.length > 0 ? fallbackKws : ['一般評價'],
        mismatchWarning: false,
      };
    }
    if (rating >= 4) {
      return {
        accepted: true,
        polarity: rating >= 5 ? 'positive_strong' : 'positive_mild',
        score: rating >= 5 ? 0.85 : 0.65,
        rejectReason: '',
        keywords: fallbackKws.length > 0 ? fallbackKws : ['品質穩定'],
        mismatchWarning: false,
      };
    }
  }

  return {
    accepted: false,
    polarity: 'rejected',
    score: 0,
    rejectReason: '內容未提及商品本身品質、功能或實際使用體驗（與商品無關，不計分）',
    keywords: [],
    mismatchWarning: false,
  };
}

/**
 * Classify a newly submitted buyer review (uses Gemini when VITE_GEMINI_API_KEY is set).
 */
export async function classifyNewBuyerReview(text, rating, context = {}) {
  const targetLabel = context?.productName || context?.sellerName || '目標商品／賣場';
  const prompt =
    `你是電商輿情風控分析師。請分析這則買家評論是否「實質針對「${targetLabel}」本身的品質、功能或交易服務」（星等 ${rating} 星，內容：「${text}」）。\n` +
    `規則：1. 若為髒話、無意義亂碼、純物流／運送抱怨（例如運送問題、黑貓太慢）、尚未拆封、湊點數、或與商品本體無關之內容 -> accepted=false。\n` +
    `2. 即使買家給 4~5 顆星，只要內文指出商品瑕疵、故障或具體功能問題 -> accepted=true 且歸類負評，並設 mismatchWarning=true。\n` +
    `請回傳 JSON：{"accepted":true,"polarity":"positive_strong|positive_mild|negative_mild|negative_severe|rejected","score":-1到1,"rejectReason":"","keywords":["2到4字詞"],"mismatchWarning":false}`;

  const ai = await analyzeTextWithGemini(prompt);
  if (ai && typeof ai.accepted === 'boolean') {
    if (!ai.accepted || (checkProductRelevance(text, context) && (!LOGISTICS_FAULT_RE.test(text) || PRODUCT_DEFECT_ESCAPE_RE.test(text)))) {
      return ai;
    }
  }
  return classifySingleOpinionLocal(text, rating, context);
}

const SEARCH_URL_REGEX = /(\/search\?|googlesearch\.php|bing\.com\/search|google\.com\/search)/i;
const NON_REVIEW_TITLE_REGEX = /\[(購機|問題|情報|新聞|販售|徵求|交易|公告|問卦|爆卦|請益|挑選|閒聊|求救|發問|徵|買賣)\]/;

export const SITE_OPINION_WEIGHT = 1.0;
export const EXTERNAL_OPINION_WEIGHT = 0.2;
export const EXTERNAL_DEDUCTION_CAP = 2;

/**
 * Shared guard ensuring legacy search-page or unfiltered external chatter rows
 * never pollute report deductions, word clouds, pie charts, or summary cards.
 */
export function isCleanExternalOpinion(o) {
  if (!o || o.platform === '站內評論') return false;
  return (
    o.crawlerSchemaVersion === 4 &&
    Boolean(o.isProductReview) &&
    Array.isArray(o.evaluatedAspects) &&
    o.evaluatedAspects.length > 0 &&
    typeof o.url === 'string' &&
    /^https?:\/\//i.test(o.url.trim()) &&
    !SEARCH_URL_REGEX.test(o.url) &&
    !NON_REVIEW_TITLE_REGEX.test(o.sourceTitle || '')
  );
}

/**
 * Aggregate a product's site + PTT/Dcard/Threads opinion records into:
 * - deduction (0..10), blockedSavings, formulaBreakdown
 *   (on-site buyer reviews carry 1.0x weight; external forum posts carry 0.2x weight and <= 2 pts cap)
 * - Word Cloud compact terms
 * - Pie Chart distribution
 * - Full raw data rows
 */
export function buildProductOpinionReport(opinions = []) {
  const cleanedOpinions = (opinions || []).filter(
    (o) => o && (o.platform === '站內評論' || isCleanExternalOpinion(o))
  );
  const counts = {
    positive_strong: 0,
    positive_mild: 0,
    negative_mild: 0,
    negative_severe: 0,
  };

  const kwFreq = new Map();
  const kwPol = new Map();
  const rejectedRecords = [];
  let ghostbannedCount = 0;
  let siteAccepted = 0;
  let externalAccepted = 0;
  let weightedTotal = 0;
  let siteNegContrib = 0;
  let extNegContrib = 0;
  let mildContrib = 0;
  let severeContrib = 0;

  for (const item of cleanedOpinions) {
    if (item.ghostbanned) {
      ghostbannedCount += 1;
      continue;
    }
    if (item.accepted) {
      const isSite = item.platform === '站內評論';
      const w = isSite ? SITE_OPINION_WEIGHT : EXTERNAL_OPINION_WEIGHT;
      weightedTotal += w;
      if (isSite) siteAccepted += 1;
      else externalAccepted += 1;

      if (counts[item.polarity] !== undefined) {
        counts[item.polarity] += 1;
      }
      if (item.polarity === 'negative_mild') {
        const contrib = 0.6 * w;
        mildContrib += contrib;
        if (isSite) siteNegContrib += contrib;
        else extNegContrib += contrib;
      } else if (item.polarity === 'negative_severe') {
        const contrib = 1.4 * w;
        severeContrib += contrib;
        if (isSite) siteNegContrib += contrib;
        else extNegContrib += contrib;
      }

      for (const kw of item.keywords || []) {
        const cleanKw = String(kw).trim().slice(0, 6);
        if (!cleanKw) continue;
        kwFreq.set(cleanKw, (kwFreq.get(cleanKw) || 0) + 1);
        kwPol.set(
          cleanKw,
          item.polarity.startsWith('negative') ? 'negative' : 'positive'
        );
      }
    } else {
      rejectedRecords.push(item);
    }
  }

  const acceptedTotal =
    counts.positive_strong +
    counts.positive_mild +
    counts.negative_mild +
    counts.negative_severe;

  const weightedNeg = mildContrib + severeContrib;
  const newProductShieldActive = acceptedTotal < 3;

  let siteDedRaw = 0;
  let extDedRaw = 0;
  let deduction = 0;
  if (!newProductShieldActive && weightedTotal > 0 && weightedNeg > 0) {
    siteDedRaw = siteNegContrib > 0 ? Math.max(1, Math.round((siteNegContrib / weightedTotal) * 12)) : 0;
    extDedRaw =
      extNegContrib > 0
        ? Math.min(EXTERNAL_DEDUCTION_CAP, Math.round((extNegContrib / weightedTotal) * 12))
        : 0;
    deduction = Math.min(10, siteDedRaw + extDedRaw);
  }

  // Estimate how many points were saved by isolating shill/profanity/logistics noise
  const hypotheticalTotal = weightedTotal + rejectedRecords.length;
  const hypotheticalNeg = weightedNeg + rejectedRecords.length * 0.8;
  const hypotheticalDed =
    acceptedTotal + rejectedRecords.length >= 3 && hypotheticalTotal > 0 && hypotheticalNeg > 0
      ? Math.min(10, Math.round((hypotheticalNeg / hypotheticalTotal) * 12))
      : 0;
  const savedPoints = Math.max(0, hypotheticalDed - deduction);

  const wordCloud = Array.from(kwFreq.entries())
    .map(([text, value]) => ({
      text,
      value,
      polarity: kwPol.get(text) || 'positive',
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 26);

  return {
    acceptedTotal,
    rejectedTotal: rejectedRecords.length,
    ghostbannedCount,
    newProductShieldActive,
    deduction,
    savedPoints,
    counts,
    formulaBreakdown: {
      mildCount: counts.negative_mild,
      mildWeight: 0.6,
      mildContrib: Number(mildContrib.toFixed(2)),
      severeCount: counts.negative_severe,
      severeWeight: 1.4,
      severeContrib: Number(severeContrib.toFixed(2)),
      weightedNeg: Number(weightedNeg.toFixed(2)),
      weightedNegRatePct: weightedTotal > 0 ? Math.round((weightedNeg / weightedTotal) * 100) : 0,
      siteWeight: SITE_OPINION_WEIGHT,
      externalWeight: EXTERNAL_OPINION_WEIGHT,
      externalCap: EXTERNAL_DEDUCTION_CAP,
      siteAccepted,
      externalAccepted,
      weightedTotal: Number(weightedTotal.toFixed(2)),
      siteDeduction: Math.min(10, siteDedRaw),
      externalDeduction: extDedRaw,
    },
    rejectedRecords,
    wordCloud,
    rawRecords: cleanedOpinions.filter((o) => !o.ghostbanned),
  };
}
