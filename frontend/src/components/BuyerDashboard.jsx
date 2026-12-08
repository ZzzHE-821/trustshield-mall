import React, { useState } from 'react';
import { Store, PackageCheck, RotateCcw, Camera, MessageSquare, Upload, X, Sparkles, Search } from 'lucide-react';
import { uploadMediaFile } from '../engines/apiClient.js';
import ProductScannerModal from './ProductScannerModal.jsx';

const CARD_IMG_FALLBACK =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='600' height='400'><rect width='100%25' height='100%25' fill='%23f1f5f9'/><text x='50%25' y='50%25' dominant-baseline='middle' text-anchor='middle' fill='%2364748b' font-family='sans-serif' font-size='20'>TrustShield 實拍商品</text></svg>";

export default function BuyerDashboard({
  currentUser,
  products,
  sellers,
  sellerCreditMap,
  orders,
  returns,
  buyerReturnStatus,
  onSelectProduct,
  onAddToCart,
  onOpenLightModal,
  onOpenSellerReviews,
  onConfirmReceipt,
  onCancelOrder,
  onSubmitTransferProof,
  onSaveBuyerUnboxing,
  onCreateReturnTicket,
  onOpenReturnChat,
}) {
  const [tab, setTab] = useState('mall'); // 'mall' | 'orders'
  const [selectedSellerFilter, setSelectedSellerFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [lightFilter, setLightFilter] = useState('ALL');
  const [qtyByProduct, setQtyByProduct] = useState({});
  const [returnModalOrder, setReturnModalOrder] = useState(null);
  const [returnItemId, setReturnItemId] = useState('');
  const [returnReason, setReturnReason] = useState('商品瑕疵／故障（歸責賣家）');
  const [returnNote, setReturnNote] = useState('');
  const [returnMedia, setReturnMedia] = useState(null);
  const [returnFormError, setReturnFormError] = useState('');

  const [transferOrderId, setTransferOrderId] = useState(null);
  const [last5Digits, setLast5Digits] = useState('');
  const [transferShot, setTransferShot] = useState(null);

  const [unboxingOrder, setUnboxingOrder] = useState(null);

  // Non-RED active sellers (newest registered sellers listed first so newly onboarded sellers appear immediately)
  const activeSellers = [...(sellers || [])]
    .filter((s) => sellerCreditMap[s.id] && sellerCreditMap[s.id].light.key !== 'RED')
    .sort((a, b) => new Date(b.joinedAt || 0).getTime() - new Date(a.joinedAt || 0).getTime());

  // Hide products from RED-light sellers and unscanned products
  const visibleProducts = products.filter((p) => {
    const c = sellerCreditMap[p.sellerId];
    return c && c.light.key !== 'RED' && p.scanPassed && p.scanScore !== null;
  });

  const qLower = searchQuery.trim().toLowerCase();
  const filteredProducts = visibleProducts.filter((p) => {
    if (selectedSellerFilter !== 'ALL' && p.sellerId !== selectedSellerFilter) return false;
    const credit = sellerCreditMap[p.sellerId];
    if (lightFilter !== 'ALL' && credit?.light?.key !== lightFilter) return false;
    if (qLower) {
      const sName = (sellers.find((s) => s.id === p.sellerId)?.name || '').toLowerCase();
      if (!String(p.name || '').toLowerCase().includes(qLower) && !sName.includes(qLower)) {
        return false;
      }
    }
    return true;
  });

  const myOrders = orders.filter((o) => o.buyerId === currentUser.id);
  const myReturns = returns.filter((r) => r.buyerId === currentUser.id);
  const closedReturnStatuses = ['closed_approved', 'closed_buyer_fault', 'closed_rejected', 'closed_withdrawn'];
  const activeReturns = myReturns.filter((r) => !closedReturnStatuses.includes(r.status));
  const closedReturns = myReturns.filter((r) => closedReturnStatuses.includes(r.status));

  const getQty = (pid) => qtyByProduct[pid] || 1;
  const setQty = (pid, val) => setQtyByProduct((prev) => ({ ...prev, [pid]: Math.max(1, val) }));

  const openReturnModal = (order) => {
    setReturnModalOrder(order);
    setReturnItemId(order.items[0]?.productId || '');
    setReturnReason(
      order.shippingStatus === 'pending_shipment'
        ? '個人因素不喜歡／買錯規格（歸責買家）'
        : '商品瑕疵／故障（歸責賣家）'
    );
    setReturnNote('');
    setReturnFormError('');
    const unboxThumb = Object.values(order.buyerUnboxingResult?.faceThumbnails || {})[0];
    setReturnMedia(
      unboxThumb ? { url: unboxThumb, mediaType: 'image', name: 'unboxing_scan_proof.jpg' } : null
    );
  };

  const handleReturnSubmit = (e) => {
    e.preventDefault();
    setReturnFormError('');
    if (!returnModalOrder || !returnItemId) return;
    const item = returnModalOrder.items.find((i) => i.productId === returnItemId) || returnModalOrder.items[0];
    const isBuyerFault = returnReason.includes('歸責買家');
    const isPreShipment = returnModalOrder.shippingStatus === 'pending_shipment';
    if (!isBuyerFault && !isPreShipment && (!returnMedia || !returnMedia.url)) {
      setReturnFormError(
        '依第四階段舉證責任規範：已出貨商品若為歸責賣家之退貨，請上傳「未拆封照片」或「完整開箱影片」（或於說明中先選擇個人因素／先完成開箱掃描）。'
      );
      return;
    }
    onCreateReturnTicket({
      orderId: returnModalOrder.id,
      productId: item.productId,
      productName: item.name,
      sellerId: returnModalOrder.sellerId,
      sellerName: returnModalOrder.sellerName,
      reason: returnReason,
      faultParty: isBuyerFault ? 'buyer' : 'seller',
      note: returnNote.trim() || returnReason,
      media: returnMedia,
    });
    setReturnModalOrder(null);
    setTab('orders');
  };

  const handleTransferSubmit = (e) => {
    e.preventDefault();
    if (!transferOrderId || last5Digits.trim().length < 5) return;
    onSubmitTransferProof(transferOrderId, {
      last5Digits: last5Digits.trim(),
      screenshot: transferShot,
    });
    setTransferOrderId(null);
    setLast5Digits('');
    setTransferShot(null);
  };

  const unboxingProduct = unboxingOrder
    ? products.find((p) => p.id === unboxingOrder.items[0]?.productId)
    : null;

  return (
    <div className="max-w-6xl mx-auto p-4 lg:p-6 space-y-6">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-2 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('mall')}
            className={`px-4 py-2 rounded-xl text-sm font-bold inline-flex items-center gap-1.5 ${
              tab === 'mall' ? 'bg-sky-600 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Store className="w-4 h-4" /> 盾信嚴選商城 ({visibleProducts.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('orders')}
            className={`px-4 py-2 rounded-xl text-sm font-bold inline-flex items-center gap-1.5 ${
              tab === 'orders' ? 'bg-sky-600 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <PackageCheck className="w-4 h-4" /> 我的訂單與退貨 ({myOrders.length})
          </button>
        </div>

        <div className="text-xs px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
          近 30 天歸責買方退貨率：
          <strong className={`ml-1 font-mono ${buyerReturnStatus.freeReturnRevoked ? 'text-rose-600' : 'text-emerald-600'}`}>
            {buyerReturnStatus.returnRatePct}%
          </strong>
          {buyerReturnStatus.freeReturnRevoked ? '（🚫 已剝奪免運退貨）' : '（✅ 享有免運退貨）'}
        </div>
      </div>

      {tab === 'mall' && (
        <div className="space-y-5">
          {/* Active & Newly Registered Seller Directory Showcase */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Store className="w-4 h-4 text-sky-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  🏪 進駐認證與新星賣家櫥窗（共 {activeSellers.length} 家・含新註冊 60 分藍燈沙盒賣家）
                </h3>
              </div>
              {selectedSellerFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSelectedSellerFilter('ALL')}
                  className="text-xs font-semibold text-sky-700 hover:underline"
                >
                  顯示全部賣家商品 ({visibleProducts.length})
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => setSelectedSellerFilter('ALL')}
                className={`px-3 py-2 rounded-xl border text-xs font-bold transition ${
                  selectedSellerFilter === 'ALL'
                    ? 'border-sky-500 bg-sky-50 text-sky-800'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                全部商店 ({visibleProducts.length} 件商品)
              </button>

              {activeSellers.map((s) => {
                const c = sellerCreditMap[s.id];
                const sCount = visibleProducts.filter((p) => p.sellerId === s.id).length;
                const isSelected = selectedSellerFilter === s.id;
                return (
                  <div
                    key={s.id}
                    onClick={() => setSelectedSellerFilter(isSelected ? 'ALL' : s.id)}
                    className={`px-3 py-2 rounded-xl border text-xs cursor-pointer transition flex flex-wrap items-center gap-2 ${
                      isSelected
                        ? 'border-sky-500 bg-sky-50 shadow-sm'
                        : 'border-slate-200 bg-white hover:border-sky-300'
                    }`}
                  >
                    <span className="font-bold text-slate-900">{s.name}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenLightModal(s.id);
                      }}
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${c.light.badgeClass}`}
                    >
                      {c.light.icon} {c.light.label} {c.score}分
                    </button>
                    <span
                      className={`text-[11px] font-medium ${
                        sCount > 0 ? 'text-emerald-700' : 'text-sky-700'
                      }`}
                    >
                      {sCount > 0 ? `上架 ${sCount} 件` : '剛入駐・商品掃描建檔中'}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSellerReviews(s.id);
                      }}
                      className="text-[11px] font-semibold text-indigo-700 hover:underline"
                    >
                      💬 評論 ({(s.sellerOpinions || []).length})
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Search & Five-Light Tier Filter Bar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜尋商品名稱或認證賣家名稱..."
                className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {[
                { key: 'ALL', label: '全部燈號' },
                { key: 'GOLD', label: '🌟 金盾' },
                { key: 'GREEN', label: '🟢 綠燈' },
                { key: 'BLUE', label: '🔵 藍燈沙盒' },
                { key: 'YELLOW', label: '🟡 黃燈觀察' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setLightFilter(opt.key)}
                  className={`px-2.5 py-1.5 rounded-lg border font-semibold transition ${
                    lightFilter === opt.key
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center max-w-2xl mx-auto space-y-3 shadow-sm">
              <div className="w-12 h-12 rounded-2xl bg-sky-100 text-sky-600 flex items-center justify-center mx-auto">
                <Sparkles className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">
                {selectedSellerFilter === 'ALL'
                  ? '目前為全新未掃描空白狀態（尚無已通過掃描的商品）'
                  : `「${sellers.find((s) => s.id === selectedSellerFilter)?.name || '此賣家'}」已完成進駐建檔，尚未掃描上架商品`}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                賣家註冊 eKYC 通過後即可於上方賣家櫥窗查看其 60 分藍燈檔案與評價；需完成 <strong>APP 相機防偽實拍＋Product Face ID 多面掃描（≥60 分）</strong>上架商品後，該商品才會於下方商城顯示。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredProducts.map((product) => {
                const seller = sellers.find((s) => s.id === product.sellerId);
                const credit = sellerCreditMap[product.sellerId];
                if (!seller || !credit) return null;

                return (
                  <div
                    key={product.id}
                    className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm hover:shadow-md transition flex flex-col"
                  >
                    <div className="relative cursor-pointer" onClick={() => onSelectProduct(product.id)}>
                      <img
                        src={product.imageUrl || CARD_IMG_FALLBACK}
                        alt={product.name}
                        onError={(e) => {
                          e.currentTarget.onerror = null;
                          e.currentTarget.src = CARD_IMG_FALLBACK;
                        }}
                        className="w-full h-52 object-cover"
                      />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenLightModal(seller.id);
                        }}
                        className={`absolute top-3 left-3 px-2.5 py-1 rounded-full text-xs font-bold border shadow-sm ${credit.light.badgeClass}`}
                      >
                        {credit.light.icon} {credit.light.label} ・ {credit.score}分
                      </button>
                    </div>

                    <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                      <div onClick={() => onSelectProduct(product.id)} className="cursor-pointer space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-slate-500">{seller.name}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenSellerReviews(seller.id);
                            }}
                            className="text-[11px] font-semibold text-sky-700 hover:underline"
                          >
                            💬 賣家評論 ({(seller.sellerOpinions || []).length})
                          </button>
                        </div>
                        <h3 className="font-bold text-slate-900 line-clamp-1">{product.name}</h3>
                        <div className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded inline-block">
                          📸 Product Face ID 掃描：{product.scanScore} 分
                        </div>
                        {credit.light.key === 'YELLOW' && (
                          <div className="text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded">
                            🟡 近期退貨率偏高
                          </div>
                        )}
                        {credit.light.key === 'BLUE' && (
                          <div className="text-[11px] font-semibold text-sky-700 bg-sky-50 px-2 py-0.5 rounded">
                            🔵 沙盒新星・享有平台無條件退貨保障
                          </div>
                        )}
                        <div className="text-lg font-extrabold text-sky-700 pt-1">
                          NT$ {Number(product.price).toLocaleString()}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                        <div className="flex items-center border border-slate-300 rounded-lg">
                          <button
                            type="button"
                            onClick={() => setQty(product.id, getQty(product.id) - 1)}
                            className="px-2 py-1 text-xs font-bold hover:bg-slate-100"
                          >
                            -
                          </button>
                          <span className="px-2.5 text-xs font-mono font-bold">{getQty(product.id)}</span>
                          <button
                            type="button"
                            onClick={() => setQty(product.id, getQty(product.id) + 1)}
                            className="px-2 py-1 text-xs font-bold hover:bg-slate-100"
                          >
                            +
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => onAddToCart(product, getQty(product.id))}
                          className="flex-1 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold"
                        >
                          加入購物車
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'orders' && (
        <div className="space-y-6">
          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">📦 我的訂單紀錄</h2>
            {myOrders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-400">
                尚無訂單紀錄
              </div>
            ) : (
              myOrders.map((order) => (
                <div key={order.id} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs border-b border-slate-100 pb-2.5">
                    <div className="font-mono font-bold text-slate-800">
                      {order.id} ・ {order.sellerName}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                        {order.paymentStatus}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full font-bold ${
                          order.shippingStatus === 'cancelled' || order.shippingStatus === 'returned_refunded'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-sky-100 text-sky-800'
                        }`}
                      >
                        {order.shippingStatus === 'pending_shipment'
                          ? '待賣家出貨'
                          : order.shippingStatus === 'shipped'
                          ? `已出貨 (${order.carrier} ${order.trackingNumber})`
                          : order.shippingStatus === 'delivered'
                          ? `📬 物流已送達 (${order.carrier})`
                          : order.shippingStatus === 'cancelled'
                          ? '❌ 出貨前已取消・全額退款'
                          : order.shippingStatus === 'returned_refunded'
                          ? '💸 已核准退貨・完成退款'
                          : '✅ 已完成收貨'}
                      </span>
                      {order.payoutStatus === 'refunded_to_buyer' && (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                          💰 已退款 NT$ {Number(order.refundedAmount ?? order.totalAmount ?? 0).toLocaleString()}
                        </span>
                      )}
                      {order.buyerUnboxingResult && (
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-bold ${
                            order.buyerUnboxingResult.scanPassed
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {order.buyerUnboxingResult.scanPassed
                            ? `✅ 開箱驗貨通過 (${order.buyerUnboxingResult.scanScore}分)`
                            : `🚨 開箱異常 (${order.buyerUnboxingResult.scanScore}分)・已凍結款項`}
                        </span>
                      )}
                    </div>
                  </div>

                  {order.items.map((it) => (
                    <div key={it.productId} className="flex items-center justify-between text-sm">
                      <div className="flex items-center gap-3">
                        <img src={it.imageUrl} alt={it.name} className="w-12 h-12 rounded-lg object-cover border" />
                        <div>
                          <div className="font-semibold text-slate-800">{it.name}</div>
                          <div className="text-xs text-slate-500">數量：{it.qty} ・ 單價 NT$ {it.price.toLocaleString()}</div>
                        </div>
                      </div>
                      <div className="font-bold text-slate-900">
                        NT$ {(it.price * it.qty).toLocaleString()}
                      </div>
                    </div>
                  ))}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    {order.shippingStatus === 'cancelled' || order.shippingStatus === 'returned_refunded' ? (
                      <>
                        <span className="text-xs font-semibold text-slate-500">
                          {order.settlementNote || '此訂單已完成取消／退貨退款結案'}
                        </span>
                        {(() => {
                          const closedRet = closedReturns.find((r) => r.orderId === order.id);
                          return closedRet ? (
                            <button
                              type="button"
                              onClick={() => onOpenReturnChat(closedRet.id)}
                              className="px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1"
                            >
                              📁 檢視退貨結案紀錄 →
                            </button>
                          ) : null;
                        })()}
                      </>
                    ) : (
                      <>
                        {order.paymentMethod === 'BANK_TRANSFER' && order.paymentStatus === '待買家回填轉帳證明' && (
                          <button
                            type="button"
                            onClick={() => setTransferOrderId(order.id)}
                            className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold inline-flex items-center gap-1"
                          >
                            <Upload className="w-3.5 h-3.5" /> 回填轉帳後五碼與截圖
                          </button>
                        )}

                        {order.shippingStatus === 'pending_shipment' && onCancelOrder && (
                          <button
                            type="button"
                            onClick={() => onCancelOrder(order.id)}
                            className="px-3.5 py-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-rose-50 hover:border-rose-300 hover:text-rose-700 text-slate-700 text-xs font-bold inline-flex items-center gap-1"
                          >
                            <X className="w-3.5 h-3.5" /> 出貨前取消訂單（全額退款）
                          </button>
                        )}

                        {(order.shippingStatus === 'shipped' || order.shippingStatus === 'delivered') && (
                          <>
                            <button
                              type="button"
                              onClick={() => setUnboxingOrder(order)}
                              className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1"
                            >
                              <Camera className="w-3.5 h-3.5 text-sky-400" /> Product Face ID 開箱驗貨
                            </button>
                            <button
                              type="button"
                              onClick={() => onConfirmReceipt(order.id)}
                              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                            >
                              ✅ 確認收貨（無爭議結案）
                            </button>
                          </>
                        )}

                        {(() => {
                          const existingOpenReturn = activeReturns.find((r) => r.orderId === order.id);
                          return existingOpenReturn ? (
                            <button
                              type="button"
                              onClick={() => onOpenReturnChat(existingOpenReturn.id)}
                              className="px-3.5 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold inline-flex items-center gap-1"
                            >
                              <MessageSquare className="w-3.5 h-3.5" /> 查看進行中退貨單 ({existingOpenReturn.id}) →
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openReturnModal(order)}
                              className="px-3.5 py-1.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-700 hover:bg-rose-100 text-xs font-bold inline-flex items-center gap-1"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> 申請退貨／退款
                            </button>
                          );
                        })()}
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">💬 進行中退貨溝通商單（{activeReturns.length}）</h3>
              {activeReturns.length === 0 ? (
                <div className="text-xs text-slate-400 py-6 text-center">目前沒有進行中的退貨案件</div>
              ) : (
                activeReturns.map((t) => (
                  <div key={t.id} className="p-3 rounded-xl border border-sky-200 bg-sky-50/40 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-slate-800">{t.productName}</div>
                      <div className="text-slate-500">{t.id} ・ {t.reason}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenReturnChat(t.id)}
                      className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      <MessageSquare className="w-3.5 h-3.5" /> 進入退貨溝通室 →
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">📁 已完成結案退貨歷史（{closedReturns.length}）</h3>
              {closedReturns.length === 0 ? (
                <div className="text-xs text-slate-400 py-6 text-center">尚無已結案退貨紀錄</div>
              ) : (
                closedReturns.map((t) => (
                  <div key={t.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-slate-800">{t.productName}</div>
                      <div className="text-slate-500">{t.resolutionNote || '已完成判定結案'}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenReturnChat(t.id)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold shrink-0"
                    >
                      檢視結案紀錄
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {returnModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleReturnSubmit} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3.5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">申請單品退貨（{returnModalOrder.id}）</h3>
              <button type="button" onClick={() => setReturnModalOrder(null)}><X className="w-5 h-5" /></button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">選擇退貨商品</label>
              <select
                value={returnItemId}
                onChange={(e) => setReturnItemId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              >
                {returnModalOrder.items.map((it) => (
                  <option key={it.productId} value={it.productId}>{it.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">退貨原因（系統區分歸責方）</label>
              <select
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              >
                <option value="商品瑕疵／故障（歸責賣家）">商品瑕疵／故障（歸責賣家）</option>
                <option value="與賣場描述嚴重不符（歸責賣家）">與賣場描述嚴重不符（歸責賣家）</option>
                <option value="疑似假貨或空包彈（歸責賣家）">疑似假貨或空包彈（歸責賣家）</option>
                <option value="個人因素不喜歡／買錯規格（歸責買家）">個人因素不喜歡／買錯規格（歸責買家）</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                補充說明與舉證檔案
                {!returnReason.includes('歸責買家') && returnModalOrder.shippingStatus !== 'pending_shipment' && (
                  <span className="ml-1.5 text-rose-600 font-bold">
                    （*必傳：未拆封照片或完整開箱影片，系統將比對基準防偽檔）
                  </span>
                )}
              </label>
              <textarea
                rows={3}
                value={returnNote}
                onChange={(e) => setReturnNote(e.target.value)}
                placeholder="請說明問題狀況..."
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
              <input
                type="file"
                accept="image/*,video/*"
                onChange={async (e) => {
                  const up = await uploadMediaFile(e.target.files?.[0]);
                  setReturnMedia(up);
                  setReturnFormError('');
                }}
                className="mt-2 text-xs"
              />
              {returnMedia && (
                <div className="mt-1 text-xs text-emerald-700 font-semibold">
                  ✅ 已附加佐證：{returnMedia.name}
                </div>
              )}
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
              {buyerReturnStatus.freeReturnRevoked && returnReason.includes('歸責買家')
                ? '⚠️ 您近 30 天歸責買方退貨率超過 60%，本次個人因素退貨運費需由買家自行負擔。'
                : '✅ 依法享有鑑賞期免運費退貨保障；送出後將即時圈存貨款並進入雙軌溝通室。'}
            </div>
            {returnFormError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">
                {returnFormError}
              </div>
            )}
            <button type="submit" className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm">
              建立退貨工單並進入溝通室
            </button>
          </form>
        </div>
      )}

      {transferOrderId && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleTransferSubmit} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">回填測試轉帳後五碼（{transferOrderId}）</h3>
              <button type="button" onClick={() => setTransferOrderId(null)}><X className="w-5 h-5" /></button>
            </div>
            <input
              type="text"
              maxLength={5}
              value={last5Digits}
              onChange={(e) => setLast5Digits(e.target.value)}
              placeholder="輸入帳號後 5 碼（例如 12345）"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono"
              required
            />
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">上傳轉帳明細截圖</label>
              <input
                type="file"
                accept="image/*"
                onChange={async (e) => {
                  const up = await uploadMediaFile(e.target.files?.[0]);
                  setTransferShot(up?.url || null);
                }}
                className="text-xs"
              />
            </div>
            <button type="submit" className="w-full py-2.5 rounded-xl bg-sky-600 text-white font-bold text-sm">
              送出待管理員對帳
            </button>
          </form>
        </div>
      )}

      {unboxingOrder && (
        <ProductScannerModal
          mode="BUYER"
          productName={unboxingOrder.items[0]?.name}
          categoryCode={unboxingProduct?.categoryCode || 'cell phone'}
          sellerTxId={unboxingProduct?.scanTxId || ''}
          onScanComplete={(res) => {
            onSaveBuyerUnboxing(unboxingOrder.id, res);
            setUnboxingOrder(null);
          }}
          onClose={() => setUnboxingOrder(null)}
        />
      )}
    </div>
  );
}
