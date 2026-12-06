import React, { useState } from 'react';
import { X, Trash2, ShieldAlert, CreditCard, Truck, Landmark, ExternalLink } from 'lucide-react';
import { evaluateSellerTerms } from '../engines/creditEngine.js';
import { createEcpaySandboxOrder } from '../engines/apiClient.js';

export function CartDrawerModal({ cart, onUpdateQty, onRemove, onCheckout, onClose }) {
  const total = cart.reduce((acc, item) => acc + item.price * item.qty, 0);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex justify-end">
      <div className="bg-white w-full max-w-md h-full flex flex-col shadow-2xl">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-bold text-slate-900 text-base">🛒 購物車明細（支援多商品多數量）</h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {cart.length === 0 ? (
            <div className="text-center text-sm text-slate-400 py-16">購物車目前是空的</div>
          ) : (
            cart.map((item) => (
              <div
                key={item.productId}
                className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50"
              >
                <img
                  src={item.imageUrl}
                  alt={item.name}
                  className="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-sm text-slate-800 truncate">{item.name}</div>
                  <div className="text-xs text-sky-700 font-bold mt-0.5">
                    NT$ {item.price.toLocaleString()}
                  </div>
                  <div className="flex items-center gap-2 mt-2">
                    <button
                      type="button"
                      onClick={() => onUpdateQty(item.productId, item.qty - 1)}
                      className="w-6 h-6 rounded border border-slate-300 bg-white text-xs font-bold"
                    >
                      -
                    </button>
                    <span className="text-xs font-mono font-bold">{item.qty}</span>
                    <button
                      type="button"
                      onClick={() => onUpdateQty(item.productId, item.qty + 1)}
                      className="w-6 h-6 rounded border border-slate-300 bg-white text-xs font-bold"
                    >
                      +
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(item.productId)}
                  className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="p-4 border-t border-slate-200 bg-slate-50 space-y-3">
          <div className="flex items-center justify-between text-sm font-bold">
            <span>合計金額</span>
            <span className="text-lg text-sky-700">NT$ {total.toLocaleString()}</span>
          </div>
          <button
            type="button"
            disabled={cart.length === 0}
            onClick={onCheckout}
            className="w-full py-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold disabled:opacity-50"
          >
            前往安全收銀台結帳
          </button>
        </div>
      </div>
    </div>
  );
}

