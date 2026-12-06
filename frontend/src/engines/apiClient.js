import { ENV, INTEGRATION_FLAGS, getActivePythonApiUrl, setCustomPythonApiUrl } from '../config/env.js';

async function probeApiHealth(baseUrl, timeoutMs = 2500) {
  const clean = String(baseUrl || '').replace(/\/$/, '');
  if (!clean) return null;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${clean}/api/health`, {
      cache: 'no-store',
      signal: ctrl?.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.status !== 'ok') return null;
    return { connected: true, apiUrl: clean, ...data };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function checkScannerHealth() {
  const configured = getActivePythonApiUrl();
  const candidates = configured
    ? [configured, 'http://localhost:8000', 'http://127.0.0.1:8000'].filter(
        (v, idx, arr) => v && arr.indexOf(v) === idx
      )
    : ['http://localhost:8000', 'http://127.0.0.1:8000'];

  for (const cand of candidates) {
    const hit = await probeApiHealth(cand);
    if (hit) {
      if (!configured) {
        setCustomPythonApiUrl(hit.apiUrl);
      }
      return hit;
    }
  }
  return {
    connected: false,
    apiUrl: '',
    reason: configured ? `無法連線 ${configured}` : '未偵測到本機/雲端 Python OpenCV 後端',
  };
}

export async function submitProductScanGate(payload) {
  const apiBase = getActivePythonApiUrl();
  if (!apiBase) {
    return {
      status: 'unconnected',
      scan_score: null,
      passed: false,
      dynamic_ten_percent_delta: 0,
      reasons: ['尚未連接外部產品掃描系統（未設定 VITE_PYTHON_API_URL），依規則不產生假分數。'],
    };
  }
  const res = await fetch(`${apiBase}/api/scan-product`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function verifySourceCertApi(payload) {
  const apiBase = getActivePythonApiUrl();
  if (!apiBase) {
    return {
      status: 'pending_admin_review',
      credit_delta: 0,
      track: 'LOCAL_OFFLINE_ADMIN_QUEUE',
      reason: '尚未連接後端憑證查核 API（VITE_PYTHON_API_URL），已轉入管理員人工覆核佇列（不直接自動給分）。',
      ocr_result: null,
      gov_record: null,
      gov_source: null,
    };
  }
  try {
    const res = await fetch(`${apiBase}/api/verify-cert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    return {
      status: 'pending_admin_review',
      credit_delta: 0,
      track: 'CERT_API_NETWORK_FALLBACK',
      reason: `後端政府憑證查核 API 暫時無法連線（${err.message}），已先送入管理員覆核佇列（不直接給分）。`,
      ocr_result: null,
      gov_record: null,
      gov_source: null,
    };
  }
}

export async function createEcpaySandboxOrder(payload) {
  if (!INTEGRATION_FLAGS.hasPythonApi) {
    return {
      status: 'unconnected',
      reason: '尚未連接後端綠界簽章 API（VITE_PYTHON_API_URL）',
    };
  }
  try {
    const res = await fetch(`${ENV.PYTHON_API_URL.replace(/\/$/, '')}/api/ecpay/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    return { status: 'error', reason: err.message };
  }
}

async function loadPublicCrawlSnapshotFallback(keyword) {
  try {
    const base = (import.meta?.env?.BASE_URL || '/').replace(/\/?$/, '/');
    const res = await fetch(`${base}crawled_opinions.json`, { cache: 'no-cache' });
    if (!res.ok) return null;
    const snap = await res.json();
    const byKw = snap?.by_keyword || {};
    const kwClean = String(keyword || '').trim();
    const kwLower = kwClean.toLowerCase();

    // 1. Direct or substring key match in snapshot
    const matchedKey =
      Object.keys(byKw).find((k) => k.toLowerCase() === kwLower) ||
      Object.keys(byKw).find(
        (k) => kwLower.includes(k.toLowerCase()) || k.toLowerCase().includes(kwLower)
      );
    if (matchedKey && Array.isArray(byKw[matchedKey]?.raw_records)) {
      return {
        status: 'ok',
        from_public_snapshot: true,
        ...byKw[matchedKey],
      };
    }

    // 2. Token match across all real crawled records in snapshot
    const tokens = (kwClean.match(/[A-Za-z0-9]{2,}|[\u4e00-\u9fff]{2,}/g) || []).map((t) =>
      t.toLowerCase()
    );
    const allRecs = Array.isArray(snap?.all_records) ? snap.all_records : [];
    const matched = tokens.length
      ? allRecs.filter((r) => {
          const hay = `${r.source_title || ''} ${r.raw_text || ''} ${r.review_summary || ''} ${r.snapshot_keyword || ''}`.toLowerCase();
          return tokens.some((tok) => hay.includes(tok));
        })
      : [];

    const sourceStats = {};
    let acceptedCount = 0;
    let rejectedCount = 0;
    for (const r of matched) {
      sourceStats[r.platform] = (sourceStats[r.platform] || 0) + 1;
      if (r.accepted) acceptedCount += 1;
      else rejectedCount += 1;
    }

    return {
      status: 'ok',
      from_public_snapshot: true,
      keyword: kwClean,
      crawled_count: matched.length,
      filtered_irrelevant_count: Object.values(byKw).reduce(
        (acc, v) => acc + Number(v?.filtered_irrelevant_count || 0),
        0
      ),
      source_stats: sourceStats,
      accepted_count: acceptedCount,
      rejected_count: rejectedCount,
      raw_records: matched,
    };
  } catch {
    return null;
  }
}

export async function triggerExternalOpinionCrawl(keyword, targetId = '', targetType = 'product') {
  const apiBase = getActivePythonApiUrl();
  if (apiBase) {
    try {
      const res = await fetch(`${apiBase}/api/crawl-opinion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          keyword,
          product_id: targetId,
          target_id: targetId,
          target_type: targetType,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      const snapRes = await loadPublicCrawlSnapshotFallback(keyword);
      if (snapRes) return snapRes;
      return { status: 'error', reason: err.message, raw_records: [] };
    }
  }

  const snapRes = await loadPublicCrawlSnapshotFallback(keyword);
  if (snapRes) return snapRes;
  return {
    status: 'unconnected',
    reason: '尚未連接後端爬蟲 API，且查無公開實測快取檔',
    raw_records: [],
  };
}

