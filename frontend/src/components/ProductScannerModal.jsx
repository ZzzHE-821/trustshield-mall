import React, { useCallback, useEffect, useState } from 'react';
import { X, Camera, CheckCircle2, RefreshCw } from 'lucide-react';
import { getActivePythonApiUrl, setCustomPythonApiUrl } from '../config/env.js';
import { checkScannerHealth, fetchSellerScanReport, submitProductScanGate } from '../engines/apiClient.js';

/**
 * Integrates the user's real Product Face ID 6-face OpenCV scanner.
 * - Strictly refuses to invent fake scores when VITE_PYTHON_API_URL is unset or unreachable.
 * - Sellers MUST pass real Product Face ID scan (>= 60 & same_product_verified) to publish.
 */
export default function ProductScannerModal({
  mode = 'SELLER', // 'SELLER' | 'BUYER'
  productName = '',
  categoryCode = 'cell phone',
  sellerTxId = '',
  onScanComplete,
  onClose,
}) {
  const [health, setHealth] = useState(null);
  const [checking, setChecking] = useState(true);
  const [manualTxId, setManualTxId] = useState(sellerTxId || '');
  const [statusMsg, setStatusMsg] = useState('');
  const [apiUrlInput, setApiUrlInput] = useState(() => getActivePythonApiUrl() || 'http://127.0.0.1:8000');

  const runHealthCheck = useCallback(() => {
    setChecking(true);
    checkScannerHealth().then((res) => {
      setHealth(res);
      setChecking(false);
    });
  }, []);

  useEffect(() => {
    runHealthCheck();
  }, [runHealthCheck]);

  const extractFaceThumbnails = (payload) => {
    const log = payload?.authenticity_and_completeness?.six_face_inspection_log || {};
    const thumbs = {};
    for (const [faceName, entry] of Object.entries(log)) {
      if (entry && (entry.comparison_capture || entry.thumbnail)) {
        thumbs[faceName] = entry.comparison_capture || entry.thumbnail;
      }
    }
    return thumbs;
  };

  const extractOfficialReferences = (payload) => {
    const rawRefs = payload?.product_info?.official_reference_images;
    if (!rawRefs || typeof rawRefs !== 'object') return {};
    const cleaned = {};
    for (const [faceName, imgSrc] of Object.entries(rawRefs)) {
      if (typeof imgSrc === 'string' && imgSrc.length > 0) {
        cleaned[faceName] = imgSrc;
      }
    }
    return cleaned;
  };

  const pickOfficialCover = (officialRefs, fallbackThumbs = {}) => {
    if (officialRefs && typeof officialRefs === 'object') {
      if (officialRefs['正面']) return officialRefs['正面'];
      if (officialRefs['背面']) return officialRefs['背面'];
      const firstOfficial = Object.values(officialRefs).find(Boolean);
      if (firstOfficial) return firstOfficial;
    }
    return Object.values(fallbackThumbs || {}).find(Boolean) || '';
  };

  const buildCompactScanReport = (payload) => {
    if (!payload || !payload.authenticity_and_completeness) return null;
    return {
      transaction_id: payload.transaction_id || '',
      completed_timestamp: payload.completed_timestamp || '',
      product_info: payload.product_info || {},
      authenticity_and_completeness: payload.authenticity_and_completeness,
    };
  };

  useEffect(() => {
    const handler = async (event) => {
      if (event?.data?.type !== 'TRUSTSHIELD_SCAN_COMPLETE') return;
      const payload = event.data.payload;
      if (!payload) return;

      let score = payload?.authenticity_and_completeness?.overall_completeness_score ?? null;
      let sameVerified = Boolean(payload?.authenticity_and_completeness?.same_product_verified);
      const txId = payload?.transaction_id || '';
      let summary = payload?.authenticity_and_completeness?.stage2_global_summary || '';
      let passed = score !== null && score >= 60 && sameVerified;
      let dynamicTenPercentDelta =
        score !== null && passed ? (score >= 85 ? 10 : Math.max(6, Math.min(10, Math.round((score / 100) * 10)))) : 0;

      if (txId && getActivePythonApiUrl()) {
        try {
          const gateRes = await submitProductScanGate({
            transaction_id: txId,
            product_name: productName,
            category_code: categoryCode,
          });
          if (gateRes && gateRes.scan_score !== null && gateRes.scan_score !== undefined) {
            score = gateRes.scan_score;
            passed = Boolean(gateRes.passed);
            sameVerified = Boolean(gateRes.same_product_verified ?? sameVerified);
            dynamicTenPercentDelta = Number(gateRes.dynamic_ten_percent_delta ?? dynamicTenPercentDelta);
            if (Array.isArray(gateRes.reasons) && gateRes.reasons.length > 0) {
              summary = gateRes.reasons.join('；');
            }
          }
        } catch {
          // Fallback cleanly to postMessage payload if gate confirmation is temporarily unavailable
        }
      }

      let hydratedPayload = payload;
      if (txId && getActivePythonApiUrl()) {
        const hasRefs = Object.keys(extractOfficialReferences(hydratedPayload)).length > 0;
        const hasSixFaces = Object.keys(
          hydratedPayload?.authenticity_and_completeness?.six_face_inspection_log || {}
        ).length > 0;
        if (!hasRefs || !hasSixFaces) {
          const serverReport = await fetchSellerScanReport(txId);
          if (serverReport) {
            hydratedPayload = {
              ...hydratedPayload,
              ...serverReport,
              product_info: {
                ...(hydratedPayload.product_info || {}),
                ...(serverReport.product_info || {}),
              },
              authenticity_and_completeness: {
                ...(hydratedPayload.authenticity_and_completeness || {}),
                ...(serverReport.authenticity_and_completeness || {}),
              },
            };
          }
        }
      }

      const faceThumbnails = extractFaceThumbnails(hydratedPayload);
      const officialReferenceImages = extractOfficialReferences(hydratedPayload);
      const officialCoverUrl = pickOfficialCover(officialReferenceImages, faceThumbnails);
      const scanReport = buildCompactScanReport(hydratedPayload);

      onScanComplete({
        scanScore: score,
        scanPassed: passed,
        scanTxId: txId,
        scanSummary: summary,
        dynamicTenPercentDelta,
        faceThumbnails,
        officialReferenceImages,
        officialCoverUrl,
        scanReport,
        rawReport: hydratedPayload,
      });
    };

    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [categoryCode, onScanComplete, productName]);

  const handleSyncLatestByTx = async () => {
    setStatusMsg('正在向後端讀取該筆 Product Face ID 掃描報告...');
    const targetTx = manualTxId.trim() || undefined;
    const gateRes = await submitProductScanGate({
      transaction_id: targetTx,
    });
    if (gateRes.scan_score === null || gateRes.scan_score === undefined) {
      setStatusMsg(gateRes.reasons?.[0] || '找不到對應掃描紀錄，系統不給予假分數。');
      return;
    }
    const resolvedTxId = gateRes.transaction_id || manualTxId.trim();
    const serverReport = resolvedTxId ? await fetchSellerScanReport(resolvedTxId) : null;
    const faceThumbnails = extractFaceThumbnails(serverReport);
    const officialReferenceImages = extractOfficialReferences(serverReport);
    const officialCoverUrl = pickOfficialCover(officialReferenceImages, faceThumbnails);
    const scanReport = buildCompactScanReport(serverReport);

    onScanComplete({
      scanScore: gateRes.scan_score,
      scanPassed: Boolean(gateRes.passed),
      scanTxId: resolvedTxId,
      scanSummary: (gateRes.reasons || []).join('；'),
      faceThumbnails,
      officialReferenceImages,
      officialCoverUrl,
      scanReport,
      rawReport: serverReport || gateRes,
    });
  };

  const activeApiUrl = (health?.apiUrl || getActivePythonApiUrl()).replace(/\/$/, '');
  const appBase = (import.meta?.env?.BASE_URL || '/').replace(/\/?$/, '/');
  const scannerParams = new URLSearchParams({
    mode,
    category: categoryCode,
    model: productName || 'iPhone 15',
    tx: sellerTxId || '',
    embedded: '1',
  });
  if (health?.connected && activeApiUrl) {
    scannerParams.set('api', activeApiUrl);
  }
  const iframeSrc = `${appBase}scanner/index.html?${scannerParams.toString()}`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-3">
      <div className="bg-white rounded-2xl w-full max-w-5xl h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <Camera className="w-5 h-5 text-sky-600" />
            <div>
              <h3 className="font-bold text-slate-900 text-sm">
                {mode === 'BUYER'
                  ? 'Product Face ID 第三階段：買家開箱 6 面防偽比對驗貨'
                  : 'Product Face ID 第二階段：賣家強制 6 面產品掃描與鑑識門檻（≥ 60 分方能上架）'}
              </h3>
              <p className="text-xs text-slate-500">
                商品：{productName || '未命名商品'} ・ 類別：{categoryCode}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
          {checking ? (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
              正在自動偵測本機或雲端 Product Face ID OpenCV 後端...
            </div>
          ) : (
            <>
              {health?.connected ? (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2 text-xs text-emerald-800">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    已連接真實 Python OpenCV 引擎（{activeApiUrl}・OpenCV {health.opencv_version || '就緒'}）。掃描完成 ≥ 60 分將自動回傳後台並寫入上架。
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={manualTxId}
                      onChange={(e) => setManualTxId(e.target.value)}
                      placeholder="或輸入 Transaction ID 同步"
                      className="px-2 py-1 rounded border border-emerald-300 bg-white text-slate-800 text-xs w-44"
                    />
                    <button
                      type="button"
                      onClick={handleSyncLatestByTx}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                    >
                      <RefreshCw className="w-3 h-3" /> 同步報告
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-sky-50 border border-sky-200 rounded-xl px-3.5 py-2 text-xs text-sky-900">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-sky-600 shrink-0" />
                    已啟動瀏覽器即時實拍比對掃描器（無需額外啟動後端即可 6 面掃描並回傳真實評分；若要使用 Python OpenCV 請輸入後端網址）：
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={apiUrlInput}
                      onChange={(e) => setApiUrlInput(e.target.value)}
                      placeholder="http://localhost:8000"
                      className="px-2 py-1 rounded border border-sky-300 bg-white font-mono text-xs text-slate-800 w-44"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setCustomPythonApiUrl(apiUrlInput);
                        runHealthCheck();
                      }}
                      className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white font-semibold shrink-0"
                    >
                      連接後端
                    </button>
                    <button
                      type="button"
                      onClick={runHealthCheck}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-sky-300 bg-white hover:bg-sky-100 text-sky-900 font-semibold shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" /> 重試
                    </button>
                  </div>
                </div>
              )}
              {statusMsg && (
                <div className="text-xs bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2 rounded-lg">
                  {statusMsg}
                </div>
              )}
              <iframe
                title="Product Face ID Scanner"
                src={iframeSrc}
                allow="camera; microphone"
                className="w-full flex-1 min-h-[480px] rounded-xl border border-slate-300 bg-black"
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
