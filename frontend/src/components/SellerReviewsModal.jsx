import React, { useMemo, useState } from 'react';
import { X, Star, Camera, Search, MessageSquare } from 'lucide-react';
import { buildProductOpinionReport, classifyNewBuyerReview } from '../engines/opinionEngine.js';
import { uploadMediaFile } from '../engines/apiClient.js';
import OpinionReportPanel from './OpinionReportPanel.jsx';

export default function SellerReviewsModal({
  seller,
  creditState,
  currentUser,
  canReview = false,
  onSubmitSellerReview,
  onCrawlSellerOpinion,
  onOpenLightModal,
  onClose,
}) {
  const [rating, setRating] = useState(5);
  const [reviewText, setReviewText] = useState('');
  const [reviewPhoto, setReviewPhoto] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');

  const [crawlKeyword, setCrawlKeyword] = useState(seller?.name || '');
  const [crawling, setCrawling] = useState(false);
  const [crawlNotice, setCrawlNotice] = useState('');

  const sellerReport = useMemo(
    () => buildProductOpinionReport(seller?.sellerOpinions || []),
    [seller?.sellerOpinions]
  );

  const siteSellerReviews = useMemo(() => {
    const list = (seller?.sellerOpinions || []).filter((o) => {
      if (o.platform !== '站內評論') return false;
      if (o.ghostbanned) {
        return currentUser?.id === o.authorId || currentUser?.role === 'admin';
      }
      return Boolean(o.accepted);
    });
    return [...list].sort((a, b) => {
      const sa = (a.buyerCreditTier === '高信用買家' ? 10 : 0) + (a.hasPhoto ? 5 : 0);
      const sb = (b.buyerCreditTier === '高信用買家' ? 10 : 0) + (b.hasPhoto ? 5 : 0);
      return sb - sa;
    });
  }, [seller?.sellerOpinions, currentUser?.id, currentUser?.role]);

  if (!seller || !creditState) return null;

  const handleSubmitReview = async (e) => {
    e.preventDefault();
    if (!reviewText.trim()) return;
    setSubmitting(true);
    setNotice('');
    try {
      const analysis = await classifyNewBuyerReview(reviewText.trim(), rating, {
        sellerName: seller.name,
        isSellerReview: true,
      });
      await onSubmitSellerReview(seller.id, {
        rating,
        rawText: reviewText.trim(),
        hasPhoto: Boolean(reviewPhoto),
        photoUrl: reviewPhoto,
        analysis,
      });
      setNotice(
        !analysis.accepted
          ? `已送出留言，但語意過濾判定不採納計分（原因：${analysis.rejectReason}）。`
          : analysis.mismatchWarning
          ? '⚠️ 系統偵測星等與文字語意不符（高星但指陳商品或賣家問題），已依文字轉為有效負評計入！'
          : '✅ 賣家評論已寫入並即時更新賣場輿情與五燈獎評分！'
      );
      setReviewText('');
      setReviewPhoto(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCrawl = async (overrideKw) => {
    const kw = (typeof overrideKw === 'string' ? overrideKw : crawlKeyword).trim();
    if (!kw) return;
    if (typeof overrideKw === 'string') setCrawlKeyword(kw);
    setCrawling(true);
    setCrawlNotice('');
    try {
      const msg = await onCrawlSellerOpinion(seller.id, kw);
      setCrawlNotice(msg);
    } finally {
      setCrawling(false);
    }
  };

  const quickKeywords = Array.from(
    new Set([seller?.name, 'iPhone 15', 'MacBook Air', '保溫瓶', '蝦皮退貨'].filter(Boolean))
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-50 rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 bg-white border-b border-slate-200 flex items-center justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <MessageSquare className="w-5 h-5 text-sky-600" />
            <h3 className="font-bold text-slate-900 text-base">{seller.name} — 賣家專屬評論與全網輿情中心</h3>
            <button
              type="button"
              onClick={() => onOpenLightModal(seller.id)}
              className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${creditState.light.badgeClass}`}
            >
              {creditState.light.icon} {creditState.light.label} ・ {creditState.score} 分
            </button>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {/* Backend Multi-Source Web Crawler Trigger */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 shadow-sm text-xs">
            <div className="font-bold text-slate-900">
              🌐 後台爬蟲即時抓取網路評論（PTT 推文 / Dcard / Threads / Mobile01 / 台灣新聞）
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCrawl();
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={crawlKeyword}
                onChange={(e) => setCrawlKeyword(e.target.value)}
                placeholder="輸入賣家名稱或品牌/產品關鍵字（例如 iPhone 15、蝦皮退貨）"
                className="flex-1 min-w-[240px] px-3 py-2 border border-slate-300 rounded-xl bg-white text-sm"
              />
              <button
                type="submit"
                disabled={crawling}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Search className="w-3.5 h-3.5" />
                {crawling ? '後台爬取網路評論中...' : '啟動後台爬蟲抓取網路評論'}
              </button>
            </form>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] text-slate-500 font-medium">快速實測關鍵字：</span>
              {quickKeywords.map((kw) => (
                <button
                  key={kw}
                  type="button"
                  disabled={crawling}
                  onClick={() => handleCrawl(kw)}
                  className="px-2.5 py-1 rounded-full border border-slate-200 bg-slate-50 hover:bg-sky-50 hover:border-sky-300 text-slate-700 text-[11px] font-medium disabled:opacity-50"
                >
                  {kw}
                </button>
              ))}
            </div>
            {crawlNotice && (
              <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-semibold">
                {crawlNotice}
              </div>
            )}
          </div>

          {/* Buyer Seller-Review Form */}
          {canReview && (
            <form
              onSubmit={handleSubmitReview}
              className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">
                  ✍️ 留下對「{seller.name}」的賣家評價（服務態度、出貨速度、退換貨配合度）
                </span>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRating(star)}
                      className={`p-1 ${star <= rating ? 'text-amber-400' : 'text-slate-300'}`}
                    >
                      <Star className="w-4 h-4 fill-current" />
                    </button>
                  ))}
                  <span className="ml-1 text-xs font-bold text-slate-700">{rating} 星</span>
                </div>
              </div>
              <textarea
                rows={2}
                value={reviewText}
                onChange={(e) => setReviewText(e.target.value)}
                placeholder="分享與此賣家的交易與售後體驗..."
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 cursor-pointer hover:bg-slate-50">
                  <Camera className="w-4 h-4 text-sky-600" />
                  {reviewPhoto ? '✅ 已附照片' : '附上交易截圖/實拍圖'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const up = await uploadMediaFile(e.target.files?.[0]);
                      setReviewPhoto(up?.url || null);
                    }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                >
                  {submitting ? '語意分析中...' : '送出賣家評論'}
                </button>
              </div>
              {notice && (
                <div className="text-xs px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-sky-900">
                  {notice}
                </div>
              )}
            </form>
          )}

          {/* Site Seller Reviews List */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 shadow-sm">
            <h4 className="text-sm font-bold text-slate-900">💬 買家對賣家評價列表（{siteSellerReviews.length}）</h4>
            {siteSellerReviews.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">尚無站內買家對賣家評論</div>
            ) : (
              siteSellerReviews.map((rev) => (
                <div key={rev.id} className="p-3 rounded-xl border border-slate-200 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-800">{rev.author}</span>
                      {rev.buyerCreditTier && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                          ⭐ {rev.buyerCreditTier}
                        </span>
                      )}
                      {rev.hasPhoto && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                          📷 附圖置頂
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
                  <p className="text-slate-700 text-sm">{rev.rawText}</p>
                </div>
              ))
            )}
          </div>

          {/* 3-Part Seller Opinion Report */}
          <OpinionReportPanel
            report={sellerReport}
            entityName={seller.name}
            showFormulaButton={true}
            crawling={crawling}
            onTriggerCrawl={() => handleCrawl()}
          />
        </div>
      </div>
    </div>
  );
}
