"""
Multi-Track Source Certificate & Business Registry Verifier:
  1. MOEA BSMI Public Certificate Portal (https://civil.bsmi.gov.tw/bsmi_pqn/pqn/uqi2102f.do)
  2. MOEA GCIS Company & Commercial Registry Open Data API (https://data.gcis.nat.gov.tw/od/data/api/...)
  3. SGS Report Gate (+ Gemini Vision OCR & GCIS seller-tax cross-check)
  4. Physical Store Google Maps URL Verifier (+5)
  5. Brand Authorization Admin Review Queue (+ GCIS seller-tax attachment)

Never silently fabricates approvals when government databases are unreachable; falls back cleanly to admin review.
"""
from datetime import datetime, timezone
import json
import os
import re
import ssl
import urllib.parse
import urllib.request

try:
    from bs4 import BeautifulSoup
except ImportError:
    BeautifulSoup = None

try:
    import requests
    from requests.adapters import HTTPAdapter
    from urllib3.util.retry import Retry
except ImportError:
    requests = None
    HTTPAdapter = object
    Retry = None

BSMI_ID_PATTERN = re.compile(r'^(?:[RTDMQL]\d{5}|CI\d{12,14})$', re.IGNORECASE)
SGS_ID_PATTERN = re.compile(r'^(?:[A-Z0-9]{2,8}(?:[-/][A-Z0-9]{2,14}){1,3}|[A-Z0-9]{6,18})$', re.IGNORECASE)
GMAPS_URL_PATTERN = re.compile(
    r'^https://(?:www\.)?(?:google\.com(?:\.tw)?/maps|maps\.google\.com|maps\.app\.goo\.gl|goo\.gl/maps)/\S+',
    re.IGNORECASE,
)

BSMI_QUERY_URL = 'https://civil.bsmi.gov.tw/bsmi_pqn/pqn/uqi2102f.do'
GCIS_COMPANY_API = 'https://data.gcis.nat.gov.tw/od/data/api/5F64D864-61CB-4D0D-8AD9-492047CC1EA6'
GCIS_BUSINESS_API = 'https://data.gcis.nat.gov.tw/od/data/api/426D5542-5F05-43EB-83F9-F1300F14E1F1'
GCIS_PORTAL_URL = 'https://findbiz.nat.gov.tw/fts/query/QueryBar/queryInit.do'

_INACTIVE_WORDS = ('解散', '撤銷', '廢止', '歇業', '停業', '清算', '破產', '註銷', '到期失效')


def _create_tw_gov_ssl_context() -> ssl.SSLContext:
    """
    Create TLS context keeping full CA & hostname verification while relaxing OpenSSL 3's
    VERIFY_X509_STRICT so Taiwan government GTLSCA certificates validate cleanly.
    """
    ctx = ssl.create_default_context()
    ctx.check_hostname = True
    ctx.verify_mode = ssl.CERT_REQUIRED
    if hasattr(ssl, 'VERIFY_X509_STRICT'):
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
    return ctx


if requests is not None:
    class TwGovAdapter(HTTPAdapter):
        def init_poolmanager(self, *args, **kwargs):
            kwargs['ssl_context'] = _create_tw_gov_ssl_context()
            return super().init_poolmanager(*args, **kwargs)


def _build_tw_gov_session():
    if requests is None:
        return None
    sess = requests.Session()
    retries = Retry(total=2, connect=2, read=1, backoff_factor=0.5) if Retry else 2
    sess.mount('https://', TwGovAdapter(max_retries=retries))
    sess.headers.update({
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) TrustShield-GovVerifier/2.0',
    })
    return sess