export function CheckoutCashierModal({
  cart,
  sellers,
  legalStandards,
  buyerReturnStatus,
  checkoutFraudCheck,
  currentUser,
  onConfirmOrder,
  onClose,
}) {
  const [recipientName, setRecipientName] = useState(currentUser.name || '');
  const [phone, setPhone] = useState('0912-345-678');
  const [address, setAddress] = useState('台北市信義區信義路五段 7 號');
  const [paymentMethod, setPaymentMethod] = useState('COD'); // COD | BANK_TRANSFER | ECPAY_SANDBOX
  const [ecpayCardLast4, setEcpayCardLast4] = useState('4311-9522-2222-2220');
  const [ecpayPayload, setEcpayPayload] = useState(null);
  const [ecpayLoading, setEcpayLoading] = useState(false);

  const sellerIds = Array.from(new Set(cart.map((c) => c.sellerId)));
  const total = cart.reduce((acc, item) => acc + item.price * item.qty, 0);

  const handleGenerateEcpaySign = async () => {
    setEcpayLoading(true);
    try {
      const itemSummary = cart.map((c) => `${c.name}x${c.qty}`).join('#');
      const res = await createEcpaySandboxOrder({
        order_id: `ORD${Date.now().toString().slice(-8)}`,
        total_amount: Math.round(total),
        item_name: itemSummary,
        client_back_url: typeof window !== 'undefined' ? window.location.origin : '',
      });
      setEcpayPayload(res);
    } finally {
      setEcpayLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!recipientName.trim() || !phone.trim() || !address.trim()) return;
    onConfirmOrder({
      recipient: { name: recipientName.trim(), phone: phone.trim(), address: address.trim() },
      paymentMethod,
      ecpayCardLast4,
      ecpayCheckMacValue: ecpayPayload?.params?.CheckMacValue || null,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <h3 className="font-bold text-slate-900">💳 盾信安全收銀台與白話文條款確認</h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 text-sm">
          {/* Phase 3 Device Fingerprint & Graph Anti-Fraud Gate */}
          {checkoutFraudCheck?.blocked && (
            <div className="p-4 rounded-xl border-2 border-rose-500 bg-rose-50 text-rose-900 text-xs space-y-1.5">
              <div className="font-bold text-sm flex items-center gap-1.5 text-rose-700">
                <ShieldAlert className="w-5 h-5" />
                結帳付款已被圖論反詐欺引擎強制攔截
              </div>
              <div>{checkoutFraudCheck.reason}</div>
            </div>
          )}

          {/* Buyer 30-day return rate matrix check */}
          <div
            className={`p-3.5 rounded-xl border text-xs ${
              buyerReturnStatus.freeReturnRevoked
                ? 'bg-rose-50 border-rose-300 text-rose-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            <div className="font-bold flex items-center gap-1.5">
              {buyerReturnStatus.freeReturnRevoked ? (
                <>
                  <ShieldAlert className="w-4 h-4 text-rose-600" />
                  🚫 免運退貨特權已暫時剝奪（您近 30 天歸責買方退貨率為 {buyerReturnStatus.returnRatePct}%，已超過 60% 門檻）
                </>
              ) : (
                <>
                  ✅ 買家信用正常（近 30 天歸責買方退貨率 {buyerReturnStatus.returnRatePct}%）— 完整享有平台免運退貨保障
                </>
              )}
            </div>
          </div>

          {/* Plain language return terms for each seller in cart */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">📜 結帳白話文退換貨條款摘要：</div>
            {sellerIds.map((sid) => {
              const s = sellers.find((x) => x.id === sid);
              if (!s) return null;
              const ev = evaluateSellerTerms(s.terms, s.terms.freeSupplement, legalStandards);
              return (
                <div key={sid} className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs space-y-1">
                  <div className="font-bold text-slate-800">{s.name}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {ev.plainTags.map((t, idx) => (
                      <span key={idx} className="px-2 py-0.5 rounded bg-white border border-slate-200">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Recipient info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">收件人姓名</label>
              <input
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">聯絡電話</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                required
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">收件地址 / 超商取貨門市</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                required
              />
            </div>
          </div>

          {/* Payment Options */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">選擇付款方式：</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setPaymentMethod('COD')}
                className={`p-3 rounded-xl border text-left text-xs ${
                  paymentMethod === 'COD'
                    ? 'border-sky-500 bg-sky-50 text-sky-900'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <Truck className="w-4 h-4 mb-1 text-sky-600" />
                <div className="font-bold">貨到付款</div>
                <div className="text-slate-500 mt-0.5">宅配 / 超商取貨付款</div>
              </button>

              <button
                type="button"
                onClick={() => setPaymentMethod('BANK_TRANSFER')}
                className={`p-3 rounded-xl border text-left text-xs ${
                  paymentMethod === 'BANK_TRANSFER'
                    ? 'border-sky-500 bg-sky-50 text-sky-900'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <Landmark className="w-4 h-4 mb-1 text-emerald-600" />
                <div className="font-bold">銀行轉帳（測試）</div>
                <div className="text-slate-500 mt-0.5">下單後回填後五碼＋截圖</div>
              </button>

              <button
                type="button"
                onClick={() => setPaymentMethod('ECPAY_SANDBOX')}
                className={`p-3 rounded-xl border text-left text-xs ${
                  paymentMethod === 'ECPAY_SANDBOX'
                    ? 'border-sky-500 bg-sky-50 text-sky-900'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <CreditCard className="w-4 h-4 mb-1 text-amber-600" />
                <div className="font-bold">綠界刷卡（沙盒簽章）</div>
                <div className="text-slate-500 mt-0.5">SHA-256 CheckMacValue</div>
              </button>
            </div>

            {paymentMethod === 'BANK_TRANSFER' && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-1">
                <div className="font-bold">⚠️ 系統測試展示用虛擬帳號（請勿真實匯款）：</div>
                <div className="font-mono">銀行代碼：822（測試銀行）｜ 帳號：0000-0000-0000-8888</div>
                <div>送出訂單後，請至「我的訂單」回填轉帳後五碼與上傳轉帳截圖，由管理員核帳放行。</div>
              </div>
            )}

            {paymentMethod === 'ECPAY_SANDBOX' && (
              <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-2">
                <div className="font-bold">綠界 ECPay Sandbox 官方測試環境（不會真實扣款）：</div>
                <input
                  type="text"
                  value={ecpayCardLast4}
                  onChange={(e) => setEcpayCardLast4(e.target.value)}
                  className="w-full px-3 py-1.5 border border-sky-300 rounded-lg bg-white font-mono"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={ecpayLoading}
                    onClick={handleGenerateEcpaySign}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold"
                  >
                    {ecpayLoading ? '正在向後端請求簽章...' : '產生真實綠界 SHA-256 CheckMacValue 簽章'}
                  </button>
                  {ecpayPayload?.status === 'ok' && (
                    <span className="text-emerald-700 font-mono font-bold">
                      ✅ 已簽章 ({ecpayPayload.merchant_trade_no})
                    </span>
                  )}
                  {ecpayPayload?.reason && (
                    <span className="text-rose-700">{ecpayPayload.reason}</span>
                  )}
                </div>

                {ecpayPayload?.status === 'ok' && ecpayPayload?.params && (
                  <div className="bg-white p-2.5 rounded-lg border border-sky-200 space-y-2">
                    <div className="font-mono text-[10px] break-all text-slate-600">
                      CheckMacValue: {ecpayPayload.params.CheckMacValue}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const f = document.createElement('form');
                        f.method = 'POST';
                        f.action = ecpayPayload.action_url;
                        f.target = '_blank';
                        Object.entries(ecpayPayload.params).forEach(([k, v]) => {
                          const inp = document.createElement('input');
                          inp.type = 'hidden';
                          inp.name = k;
                          inp.value = String(v);
                          f.appendChild(inp);
                        });
                        document.body.appendChild(f);
                        f.submit();
                        f.remove();
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded bg-sky-600 text-white font-semibold"
                    >
                      開新分頁前往綠界官方測試刷卡頁 <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-between">
            <div>
              <span className="text-xs text-slate-500">應付總金額</span>
              <div className="text-xl font-extrabold text-sky-700">NT$ {total.toLocaleString()}</div>
            </div>
            <button
              type="submit"
              disabled={Boolean(checkoutFraudCheck?.blocked)}
              className="px-6 py-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold shadow disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {checkoutFraudCheck?.blocked ? '🚫 偵測風險裝置已攔截結帳' : '確認送出訂單'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