export async function fetchBackendCrawlLogs() {
  const apiBase = getActivePythonApiUrl();
  if (!apiBase) return [];
  try {
    const res = await fetch(`${apiBase}/api/crawl-logs`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.logs) ? data.logs : [];
  } catch {
    return [];
  }
}

export async function fetchBackendScanHistory() {
  const apiBase = getActivePythonApiUrl();
  if (!apiBase) return [];
  try {
    const res = await fetch(`${apiBase}/api/scan-history`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.logs) ? data.logs : [];
  } catch {
    return [];
  }
}

export async function fetchSellerScanReport(transactionId) {
  const apiBase = getActivePythonApiUrl();
  if (!apiBase || !transactionId) return null;
  try {
    const res = await fetch(
      `${apiBase}/api/get_seller_report?transaction_id=${encodeURIComponent(transactionId)}`
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data?.report || null;
  } catch {
    return null;
  }
}

export async function runBackendSettlement(payload) {
  const apiBase = getActivePythonApiUrl();
  if (!apiBase) {
    return null;
  }
  try {
    const res = await fetch(`${apiBase}/api/settlement/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function sealForensicBaselineApi(payload) {
  const localDigest = async () => {
    try {
      const txt = JSON.stringify({ tx_id: payload.tx_id, gps: payload.gps, ts: payload.timestamp });
      if (typeof crypto !== 'undefined' && crypto.subtle) {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
        return Array.from(new Uint8Array(buf))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      }
    } catch {
      // Ignore
    }
    return `LOCAL_${Date.now().toString(16).toUpperCase()}`;
  };

  const apiBase = getActivePythonApiUrl();
  if (!apiBase) {
    return { status: 'local_sealed', sha256_digest: await localDigest() };
  }
  try {
    const res = await fetch(`${apiBase}/api/forensic/seal-baseline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return { status: 'local_sealed', sha256_digest: await localDigest() };
    return await res.json();
  } catch {
    return { status: 'local_sealed', sha256_digest: await localDigest() };
  }
}

export async function analyzeTextWithGemini(prompt) {
  if (!INTEGRATION_FLAGS.hasGeminiKey) return null;
  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
      ENV.GEMINI_API_KEY
    )}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export async function fetchBackendAppState() {
  const apiBase = getActivePythonApiUrl();
  if (!apiBase) return null;
  try {
    const res = await fetch(`${apiBase}/api/state`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function saveBackendAppState(state, updatedAt = '') {
  const apiBase = getActivePythonApiUrl();
  if (!apiBase) return null;
  try {
    const res = await fetch(`${apiBase}/api/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state, updated_at: updatedAt }),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function compressImageToDataUrl(file, maxDim = 640, quality = 0.68) {
  return new Promise((resolve) => {
    const fallbackRead = () => {
      if (file.size <= 1.5 * 1024 * 1024) {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
      } else {
        resolve(URL.createObjectURL(file));
      }
    };

    try {
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width || maxDim;
          const h = img.naturalHeight || img.height || maxDim;
          const scale = Math.min(1, maxDim / Math.max(w, h));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          URL.revokeObjectURL(objUrl);
          resolve(dataUrl);
        } catch {
          URL.revokeObjectURL(objUrl);
          fallbackRead();
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        fallbackRead();
      };
      img.src = objUrl;
    } catch {
      fallbackRead();
    }
  });
}

export async function uploadMediaFile(file) {
  if (!file) return null;
  const mediaType = file.type?.startsWith('video/') ? 'video' : 'image';

  if (INTEGRATION_FLAGS.hasCloudinary) {
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('upload_preset', ENV.CLOUDINARY_UPLOAD_PRESET);
      const res = await fetch(
        `https://api.cloudinary.com/v1_1/${ENV.CLOUDINARY_CLOUD_NAME}/auto/upload`,
        { method: 'POST', body: formData }
      );
      if (res.ok) {
        const data = await res.json();
        return {
          url: data.secure_url,
          mediaType,
          name: file.name,
          isCloudStored: true,
        };
      }
    } catch (err) {
      console.warn('Cloudinary upload failed, falling back to compressed local preview:', err);
    }
  }

  const localUrl =
    mediaType === 'image'
      ? await compressImageToDataUrl(file, 640, 0.68)
      : URL.createObjectURL(file);

  return {
    url: localUrl,
    mediaType,
    name: file.name,
    isCloudStored: false,
  };
}
