import React, { useState } from 'react';
import { Bell, ShoppingCart, ShieldCheck, LogOut, Eye } from 'lucide-react';

export default function Navbar({
  currentUser,
  activeView,
  setActiveView,
  sellers,
  impersonatedSellerId,
  setImpersonatedSellerId,
  cartCount,
  onOpenCart,
  notifications,
  onMarkAllRead,
  onLogout,
}) {
  const [showNotifs, setShowNotifs] = useState(false);

  const myNotifs = (notifications || []).filter((n) => {
    if (currentUser.role === 'admin') return true;
    if (currentUser.role === 'buyer') {
      return n.targetRole === 'buyer' && n.targetUserId === currentUser.id;
    }
    if (currentUser.role === 'seller') {
      return n.targetRole === 'seller' && n.targetSellerId === currentUser.sellerId;
    }
    return false;
  });

  const unreadCount = myNotifs.filter((n) => !n.read).length;

  return (
    <header className="sticky top-0 z-40 shadow-sm">
      {/* Admin-only top view switcher bar — hidden for buyers and sellers */}
      {currentUser.role === 'admin' && (
        <div className="bg-slate-900 text-slate-100 px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Eye className="w-3.5 h-3.5 text-amber-400" />
            <span className="font-semibold text-amber-300">管理員專屬全視角切換列：</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveView('admin')}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  activeView === 'admin'
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                🛡️ 管理員後台
              </button>
              <button
                type="button"
                onClick={() => setActiveView('seller')}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  activeView === 'seller'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                🏪 賣家視角
              </button>
              <button
                type="button"
                onClick={() => setActiveView('buyer')}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  activeView === 'buyer'
                    ? 'bg-sky-500 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                🛍️ 買家前台
              </button>
            </div>
          </div>

          {activeView === 'seller' && (
            <div className="flex items-center gap-2">
              <span className="text-slate-400">檢視賣場：</span>
              <select
                value={impersonatedSellerId}
                onChange={(e) => setImpersonatedSellerId(e.target.value)}
                className="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-white"
              >
                {sellers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* Bright main navigation bar */}
      <div className="bg-white border-b border-slate-200 px-4 lg:px-8 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <span className="font-bold text-slate-900 text-base">盾信電商 TrustShield</span>
            <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
              {currentUser.role === 'buyer'
                ? '買家購物前台'
                : currentUser.role === 'seller'
                ? '賣家專屬管理中心'
                : '管理員全權控管'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {activeView === 'buyer' && (
            <button
              type="button"
              onClick={onOpenCart}
              className="relative flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 text-sm font-semibold border border-sky-200"
            >
              <ShoppingCart className="w-4 h-4" />
              購物車
              {cartCount > 0 && (
                <span className="px-1.5 py-0.5 text-xs rounded-full bg-sky-600 text-white font-bold">
                  {cartCount}
                </span>
              )}
            </button>
          )}

          {/* Global Notification Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowNotifs((v) => !v);
                if (!showNotifs && unreadCount > 0) onMarkAllRead(myNotifs.map((n) => n.id));
              }}
              className="relative p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700"
              title="即時系統通知中心"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            {showNotifs && (
              <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-2xl shadow-xl border border-slate-200 p-3 z-50">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                  <span className="font-bold text-sm text-slate-800">即時風控與訂單通知</span>
                  <button
                    type="button"
                    onClick={() => setShowNotifs(false)}
                    className="text-xs text-slate-400 hover:text-slate-600"
                  >
                    關閉
                  </button>
                </div>
                <div className="max-h-72 overflow-y-auto space-y-2">
                  {myNotifs.length === 0 ? (
                    <div className="text-xs text-slate-400 py-6 text-center">目前沒有新通知</div>
                  ) : (
                    myNotifs.slice(0, 15).map((n) => (
                      <div
                        key={n.id}
                        className={`p-2.5 rounded-xl border text-xs ${
                          n.read
                            ? 'bg-slate-50 border-slate-100 text-slate-600'
                            : 'bg-sky-50 border-sky-200 text-slate-800'
                        }`}
                      >
                        <div className="font-semibold mb-0.5">{n.title}</div>
                        <div className="text-slate-600 leading-relaxed">{n.message}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="hidden sm:flex flex-col text-right text-xs">
            <span className="font-semibold text-slate-800">{currentUser.name}</span>
            <span className="text-slate-400">{currentUser.email}</span>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-600"
          >
            <LogOut className="w-3.5 h-3.5" />
            登出
          </button>
        </div>
      </div>
    </header>
  );
}
