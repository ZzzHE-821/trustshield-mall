import React, { useCallback, useEffect, useState } from 'react';
import { X, Camera, AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { ENV, INTEGRATION_FLAGS, setCustomPythonApiUrl } from '../config/env.js';
import { checkScannerHealth, submitProductScanGate } from '../engines/apiClient.js';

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
  const [apiUrlInput, setApiUrlInput] = useState(ENV.PYTHON_API_URL || 'http://127.0.0.1:8000');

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
      if (entry && (entry.thumbnail || entry.comparison_capture)) {
        thumbs[faceName] = entry.thumbnail || entry.comparison_capture;
      }
    }
    return thumbs;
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

      if (txId && INTEGRATION_FLAGS.hasPythonApi) {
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

      onScanComplete({
        scanScore: score,
        scanPassed: passed,
        scanTxId: txId,
        scanSummary: summary,
        dynamicTenPercentDelta,
        faceThumbnails: extractFaceThumbnails(payload),
        rawReport: payload,
      });
    };

    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [onScanComplete]);

  const handleSyncLatestByTx = async () => {
    setStatusMsg('正在向後端讀取該筆 Product Face ID 掃描報告...');
    const gateRes = await submitProductScanGate({
      transaction_id: manualTxId.trim() || undefined,
    });
    if (gateRes.scan_score === null || gateRes.scan_score === undefined) {
      setStatusMsg(gateRes.reasons?.[0] || '找不到對應掃描紀錄，系統不給予假分數。');
      return;
    }
    onScanComplete({
      scanScore: gateRes.scan_score,
      scanPassed: Boolean(gateRes.passed),
      scanTxId: gateRes.transaction_id || manualTxId.trim(),
      scanSummary: (gateRes.reasons || []).join('；'),
      faceThumbnails: {},
      rawReport: gateRes,
    });
  };

  const baseUrl = ENV.PYTHON_API_URL.replace(/\/$/, '');
  const iframeSrc = INTEGRATION_FLAGS.hasPythonApi
    ? `${baseUrl}/scanner?mode=${encodeURIComponent(mode)}&category=${encodeURIComponent(
        categoryCode
      )}&model=${encodeURIComponent(productName || 'iPhone 15')}&tx=${encodeURIComponent(
        sellerTxId || ''
      )}&embedded=1`
    : '';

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
              正在檢查 Product Face ID 後端連線狀態...
            </div>
          ) : health?.connected ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2 text-xs text-emerald-800">
                <span className="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  已連接真實 OpenCV 掃描引擎（OpenCV {health.opencv_version || '就緒'}）。請上傳參考圖並完成鏡頭實拍，達 60 分以上將自動寫入上架。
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
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center">
                <AlertCircle className="w-8 h-8" />
              </div>
              <h4 className="text-lg font-bold text-slate-900">
                無法啟動掃描器：尚未連接外部 Product Face ID 後端
              </h4>
              <p className="text-sm text-slate-600 leading-relaxed">
                依系統嚴格規定，賣家必須完成真實多面 OpenCV 掃描（≥ 60 分）才能上架商品，且系統在未連通後端（{health?.reason || '連線失敗'}）時<strong>絕不提供跳過按鈕或假分數</strong>。
              </p>
              <div className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-left text-xs text-slate-600 space-y-1.5">
                <div className="font-bold text-slate-800">請於終端機啟動後端掃描服務（Port 8000）：</div>
                <code className="block bg-slate-900 text-emerald-400 p-2 rounded">
                  cd backend && python -m uvicorn scanner_api:app --host 127.0.0.1 --port 8000 --reload
                </code>
                <div>
                  確認 <code className="bg-slate-200 px-1 rounded">frontend/.env.local</code> 內有{' '}
                  <code className="bg-slate-200 px-1 rounded">VITE_PYTHON_API_URL=http://127.0.0.1:8000</code>
                </div>
                <div className="flex items-center gap-1.5 pt-1">
                  <input
                    type="text"
                    value={apiUrlInput}
                    onChange={(e) => setApiUrlInput(e.target.value)}
                    placeholder="http://127.0.0.1:8000"
                    className="flex-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono text-xs text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setCustomPythonApiUrl(apiUrlInput);
                      window.location.reload();
                    }}
                    className="px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white font-bold shrink-0"
                  >
                    連線掃描後端
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={runHealthCheck}
                className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-4 h-4" /> 重新檢查掃描器連線
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
