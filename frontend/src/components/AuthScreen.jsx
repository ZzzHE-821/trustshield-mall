import React, { useEffect, useState } from 'react';
import { ShieldCheck, UserPlus, LogIn, Sparkles, Upload, X, Megaphone } from 'lucide-react';
import { uploadMediaFile } from '../engines/apiClient.js';

export default function AuthScreen({ onLogin, onRegister }) {
  const [showPromoModal, setShowPromoModal] = useState(true);
  const promoImgSrc = `${import.meta.env.BASE_URL}sop-promo.jpg`;
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('buyer'); // public registration only buyer | seller
  const [taxId, setTaxId] = useState('');
  const [bizDoc, setBizDoc] = useState(null);
  const [idCardDoc, setIdCardDoc] = useState(null);
  const [livenessSelfie, setLivenessSelfie] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!showPromoModal) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setShowPromoModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showPromoModal]);

  const handleAutofill = (demoEmail, demoPwd) => {
    setMode('login');
    setEmail(demoEmail);
    setPassword(demoPwd);
    setError('');
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (mode === 'login') {
      const res = onLogin(email.trim(), password);
      if (!res.ok) setError(res.error);
    } else {
      if (!name.trim() || !email.trim() || password.length < 4) {
        setError('請完整填寫名稱、Email 與至少 4 碼密碼');
        return;
      }
      if (role === 'seller') {
        if (taxId.trim() && !/^\d{8}$/.test(taxId.trim())) {
          setError('若有填寫公司統一編號，請輸入正確 8 碼數字（個人賣家可留空）');
          return;
        }
        if (!idCardDoc || !livenessSelfie) {
          setError('依第一階段 KYC 規定：賣家註冊需上傳身分證件及活體自拍驗證照才建立帳號檔案（營業登記證明與統編為選填）');
          return;
        }
      }
      const res = onRegister({
        email: email.trim(),
        password,
        name: name.trim(),
        role,
        taxId: taxId.trim(),
        kycDocs:
          role === 'seller'
            ? {
                bizDocUrl: bizDoc?.url || '',
                idCardDocUrl: idCardDoc?.url || '',
                liveSnapshot: livenessSelfie?.url || '',
                challengeCode: String(Math.floor(1000 + Math.random() * 9000)),
                verifiedAt: new Date().toISOString(),
              }
            : null,
      });
      if (!res.ok) setError(res.error);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-sky-50 via-white to-amber-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 p-7">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-11 h-11 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">盾信電商 TrustShield Mall</h1>
            <p className="text-xs text-slate-500">電商信任與防禦閉環平台・嚴格角色權限隔離</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-xl mb-5">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
            }}
            className={`py-2 rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 transition ${
              mode === 'login'
                ? 'bg-white text-sky-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <LogIn className="w-4 h-4" />
            帳號登入
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError('');
            }}
            className={`py-2 rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 transition ${
              mode === 'register'
                ? 'bg-white text-sky-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <UserPlus className="w-4 h-4" />
            註冊新帳號
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  註冊身分（管理員不開放前台註冊）
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setRole('buyer')}
                    className={`py-2 px-3 rounded-lg border text-sm font-medium ${
                      role === 'buyer'
                        ? 'border-sky-500 bg-sky-50 text-sky-800'
                        : 'border-slate-200 text-slate-600'
                    }`}
                  >
                    🛍️ 一般買家
                  </button>
                  <button
                    type="button"
                    onClick={() => setRole('seller')}
                    className={`py-2 px-3 rounded-lg border text-sm font-medium ${
                      role === 'seller'
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 text-slate-600'
                    }`}
                  >
                    🏪 開通賣家 (60分沙盒)
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {role === 'seller' ? '賣場名稱 / 企業名稱' : '會員暱稱'}
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={role === 'seller' ? '例如：星辰數位專賣店' : '例如：王小明'}
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-sky-500 outline-none"
                />
              </div>
              {role === 'seller' && (
                <div className="space-y-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs">
                  <div className="font-bold text-amber-900">
                    🛡️ 第一階段雙重 KYC（通過後才建立賣家 60 分藍燈沙盒檔案）：
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      公司統一編號（選填・公司行號請填 8 碼）
                    </label>
                    <input
                      type="text"
                      maxLength={8}
                      value={taxId}
                      onChange={(e) => setTaxId(e.target.value)}
                      placeholder="個人賣家可留空；公司請填 8 碼如 24581920"
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-sm bg-white font-mono"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="flex items-center gap-1 px-2.5 py-2 border border-slate-300 rounded-lg bg-white cursor-pointer hover:bg-slate-50">
                      <Upload className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                      <span className="truncate">{bizDoc ? `✅ ${bizDoc.name}` : '營業登記證 (選填)'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => setBizDoc(await uploadMediaFile(e.target.files?.[0]))}
                      />
                    </label>
                    <label className="flex items-center gap-1 px-2.5 py-2 border border-slate-300 rounded-lg bg-white cursor-pointer hover:bg-slate-50">
                      <Upload className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                      <span className="truncate">{idCardDoc ? `✅ ${idCardDoc.name}` : '身分證件 *'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => setIdCardDoc(await uploadMediaFile(e.target.files?.[0]))}
                      />
                    </label>
                    <label className="flex items-center gap-1 px-2.5 py-2 border border-slate-300 rounded-lg bg-white cursor-pointer hover:bg-slate-50">
                      <Upload className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="truncate">{livenessSelfie ? `✅ ${livenessSelfie.name}` : '活體自拍驗證 *'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="user"
                        className="hidden"
                        onChange={async (e) => setLivenessSelfie(await uploadMediaFile(e.target.files?.[0]))}
                      />
                    </label>
                  </div>
                </div>
              )}
            </>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">電子信箱</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-sky-500 outline-none"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">密碼</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="請輸入密碼"
              className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-sky-500 outline-none"
              required
            />
          </div>

          {error && (
            <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            className="w-full py-2.5 bg-sky-600 hover:bg-sky-700 text-white font-semibold rounded-xl shadow-sm transition"
          >
            {mode === 'login' ? '登入平台' : '建立帳號並自動登入'}
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-slate-200">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mb-2.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            快速體驗一鍵代入測試帳號（密碼皆為 demo1234）
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => handleAutofill('buyer@demo.com', 'demo1234')}
              className="py-1.5 px-2 text-xs font-medium rounded-lg border border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100"
            >
              🛍️ 買家體驗
            </button>
            <button
              type="button"
              onClick={() => handleAutofill('seller@demo.com', 'demo1234')}
              className="py-1.5 px-2 text-xs font-medium rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
            >
              🏪 賣家體驗
            </button>
            <button
              type="button"
              onClick={() => handleAutofill('admin@demo.com', 'demo1234')}
              className="py-1.5 px-2 text-xs font-medium rounded-lg border border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200"
            >
              🛡️ 管理員
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowPromoModal(true)}
            className="mt-3 w-full py-2 px-3 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition"
          >
            <Megaphone className="w-3.5 h-3.5 text-amber-600" />
            📢 查看「電商信任與防禦閉環 SOP」導覽公告
          </button>
        </div>
      </div>

      {showPromoModal && (
        <div
          onClick={() => setShowPromoModal(false)}
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-4xl w-full overflow-hidden shadow-2xl border border-slate-200"
          >
            <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-bold">
                <Megaphone className="w-4 h-4 text-amber-400" />
                <span>🛡️ 平台制度導覽・電商信任與防禦閉環 SOP</span>
              </div>
              <button
                type="button"
                aria-label="關閉廣告"
                onClick={() => setShowPromoModal(false)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-600 text-slate-200 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-slate-900 flex items-center justify-center">
              <img
                src={promoImgSrc}
                alt="電商信任與防禦閉環 SOP"
                className="w-full max-h-[75vh] object-contain"
              />
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-600">
                點擊右上角 ✕、視窗外部或按下 <kbd className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 font-mono">ESC</kbd> 即可關閉廣告視窗
              </span>
              <button
                type="button"
                onClick={() => setShowPromoModal(false)}
                className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-sm transition"
              >
                關閉廣告並前往登入
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
