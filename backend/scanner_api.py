"""
TrustShield Mall Unified FastAPI Backend
Integrates:
1. User's existing Product Face ID 6-face OpenCV forensic scanner UI & endpoints
2. Mandatory /api/scan-product listing gate (>= 60 pts & same-product verified)
3. Three-track /api/verify-cert (BSMI / SGS / Brand Authorization)
4. ECPay Sandbox CheckMacValue signing & callback (/api/ecpay/create-order, /api/ecpay/callback)
5. Live PTT/Dcard/Threads opinion crawling (/api/crawl-opinion)
6. Rolling Reserve & T+15 settlement engine (/api/settlement/run)
"""
from datetime import datetime, timedelta, timezone
import inspect
import json
import os
import re
import sys
import time
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, PlainTextResponse
from pydantic import BaseModel

from cert_verifier import verify_certificate
from ecpay_sandbox import build_stage_order_payload, verify_check_mac_value
from forensic_vault import seal_forensic_baseline, verify_forensic_baseline
from scanner_engine import (
    analyze_six_face_images,
    check_capture_view_uniqueness,
    get_cv_status,
    summarize_six_face_result,
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(BASE_DIR)
CRAWLER_DIR = os.path.join(PROJECT_ROOT, 'crawler')
if CRAWLER_DIR not in sys.path:
    sys.path.insert(0, CRAWLER_DIR)

try:
    from opinion_crawler import (
        analyze_opinion_batch,
        crawl_all_sources,
    )
except Exception:
    analyze_opinion_batch = None
    crawl_all_sources = None

SCANNER_HTML_PATH = os.path.join(BASE_DIR, 'scanner_ui', 'index.html')
REPORTS_DIR = os.path.join(BASE_DIR, 'seller_reports')
CRAWL_HISTORY_PATH = os.path.join(BASE_DIR, 'crawl_history.json')
SCAN_HISTORY_PATH = os.path.join(BASE_DIR, 'scan_history.json')
APP_STATE_PATH = os.path.join(BASE_DIR, 'app_state.json')
os.makedirs(REPORTS_DIR, exist_ok=True)

allowed_origins_raw = os.getenv('ALLOWED_ORIGINS', '*').strip()
allowed_origins = ['*'] if allowed_origins_raw == '*' else [o.strip() for o in allowed_origins_raw.split(',') if o.strip()]

app = FastAPI(
    title='TrustShield Mall Scanner & Verification API',
    version='2.1.0',
    description='整合 Product Face ID 6 面 OpenCV 鑑識、三軌憑證查核、綠界沙盒簽章、站外輿情爬取與自動結算服務',
)

cors_kwargs = {
    'allow_origins': allowed_origins,
    'allow_credentials': True,
    'allow_methods': ['*'],
    'allow_headers': ['*'],
}
if 'allow_private_network' in inspect.signature(CORSMiddleware.__init__).parameters:
    cors_kwargs['allow_private_network'] = True

app.add_middleware(CORSMiddleware, **cors_kwargs)


@app.middleware('http')
async def add_private_network_access_header(request: Request, call_next):
    response = await call_next(request)
    response.headers['Access-Control-Allow-Private-Network'] = 'true'
    return response


class ProductScanGateRequest(BaseModel):
    transaction_id: Optional[str] = None
    product_name: Optional[str] = None
    category_code: Optional[str] = 'cell phone'
    declared_model: Optional[str] = None
    face_names: Optional[List[str]] = None
    official_reference_images: Optional[Dict[str, str]] = None
    captured_images: Optional[Dict[str, str]] = None


class CertVerifyRequest(BaseModel):
    cert_type: str
    cert_number: str
    seller_tax_id: Optional[str] = ''
    seller_name: Optional[str] = ''
    image_base64: Optional[str] = ''


class EcpayCreateOrderRequest(BaseModel):
    order_id: str
    total_amount: int
    item_name: str
    return_url: Optional[str] = ''
    client_back_url: Optional[str] = ''


class CrawlOpinionRequest(BaseModel):
    keyword: str
    product_id: Optional[str] = ''
    target_id: Optional[str] = ''
    target_type: Optional[str] = 'product'  # 'product' | 'seller'
    include_offline_fallback: Optional[bool] = False


class SettlementRunRequest(BaseModel):
    orders: List[Dict[str, Any]]
    sellers: List[Dict[str, Any]]
    seller_credit_map: Dict[str, Any]
    returns: Optional[List[Dict[str, Any]]] = []
    simulate_advance_hours: Optional[int] = 0


class SealBaselineRequest(BaseModel):
    tx_id: str
    seller_id: Optional[str] = ''
    product_name: Optional[str] = ''
    product_type: Optional[str] = 'standard'
    category_code: Optional[str] = 'other'
    gps: Optional[str] = ''
    timestamp: Optional[str] = ''
    moire_passed: Optional[bool] = True
    moire_score: Optional[float] = 0.0
    gyro_verified: Optional[bool] = False
    gyro_telemetry: Optional[Dict[str, Any]] = {}
    scan_score: Optional[float] = None
    captured_images: Optional[Dict[str, str]] = {}


class AppStateSyncRequest(BaseModel):
    state: Dict[str, Any]
    updated_at: Optional[str] = ''


def _read_scanner_html():
    if not os.path.isfile(SCANNER_HTML_PATH):
        raise HTTPException(status_code=404, detail='Scanner UI index.html not found')
    with open(SCANNER_HTML_PATH, 'r', encoding='utf-8') as f:
        return f.read()


@app.get('/', response_class=HTMLResponse)
@app.get('/scanner', response_class=HTMLResponse)
def serve_scanner_ui():
    return HTMLResponse(content=_read_scanner_html())


@app.get('/api/health')
def health():
    cv_info = get_cv_status()
    return {
        'status': 'ok',
        'service': 'trustshield-scanner-api',
        'gemini_configured': bool(os.getenv('GEMINI_API_KEY', '').strip()),
        'ecpay_stage_ready': True,
        'crawler_ready': analyze_opinion_batch is not None,
        'gov_cert_verifier_ready': True,
        'gov_databases': ['MOEA_BSMI', 'MOEA_GCIS'],
        'state_sync_ready': True,
        **cv_info,
    }


@app.post('/api/check_face_uniqueness')
def api_check_face_uniqueness(payload: Dict[str, Any]):
    return check_capture_view_uniqueness(payload)


@app.post('/api/analyze_six_face_match')
def api_analyze_six_face_match(payload: Dict[str, Any]):
    return analyze_six_face_images(payload)


def _load_scan_history() -> List[Dict[str, Any]]:
    if not os.path.isfile(SCAN_HISTORY_PATH):
        return []
    try:
        with open(SCAN_HISTORY_PATH, 'r', encoding='utf-8') as f:
            logs = json.load(f)
        return logs if isinstance(logs, list) else []
    except Exception:
        return []


def _append_scan_history(entry: Dict[str, Any]):
    history = _load_scan_history()
    history.insert(0, entry)
    history = history[:100]
    with open(SCAN_HISTORY_PATH, 'w', encoding='utf-8') as f:
        json.dump(history, f, ensure_ascii=False, indent=2)


@app.post('/api/save_scan')
def api_save_scan(payload: Dict[str, Any]):
    report_file = os.path.join(BASE_DIR, 'scan_report.json')
    with open(report_file, 'w', encoding='utf-8') as rf:
        json.dump(payload, rf, ensure_ascii=False, indent=2)

    tx_id = re.sub(r'[^A-Za-z0-9_-]', '_', str(payload.get('transaction_id') or f'TX_{int(time.time())}'))[:100]
    with open(os.path.join(REPORTS_DIR, tx_id + '.json'), 'w', encoding='utf-8') as rf:
        json.dump(payload, rf, ensure_ascii=False)

    summary = summarize_six_face_result(payload)
    pinfo = payload.get('product_info') or {}
    _append_scan_history({
        'transaction_id': tx_id,
        'operation_mode': 'SELLER',
        'model': pinfo.get('declared_model') or pinfo.get('product_name') or '商品',
        'category': pinfo.get('category_code') or 'other',
        'scan_score': summary['overall_completeness_score'],
        'passed': summary['passed_threshold'],
        'same_product_verified': summary['same_product_verified'],
        'dynamic_ten_percent_delta': summary['dynamic_ten_percent_delta'],
        'summary': summary['summary'],
        'saved_at': datetime.now(timezone.utc).isoformat(),
    })
    return {
        'status': 'ok',
        'saved_file': 'scan_report.json',
        'transaction_id': tx_id,
        'scan_score': summary['overall_completeness_score'],
        'passed': summary['passed_threshold'],
        'same_product_verified': summary['same_product_verified'],
        'dynamic_ten_percent_delta': summary['dynamic_ten_percent_delta'],
        'summary': summary['summary'],
    }


@app.post('/api/verify_buyer_scan')
def api_verify_buyer_scan(payload: Dict[str, Any]):
    buyer_file = os.path.join(BASE_DIR, 'buyer_verification_report.json')
    with open(buyer_file, 'w', encoding='utf-8') as rf:
        json.dump(payload, rf, ensure_ascii=False, indent=2)

    tx_id = re.sub(r'[^A-Za-z0-9_-]', '_', str(payload.get('transaction_id') or f'BUY_{int(time.time())}'))[:100]
    summary = summarize_six_face_result(payload)
    pinfo = payload.get('product_info') or {}
    _append_scan_history({
        'transaction_id': tx_id,
        'operation_mode': 'BUYER',
        'model': pinfo.get('declared_model') or pinfo.get('product_name') or '開箱驗貨',
        'category': pinfo.get('category_code') or 'other',
        'scan_score': summary['overall_completeness_score'],
        'passed': summary['passed_threshold'],
        'same_product_verified': summary['same_product_verified'],
        'dynamic_ten_percent_delta': summary['dynamic_ten_percent_delta'],
        'summary': summary['summary'],
        'saved_at': datetime.now(timezone.utc).isoformat(),
    })
    return {
        'status': 'ok',
        'saved_file': 'buyer_verification_report.json',
        'transaction_id': tx_id,
        'scan_score': summary['overall_completeness_score'],
        'passed': summary['passed_threshold'],
        'same_product_verified': summary['same_product_verified'],
    }


@app.get('/api/scan-history')
def api_scan_history():
    return {'status': 'ok', 'logs': _load_scan_history()}


@app.get('/api/get_seller_baseline')
def api_get_seller_baseline():
    report_file = os.path.join(BASE_DIR, 'scan_report.json')
    if os.path.exists(report_file):
        try:
            with open(report_file, 'r', encoding='utf-8') as rf:
                data = json.load(rf)
                data['is_fallback_demo'] = False
                return data
        except Exception:
            pass
    return {'is_fallback_demo': True}


@app.get('/api/list_seller_reports')
def api_list_seller_reports():
    items = []
    for fn in sorted(os.listdir(REPORTS_DIR), reverse=True)[:20]:
        if not fn.endswith('.json'):
            continue
        try:
            with open(os.path.join(REPORTS_DIR, fn), 'r', encoding='utf-8') as rf:
                rep = json.load(rf)
            pinfo = rep.get('product_info') or {}
            items.append({
                'transaction_id': rep.get('transaction_id') or os.path.splitext(fn)[0],
                'model': pinfo.get('declared_model') or '商品',
                'saved_at': rep.get('completed_timestamp', '')[:16].replace('T', ' '),
                'ready': True,
            })
        except Exception:
            continue
    return {'status': 'ok', 'reports': items}


@app.get('/api/get_seller_report')
def api_get_seller_report(transaction_id: str = Query('')):
    tx_id = re.sub(r'[^A-Za-z0-9_-]', '_', transaction_id)[:100]
    p = os.path.join(REPORTS_DIR, tx_id + '.json')
    if os.path.isfile(p):
        with open(p, 'r', encoding='utf-8') as rf:
            return {'status': 'ok', 'report': json.load(rf)}
    raise HTTPException(status_code=404, detail='找不到該筆報告')


@app.post('/api/scan-product')
def api_scan_product(req: ProductScanGateRequest):
    """
    TrustShield Mall product listing scan gate.
    Never fabricates fake scores when no real scan was executed.
    """
    if req.transaction_id:
        tx_id = re.sub(r'[^A-Za-z0-9_-]', '_', req.transaction_id)[:100]
        p = os.path.join(REPORTS_DIR, tx_id + '.json')
        if not os.path.isfile(p):
            return {
                'status': 'scan_required',
                'scan_score': None,
                'passed': False,
                'dynamic_ten_percent_delta': 0,
                'reasons': ['找不到對應的 Product Face ID 掃描紀錄，請先完成實拍掃描。'],
            }
        with open(p, 'r', encoding='utf-8') as rf:
            report = json.load(rf)
        summary = summarize_six_face_result(report)
        return {
            'status': 'ok' if summary['passed_threshold'] else 'rejected',
            'scan_score': summary['overall_completeness_score'],
            'passed': summary['passed_threshold'],
            'same_product_verified': summary['same_product_verified'],
            'dynamic_ten_percent_delta': summary['dynamic_ten_percent_delta'],
            'transaction_id': tx_id,
            'reasons': [summary['summary']],
            'face_scores': summary['face_scores'],
        }

    if req.captured_images and req.official_reference_images:
        raw_result = analyze_six_face_images({
            'operation_mode': 'SELLER',
            'category_code': req.category_code or 'cell phone',
            'declared_model': req.declared_model or req.product_name or '商品',
            'face_names': req.face_names,
            'official_reference_images': req.official_reference_images,
            'captured_images': req.captured_images,
        })
        summary = summarize_six_face_result(raw_result)
        return {
            'status': 'ok' if summary['passed_threshold'] else 'rejected',
            'scan_score': summary['overall_completeness_score'],
            'passed': summary['passed_threshold'],
            'same_product_verified': summary['same_product_verified'],
            'dynamic_ten_percent_delta': summary['dynamic_ten_percent_delta'],
            'reasons': [summary['summary']],
            'face_scores': summary['face_scores'],
        }

    return {
        'status': 'scan_required',
        'scan_score': None,
        'passed': False,
        'dynamic_ten_percent_delta': 0,
        'reasons': ['尚未執行 Product Face ID 多面實拍掃描，系統依規則不予自動評分。'],
    }


@app.post('/api/verify-cert')
def api_verify_cert(req: CertVerifyRequest):
    return verify_certificate(
        cert_type=req.cert_type,
        cert_number=req.cert_number,
        seller_tax_id=req.seller_tax_id or '',
        seller_name=req.seller_name or '',
        image_base64=req.image_base64 or '',
    )


@app.get('/api/gov/verify-preview')
def api_gov_verify_preview(
    cert_type: str = Query('BSMI'),
    cert_number: str = Query(''),
    seller_tax_id: str = Query(''),
):
    return verify_certificate(
        cert_type=cert_type,
        cert_number=cert_number,
        seller_tax_id=seller_tax_id,
    )


@app.post('/api/ecpay/create-order')
def api_ecpay_create_order(req: EcpayCreateOrderRequest):
    """Generate signed ECPay Stage AioCheckOut V5 form payload."""
    return {
        'status': 'ok',
        **build_stage_order_payload(
            order_id=req.order_id,
            total_amount=req.total_amount,
            item_name=req.item_name,
            return_url=req.return_url or '',
            client_back_url=req.client_back_url or '',
        ),
    }


@app.post('/api/ecpay/callback', response_class=PlainTextResponse)
async def api_ecpay_callback(request: Request):
    """Verify ECPay CheckMacValue on payment callback."""
    content_type = request.headers.get('content-type', '')
    if 'application/json' in content_type:
        params = await request.json()
    else:
        form_data = await request.form()
        params = dict(form_data)

    if verify_check_mac_value(params):
        return PlainTextResponse('1|OK')
    return PlainTextResponse('0|CheckMacValueError', status_code=400)


def _append_crawl_history(entry: Dict[str, Any]):
    history = []
    if os.path.isfile(CRAWL_HISTORY_PATH):
        try:
            with open(CRAWL_HISTORY_PATH, 'r', encoding='utf-8') as f:
                history = json.load(f)
            if not isinstance(history, list):
                history = []
        except Exception:
            history = []
    history.insert(0, entry)
    history = history[:50]
    with open(CRAWL_HISTORY_PATH, 'w', encoding='utf-8') as f:
        json.dump(history, f, ensure_ascii=False, indent=2)


@app.get('/api/crawl-logs')
def api_crawl_logs():
    if not os.path.isfile(CRAWL_HISTORY_PATH):
        return {'status': 'ok', 'logs': []}
    try:
        with open(CRAWL_HISTORY_PATH, 'r', encoding='utf-8') as f:
            logs = json.load(f)
        return {'status': 'ok', 'logs': logs if isinstance(logs, list) else []}
    except Exception:
        return {'status': 'ok', 'logs': []}


@app.get('/api/state')
def api_get_state():
    """Return shared cross-browser mall state stored by FastAPI backend."""
    if not os.path.isfile(APP_STATE_PATH):
        return {'status': 'ok', 'exists': False, 'state': None, 'updated_at': ''}
    try:
        with open(APP_STATE_PATH, 'r', encoding='utf-8') as f:
            payload = json.load(f)
        st = payload.get('state') if isinstance(payload, dict) else None
        if isinstance(st, dict) and isinstance(st.get('users'), list) and isinstance(st.get('sellers'), list):
            return {
                'status': 'ok',
                'exists': True,
                'state': st,
                'updated_at': str(payload.get('updated_at') or ''),
            }
    except Exception:
        pass
    return {'status': 'ok', 'exists': False, 'state': None, 'updated_at': ''}


@app.put('/api/state')
def api_put_state(req: AppStateSyncRequest):
    """Atomically persist shared mall state so newly registered sellers/products appear across all browsers."""
    now_iso = (req.updated_at or '').strip() or datetime.now(timezone.utc).isoformat()
    tmp_path = APP_STATE_PATH + '.tmp'
    with open(tmp_path, 'w', encoding='utf-8') as f:
        json.dump({'state': req.state, 'updated_at': now_iso}, f, ensure_ascii=False)
    os.replace(tmp_path, APP_STATE_PATH)
    return {'status': 'ok', 'updated_at': now_iso}


@app.post('/api/crawl-opinion')
def api_crawl_opinion(req: CrawlOpinionRequest):
    """Run live PTT/Dcard/Threads/Mobile01/TW-News crawl + Gemini/local semantic filtering."""
    if analyze_opinion_batch is None or crawl_all_sources is None:
        raise HTTPException(status_code=500, detail='opinion_crawler module not available')

    kw = (req.keyword or '').strip()
    if not kw:
        raise HTTPException(status_code=400, detail='keyword 不可為空')

    crawled = crawl_all_sources(kw, limit_per_source=5)
    raw_items = crawled['raw_items']
    source_stats = crawled['source_stats']
    filtered_irrelevant_count = crawled.get('filtered_irrelevant_count', 0)
    report = analyze_opinion_batch(raw_items)
    crawled_at = datetime.now(timezone.utc).isoformat()
    target_id = req.target_id or req.product_id or ''

    _append_crawl_history({
        'crawled_at': crawled_at,
        'keyword': kw,
        'target_type': req.target_type or 'product',
        'target_id': target_id,
        'crawled_count': len(raw_items),
        'filtered_irrelevant_count': filtered_irrelevant_count,
        'accepted_count': report['accepted_count'],
        'rejected_count': report['rejected_count'],
        'deduction': report['deduction'],
        'source_stats': source_stats,
    })

    return {
        'status': 'ok',
        'keyword': kw,
        'target_type': req.target_type or 'product',
        'target_id': target_id,
        'product_id': req.product_id,
        'crawled_at': crawled_at,
        'crawled_count': len(raw_items),
        'filtered_irrelevant_count': filtered_irrelevant_count,
        'source_stats': source_stats,
        **report,
    }


@app.post('/api/forensic/seal-baseline')
def api_seal_forensic_baseline(req: SealBaselineRequest):
    return seal_forensic_baseline(req.tx_id, req.model_dump())


@app.get('/api/forensic/verify/{tx_id}')
def api_verify_forensic_baseline(tx_id: str):
    return verify_forensic_baseline(tx_id)


@app.post('/api/settlement/run')
def api_settlement_run(req: SettlementRunRequest):
    """
    Evaluate Rolling Reserve fast-payout (24h post-delivery for GOLD 90% / GREEN 80%
    subject to 90-day 3x daily cap & fastPayoutRevoked flag) and T+15 escrow release.
    """
    now = datetime.now(timezone.utc) + timedelta(hours=int(req.simulate_advance_hours or 0))
    sellers_by_id = {s.get('id'): s for s in req.sellers}
    returns_by_order = {}
    refunded_orders = set()
    for r in req.returns or []:
        st = r.get('status')
        oid = r.get('orderId')
        if st not in ('closed_approved', 'closed_buyer_fault', 'closed_rejected', 'closed_withdrawn'):
            returns_by_order[oid] = True
        elif st in ('closed_approved', 'closed_buyer_fault'):
            refunded_orders.add(oid)

    fast_used_by_seller = {
        s.get('id'): float(s.get('fastPayoutUsedToday') or 0) for s in req.sellers
    }
    updated_orders = []
    wallet_notifications = []

    for order in req.orders:
        oid = order.get('id')
        sid = order.get('sellerId')
        total_amount = float(order.get('totalAmount') or 0)
        seller = sellers_by_id.get(sid, {})
        credit = req.seller_credit_map.get(sid, {})
        light_key = (credit.get('light') or {}).get('key', 'BLUE')
        revoked = bool(seller.get('fastPayoutRevoked'))

        if (
            order.get('payoutStatus') == 'refunded_to_buyer'
            or order.get('shippingStatus') in ('cancelled', 'returned_refunded')
            or oid in refunded_orders
        ):
            updated_orders.append({
                **order,
                'payoutStatus': 'refunded_to_buyer',
                'settledAmount': 0,
                'heldEscrowAmount': 0,
                'settlementNote': order.get('settlementNote') or '訂單已取消或退貨退款結案',
            })
            continue

        has_open_return = bool(returns_by_order.get(oid))
        unbox = order.get('buyerUnboxingResult') or {}
        unbox_failed = unbox.get('scanScore') is not None and (
            not unbox.get('scanPassed') or float(unbox.get('scanScore', 0)) < 60
        )

        if has_open_return or unbox_failed or light_key == 'RED':
            updated_orders.append({
                **order,
                'payoutStatus': 'frozen_dispute',
                'settledAmount': 0,
                'heldEscrowAmount': round(total_amount),
                'settlementNote': '爭議/紅燈/開箱異常凍結圈存',
            })
            continue

        shipping_status = order.get('shippingStatus')
        if shipping_status == 'pending_shipment':
            updated_orders.append({
                **order,
                'payoutStatus': 'pending_delivery',
                'settledAmount': 0,
                'heldEscrowAmount': round(total_amount),
                'settlementNote': '待出貨',
            })
            continue

        ref_ts_str = order.get('deliveredAt') or order.get('shippedAt') or order.get('createdAt')
        try:
            ref_dt = datetime.fromisoformat(str(ref_ts_str).replace('Z', '+00:00'))
        except Exception:
            ref_dt = now
        elapsed_hours = max(0.0, (now - ref_dt).total_seconds() / 3600.0)

        if shipping_status == 'completed' or elapsed_hours >= 15 * 24:
            updated_orders.append({
                **order,
                'payoutStatus': 'settled_full',
                'settledAmount': round(total_amount),
                'heldEscrowAmount': 0,
                'settlementNote': '買家確認收貨／T+15 鑑賞期滿全額結算',
            })
            continue

        if elapsed_hours >= 24 and light_key in ('GOLD', 'GREEN') and not revoked:
            rate = 0.9 if light_key == 'GOLD' else 0.8
            daily_avg = float(seller.get('dailyAvgRevenue90d') or 0)
            daily_cap = daily_avg * 3 if daily_avg > 0 else 50000.0
            remaining_cap = max(0.0, daily_cap - fast_used_by_seller.get(sid, 0.0))
            desired_fast = round(total_amount * rate)
            actual_fast = min(desired_fast, remaining_cap)

            if actual_fast <= 0:
                updated_orders.append({
                    **order,
                    'payoutStatus': 'held_escrow',
                    'settledAmount': 0,
                    'heldEscrowAmount': round(total_amount),
                    'settlementNote': '已達日極速撥款上限（90天日均3倍），超額部分強制轉回 T+15 結算',
                })
                continue

            fast_used_by_seller[sid] = fast_used_by_seller.get(sid, 0.0) + actual_fast
            held = max(0.0, total_amount - actual_fast)
            prev_status = order.get('payoutStatus')
            next_status = 'fast_paid_90' if light_key == 'GOLD' else 'fast_paid_80'

            if prev_status not in ('fast_paid_90', 'fast_paid_80', 'settled_full'):
                tier_msg = '金盾特權生效，90% 貨款已極速入帳' if light_key == 'GOLD' else '綠燈特權生效，貨款已極速入帳'
                wallet_notifications.append({
                    'sellerId': sid,
                    'orderId': oid,
                    'title': tier_msg,
                    'message': f"訂單 {oid} 已達送達 24 小時無退貨條件，極速解鎖入帳 NT$ {round(actual_fast):,}（餘額 NT$ {round(held):,} 續留 T+15 結算）。",
                })

            updated_orders.append({
                **order,
                'payoutStatus': next_status,
                'settledAmount': round(actual_fast),
                'heldEscrowAmount': round(held),
                'settlementNote': f'送達滿24h極速撥款 {int(rate*100)}%（剩餘轉 T+15）',
            })
            continue

        updated_orders.append({
            **order,
            'payoutStatus': 'held_escrow',
            'settledAmount': 0,
            'heldEscrowAmount': round(total_amount),
            'settlementNote': (
                '申訴失敗已撤銷極速撥款特權・強制 T+15 結算'
                if revoked
                else ('T+15 鑑賞期圈存中' if light_key in ('BLUE', 'YELLOW') else '尚未滿送達 24 小時')
            ),
        })

    return {
        'status': 'ok',
        'evaluated_at': now.isoformat(),
        'orders': updated_orders,
        'fast_used_by_seller': fast_used_by_seller,
        'notifications': wallet_notifications,
    }
