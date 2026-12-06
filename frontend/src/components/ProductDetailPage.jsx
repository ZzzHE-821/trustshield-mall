import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ShieldCheck, Star, Camera, AlertTriangle, Search } from 'lucide-react';
import { CATEGORY_BENCHMARKS } from '../data/seedData.js';
import { INTEGRATION_FLAGS } from '../config/env.js';
import { buildProductOpinionReport, classifyNewBuyerReview } from '../engines/opinionEngine.js';
import { evaluateSellerTerms } from '../engines/creditEngine.js';
import { uploadMediaFile } from '../engines/apiClient.js';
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
  const [crawlKw, setCrawlKw] = useState(() => deriveCleanCrawlKeyword(product.name || ''));
  const [reviewNotice, setReviewNotice] = useState('');
  const [crawlNotice, setCrawlNotice] = useState('');
  const autoCrawledRef = useRef(new Set());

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
    if (!hasValidExternal && onCrawlOpinion && cleanKw && !autoCrawledRef.current.has(product.id)) {
      autoCrawledRef.current.add(product.id);
      setCrawling(true);
      onCrawlOpinion(product.id, cleanKw)
        .then((msg) => setCrawlNotice(msg))
        .catch(() => {})
        .finally(() => setCrawling(false));
    }
  }, [product.id, hasValidExternal]);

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

  const faceThumbEntries = Object.entries(product.scanFaceThumbnails || {});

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
          <img
            src={product.imageUrl || PRODUCT_IMG_FALLBACK}
            alt={product.name}
            onError={(e) => {
              e.currentTarget.onerror = null;
              e.currentTarget.src = PRODUCT_IMG_FALLBACK;
            }}
            className="w-full h-80 object-cover rounded-xl border border-slate-200"
          />
          <div className="bg-slate-900 text-slate-100 rounded-xl p-3.5 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sky-400">📸 Product Face ID 基準防偽鑑識檔</span>
              <span className="font-mono font-bold text-emerald-400">
                {product.scanScore !== null && product.scanScore !== undefined
                  ? `${product.scanScore} 分 (${product.scanPassed ? '已通過 ≥60' : '未達標'})`
                  : '尚未連接掃描系統・暫無評分'}
              </span>
            </div>
            <div className="text-slate-300">
              {product.scanSummary || '等待賣家透過 Product Face ID 6 面 OpenCV 掃描建檔'}
            </div>
            {faceThumbEntries.length > 0 && (
              <div className="grid grid-cols-6 gap-1.5 pt-1">
                {faceThumbEntries.map(([faceName, url]) => (
                  <div key={faceName} className="text-center">
                    <img
                      src={url}
                      alt={faceName}
                      className="w-full aspect-square object-cover rounded border border-slate-700"
                    />
                    <span className="text-[9px] text-slate-400 block mt-0.5">{faceName}</span>
                  </div>
                ))}
              </div>
            )}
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
  );
}
