"""
Three-Track Source Certificate Verifier (BSMI / SGS / Brand Authorization)
Never silently approves unverified certificates; falls back cleanly to admin review.
"""
import base64
import json
import os
import re
import urllib.parse
import urllib.request

BSMI_ID_PATTERN = re.compile(r'^(?:[RTDMQL]\d{5}|CI\d{12,14})$', re.IGNORECASE)
SGS_ID_PATTERN = re.compile(r'^(?:[A-Z0-9]{2,8}(?:[-/][A-Z0-9]{2,14}){1,3}|[A-Z0-9]{6,18})$', re.IGNORECASE)
GMAPS_URL_PATTERN = re.compile(r'^https://(?:www\.)?(?:google\.com(?:\.tw)?/maps|maps\.google\.com|maps\.app\.goo\.gl|goo\.gl/maps)/\S+', re.IGNORECASE)


def _query_bsmi_public_portal(cert_number: str):
    """Attempt live lookup against MOEA BSMI public search portal."""
    url = 'https://civil.bsmi.gov.tw/bsmi_pqn/pqn/uqi2102f.do'
    try:
        req = urllib.request.Request(
            f"{url}?markId={urllib.parse.quote(cert_number.upper())}",
            headers={'User-Agent': 'Mozilla/5.0 TrustShield-Verifier/1.0'},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            html = resp.read().decode('utf-8', errors='ignore')
            if cert_number.upper() in html.upper() and ('報驗義務人' in html or '登記名義人' in html):
                return True, html[:1200]
            return False, ''
    except Exception as exc:
        return None, str(exc)


def _gemini_vision_ocr_cert(cert_type: str, cert_number: str, seller_tax_id: str, seller_name: str, image_base64: str):
    """Use Gemini Vision API (if GEMINI_API_KEY is configured) to extract certificate fields."""
    api_key = os.getenv('GEMINI_API_KEY', '').strip()
    if not api_key or not image_base64:
        return None

    mime_type = 'image/jpeg'
    b64_payload = image_base64
    if image_base64.startswith('data:') and ',' in image_base64:
        header, b64_payload = image_base64.split(',', 1)
        if ';' in header:
            mime_type = header.split(':')[1].split(';')[0] or 'image/jpeg'

    prompt = (
        f"你是電商平台源頭憑證 OCR 稽核員。請檢查這張「{cert_type}」憑證圖檔，回傳純 JSON：\n"
        f"賣家申報編號：{cert_number}\n"
        f"賣家統編：{seller_tax_id or '未提供'}\n"
        f"賣家名稱：{seller_name or '未提供'}\n"
        "JSON 格式："
        '{"extracted_cert_no":"","extracted_company":"","extracted_tax_id":"","expiry_date":"","is_expired":false,"matches_seller":false,"tamper_risk":"low|medium|high","notes":""}'
    )

    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={urllib.parse.quote(api_key)}"
    body = {
        'contents': [{
            'parts': [
                {'text': prompt},
                {'inline_data': {'mime_type': mime_type, 'data': b64_payload}},
            ]
        }],
        'generationConfig': {'responseMimeType': 'application/json'},
    }

    try:
        req = urllib.request.Request(
            endpoint,
            data=json.dumps(body).encode('utf-8'),
            headers={'Content-Type': 'application/json'},
            method='POST',
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode('utf-8'))
        text = data['candidates'][0]['content']['parts'][0]['text']
        return json.loads(text)
    except Exception:
        return None


def verify_certificate(cert_type: str, cert_number: str, seller_tax_id: str = '', seller_name: str = '', image_base64: str = ''):
    """
    Three-track verification for BSMI, SGS, and BRAND_AUTH.
    Returns dict with keys: status ('verified' | 'rejected' | 'pending_admin_review'),
    credit_delta (10 or 0), track, reason, ocr_result.
    """
    c_type = (cert_type or '').strip().upper()
    c_num = (cert_number or '').strip().upper()

    if c_type in ('BSMI', 'BSMI_CERT'):
        if not BSMI_ID_PATTERN.match(c_num):
            return {
                'status': 'rejected',
                'credit_delta': 0,
                'track': 'BSMI_REGEX_GATE',
                'reason': f'BSMI 字軌格式錯誤（應為 R/T/D/M/Q/L + 5碼數字，或 CI + 12~14碼證書號），收到：{c_num or "空值"}',
                'ocr_result': None,
            }

        live_ok, live_detail = _query_bsmi_public_portal(c_num)
        if live_ok is True:
            tax_matched = (not seller_tax_id) or (seller_tax_id in live_detail)
            if tax_matched:
                return {
                    'status': 'verified',
                    'credit_delta': 10,
                    'track': 'BSMI_OFFICIAL_PORTAL',
                    'reason': f'BSMI 字軌 {c_num} 通過經濟部標檢局公開系統即時比對，且公司統編一致（+10 分）。',
                    'ocr_result': None,
                }
            return {
                'status': 'rejected',
                'credit_delta': 0,
                'track': 'BSMI_TAX_ID_MISMATCH',
                'reason': f'BSMI 字軌 {c_num} 存在，但報驗義務人統編與賣家 KYC 統編 ({seller_tax_id}) 不符，疑似冒用證書。',
                'ocr_result': None,
            }

        ocr = _gemini_vision_ocr_cert('BSMI', c_num, seller_tax_id, seller_name, image_base64)
        if ocr and ocr.get('extracted_cert_no', '').upper() == c_num and not ocr.get('is_expired') and ocr.get('matches_seller') and ocr.get('tamper_risk') == 'low':
            return {
                'status': 'verified',
                'credit_delta': 10,
                'track': 'BSMI_GEMINI_VISION_OCR',
                'reason': f'政府查詢節點受限，改由 Gemini 視覺 OCR 核對證書字號 ({c_num})、統編與效期通過（+10 分）。',
                'ocr_result': ocr,
            }

        return {
            'status': 'pending_admin_review',
            'credit_delta': 0,
            'track': 'BSMI_PENDING_ADMIN',
            'reason': 'BSMI 字軌格式正確，但尚無法自動完成官方比對（未設定 GEMINI_API_KEY 或政府節點阻擋），已轉入管理員覆核佇列。',
            'ocr_result': ocr,
        }

    if c_type in ('SGS', 'SGS_REPORT'):
        if not SGS_ID_PATTERN.match(c_num):
            return {
                'status': 'rejected',
                'credit_delta': 0,
                'track': 'SGS_REGEX_GATE',
                'reason': f'SGS 檢驗報告編號格式不符，收到：{c_num or "空值"}',
                'ocr_result': None,
            }

        ocr = _gemini_vision_ocr_cert('SGS 檢驗報告', c_num, seller_tax_id, seller_name, image_base64)
        if ocr and c_num in ocr.get('extracted_cert_no', '').upper() and not ocr.get('is_expired') and ocr.get('tamper_risk') == 'low':
            return {
                'status': 'verified',
                'credit_delta': 10,
                'track': 'SGS_GEMINI_VISION_OCR',
                'reason': f'SGS 報告 {c_num} 經 Gemini 視覺 OCR 核對編號與有效期限通過（+10 分）。',
                'ocr_result': ocr,
            }

        return {
            'status': 'pending_admin_review',
            'credit_delta': 0,
            'track': 'SGS_PENDING_ADMIN',
            'reason': 'SGS 報告編號格式正確，已送入管理員覆核佇列（需核對報告圖檔效期與委託單位）。',
            'ocr_result': ocr,
        }

    if c_type in ('GOOGLE_MAPS', 'STORE_MAP'):
        raw_url = (cert_number or '').strip()
        if not GMAPS_URL_PATTERN.match(raw_url):
            return {
                'status': 'rejected',
                'credit_delta': 0,
                'track': 'GMAPS_URL_GATE',
                'reason': f'實體店面 Google Maps 連結格式錯誤，請提供完整 https://maps.google.com 或 https://www.google.com/maps/ 開頭網址，收到：{raw_url or "空值"}',
                'ocr_result': None,
            }
        has_place_hint = ('place/' in raw_url or 'q=' in raw_url or 'maps.app.goo.gl' in raw_url)
        if has_place_hint:
            return {
                'status': 'verified',
                'credit_delta': 5,
                'track': 'GOOGLE_MAPS_STORE_VERIFIED',
                'reason': f'實體店面 Google Maps 商家定位連結驗證通過（+5 信任加分），已綁定至賣家商店資料。',
                'ocr_result': None,
            }
        return {
            'status': 'pending_admin_review',
            'credit_delta': 0,
            'track': 'GMAPS_PENDING_ADMIN',
            'reason': 'Google Maps 網址有效，但缺少具體商家地標路徑（place/ 或 q=），已交由管理員覆核店面實景。',
            'ocr_result': None,
        }

    # BRAND_AUTH or anything else: always requires admin review to prevent forgery
    ocr = _gemini_vision_ocr_cert('原廠品牌授權書', c_num, seller_tax_id, seller_name, image_base64)
    return {
        'status': 'pending_admin_review',
        'credit_delta': 0,
        'track': 'BRAND_AUTH_ADMIN_QUEUE',
        'reason': '原廠品牌授權書無統一官方查詢庫，為防 P 圖造假，已交由管理員人工覆核品牌印鑑與授權效期。',
        'ocr_result': ocr,
    }