def is_valid_taiwan_tax_id(tax_id: str) -> bool:
    """Verify 8-digit Taiwan Uniform Invoice Number (統一編號) using MOF checksum rules."""
    t = (tax_id or '').strip()
    if not re.match(r'^\d{8}$', t):
        return False
    weights = (1, 2, 1, 2, 1, 2, 4, 1)
    total = 0
    for digit_ch, w in zip(t, weights):
        prod = int(digit_ch) * w
        total += (prod // 10) + (prod % 10)
    if total % 5 == 0:
        return True
    if t[6] == '7' and (total + 1) % 5 == 0:
        return True
    return False


def _http_post_form_tw_gov(url: str, form_data: dict, timeout: int = 12) -> str:
    sess = _build_tw_gov_session()
    if sess is not None:
        resp = sess.post(url, data=form_data, timeout=timeout)
        resp.raise_for_status()
        return resp.text
    encoded = urllib.parse.urlencode(form_data).encode('utf-8')
    req = urllib.request.Request(
        url,
        data=encoded,
        headers={'User-Agent': 'Mozilla/5.0 TrustShield-GovVerifier/2.0'},
        method='POST',
    )
    with urllib.request.urlopen(req, timeout=timeout, context=_create_tw_gov_ssl_context()) as resp:
        return resp.read().decode('utf-8', errors='ignore')


def _http_get_json_tw_gov(url: str, timeout: int = 10):
    sess = _build_tw_gov_session()
    if sess is not None:
        resp = sess.get(url, timeout=timeout)
        resp.raise_for_status()
        txt = (resp.text or '').strip()
        return json.loads(txt) if txt else []
    req = urllib.request.Request(
        url,
        headers={'User-Agent': 'Mozilla/5.0 TrustShield-GovVerifier/2.0'},
    )
    with urllib.request.urlopen(req, timeout=timeout, context=_create_tw_gov_ssl_context()) as resp:
        txt = resp.read().decode('utf-8', errors='ignore').strip()
        return json.loads(txt) if txt else []


def _parse_bsmi_list_container(html_text: str) -> list[dict]:
    """Parse BSMI uqi2102f.do `#listContainer` rows into structured certificate dictionaries."""
    if BeautifulSoup is None or not html_text:
        return []
    soup = BeautifulSoup(html_text, 'html.parser')
    lc = soup.select_one('#listContainer')
    if not lc:
        return []
    rows_out = []
    for row in lc.select('.listRows > .row'):
        classes = row.get('class') or []
        if 'listTitle' in classes:
            continue
        cols = [div.get_text(' ', strip=True) for div in row.find_all('div', recursive=False)]
        if len(cols) < 7:
            continue
        cert_no = cols[0].strip()
        if not cert_no or cert_no == '證書號碼':
            continue
        rows_out.append({
            'certificate_no': cert_no,
            'applicant': cols[1].strip(),
            'product_name': cols[2].strip(),
            'main_model': cols[3].strip(),
            'apply_mode': cols[4].strip(),
            'cert_status': cols[5].strip(),
            'expiry_date': cols[6].strip(),
            'revoked_date': cols[7].strip() if len(cols) > 7 else '',
        })
    return rows_out


def query_moea_gcis_tax_id(tax_id: str) -> dict:
    """
    Query Taiwan MOEA GCIS Open Data API for an 8-digit Company or Commercial Business tax ID.
    Returns {reachable, found, active, gov_record, error}.
    """
    t = (tax_id or '').strip()
    now_iso = datetime.now(timezone.utc).isoformat()
    if not re.match(r'^\d{8}$', t):
        return {'reachable': True, 'found': False, 'active': False, 'gov_record': None, 'error': '非 8 碼統編格式'}

    try:
        co_filter = urllib.parse.quote(f'Business_Accounting_NO eq {t}')
        co_url = f'{GCIS_COMPANY_API}?%24format=json&%24filter={co_filter}'
        co_rows = _http_get_json_tw_gov(co_url, timeout=10)
        if isinstance(co_rows, list) and len(co_rows) > 0:
            row = co_rows[0]
            status_desc = str(row.get('Company_Status_Desc') or '').strip()
            active = ('核准設立' in status_desc) and not any(w in status_desc for w in _INACTIVE_WORDS)
            return {
                'reachable': True,
                'found': True,
                'active': active,
                'gov_record': {
                    'source': '經濟部商業發展署・商工登記公示資料開放 API（公司登記）',
                    'source_url': GCIS_PORTAL_URL,
                    'tax_id': t,
                    'company_name': str(row.get('Company_Name') or '').strip(),
                    'status': status_desc or '未知',
                    'responsible_name': str(row.get('Responsible_Name') or '').strip(),
                    'address': str(row.get('Company_Location') or '').strip(),
                    'setup_date': str(row.get('Company_Setup_Date') or '').strip(),
                    'capital': row.get('Paid_In_Capital_Amount') or row.get('Capital_Stock_Amount'),
                    'queried_at': now_iso,
                },
                'error': '',
            }

        biz_filter = urllib.parse.quote(f'President_No eq {t}')
        biz_url = f'{GCIS_BUSINESS_API}?%24format=json&%24filter={biz_filter}'
        biz_rows = _http_get_json_tw_gov(biz_url, timeout=10)
        if isinstance(biz_rows, list) and len(biz_rows) > 0:
            row = biz_rows[0]
            status_desc = str(row.get('Business_Current_Status_Desc') or '').strip()
            active = ('核准設立' in status_desc) and not any(w in status_desc for w in _INACTIVE_WORDS)
            return {
                'reachable': True,
                'found': True,
                'active': active,
                'gov_record': {
                    'source': '經濟部商業發展署・商工登記公示資料開放 API（商業登記）',
                    'source_url': GCIS_PORTAL_URL,
                    'tax_id': t,
                    'company_name': str(row.get('Business_Name') or '').strip(),
                    'status': status_desc or '未知',
                    'responsible_name': str(row.get('Responsible_Name') or '').strip(),
                    'address': str(row.get('Business_Address') or '').strip(),
                    'setup_date': str(row.get('Business_Setup_Approve_Date') or '').strip(),
                    'capital': row.get('Business_Register_Funds'),
                    'queried_at': now_iso,
                },
                'error': '',
            }

        return {
            'reachable': True,
            'found': False,
            'active': False,
            'gov_record': {
                'source': '經濟部商業發展署・商工登記公示資料開放 API',
                'source_url': GCIS_PORTAL_URL,
                'tax_id': t,
                'status': '查無登記資料',
                'queried_at': now_iso,
            },
            'error': '',
        }
    except Exception as exc:
        return {'reachable': False, 'found': False, 'active': False, 'gov_record': None, 'error': str(exc)}


def query_bsmi_official_db(cert_number: str) -> dict:
    """
    Live POST lookup against MOEA BSMI public verification portal (uqi2102f.do).
    Checks active certificates (`q_certificateStatus='7'` 認可) first, then all statuses (`'A'`)
    to distinguish expired/revoked certificates from non-existent numbers.
    """
    c_num = (cert_number or '').strip().upper()
    now_iso = datetime.now(timezone.utc).isoformat()
    base_form = {
        'state': 'queryAll',
        'queryAllFlag': 'true',
        'progID': 'UQI2102F',
        'q_certType': '1',
        'currentPageSize': '5',
        'currentPage': '1',
        'querySubmit': '確　　定',
    }
    if c_num.startswith('CI'):
        base_form['q_certificateNo'] = c_num
    elif len(c_num) >= 6 and c_num[0] in 'RTDMQL' and c_num[1:].isdigit():
        base_form['q_regNo'] = c_num[1:]
    else:
        return {'reachable': True, 'found': False, 'active': False, 'records': [], 'error': '格式不符'}

    try:
        html_active = _http_post_form_tw_gov(BSMI_QUERY_URL, {**base_form, 'q_certificateStatus': '7'}, timeout=12)
        if '經濟部標準檢驗局' not in html_active and 'UQI2102F' not in html_active:
            return {'reachable': False, 'found': False, 'active': False, 'records': [], 'error': '標檢局系統回應非預期頁面'}

        active_rows = _parse_bsmi_list_container(html_active)
        if active_rows:
            top = active_rows[0]
            return {
                'reachable': True,
                'found': True,
                'active': True,
                'records': active_rows[:5],
                'gov_record': {
                    'source': '經濟部標準檢驗局・商品檢驗業務申辦服務系統（公開資料庫）',
                    'source_url': BSMI_QUERY_URL,
                    'queried_input': c_num,
                    'certificate_no': top['certificate_no'],
                    'applicant': top['applicant'],
                    'product_name': top['product_name'],
                    'main_model': top['main_model'],
                    'cert_status': top['cert_status'],
                    'expiry_date': top['expiry_date'],
                    'matched_count': len(active_rows),
                    'queried_at': now_iso,
                },
                'error': '',
            }

        # Fallback query across all statuses ('A') to check if expired/revoked
        html_all = _http_post_form_tw_gov(BSMI_QUERY_URL, {**base_form, 'q_certificateStatus': 'A'}, timeout=12)
        all_rows = _parse_bsmi_list_container(html_all)
        if all_rows:
            top = all_rows[0]
            return {
                'reachable': True,
                'found': True,
                'active': False,
                'records': all_rows[:5],
                'gov_record': {
                    'source': '經濟部標準檢驗局・商品檢驗業務申辦服務系統（公開資料庫）',
                    'source_url': BSMI_QUERY_URL,
                    'queried_input': c_num,
                    'certificate_no': top['certificate_no'],
                    'applicant': top['applicant'],
                    'product_name': top['product_name'],
                    'main_model': top['main_model'],
                    'cert_status': top['cert_status'],
                    'expiry_date': top['expiry_date'],
                    'matched_count': len(all_rows),
                    'queried_at': now_iso,
                },
                'error': '',
            }

        return {
            'reachable': True,
            'found': False,
            'active': False,
            'records': [],
            'gov_record': {
                'source': '經濟部標準檢驗局・商品檢驗業務申辦服務系統（公開資料庫）',
                'source_url': BSMI_QUERY_URL,
                'queried_input': c_num,
                'cert_status': '查無此證書或指定代碼',
                'queried_at': now_iso,
            },
            'error': '',
        }
    except Exception as exc:
        return {'reachable': False, 'found': False, 'active': False, 'records': [], 'gov_record': None, 'error': str(exc)}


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
    Multi-track source verification backed by Taiwan Government Open Databases (BSMI + MOEA GCIS).
    Returns dict with: status, credit_delta, track, reason, ocr_result, gov_record, gov_source.
    """
    c_type = (cert_type or '').strip().upper()
    c_num = (cert_number or '').strip().upper()
    tax_id_clean = (seller_tax_id or '').strip()

    if c_type in ('GCIS_TAX_ID', 'COMPANY_REG'):
        if not is_valid_taiwan_tax_id(c_num):
            return {
                'status': 'rejected',
                'credit_delta': 0,
                'track': 'GCIS_TAX_ID_FORMAT_GATE',
                'reason': f'統一編號格式或財政部邏輯檢查碼錯誤（須為有效 8 碼統編），收到：{c_num or "空值"}',
                'ocr_result': None,
                'gov_record': None,
                'gov_source': '經濟部商業發展署・商工登記公示資料開放 API',
            }

        gcis = query_moea_gcis_tax_id(c_num)
        if gcis['reachable'] and gcis['found'] and gcis['active']:
            rec = gcis['gov_record']
            return {
                'status': 'verified',
                'credit_delta': 10,
                'track': 'MOEA_GCIS_LIVE_VERIFIED',
                'reason': (
                    f"已即時連線經濟部商工登記公開 API 查核通過：統編 {c_num}「{rec['company_name']}」"
                    f"（負責人：{rec['responsible_name'] or '未揭露'}・狀態：{rec['status']}，+10 分）。"
                ),
                'ocr_result': None,
                'gov_record': rec,
                'gov_source': rec['source'],
            }
        if gcis['reachable'] and gcis['found'] and not gcis['active']:
            rec = gcis['gov_record']
            return {
                'status': 'rejected',
                'credit_delta': 0,
                'track': 'MOEA_GCIS_INACTIVE',
                'reason': f"經濟部商工登記查詢結果異常：統編 {c_num}「{rec['company_name']}」目前狀態為「{rec['status']}」，非核准設立營業中。",
                'ocr_result': None,
                'gov_record': rec,
                'gov_source': rec['source'],
            }
        if gcis['reachable'] and not gcis['found']:
            return {
                'status': 'rejected',
                'credit_delta': 0,
                'track': 'MOEA_GCIS_NOT_FOUND',
                'reason': f'經濟部商業發展署商工登記公開資料庫查無統一編號 {c_num} 之公司或商業登記紀錄。',
                'ocr_result': None,
                'gov_record': gcis.get('gov_record'),
                'gov_source': '經濟部商業發展署・商工登記公示資料開放 API',
            }
        return {
            'status': 'pending_admin_review',
            'credit_delta': 0,
            'track': 'MOEA_GCIS_UNREACHABLE_ADMIN_QUEUE',
            'reason': f"政府商工 API 暫時無法連線（{gcis['error']}），已依保守原則轉交管理員覆核。",
            'ocr_result': None,
            'gov_record': None,
            'gov_source': '經濟部商業發展署・商工登記公示資料開放 API',
        }

    if c_type in ('BSMI', 'BSMI_CERT'):
        if not BSMI_ID_PATTERN.match(c_num):
            return {
                'status': 'rejected',
                'credit_delta': 0,
                'track': 'BSMI_REGEX_GATE',
                'reason': f'BSMI 字軌格式錯誤（應為 R/T/D/M/Q/L + 5碼數字，或 CI + 12~14碼證書號），收到：{c_num or "空值"}',
                'ocr_result': None,
                'gov_record': None,
                'gov_source': '經濟部標準檢驗局・商品檢驗業務申辦服務系統',
            }

        bsmi = query_bsmi_official_db(c_num)
        if bsmi['reachable'] and bsmi['found'] and bsmi['active']:
            rec = bsmi['gov_record']
            if tax_id_clean and is_valid_taiwan_tax_id(tax_id_clean):
                gcis_cross = query_moea_gcis_tax_id(tax_id_clean)
                if gcis_cross['reachable'] and gcis_cross['found']:
                    if not gcis_cross['active']:
                        return {
                            'status': 'rejected',
                            'credit_delta': 0,
                            'track': 'GCIS_COMPANY_INACTIVE',
                            'reason': f"BSMI 證書存在，但賣家統編 {tax_id_clean} 經經濟部商工登記查核已「{gcis_cross['gov_record']['status']}」，駁回加分。",
                            'ocr_result': None,
                            'gov_record': {**rec, 'gcis_company': gcis_cross['gov_record']},
                            'gov_source': rec['source'],
                        }
                    rec = {**rec, 'gcis_company': gcis_cross['gov_record']}

            return {
                'status': 'verified',
                'credit_delta': 10,
                'track': 'BSMI_GOV_LIVE_VERIFIED',
                'reason': (
                    f"已即時連線經濟部標檢局公開資料庫查證有效：{c_num} 對應證書 {rec['certificate_no']}"
                    f"・申請人「{rec['applicant']}」・品項「{rec['product_name']}」（狀態：{rec['cert_status']}・期限：{rec['expiry_date']}，+10 分）。"
                ),
                'ocr_result': None,
                'gov_record': rec,
                'gov_source': rec['source'],
            }

        if bsmi['reachable'] and bsmi['found'] and not bsmi['active']:
            rec = bsmi['gov_record']
            return {
                'status': 'rejected',
                'credit_delta': 0,
                'track': 'BSMI_EXPIRED_OR_REVOKED',
                'reason': (
                    f"經濟部標檢局公開資料庫查得證書 {rec['certificate_no']}（{rec['applicant']}・{rec['product_name']}），"
                    f"但目前狀態為「{rec['cert_status']}」（期限：{rec['expiry_date']}），非有效認可證書。"
                ),
                'ocr_result': None,
                'gov_record': rec,
                'gov_source': rec['source'],
            }

        if bsmi['reachable'] and not bsmi['found']:
            return {
                'status': 'rejected',
                'credit_delta': 0,
                'track': 'BSMI_NOT_FOUND_IN_GOV_DB',
                'reason': f'已即時查詢經濟部標準檢驗局公開資料庫，查無 {c_num} 之有效檢驗登錄證書紀錄，請確認證書號碼或重新補件。',
                'ocr_result': None,
                'gov_record': bsmi.get('gov_record'),
                'gov_source': '經濟部標準檢驗局・商品檢驗業務申辦服務系統',
            }

        ocr = _gemini_vision_ocr_cert('BSMI', c_num, tax_id_clean, seller_name, image_base64)
        if ocr and ocr.get('extracted_cert_no', '').upper() == c_num and not ocr.get('is_expired') and ocr.get('matches_seller') and ocr.get('tamper_risk') == 'low':
            return {
                'status': 'verified',
                'credit_delta': 10,
                'track': 'BSMI_GEMINI_VISION_OCR',
                'reason': f'標檢局節點暫時無法連線，改由 Gemini 視覺 OCR 核對證書字號 ({c_num})、統編與效期通過（+10 分）。',
                'ocr_result': ocr,
                'gov_record': None,
                'gov_source': 'Gemini Vision OCR 備援軌',
            }

        return {
            'status': 'pending_admin_review',
            'credit_delta': 0,
            'track': 'BSMI_GOV_UNREACHABLE_ADMIN_QUEUE',
            'reason': f"BSMI 字軌格式正確，但標檢局公開節點暫時無法連線（{bsmi.get('error') or '連線逾時'}），已轉入管理員人工覆核佇列。",
            'ocr_result': ocr,
            'gov_record': None,
            'gov_source': '經濟部標準檢驗局・商品檢驗業務申辦服務系統',
        }

    if c_type in ('SGS', 'SGS_REPORT'):
        if not SGS_ID_PATTERN.match(c_num):
            return {
                'status': 'rejected',
                'credit_delta': 0,
                'track': 'SGS_REGEX_GATE',
                'reason': f'SGS 檢驗報告編號格式不符，收到：{c_num or "空值"}',
                'ocr_result': None,
                'gov_record': None,
                'gov_source': None,
            }

        gcis_meta = None
        if tax_id_clean and is_valid_taiwan_tax_id(tax_id_clean):
            gcis_res = query_moea_gcis_tax_id(tax_id_clean)
            if gcis_res['reachable'] and gcis_res['found']:
                if not gcis_res['active']:
                    return {
                        'status': 'rejected',
                        'credit_delta': 0,
                        'track': 'SGS_GCIS_SELLER_INACTIVE',
                        'reason': f"賣家統編 {tax_id_clean} 經經濟部商工登記查核已「{gcis_res['gov_record']['status']}」，拒絕受理 SGS 憑證。",
                        'ocr_result': None,
                        'gov_record': gcis_res['gov_record'],
                        'gov_source': gcis_res['gov_record']['source'],
                    }
                gcis_meta = gcis_res['gov_record']

        ocr = _gemini_vision_ocr_cert('SGS 檢驗報告', c_num, tax_id_clean, seller_name, image_base64)
        if ocr and c_num in ocr.get('extracted_cert_no', '').upper() and not ocr.get('is_expired') and ocr.get('tamper_risk') == 'low':
            return {
                'status': 'verified',
                'credit_delta': 10,
                'track': 'SGS_GEMINI_VISION_OCR',
                'reason': f'SGS 報告 {c_num} 經 Gemini 視覺 OCR 核對編號與有效期限通過（+10 分）。',
                'ocr_result': ocr,
                'gov_record': gcis_meta,
                'gov_source': gcis_meta['source'] if gcis_meta else 'Gemini Vision OCR',
            }

        return {
            'status': 'pending_admin_review',
            'credit_delta': 0,
            'track': 'SGS_PENDING_ADMIN',
            'reason': 'SGS 檢驗報告為民間第三方機構報告（無政府公開查詢庫），編號格式正確；已交由管理員覆核圖檔效期與委託單位'
                      + (f"（已附帶完成經濟部商工統編查核：{gcis_meta['company_name']}）" if gcis_meta else '。'),
            'ocr_result': ocr,
            'gov_record': gcis_meta,
            'gov_source': gcis_meta['source'] if gcis_meta else '管理員覆核佇列',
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
                'gov_record': None,
                'gov_source': None,
            }
        has_place_hint = ('place/' in raw_url or 'q=' in raw_url or 'maps.app.goo.gl' in raw_url)
        if has_place_hint:
            return {
                'status': 'verified',
                'credit_delta': 5,
                'track': 'GOOGLE_MAPS_STORE_VERIFIED',
                'reason': '實體店面 Google Maps 商家定位連結驗證通過（+5 信任加分），已綁定至賣家商店資料。',
                'ocr_result': None,
                'gov_record': None,
                'gov_source': 'Google Maps Store URL',
            }
        return {
            'status': 'pending_admin_review',
            'credit_delta': 0,
            'track': 'GMAPS_PENDING_ADMIN',
            'reason': 'Google Maps 網址有效，但缺少具體商家地標路徑（place/ 或 q=），已交由管理員覆核店面實景。',
            'ocr_result': None,
            'gov_record': None,
            'gov_source': None,
        }

    gcis_meta = None
    if tax_id_clean and is_valid_taiwan_tax_id(tax_id_clean):
        gcis_res = query_moea_gcis_tax_id(tax_id_clean)
        if gcis_res['reachable'] and gcis_res['found']:
            gcis_meta = gcis_res['gov_record']

    ocr = _gemini_vision_ocr_cert('原廠品牌授權書', c_num, tax_id_clean, seller_name, image_base64)
    return {
        'status': 'pending_admin_review',
        'credit_delta': 0,
        'track': 'BRAND_AUTH_ADMIN_QUEUE',
        'reason': '原廠品牌授權書無統一官方查詢庫，為防 P 圖造假，已交由管理員人工覆核品牌印鑑與授權效期'
                  + (f"（已附帶經濟部商工資料：{gcis_meta['company_name']}・{gcis_meta['status']}）" if gcis_meta else '。'),
        'ocr_result': ocr,
        'gov_record': gcis_meta,
        'gov_source': gcis_meta['source'] if gcis_meta else '管理員覆核佇列',
    }
