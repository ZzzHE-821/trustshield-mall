"""
ECPay (綠界科技) Stage / Sandbox SHA-256 CheckMacValue Signing & Verification
Follows official ECPay AioCheckOut V5 specification.
"""
from datetime import datetime
import hashlib
import hmac
import os
import re
import urllib.parse

ECPAY_STAGE_URL = os.getenv(
    'ECPAY_STAGE_URL',
    'https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5',
)
DEFAULT_MERCHANT_ID = os.getenv('ECPAY_MERCHANT_ID', '3002607')
DEFAULT_HASH_KEY = os.getenv('ECPAY_HASH_KEY', 'pwFHCqoQZGmho4w6')
DEFAULT_HASH_IV = os.getenv('ECPAY_HASH_IV', 'EkRm7iFT261dpevs')


def ecpay_url_encode(raw: str) -> str:
    """Apply ECPay .NET-compatible URL encoding and character replacements."""
    encoded = urllib.parse.quote_plus(str(raw)).lower()
    replacements = {
        '%2d': '-',
        '%5f': '_',
        '%2e': '.',
        '%21': '!',
        '%2a': '*',
        '%28': '(',
        '%29': ')',
    }
    for k, v in replacements.items():
        encoded = encoded.replace(k, v)
    return encoded


def generate_check_mac_value(
    params: dict,
    hash_key: str = DEFAULT_HASH_KEY,
    hash_iv: str = DEFAULT_HASH_IV,
) -> str:
    """Compute uppercase SHA-256 CheckMacValue for ECPay parameters."""
    filtered = {
        k: str(v)
        for k, v in params.items()
        if k != 'CheckMacValue' and v is not None
    }
    sorted_items = sorted(filtered.items(), key=lambda kv: kv[0].lower())
    query_str = '&'.join(f"{k}={v}" for k, v in sorted_items)
    raw = f"HashKey={hash_key}&{query_str}&HashIV={hash_iv}"
    encoded = ecpay_url_encode(raw)
    return hashlib.sha256(encoded.encode('utf-8')).hexdigest().upper()


def verify_check_mac_value(
    params: dict,
    hash_key: str = DEFAULT_HASH_KEY,
    hash_iv: str = DEFAULT_HASH_IV,
) -> bool:
    """Constant-time CheckMacValue verification for ECPay callbacks."""
    received = str(params.get('CheckMacValue') or '').strip().upper()
    if not received:
        return False
    expected = generate_check_mac_value(params, hash_key=hash_key, hash_iv=hash_iv)
    return hmac.compare_digest(received, expected)


def build_stage_order_payload(
    order_id: str,
    total_amount: int,
    item_name: str,
    return_url: str = '',
    client_back_url: str = '',
):
    """Build signed ECPay Stage AioCheckOut V5 form payload."""
    clean_trade_no = re.sub(r'[^A-Za-z0-9]', '', order_id)[:14]
    suffix = datetime.now().strftime('%H%M%S')
    merchant_trade_no = f"TS{clean_trade_no}{suffix}"[:20]

    params = {
        'MerchantID': DEFAULT_MERCHANT_ID,
        'MerchantTradeNo': merchant_trade_no,
        'MerchantTradeDate': datetime.now().strftime('%Y/%m/%d %H:%M:%S'),
        'PaymentType': 'aio',
        'TotalAmount': str(max(1, int(round(total_amount)))),
        'TradeDesc': 'TrustShield Mall Sandbox Order',
        'ItemName': (item_name or 'TrustShield Product')[:180],
        'ReturnURL': return_url or os.getenv('ECPAY_RETURN_URL', 'http://127.0.0.1:8000/api/ecpay/callback'),
        'ChoosePayment': 'Credit',
        'EncryptType': '1',
    }
    if client_back_url:
        params['ClientBackURL'] = client_back_url

    params['CheckMacValue'] = generate_check_mac_value(params)
    return {
        'action_url': ECPAY_STAGE_URL,
        'merchant_trade_no': merchant_trade_no,
        'params': params,
    }
