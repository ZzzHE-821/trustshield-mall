import React, { useState } from 'react';
import { ArrowLeft, Send, Paperclip, Lock, ShieldAlert, CheckCircle2, Scale, RotateCcw } from 'lucide-react';
import { uploadMediaFile } from '../engines/apiClient.js';

/**
 * Full-page Dual-Track Return Communication Room.
 * Navigated to by clicking a return ticket (never stacked beneath order lists).
 * Supports image & video uploads with inline preview, and auto-locks once closed.
 */
export default function ReturnChatPage({
  ticket,
  viewerRole, // 'buyer' | 'seller' | 'admin'
  viewerName,
  onSendBuyerSellerMsg,
  onEscalateOrSendPlatformMsg,
  onBuyerEscalate,
  onBuyerWithdraw,
  onSellerApproveReturn,
  onAdminArbitrate,
  onBack,
}) {
  const [bsText, setBsText] = useState('');
  const [bsMedia, setBsMedia] = useState(null);
  const [spText, setSpText] = useState('');
  const [spMedia, setSpMedia] = useState(null);

  if (!ticket) return null;

  const isClosed =
    ticket.status === 'closed_approved' ||
    ticket.status === 'closed_buyer_fault' ||
    ticket.status === 'closed_rejected' ||
    ticket.status === 'closed_withdrawn';

  const currentStep = isClosed ? 4 : ticket.status === 'escalated_to_admin' ? 3 : 2;

  const handleFilePick = async (e, setter) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const uploaded = await uploadMediaFile(file);
    setter(uploaded);
  };

  const handleSendBS = (e) => {
    e.preventDefault();
    if (isClosed || (!bsText.trim() && !bsMedia)) return;
    onSendBuyerSellerMsg(ticket.id, {
      senderRole: viewerRole,
      senderName: viewerName,
      text: bsText.trim(),
      media: bsMedia,
    });
    setBsText('');
    setBsMedia(null);
  };

  const handleSendSP = (e) => {
    e.preventDefault();
    if (isClosed || (!spText.trim() && !spMedia)) return;
    onEscalateOrSendPlatformMsg(ticket.id, {
      senderRole: viewerRole,
      senderName: viewerName,
      text: spText.trim(),
      media: spMedia,
    });
    setSpText('');
    setSpMedia(null);
  };

  const renderMedia = (media) => {
    if (!media || !media.url) return null;
    if (media.mediaType === 'video') {
      return (
        <video
          src={media.url}
          controls
          className="mt-2 max-w-xs rounded-lg border border-slate-200 bg-black"
        />
      );
    }
    return (
      <img
        src={media.url}
        alt={media.name || '舉證附件'}
        className="mt-2 max-w-xs max-h-48 object-cover rounded-lg border border-slate-200"
      />
    );
  };

  return (
    <div className="max-w-6xl mx-auto p-4 lg:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" /> 返回列表
        </button>

        <div className="flex items-center gap-2">
          <span className="text-xs font-mono bg-slate-100 px-2.5 py-1 rounded-lg text-slate-700">
            退貨單號：{ticket.id}
          </span>
          {isClosed ? (
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-slate-800 text-white text-xs font-bold">
              <Lock className="w-3.5 h-3.5" /> 已完成結案・聊天室已關閉
            </span>
          ) : ticket.status === 'escalated_to_admin' ? (
            <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-bold">
              ⚖️ 平台仲裁中
            </span>
          ) : (
            <span className="px-3 py-1 rounded-full bg-sky-100 text-sky-800 text-xs font-bold">
              💬 雙方溝通協調中
            </span>
          )}
        </div>
      </div>

      {/* Ticket Header Summary */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="text-xs space-y-1">
          <div className="text-sm font-bold text-slate-900">
            退貨商品：{ticket.productName}（訂單 {ticket.orderId}）
          </div>
          <div className="text-slate-600">
            買家：<strong>{ticket.buyerName}</strong> ｜ 賣家：<strong>{ticket.sellerName}</strong> ｜ 申請原因：
            <strong className="text-rose-600">{ticket.reason}</strong>
          </div>
          {ticket.resolutionNote && (
            <div className="text-emerald-700 font-semibold">結案結論：{ticket.resolutionNote}</div>
          )}
        </div>

        {/* Buyer controls: escalate to platform arbitration or withdraw return */}
        {viewerRole === 'buyer' && !isClosed && (
          <div className="flex flex-wrap gap-2">
            {ticket.status === 'negotiating' && onBuyerEscalate && (
              <button
                type="button"
                onClick={() => onBuyerEscalate(ticket.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold shadow-sm"
              >
                <Scale className="w-4 h-4" />
                ⚖️ 申請平台介入仲裁
              </button>
            )}
            {onBuyerWithdraw && (
              <button
                type="button"
                onClick={() => onBuyerWithdraw(ticket.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                ↩️ 撤回退貨申請
              </button>
            )}
          </div>
        )}

        {/* Seller quick approve button */}
        {viewerRole === 'seller' && !isClosed && (
          <button
            type="button"
            onClick={() => onSellerApproveReturn(ticket.id)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm"
          >
            <CheckCircle2 className="w-4 h-4" />
            同意買家退貨並關閉聊天室結案
          </button>
        )}

        {/* Admin arbitration controls */}
        {viewerRole === 'admin' && !isClosed && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onAdminArbitrate(ticket.id, 'closed_approved')}
              className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
            >
              維持歸責賣家（計入退貨率/50筆歸零）
            </button>
            <button
              type="button"
              onClick={() => onAdminArbitrate(ticket.id, 'closed_buyer_fault')}
              className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold"
            >
              改判歸責買家（保護賣家）
            </button>
            <button
              type="button"
              onClick={() => onAdminArbitrate(ticket.id, 'closed_rejected')}
              className="px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold"
            >
              駁回退貨申請
            </button>
          </div>
        )}
      </div>

      {/* 4-Step Return Progress Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {[
            { step: 1, label: '1. 買家送出退貨申請' },
            { step: 2, label: '2. 買賣雙方溝通協調' },
            { step: 3, label: '3. 平台雙軌舉證仲裁' },
            {
              step: 4,
              label:
                ticket.status === 'closed_rejected'
                  ? '4. 仲裁駁回並結案'
                  : ticket.status === 'closed_withdrawn'
                  ? '4. 買家撤回並結案'
                  : '4. 完成退款與結案',
            },
          ].map((s) => {
            const doneOrActive = currentStep >= s.step;
            return (
              <div
                key={s.step}
                className={`px-3 py-2 rounded-xl border font-bold text-center ${
                  doneOrActive
                    ? currentStep === s.step && !isClosed
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-slate-50 text-slate-400 border-slate-200'
                }`}
              >
                {s.label}
              </div>
            );
          })}
        </div>
      </div>

      {/* Dual Track Grid */}
      <div className={`grid grid-cols-1 ${viewerRole === 'buyer' ? '' : 'lg:grid-cols-2'} gap-5`}>
        {/* Track 1: Buyer <-> Seller */}
        <div className="bg-white rounded-2xl border border-slate-200 flex flex-col h-[520px] shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 bg-sky-50 font-bold text-sm text-sky-900">
            1️⃣ 買賣雙方退貨溝通區（支援上傳圖片與開箱影片）
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/50">
            {(ticket.buyerSellerMessages || []).map((msg) => (
              <div
                key={msg.id}
                className={`p-3 rounded-xl border text-xs max-w-[85%] ${
                  msg.senderRole === viewerRole
                    ? 'ml-auto bg-sky-600 text-white border-sky-600'
                    : 'bg-white text-slate-800 border-slate-200'
                }`}
              >
                <div className="font-bold opacity-85 mb-1">
                  {msg.senderName} ({msg.senderRole === 'buyer' ? '買家' : msg.senderRole === 'seller' ? '賣家' : '平台'})
                </div>
                {msg.text && <div className="leading-relaxed">{msg.text}</div>}
                {renderMedia(msg.media)}
              </div>
            ))}
          </div>

          {isClosed ? (
            <div className="p-3 bg-slate-100 text-center text-xs text-slate-500 font-semibold border-t border-slate-200">
              🔒 此退貨商單已完成判定結案，聊天室已自動鎖定關閉。
            </div>
          ) : (
            <form onSubmit={handleSendBS} className="p-3 border-t border-slate-200 bg-white space-y-2">
              {bsMedia && (
                <div className="text-xs text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg flex items-center justify-between">
                  <span>📎 已附加檔案：{bsMedia.name}</span>
                  <button type="button" onClick={() => setBsMedia(null)} className="text-rose-600 font-bold">
                    移除
                  </button>
                </div>
              )}
              <div className="flex items-center gap-2">
                <label className="p-2 rounded-xl border border-slate-300 hover:bg-slate-100 cursor-pointer text-slate-600" title="上傳照片或影片">
                  <Paperclip className="w-4 h-4" />
                  <input
                    type="file"
                    accept="image/*,video/*"
                    className="hidden"
                    onChange={(e) => handleFilePick(e, setBsMedia)}
                  />
                </label>
                <input
                  type="text"
                  value={bsText}
                  onChange={(e) => setBsText(e.target.value)}
                  placeholder="輸入溝通訊息或說明退貨狀況..."
                  className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-xs outline-none focus:ring-2 focus:ring-sky-500"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1"
                >
                  <Send className="w-3.5 h-3.5" /> 傳送
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Track 2: Seller <-> Platform Exclusive Evidence Channel (Hidden from Buyers) */}
        {viewerRole !== 'buyer' && (
          <div className="bg-white rounded-2xl border border-amber-300 flex flex-col h-[520px] shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-amber-200 bg-amber-50 font-bold text-sm text-amber-900 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-amber-600" />
              2️⃣ 賣家與平台退貨爭議處理區（僅賣家與管理員可見）
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-amber-50/20">
              {(ticket.sellerPlatformMessages || []).length === 0 ? (
                <div className="text-xs text-slate-400 text-center py-12">
                  若您認為買家惡意歸責或掉包，可在此處上傳封箱出貨錄影並申請平台介入仲裁（在此之前不會預先扣分）。
                </div>
              ) : (
                ticket.sellerPlatformMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`p-3 rounded-xl border text-xs max-w-[85%] ${
                      msg.senderRole === viewerRole
                        ? 'ml-auto bg-amber-600 text-white border-amber-600'
                        : 'bg-white text-slate-800 border-amber-200'
                    }`}
                  >
                    <div className="font-bold opacity-85 mb-1">
                      {msg.senderName} ({msg.senderRole === 'admin' ? '平台客服' : '賣家'})
                    </div>
                    {msg.text && <div className="leading-relaxed">{msg.text}</div>}
                    {renderMedia(msg.media)}
                  </div>
                ))
              )}
            </div>

            {isClosed ? (
              <div className="p-3 bg-slate-100 text-center text-xs text-slate-500 font-semibold border-t border-slate-200">
                🔒 仲裁已結案，平台處理通道已關閉。
              </div>
            ) : (
              <form onSubmit={handleSendSP} className="p-3 border-t border-amber-200 bg-white space-y-2">
                {spMedia && (
                  <div className="text-xs text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg flex items-center justify-between">
                    <span>📎 已附加舉證檔案：{spMedia.name}</span>
                    <button type="button" onClick={() => setSpMedia(null)} className="text-rose-600 font-bold">
                      移除
                    </button>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <label className="p-2 rounded-xl border border-amber-300 hover:bg-amber-50 cursor-pointer text-amber-700" title="上傳封箱影片或照片給平台">
                    <Paperclip className="w-4 h-4" />
                    <input
                      type="file"
                      accept="image/*,video/*"
                      className="hidden"
                      onChange={(e) => handleFilePick(e, setSpMedia)}
                    />
                  </label>
                  <input
                    type="text"
                    value={spText}
                    onChange={(e) => setSpText(e.target.value)}
                    placeholder="提交舉證說明給平台管理員並申請介入..."
                    className="flex-1 px-3 py-2 border border-amber-300 rounded-xl text-xs outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1"
                  >
                    申請介入
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
