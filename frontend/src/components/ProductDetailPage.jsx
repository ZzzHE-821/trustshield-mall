import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ShieldCheck,
  Star,
  Camera,
  AlertTriangle,
  Search,
  ScanLine,
  MessageSquare,
  CheckCircle2,
  XCircle,
  ZoomIn,
  X,
} from 'lucide-react';
import { CATEGORY_BENCHMARKS } from '../data/seedData.js';
import { INTEGRATION_FLAGS } from '../config/env.js';
import { buildProductOpinionReport, classifyNewBuyerReview } from '../engines/opinionEngine.js';
import { evaluateSellerTerms } from '../engines/creditEngine.js';
import { fetchSellerScanReport, uploadMediaFile } from '../engines/apiClient.js';
import OpinionReportPanel from './OpinionReportPanel.jsx';

const PRODUCT_IMG_FALLBACK =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='600' height='400'><rect width='100%25' height='100%25' fill='%23f1f5f9'/><text x='50%25' y='50%25' dominant-baseline='middle' text-anchor='middle' fill='%2364748b' font-family='sans-serif' font-size='22'>TrustShield 實拍基準圖</text></svg>";

function deriveCleanCrawlKeyword(name = '') {
  const cleaned = String(name || '')
    .replace(/（[^）]*）|\([^)]*\)/g, ' ')
    .replace(/\b\d+\s*(GB?|TB|ml|吋)\b/gi, ' ')
    .replace(/\d+吋|\d+ml|\d+G\b/gi, ' ')
    .replace(/(台灣公司貨|官方直營|福利機|AeroShield|山霧|極輕量|鈦金屬真空運動|手拉坯雙層)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || String(name || '').trim();
}

