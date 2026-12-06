import { ENV, INTEGRATION_FLAGS } from '../config/env.js';

export async function checkScannerHealth() {
  if (!INTEGRATION_FLAGS.hasPythonApi) {
    return { connected: false, reason: '尚未設定 VITE_PYTHON_API_URL' };
  }
  try {
    const res = await fetch(`${ENV.PYTHON_API_URL.replace(/\/$/, '')}/api/health`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { connected: true, ...data };
  } catch (err) {
    return { connected: false, reason: err.message };
  }
}

export async function submitProductScanGate(payload) {
  if (!INTEGRATION_FLAGS.hasPythonApi) {
    return {
      status: 'unconnected',
      scan_score: null,
      passed: false,
      dynamic_ten_percent_delta: 0,
      reasons: ['尚未連接外部產品掃描系統（未設定 VITE_PYTHON_API_URL），依規則不產生假分數。'],
    };
  }
  const res = await fetch(`${ENV.PYTHON_API_URL.replace(/\/$/, '')}/api/scan-product`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function verifySourceCertApi(payload) {
  if (!INTEGRATION_FLAGS.hasPythonApi) {
    return {
      status: 'pending_admin_review',
      credit_delta: 0,
      track: 'LOCAL_OFFLINE_ADMIN_QUEUE',
      reason: '尚未連接後端憑證查核 API（VITE_PYTHON_API_URL），已轉入管理員人工覆核佇列（不直接自動給分）。',
      ocr_result: null,
    };
  }
  const res = await fetch(`${ENV.PYTHON_API_URL.replace(/\/$/, '')}/api/verify-cert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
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

export async function triggerExternalOpinionCrawl(keyword, targetId = '', targetType = 'product') {
  if (!INTEGRATION_FLAGS.hasPythonApi) {
    return {
      status: 'unconnected',
      reason: '尚未連接後端爬蟲 API（請確認 VITE_PYTHON_API_URL 已指向本機 8000 或 Render）',
      raw_records: [],
    };
  }
  try {
    const res = await fetch(`${ENV.PYTHON_API_URL.replace(/\/$/, '')}/api/crawl-opinion`, {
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
    return { status: 'error', reason: err.message, raw_records: [] };
  }
}

export async function fetchBackendCrawlLogs() {
  if (!INTEGRATION_FLAGS.hasPythonApi) return [];
  try {
    const res = await fetch(`${ENV.PYTHON_API_URL.replace(/\/$/, '')}/api/crawl-logs`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.logs) ? data.logs : [];
  } catch {
    return [];
  }
}

export async function runBackendSettlement(payload) {
  if (!INTEGRATION_FLAGS.hasPythonApi) {
    return null;
  }
  try {
    const res = await fetch(`${ENV.PYTHON_API_URL.replace(/\/$/, '')}/api/settlement/run`, {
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

  if (!INTEGRATION_FLAGS.hasPythonApi) {
    return { status: 'local_sealed', sha256_digest: await localDigest() };
  }
  try {
    const res = await fetch(`${ENV.PYTHON_API_URL.replace(/\/$/, '')}/api/forensic/seal-baseline`, {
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
  if (!INTEGRATION_FLAGS.hasPythonApi) return null;
  try {
    const res = await fetch(`${ENV.PYTHON_API_URL.replace(/\/$/, '')}/api/state`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function saveBackendAppState(state, updatedAt = '') {
  if (!INTEGRATION_FLAGS.hasPythonApi) return null;
  try {
    const res = await fetch(`${ENV.PYTHON_API_URL.replace(/\/$/, '')}/api/state`, {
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
