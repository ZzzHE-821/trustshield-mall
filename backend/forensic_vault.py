"""
Phase 2 Forensic Baseline Vault (HMAC-SHA256 + Tamper-Evident Sealing)
Locks seller's anti-spoof live captures (Moire + Gyro + GPS + Timestamp + Face hashes)
into backend/forensic_vault/<tx_id>.vault.json for Phase 4 unboxing & Yellow Light adjudication.
"""
import base64
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
import re
from typing import Any, Dict, Optional

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
VAULT_DIR = os.path.join(BASE_DIR, 'forensic_vault')
os.makedirs(VAULT_DIR, exist_ok=True)


def _get_vault_secret() -> bytes:
    secret = os.getenv('FORENSIC_VAULT_SECRET', 'trustshield-forensic-vault-dev-key-2026').strip()
    return secret.encode('utf-8')


def _safe_tx_id(tx_id: str) -> str:
    cleaned = re.sub(r'[^A-Za-z0-9_-]', '_', str(tx_id or ''))
    return cleaned[:100] or f"TX_VAULT_{int(datetime.now(timezone.utc).timestamp())}"


def seal_forensic_baseline(tx_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """
    Canonicalize capture telemetry & face hashes, sign with HMAC-SHA256,
    encode envelope, and persist sealed baseline to disk.
    """
    safe_id = _safe_tx_id(tx_id)
    sealed_at = datetime.now(timezone.utc).isoformat()

    face_hashes = {}
    raw_images = payload.get('captured_images') or {}
    if isinstance(raw_images, dict):
        for face_name, data_url in raw_images.items():
            if data_url:
                face_hashes[str(face_name)] = hashlib.sha256(str(data_url).encode('utf-8')).hexdigest()

    canonical_record = {
        'tx_id': safe_id,
        'seller_id': str(payload.get('seller_id') or ''),
        'product_name': str(payload.get('product_name') or '未命名商品'),
        'product_type': str(payload.get('product_type') or 'standard'),
        'category_code': str(payload.get('category_code') or 'other'),
        'gps': str(payload.get('gps') or 'GPS-UNAVAILABLE'),
        'captured_timestamp': str(payload.get('timestamp') or sealed_at),
        'sealed_at': sealed_at,
        'moire_passed': bool(payload.get('moire_passed', True)),
        'moire_score': float(payload.get('moire_score') or 0.0),
        'gyro_verified': bool(payload.get('gyro_verified', False)),
        'gyro_telemetry': payload.get('gyro_telemetry') or {},
        'scan_score': payload.get('scan_score'),
        'face_hashes': face_hashes,
        'evidence_count': len(face_hashes),
    }

    canonical_bytes = json.dumps(canonical_record, sort_keys=True, ensure_ascii=False).encode('utf-8')
    sha256_digest = hashlib.sha256(canonical_bytes).hexdigest()
    hmac_sig = hmac.new(_get_vault_secret(), canonical_bytes, hashlib.sha256).hexdigest()
    sealed_envelope = base64.b64encode(canonical_bytes).decode('ascii')

    vault_doc = {
        'version': 1,
        'tx_id': safe_id,
        'sha256_digest': sha256_digest,
        'hmac_signature': hmac_sig,
        'sealed_envelope_b64': sealed_envelope,
        'summary': {
            'product_name': canonical_record['product_name'],
            'product_type': canonical_record['product_type'],
            'gps': canonical_record['gps'],
            'sealed_at': sealed_at,
            'moire_passed': canonical_record['moire_passed'],
            'gyro_verified': canonical_record['gyro_verified'],
            'scan_score': canonical_record['scan_score'],
            'evidence_count': canonical_record['evidence_count'],
        },
    }

    vault_path = os.path.join(VAULT_DIR, f"{safe_id}.vault.json")
    with open(vault_path, 'w', encoding='utf-8') as f:
        json.dump(vault_doc, f, ensure_ascii=False, indent=2)

    return {
        'status': 'ok',
        'tx_id': safe_id,
        'sha256_digest': sha256_digest,
        'hmac_signature': hmac_sig,
        'vault_file': f"forensic_vault/{safe_id}.vault.json",
        'summary': vault_doc['summary'],
    }


def verify_forensic_baseline(tx_id: str) -> Dict[str, Any]:
    """Verify HMAC-SHA256 signature and envelope integrity for a sealed baseline."""
    safe_id = _safe_tx_id(tx_id)
    vault_path = os.path.join(VAULT_DIR, f"{safe_id}.vault.json")
    if not os.path.isfile(vault_path):
        return {
            'status': 'not_found',
            'verified': False,
            'tx_id': safe_id,
            'reason': '找不到對應的加密基準防偽封存檔',
        }

    try:
        with open(vault_path, 'r', encoding='utf-8') as f:
            vault_doc = json.load(f)
        envelope_bytes = base64.b64decode(vault_doc['sealed_envelope_b64'].encode('ascii'))
        recomputed_sha = hashlib.sha256(envelope_bytes).hexdigest()
        recomputed_hmac = hmac.new(_get_vault_secret(), envelope_bytes, hashlib.sha256).hexdigest()

        sha_ok = hmac.compare_digest(recomputed_sha, vault_doc.get('sha256_digest', ''))
        hmac_ok = hmac.compare_digest(recomputed_hmac, vault_doc.get('hmac_signature', ''))
        record = json.loads(envelope_bytes.decode('utf-8'))

        return {
            'status': 'ok' if (sha_ok and hmac_ok) else 'tampered',
            'verified': bool(sha_ok and hmac_ok),
            'tx_id': safe_id,
            'sha256_digest': recomputed_sha,
            'record': record,
        }
    except Exception as exc:
        return {
            'status': 'error',
            'verified': False,
            'tx_id': safe_id,
            'reason': str(exc),
        }