export default function ProductDetailPage({
  product,
  seller,
  creditState,
  legalStandards,
  currentUser,
  canBuyAndReview = true,
  onAddToCart,
  onSubmitReview,
  onCrawlOpinion,
  onOpenLightModal,
  onOpenSellerReviews,
  onBack,
}) {
  const [qty, setQty] = useState(1);
  const [rating, setRating] = useState(5);
  const [reviewText, setReviewText] = useState('');
  const [reviewPhoto, setReviewPhoto] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [crawling, setCrawling] = useState(false);
  const isUserNewProduct = Boolean(
    product.isUserCreatedNew || product.disableAutoCrawl || /^prod-\d+$/.test(String(product.id || ''))
  );
  const [loadedScanReport, setLoadedScanReport] = useState(() => product.scanReport || null);
  const [loadingScanReport, setLoadingScanReport] = useState(false);
  const [activeTab, setActiveTab] = useState(() =>
    isUserNewProduct || product.scanTxId || product.scanReport ? 'scan_report' : 'opinions'
  );
  const [zoomImg, setZoomImg] = useState(null);
  const reportTabRef = useRef(null);
  const [crawlKw, setCrawlKw] = useState(() => deriveCleanCrawlKeyword(product.name || ''));
  const [reviewNotice, setReviewNotice] = useState('');
  const [crawlNotice, setCrawlNotice] = useState('');
  const autoCrawledRef = useRef(new Set());

  useEffect(() => {
    setActiveTab(
      isUserNewProduct || product.scanTxId || product.scanReport ? 'scan_report' : 'opinions'
    );
  }, [product.id, isUserNewProduct, product.scanTxId, product.scanReport]);

  useEffect(() => {
    if (product.scanReport) {
      setLoadedScanReport(product.scanReport);
      return;
    }
    if (!product.scanTxId) {
      setLoadedScanReport(null);
      return;
    }
    let cancelled = false;
    setLoadingScanReport(true);
    fetchSellerScanReport(product.scanTxId)
      .then((rep) => {
        if (!cancelled && rep) setLoadedScanReport(rep);
      })
      .finally(() => {
        if (!cancelled) setLoadingScanReport(false);
      });
    return () => {
      cancelled = true;
    };
  }, [product.id, product.scanTxId, product.scanReport]);

  const opinionReport = useMemo(
    () => buildProductOpinionReport(product.opinions || []),
    [product.opinions]
  );

  const hasValidExternal = (product.opinions || []).some(
    (o) =>
      o.platform !== '站內評論' &&
      o.crawlerSchemaVersion === 4 &&
      Boolean(o.isProductReview) &&
      typeof o.url === 'string' &&
      /^https?:\/\//i.test(o.url)
  );

  useEffect(() => {
    const cleanKw = deriveCleanCrawlKeyword(product.name || '');
    setCrawlKw(cleanKw);
    if (isUserNewProduct) return;
    if (!hasValidExternal && onCrawlOpinion && cleanKw && !autoCrawledRef.current.has(product.id)) {
      autoCrawledRef.current.add(product.id);
      setCrawling(true);
      onCrawlOpinion(product.id, cleanKw)
        .then((msg) => setCrawlNotice(msg))
        .catch(() => {})
        .finally(() => setCrawling(false));
    }
  }, [product.id, hasValidExternal, isUserNewProduct]);

  const termsEval = useMemo(
    () => evaluateSellerTerms(seller.terms, seller.terms.freeSupplement, legalStandards),
    [seller.terms, legalStandards]
  );

  const benchmark = CATEGORY_BENCHMARKS[product.categoryCode] || CATEGORY_BENCHMARKS.other;
  const weeklyOrders = Number(product.weeklyOrders || 0);
  const weeklyReturns = Number(product.weeklySellerReturns || 0);
  const returnRatePct = weeklyOrders > 0 ? Number(((weeklyReturns / weeklyOrders) * 100).toFixed(1)) : 0;
  const isNewProductProtected = weeklyOrders < 5;
  const isOver15x = !isNewProductProtected && returnRatePct > benchmark.avgWeeklyReturnRate * 1.5;

  const sortedSiteReviews = useMemo(() => {
    const siteList = (product.opinions || []).filter((o) => {
      if (o.platform !== '站內評論') return false;
      if (o.ghostbanned) {
        return currentUser?.id === o.authorId || currentUser?.role === 'admin';
      }
      return Boolean(o.accepted);
    });
    return [...siteList].sort((a, b) => {
      const scoreA = (a.buyerCreditTier === '高信用買家' ? 10 : 0) + (a.hasPhoto ? 5 : 0);
      const scoreB = (b.buyerCreditTier === '高信用買家' ? 10 : 0) + (b.hasPhoto ? 5 : 0);
      return scoreB - scoreA;
    });
  }, [product.opinions, currentUser?.id, currentUser?.role]);

  const handlePhotoSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const uploaded = await uploadMediaFile(file);
    setReviewPhoto(uploaded?.url || null);
  };

  const handleReviewSubmit = async (e) => {
    e.preventDefault();
    if (!reviewText.trim()) return;
    setSubmitting(true);
    setReviewNotice('');
    try {
      const analysis = await classifyNewBuyerReview(reviewText.trim(), rating, {
        productName: product.name,
        categoryCode: product.categoryCode,
      });
      await onSubmitReview(product.id, {
        rating,
        rawText: reviewText.trim(),
        hasPhoto: Boolean(reviewPhoto),
        photoUrl: reviewPhoto,
        analysis,
      });
      if (!analysis.accepted) {
        setReviewNotice(`已送出留言，但經語意引擎過濾未採納計分（原因：${analysis.rejectReason}）。`);
      } else if (analysis.mismatchWarning) {
        setReviewNotice('⚠️ 系統偵測星等與文字語意不符（高星但指陳商品問題），已依文字轉為有效負評計入！');
      } else {
        setReviewNotice('✅ 評論已送出並即時更新文字雲、圓餅圖與賣家信用分數！');
      }
      setReviewText('');
      setReviewPhoto(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleLiveCrawl = async (overrideKw) => {
    const kw = (typeof overrideKw === 'string' ? overrideKw : crawlKw).trim();
    if (!onCrawlOpinion || !kw) return;
    setCrawling(true);
    setCrawlNotice('');
    try {
      const msg = await onCrawlOpinion(product.id, kw);
      setCrawlNotice(msg);
    } finally {
      setCrawling(false);
    }
  };

  const activeReport = loadedScanReport || product.scanReport || null;
  const authComp = activeReport?.authenticity_and_completeness || null;
  const sixFaceLog = authComp?.six_face_inspection_log || {};
  const officialRefs = useMemo(() => {
    const prodRefs = product.officialReferenceImages;
    if (prodRefs && typeof prodRefs === 'object' && Object.keys(prodRefs).length > 0) {
      return prodRefs;
    }
    const repRefs = activeReport?.product_info?.official_reference_images;
    if (repRefs && typeof repRefs === 'object' && Object.keys(repRefs).length > 0) {
      return repRefs;
    }
    return {};
  }, [product.officialReferenceImages, activeReport]);

  const coverSrc =
    officialRefs['正面'] ||
    officialRefs['背面'] ||
    Object.values(officialRefs).find(Boolean) ||
    product.imageUrl ||
    PRODUCT_IMG_FALLBACK;
  const coverIsOfficial = Boolean(
    officialRefs['正面'] || officialRefs['背面'] || Object.values(officialRefs).find(Boolean)
  );

  const faceOrder = ['背面', '右側', '正面', '左側', '正頂部', '正底部'];
  const allFaceKeys = Array.from(
    new Set([
      ...faceOrder.filter((f) => sixFaceLog[f] || product.scanFaceThumbnails?.[f] || officialRefs[f]),
      ...Object.keys(sixFaceLog),
      ...Object.keys(product.scanFaceThumbnails || {}),
    ])
  );
  const scanCards = allFaceKeys.map((faceName) => {
    const entry = sixFaceLog[faceName] || {};
    const scanImg =
      entry.comparison_capture ||
      product.scanFaceThumbnails?.[faceName] ||
      entry.thumbnail ||
      '';
    const refImg = officialRefs[faceName] || '';
    return {
      faceName,
      entry,
      scanImg,
      refImg,
      score:
        entry.final_face_score !== undefined && entry.final_face_score !== null
          ? Number(entry.final_face_score)
          : null,
    };
  });
  const facePassCount = scanCards.filter((c) => c.score !== null && c.score >= 60).length;

  return (
    <div className="max-w-6xl mx-auto p-4 lg:p-6 space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900"
      >
        <ArrowLeft className="w-4 h-4" /> 返回列表
      </button>

      {creditState.light.key === 'YELLOW' && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex items-center gap-3 text-xs text-amber-900">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
          <div>
            <strong>🟡 賣場黃燈警示：</strong>該賣場近期退貨率偏高或正進行 72 小時申訴舉證，極速撥款已暫停。購買請務必保留完整開箱影片。
          </div>
        </div>
      )}

      {/* Top Product Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 shadow-sm">
        <div className="lg:col-span-5 space-y-3">
          <div
            onClick={() =>
              coverSrc &&
              setZoomImg({
                title: `${product.name} — ${coverIsOfficial ? '賣家上傳官方參考圖' : '商品封面圖'}`,
                src: coverSrc,
              })
            }
            className="relative group cursor-zoom-in rounded-xl border border-slate-200 bg-slate-50 overflow-hidden"
          >
            <img
              src={coverSrc}
              alt={product.name}
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = PRODUCT_IMG_FALLBACK;
              }}
              className="w-full h-80 object-contain p-2 transition-transform group-hover:scale-[1.02]"
            />
            <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-900/80 text-white backdrop-blur-sm">
              {coverIsOfficial ? '✨ 官方高清參考圖（正面基準）' : '商品封面實圖'}
            </div>
            <div className="absolute bottom-2.5 right-2.5 px-2 py-1 rounded-lg text-[10px] font-semibold bg-white/90 text-slate-700 border border-slate-200 inline-flex items-center gap-1 opacity-90 group-hover:opacity-100">
              <ZoomIn className="w-3 h-3" /> 點擊放大
            </div>
          </div>

          <div className="bg-slate-900 text-slate-100 rounded-xl p-3.5 text-xs space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-sky-400">📸 Product Face ID 基準防偽鑑識檔</span>
              <span className="font-mono font-bold text-emerald-400">
                {product.scanScore !== null && product.scanScore !== undefined
                  ? `${product.scanScore} 分 (${product.scanPassed ? '已通過 ≥60' : '未達標'})`
                  : '尚未連接掃描系統・暫無評分'}
              </span>
            </div>
            <div className="text-slate-300 leading-relaxed">
              {authComp?.stage2_global_summary ||
                product.scanSummary ||
                '等待賣家透過 Product Face ID 6 面 OpenCV 掃描建檔'}
            </div>
            {scanCards.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-1">
                {scanCards.map(({ faceName, scanImg, score }) => (
                  <button
                    key={faceName}
                    type="button"
                    onClick={() =>
                      scanImg &&
                      setZoomImg({
                        title: `${faceName} — 實拍掃描圖${score !== null ? `（${score} 分）` : ''}`,
                        src: scanImg,
                      })
                    }
                    className="text-center bg-slate-800/80 hover:bg-slate-800 rounded-lg p-1 border border-slate-700 transition"
                  >
                    {scanImg ? (
                      <img
                        src={scanImg}
                        alt={faceName}
                        className="w-full aspect-square object-contain bg-slate-950 rounded"
                      />
                    ) : (
                      <div className="w-full aspect-square bg-slate-950 rounded flex items-center justify-center text-[9px] text-slate-500">
                        無圖
                      </div>
                    )}
                    <span className="text-[10px] text-slate-200 font-semibold block mt-1">{faceName}</span>
                    {score !== null && (
                      <span
                        className={`text-[10px] font-mono font-bold block ${
                          score >= 60 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {score} 分
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center justify-between pt-1 border-t border-slate-800">
              <span className="text-[11px] text-slate-400">
                {product.scanTxId ? `交易編號：${product.scanTxId}` : '實拍掃描紀錄'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('scan_report');
                  reportTabRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="text-[11px] font-bold text-sky-400 hover:text-sky-300 underline"
              >
                查看完整 6 面掃描分析報告 →
              </button>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenLightModal(seller.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${creditState.light.badgeClass} hover:opacity-85`}
                >
                  {creditState.light.icon} {seller.name}・{creditState.light.label} ({creditState.score} 分)
                  <span className="underline ml-1">點看分數依據</span>
                </button>
                {onOpenSellerReviews && (
                  <button
                    type="button"
                    onClick={() => onOpenSellerReviews(seller.id)}
                    className="px-3 py-1 rounded-full text-xs font-bold border border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100"
                  >
                    💬 查看賣家評論 ({(seller.sellerOpinions || []).length})
                  </button>
                )}
              </div>
              <span className="text-xs text-slate-500">類別：{benchmark.name}</span>
            </div>

            <h1 className="text-2xl font-bold text-slate-900">{product.name}</h1>
            <div className="text-3xl font-extrabold text-sky-700">
              NT$ {Number(product.price).toLocaleString()}
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">{product.description}</p>

            {/* Transparent Return Rate Info Card */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">📊 商品近 7 天退貨率透明資訊卡</span>
                {isNewProductProtected ? (
                  <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 font-semibold">
                    🛡️ 新上架／樣本數不足（未滿 5 筆）
                  </span>
                ) : isOver15x ? (
                  <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold">
                    🔴 ⚠️ 近期退貨率異常偏高（超標 1.5 倍）
                  </span>
                ) : returnRatePct > benchmark.avgWeeklyReturnRate ? (
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                    🟡 退貨率略高於同類平均
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                    🟢 品質穩定・低於同類平均
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  本商品近 7 天歸責賣家退貨率：
                  <strong className="ml-1 font-mono text-slate-900">{returnRatePct}%</strong>（{weeklyReturns}/{weeklyOrders} 筆）
                </div>
                <div>
                  同類別平均基準：
                  <strong className="ml-1 font-mono text-slate-900">{benchmark.avgWeeklyReturnRate}%</strong>
                </div>
              </div>
            </div>

            {/* Plain-language Legal Terms */}
            <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-3.5 space-y-1.5">
              <div className="text-xs font-bold text-sky-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-sky-600" />
                白話文退換貨保障條款（依雲端法定標準 v{legalStandards.version} 轉譯）：
              </div>
              <div className="flex flex-wrap gap-1.5">
                {termsEval.plainTags.map((tag, i) => (
                  <span
                    key={i}
                    className="px-2.5 py-1 rounded-lg bg-white border border-sky-200 text-xs font-medium text-slate-700"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {canBuyAndReview ? (
            <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-slate-100">
              <div className="flex items-center border border-slate-300 rounded-xl bg-white">
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.max(1, q - 1))}
                  className="px-3.5 py-2 text-slate-700 font-bold hover:bg-slate-100 rounded-l-xl"
                >
                  -
                </button>
                <span className="px-4 py-2 font-mono font-bold text-sm">{qty}</span>
                <button
                  type="button"
                  onClick={() => setQty((q) => q + 1)}
                  className="px-3.5 py-2 text-slate-700 font-bold hover:bg-slate-100 rounded-r-xl"
                >
                  +
                </button>
              </div>
              <button
                type="button"
                onClick={() => onAddToCart(product, qty)}
                className="flex-1 py-3 px-6 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold shadow-sm transition"
              >
                加入購物車（NT$ {(product.price * qty).toLocaleString()}）
              </button>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-slate-100 text-xs text-slate-600 font-medium text-center">
              🔒 賣家預覽模式：僅供檢視自家商品頁與輿情分析報告（鎖定自購與自刷評論）
            </div>
          )}
        </div>
      </div>

      {/* Section Tabs: Full 6-Face Scan Analysis Report vs Buyer Opinions */}
      <div ref={reportTabRef} className="bg-white rounded-2xl border border-slate-200 p-2 flex flex-wrap gap-2 shadow-sm">
        <button
          type="button"
          onClick={() => setActiveTab('scan_report')}
          className={`flex-1 min-w-[220px] px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition ${
            activeTab === 'scan_report'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <ScanLine className="w-4 h-4 text-sky-400" />
          📸 Product Face ID 完整掃描分析報告
          {product.scanScore !== null && product.scanScore !== undefined && (
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                activeTab === 'scan_report'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {product.scanScore} 分{scanCards.length > 0 ? ` (${facePassCount}/${scanCards.length} 面通過)` : ''}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('opinions')}
          className={`flex-1 min-w-[220px] px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition ${
            activeTab === 'opinions'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <MessageSquare className="w-4 h-4 text-amber-400" />
          💬 買家評論與三段式輿情報告 ({(product.opinions || []).length})
        </button>
      </div>

      {activeTab === 'scan_report' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 text-xs font-bold text-sky-700 bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-full">
                  <ScanLine className="w-3.5 h-3.5" /> Product Face ID 6 面 OpenCV 幾何防偽鑑定報告
                </div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  {activeReport?.product_info?.declared_model || activeReport?.product_info?.model_name || product.name} — 綜合鑑定結果
                </h3>
                <div className="text-xs text-slate-500 space-x-3">
                  <span>交易編號：{activeReport?.transaction_id || product.scanTxId || '未記錄'}</span>
                  {activeReport?.completed_timestamp && (
                    <span>掃描時間：{activeReport.completed_timestamp}</span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="px-4 py-2 rounded-xl bg-slate-900 text-white text-center">
                  <div className="text-[10px] text-slate-400">總平均防偽分</div>
                  <div className="text-xl font-black font-mono text-emerald-400">
                    {authComp?.overall_completeness_score ?? product.scanScore ?? '--'} 分
                  </div>
                </div>
                {authComp && (
                  <>
                    <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-center">
                      <div className="text-[10px] text-emerald-700">規格樣式加分</div>
                      <div className="text-base font-extrabold text-emerald-700">
                        +{authComp.total_bonus_points ?? authComp.total_bonus ?? 0}
                      </div>
                    </div>
                    <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-center">
                      <div className="text-[10px] text-rose-700">異常結構扣分</div>
                      <div className="text-base font-extrabold text-rose-700">
                        -{authComp.total_penalty_points ?? authComp.total_penalty ?? 0}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>AI 判定總結：</strong>
                {authComp?.stage2_global_summary || product.scanSummary || '完成實拍幾何防偽比對'}
              </span>
              {authComp && (
                <span
                  className={`px-2.5 py-1 rounded-full font-bold inline-flex items-center gap-1 ${
                    authComp.same_product_verified
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {authComp.same_product_verified ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" /> 同型號商品結構確認通過
                    </>
                  ) : (
                    <>
                      <XCircle className="w-3.5 h-3.5" /> 跨面同物一致性不足
                    </>
                  )}
                </span>
              )}
            </div>

            {loadingScanReport && (
              <div className="text-xs text-sky-700 bg-sky-50 border border-sky-200 rounded-xl p-3">
                ⏳ 正在向掃描後端載入 6 面高清基準參考圖與完整特徵分數...
              </div>
            )}

            {scanCards.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {scanCards.map(({ faceName, entry, scanImg, refImg, score }) => {
                  const passedFace = score === null ? true : score >= 60;
                  return (
                    <div
                      key={faceName}
                      className={`rounded-2xl border p-4 space-y-3 ${
                        passedFace
                          ? 'border-slate-200 bg-white'
                          : 'border-rose-300 bg-rose-50/40'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="font-extrabold text-sm text-slate-900">
                          {entry.sector_name || faceName}
                        </div>
                        <div className="flex items-center gap-2 text-xs">
                          {entry.base_score !== undefined && (
                            <span className="text-slate-500">
                              基礎 {entry.base_score} / 加 +{entry.bonus_total ?? 0} / 扣 -{entry.penalty_total ?? 0}
                            </span>
                          )}
                          <span
                            className={`px-2.5 py-0.5 rounded-full font-mono font-bold ${
                              passedFace
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {score !== null ? `${score} 分` : '已建檔'}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="space-y-1">
                          <div className="text-[10px] font-bold text-slate-500">賣家上傳官方參考圖</div>
                          {refImg ? (
                            <img
                              src={refImg}
                              alt={`${faceName}官方圖`}
                              onClick={() =>
                                setZoomImg({ title: `${faceName} — 官方上傳參考圖`, src: refImg })
                              }
                              className="w-full h-36 object-contain bg-slate-50 rounded-xl border border-slate-200 cursor-zoom-in p-1"
                            />
                          ) : (
                            <div className="w-full h-36 bg-slate-100 rounded-xl border border-dashed border-slate-300 flex items-center justify-center text-[11px] text-slate-400">
                              無單面官方對照圖
                            </div>
                          )}
                        </div>
                        <div className="space-y-1">
                          <div className="text-[10px] font-bold text-slate-500">攝影機實拍掃描圖</div>
                          {scanImg ? (
                            <img
                              src={scanImg}
                              alt={`${faceName}實拍圖`}
                              onClick={() =>
                                setZoomImg({
                                  title: `${faceName} — 攝影機實拍掃描圖（${score ?? '--'} 分）`,
                                  src: scanImg,
                                })
                              }
                              className="w-full h-36 object-contain bg-slate-900 rounded-xl border border-slate-700 cursor-zoom-in p-1"
                            />
                          ) : (
                            <div className="w-full h-36 bg-slate-100 rounded-xl border border-dashed border-slate-300 flex items-center justify-center text-[11px] text-slate-400">
                              尚無實拍截圖
                            </div>
                          )}
                        </div>
                      </div>

                      {(entry.hog_style_similarity_pct ||
                        entry.spec_landmark_match_pct ||
                        entry.topology_structural_pct ||
                        entry.surface_intact_rate) && (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                          <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
                            <div className="text-slate-500">輪廓風格</div>
                            <div className="font-bold font-mono text-slate-900">
                              {entry.hog_style_similarity_pct || '--'}
                            </div>
                          </div>
                          <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
                            <div className="text-slate-500">規格特徵</div>
                            <div className="font-bold font-mono text-slate-900">
                              {entry.spec_landmark_match_pct || '--'}
                            </div>
                          </div>
                          <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
                            <div className="text-slate-500">幾何拓撲</div>
                            <div className="font-bold font-mono text-slate-900">
                              {entry.topology_structural_pct || '--'}
                            </div>
                          </div>
                          <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
                            <div className="text-slate-500">表面完整</div>
                            <div className="font-bold font-mono text-slate-900">
                              {entry.surface_intact_rate || '--'}
                            </div>
                          </div>
                        </div>
                      )}

                      {entry.extracted_feature_tag && (
                        <div
                          className={`text-xs font-semibold px-3 py-1.5 rounded-lg ${
                            passedFace
                              ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                              : 'bg-rose-100 text-rose-900 border border-rose-200'
                          }`}
                        >
                          {entry.extracted_feature_tag}
                        </div>
                      )}

                      {Array.isArray(entry.bonus_items) && entry.bonus_items.length > 0 && (
                        <ul className="text-[11px] text-emerald-700 space-y-0.5 list-disc list-inside">
                          {entry.bonus_items.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      )}

                      {Array.isArray(entry.penalty_items) && entry.penalty_items.length > 0 && (
                        <ul className="text-[11px] text-rose-700 space-y-0.5 list-disc list-inside font-semibold">
                          {entry.penalty_items.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
                此示範商品尚未綁定賣家即時 6 面掃描明細，僅呈現種子展示基準。
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'opinions' && (
        <div className="space-y-6">
          {isUserNewProduct && (product.opinions || []).length === 0 && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-xs text-emerald-900 font-medium">
              ✨ <strong>全新上架商品（0 則評論）：</strong>依規則全新掃描建檔商品視同全新商品，系統不會自動抓取 PTT / 網路舊討論塞入評論區。僅在有實際買家留下站內評論，或您手動點擊下方爬蟲搜尋時才會顯示。
            </div>
          )}

          {/* Live External Crawl Bar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 shadow-sm text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-bold text-slate-900">🌐 後台爬蟲即時抓取站外評論（PTT 推文 / Dcard / Threads / Mobile01 / 台灣新聞）</div>
                <div className="text-slate-500">
                  可自訂搜尋關鍵字，後端會即時爬取公開討論與推文並進行語意雜訊過濾
                </div>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleLiveCrawl();
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  value={crawlKw}
                  onChange={(e) => setCrawlKw(e.target.value)}
                  placeholder="輸入爬蟲關鍵字..."
                  className="px-3 py-2 border border-slate-300 rounded-xl text-xs w-52"
                />
                <button
                  type="submit"
                  disabled={crawling}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Search className="w-3.5 h-3.5" />
                  {crawling ? '正在爬取與語意過濾...' : '立即爬取網路評論'}
                </button>
              </form>
            </div>
            {crawlNotice && (
              <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-semibold">{crawlNotice}</div>
            )}
          </div>

          {/* 3-Part Opinion Analysis Report */}
          <OpinionReportPanel
            report={opinionReport}
            entityName={product.name}
            showFormulaButton={true}
            crawling={crawling}
            onTriggerCrawl={() => handleLiveCrawl()}
          />

          {/* Buyer Site Reviews (High-credit + Photo pinned top) + Review Form */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5 shadow-sm">
            <h3 className="text-base font-bold text-slate-900">
              💬 站內買家評論區（自動置頂「高信用買家 ＋ 實拍圖片」）
            </h3>

            {canBuyAndReview && (
              <form
                onSubmit={handleReviewSubmit}
                className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">撰寫商品評論（文字語意將進入輿情分析引擎）</span>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setRating(star)}
                        className={`p-1 ${star <= rating ? 'text-amber-400' : 'text-slate-300'}`}
                      >
                        <Star className="w-5 h-5 fill-current" />
                      </button>
                    ))}
                    <span className="ml-1 text-xs font-bold text-slate-700">{rating} 星</span>
                  </div>
                </div>

                <textarea
                  rows={3}
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                  placeholder="分享實際開箱與使用心得（試試：選 5 星但寫「買回來兩天就故障很差」，可測試語意優先過濾引擎）..."
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-sky-500 outline-none bg-white"
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 cursor-pointer hover:bg-slate-100">
                    <Camera className="w-4 h-4 text-sky-600" />
                    {reviewPhoto ? '✅ 已附實拍圖' : '附上實拍圖（可獲置頂權重）'}
                    <input type="file" accept="image/*" className="hidden" onChange={handlePhotoSelect} />
                  </label>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold disabled:opacity-50"
                  >
                    {submitting ? '語意分析中...' : '送出評論並即時更新輿情'}
                  </button>
                </div>

                {reviewNotice && (
                  <div className="text-xs px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
                    {reviewNotice}
                  </div>
                )}
              </form>
            )}

            <div className="space-y-3">
              {sortedSiteReviews.length === 0 ? (
                <div className="text-xs text-slate-400 text-center py-6">尚無站內買家評論</div>
              ) : (
                sortedSiteReviews.map((rev) => (
                  <div key={rev.id} className="p-4 rounded-xl border border-slate-200 bg-white space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-800">{rev.author}</span>
                        {rev.buyerCreditTier && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                            ⭐ {rev.buyerCreditTier}
                          </span>
                        )}
                        {rev.hasPhoto && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                            📷 附實拍圖置頂
                          </span>
                        )}
                        {rev.ghostbanned && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-semibold">
                            👻 Ghostban（僅自己可見）
                          </span>
                        )}
                      </div>
                      <span className="text-amber-500 font-bold">{'★'.repeat(rev.rating || 5)}</span>
                    </div>
                    <p className="text-sm text-slate-700">{rev.rawText}</p>
                    {rev.photoUrl && (
                      <img src={rev.photoUrl} alt="買家實拍" className="w-24 h-24 object-cover rounded-lg border border-slate-200" />
                    )}
                    {!rev.accepted && (
                      <div className="text-[11px] text-rose-600 font-medium">
                        🛡️ 輿情引擎備註：此則留言因「{rev.rejectReason}」不納入賣家扣分。
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {zoomImg && (
        <div
          onClick={() => setZoomImg(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-3xl w-full p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="text-sm font-bold text-slate-900">{zoomImg.title}</span>
              <button
                type="button"
                onClick={() => setZoomImg(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={zoomImg.src}
              alt={zoomImg.title}
              className="w-full max-h-[75vh] object-contain rounded-xl bg-slate-50"
            />
          </div>
        </div>
      )}
    </div>
  );
}
