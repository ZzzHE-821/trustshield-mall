import React, { useEffect, useState } from 'react';
import {
  Scale,
  FileCheck,
  Landmark,
  BookOpen,
  ShieldAlert,
  Cpu,
  Clock,
  RotateCcw,
  Globe,
  Search,
  Network,
  Unlock,
  Lock,
  UserCheck,
  ZoomIn,
  X,
} from 'lucide-react';
import { INTEGRATION_FLAGS, ENV, setCustomPythonApiUrl } from '../config/env.js';
import { fetchBackendCrawlLogs, fetchBackendScanHistory } from '../engines/apiClient.js';
import { computeBuyerReturnStatus } from '../engines/creditEngine.js';
import { runInternalStoreNlpAudit } from '../engines/nlpComplianceEngine.js';
import { evaluateYellowAppealEvidence } from '../engines/yellowAppealEngine.js';
import AntiFraudGraphPanel from './AntiFraudGraphPanel.jsx';

export default function AdminCenter({
  users = [],
  sellers,
  products,
  sellerCreditMap,
  orders,
  returns,
  certSubmissions,
  legalStandards,
  antiFraudGraph,
  currentDeviceFingerprint,
  onOpenReturnChat,
  onReviewCert,
  onConfirmBankTransfer,
  onUpdateLegalStandards,
  onTriggerCounterfeitRed,
  onUnbanSeller,
  onToggleBanBuyer,
  onRestoreBuyerFreeReturn,
  onUnbanGhostComment,
  onAdjudicateYellowAppeal,
  onRunSettlement,
  onResetToCleanState,
  onCrawlTargetOpinion,
  onBatchCrawlAll,
  onSimulateFraudRing,
  onClearFraudRing,
  onUnlinkAccountDevice,
  onDeleteCustomAccount,
}) {
  const [adminTab, setAdminTab] = useState('disputes'); // disputes | certs | bank | legal | crawler | system
  const [legalDraft, setLegalDraft] = useState(legalStandards);

  // Admin Crawler Center state
  const [crawlTargetType, setCrawlTargetType] = useState('seller'); // 'seller' | 'product'
  const [crawlTargetId, setCrawlTargetId] = useState(sellers[0]?.id || '');
  const [crawlKeyword, setCrawlKeyword] = useState(sellers[0]?.name || '');
  const [crawlingNow, setCrawlingNow] = useState(false);
  const [crawlSummary, setCrawlSummary] = useState('');
  const [backendLogs, setBackendLogs] = useState([]);
  const [scanLogs, setScanLogs] = useState([]);
  const [siteNlpAuditResults, setSiteNlpAuditResults] = useState([]);
  const [customApiInput, setCustomApiInput] = useState(ENV.PYTHON_API_URL || '');
  const [certReviewNotes, setCertReviewNotes] = useState({});
  const [zoomCertImg, setZoomCertImg] = useState(null);

  const yellowAppealSellers = sellers.filter((s) => s.yellowAppealActive);

  useEffect(() => {
    if (adminTab === 'crawler') {
      fetchBackendCrawlLogs().then(setBackendLogs);
    }
    if (adminTab === 'system') {
      fetchBackendScanHistory().then(setScanLogs);
    }
  }, [adminTab]);

  const handleTargetTypeChange = (nextType) => {
    setCrawlTargetType(nextType);
    if (nextType === 'seller') {
      const s = sellers[0];
      setCrawlTargetId(s?.id || '');
      setCrawlKeyword(s?.name || '');
    } else {
      const p = (products || [])[0];
      setCrawlTargetId(p?.id || '');
      setCrawlKeyword(p?.name || '');
    }
  };

  const handleTargetSelectionChange = (id) => {
    setCrawlTargetId(id);
    if (crawlTargetType === 'seller') {
      const s = sellers.find((x) => x.id === id);
      if (s) setCrawlKeyword(s.name);
    } else {
      const p = (products || []).find((x) => x.id === id);
      if (p) setCrawlKeyword(p.name);
    }
  };

  const pendingReturns = returns.filter(
    (r) => !['closed_approved', 'closed_buyer_fault', 'closed_rejected', 'closed_withdrawn'].includes(r.status)
  );
  const closedReturns = returns.filter((r) =>
    ['closed_approved', 'closed_buyer_fault', 'closed_rejected', 'closed_withdrawn'].includes(r.status)
  );

  const buyerUsers = (users || []).filter((u) => u.role === 'buyer');
  const restrictedSellers = (sellers || []).filter((s) => {
    const c = sellerCreditMap[s.id];
    return c?.light?.key === 'RED' || s.yellowAppealActive || s.fastPayoutRevoked;
  });
  const restrictedBuyersCount = buyerUsers.filter((b) => {
    const st = computeBuyerReturnStatus(b.id, orders, returns, b);
    return Boolean(b.banned) || st.freeReturnRevoked;
  }).length;
  const totalRestrictedCount = restrictedSellers.length + restrictedBuyersCount;

  const pendingBankOrders = orders.filter(
    (o) => o.paymentMethod === 'BANK_TRANSFER' && o.paymentStatus === '待管理員對帳'
  );

  const pendingCerts = certSubmissions.filter((c) => c.status === 'pending_admin_review');

  const handleSaveLegal = (e) => {
    e.preventDefault();
    onUpdateLegalStandards({
      ...legalDraft,
      coolingDays: Number(legalDraft.coolingDays),
      refundDays: Number(legalDraft.refundDays),
    });
  };

  return (
    <div className="max-w-6xl mx-auto p-4 lg:p-6 space-y-6">
      <div className="bg-slate-900 text-white rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold">🛡️ 平台風控中台與最高仲裁中心</h2>
          <p className="text-xs text-slate-300 mt-0.5">
            管理員專屬：退貨爭議裁決、源頭憑證人工覆核、轉帳對帳放行、自動撥款結算排程與雲端法定標準維護
          </p>
        </div>
        <div className="flex gap-3 text-xs">
          <span className="px-3 py-1.5 rounded-xl bg-slate-800">進行中退貨：{pendingReturns.length}</span>
          <span className="px-3 py-1.5 rounded-xl bg-slate-800">待審憑證：{pendingCerts.length}</span>
          <span className="px-3 py-1.5 rounded-xl bg-slate-800">待對帳訂單：{pendingBankOrders.length}</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 bg-white p-2 rounded-2xl border border-slate-200 shadow-sm text-xs sm:text-sm">
        <button
          type="button"
          onClick={() => setAdminTab('disputes')}
          className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 ${
            adminTab === 'disputes' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Scale className="w-4 h-4" /> 退貨爭議仲裁 ({pendingReturns.length})
        </button>
        <button
          type="button"
          onClick={() => setAdminTab('certs')}
          className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 ${
            adminTab === 'certs' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <FileCheck className="w-4 h-4" /> 憑證覆核 ({pendingCerts.length})
        </button>
        <button
          type="button"
          onClick={() => setAdminTab('bank')}
          className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 ${
            adminTab === 'bank' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Landmark className="w-4 h-4" /> 轉帳對帳確認 ({pendingBankOrders.length})
        </button>
        <button
          type="button"
          onClick={() => setAdminTab('legal')}
          className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 ${
            adminTab === 'legal' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <BookOpen className="w-4 h-4" /> 法定標準庫 (v{legalStandards.version})
        </button>
        <button
          type="button"
          onClick={() => setAdminTab('crawler')}
          className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 ${
            adminTab === 'crawler' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Globe className="w-4 h-4" /> 網路輿情爬蟲中心
        </button>
        <button
          type="button"
          onClick={() => setAdminTab('antifraud')}
          className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 ${
            adminTab === 'antifraud' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Network className="w-4 h-4" /> 裝置指紋與圖論防刷
        </button>
        <button
          type="button"
          onClick={() => setAdminTab('unban')}
          className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 ${
            adminTab === 'unban' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Unlock className="w-4 h-4 text-emerald-500" /> 帳號封鎖與解封管理 ({totalRestrictedCount})
        </button>
        <button
          type="button"
          onClick={() => setAdminTab('system')}
          className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 ${
            adminTab === 'system' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Cpu className="w-4 h-4" /> 結算排程、API 與重置
        </button>
      </div>

      {adminTab === 'disputes' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">⚖️ 待仲裁／進行中退貨案件</h3>
            {pendingReturns.length === 0 ? (
              <div className="text-xs text-slate-400 py-8 text-center">無待仲裁退貨案件</div>
            ) : (
              pendingReturns.map((t) => (
                <div key={t.id} className="p-3 rounded-xl border border-amber-200 bg-amber-50/40 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-slate-800">{t.productName}</div>
                    <div className="text-slate-500">
                      {t.buyerName} vs {t.sellerName} ・ {t.status === 'escalated_to_admin' ? '🚨 賣家申請介入' : '溝通中'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenReturnChat(t.id)}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold shrink-0"
                  >
                    檢視雙軌證據並裁決 →
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">📁 已結案仲裁歸檔（{closedReturns.length}）</h3>
            {closedReturns.length === 0 ? (
              <div className="text-xs text-slate-400 py-8 text-center">尚無已結案紀錄</div>
            ) : (
              closedReturns.map((t) => (
                <div key={t.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-slate-800">{t.productName}</div>
                    <div className="text-slate-500">{t.resolutionNote}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenReturnChat(t.id)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold"
                  >
                    檢視
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Yellow Light 72-Hour Appeal Auto-Benchmark Adjudication Queue */}
          <div className="lg:col-span-2 bg-white rounded-2xl border border-amber-300 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              🟡 黃燈 72 小時申訴基準比對與裁決佇列（{yellowAppealSellers.length}）
            </h3>
            {yellowAppealSellers.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">目前無黃燈警示待申訴裁決賣家</div>
            ) : (
              yellowAppealSellers.map((ys) => {
                const sProds = (products || []).filter((p) => p.sellerId === ys.id);
                const sRets = (returns || []).filter((r) => r.sellerId === ys.id);
                const comparison = evaluateYellowAppealEvidence({
                  seller: ys,
                  sellerProducts: sProds,
                  relatedReturns: sRets,
                });
                return (
                  <div key={ys.id} className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/40 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900 text-sm">{ys.name}</span>
                        <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold">
                          {ys.yellowAppealStatus === 'pending_adjudication' ? '⏳ 已送出申訴待裁決' : '🕒 72h 申訴期限內'}
                        </span>
                      </div>
                      <span className="font-semibold text-indigo-800">
                        自動比對建議：{comparison.recommendedOutcome === 'approve' ? '建議通過解除黃燈' : '建議駁回並撤銷極速撥款'}
                      </span>
                    </div>
                    <div className="text-slate-700 bg-white p-2.5 rounded-lg border border-amber-100">
                      {comparison.analysisSummary}
                    </div>
                    {ys.yellowAppealNotes && (
                      <div className="text-slate-700">賣家申訴說明：{ys.yellowAppealNotes}</div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onAdjudicateYellowAppeal && onAdjudicateYellowAppeal(ys.id, true)}
                        className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                      >
                        ✅ 裁決申訴通過（解除黃燈並更新基準）
                      </button>
                      <button
                        type="button"
                        onClick={() => onAdjudicateYellowAppeal && onAdjudicateYellowAppeal(ys.id, false)}
                        className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold"
                      >
                        ❌ 裁決申訴失敗（扣 8 分＋撤銷極速撥款特權）
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {adminTab === 'certs' && (() => {
        const reviewedCerts = certSubmissions.filter((c) => c.status !== 'pending_admin_review');

        const renderCertCard = (c) => {
          const preCheckStatus = c.apiResult?.status;
          const certDelta = c.certType === 'GOOGLE_MAPS' ? 5 : Number(c.apiResult?.credit_delta || 10);
          const noteVal = certReviewNotes[c.id] || '';
          const preBadge =
            preCheckStatus === 'verified'
              ? {
                  cls: 'bg-emerald-100 text-emerald-800 border-emerald-200',
                  text: '🏛️ 政府資料庫自動初查通過（建議核准）',
                }
              : preCheckStatus === 'rejected'
                ? {
                    cls: 'bg-rose-100 text-rose-800 border-rose-200',
                    text: '⚠️ 系統自動初查異常／格式不符（建議駁回）',
                  }
                : {
                    cls: 'bg-amber-100 text-amber-800 border-amber-200',
                    text: '🔍 待人工核對憑證原件',
                  };

          return (
            <div
              key={c.id}
              className={`p-4 rounded-xl border space-y-3 text-xs ${
                c.status === 'pending_admin_review'
                  ? 'border-amber-300 bg-amber-50/30'
                  : 'border-slate-200 bg-slate-50/50'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5 flex-1 min-w-[240px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-slate-900">
                      {c.sellerName} ・ [{c.certType}] 編號：{c.certNumber}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${preBadge.cls}`}>
                      {preBadge.text}
                    </span>
                  </div>
                  <div className="text-slate-600">{c.apiResult?.reason || '已送交系統查核'}</div>
                  {c.apiResult?.gov_record && (
                    <div className="p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-700 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-900">
                        <span>🏛️ {c.apiResult.gov_record.source}</span>
                        {c.apiResult.gov_record.source_url && (
                          <a
                            href={c.apiResult.gov_record.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sky-600 hover:underline font-semibold"
                          >
                            官方資料庫查詢 ↗
                          </a>
                        )}
                      </div>
                      {c.apiResult.gov_record.certificate_no && (
                        <div>
                          證書：<span className="font-mono font-bold">{c.apiResult.gov_record.certificate_no}</span> ・ 申請人：
                          {c.apiResult.gov_record.applicant} ・ {c.apiResult.gov_record.cert_status}（{c.apiResult.gov_record.expiry_date}）
                        </div>
                      )}
                      {c.apiResult.gov_record.company_name && (
                        <div>
                          登記名稱：{c.apiResult.gov_record.company_name}（統編 <span className="font-mono">{c.apiResult.gov_record.tax_id}</span> ・ {c.apiResult.gov_record.status}）
                        </div>
                      )}
                    </div>
                  )}
                  {c.adminReviewNote && (
                    <div className="text-[11px] text-indigo-800 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-lg font-medium">
                      📝 管理員審核備註：{c.adminReviewNote}
                    </div>
                  )}
                </div>

                {c.imageBase64 && (
                  <button
                    type="button"
                    onClick={() =>
                      setZoomCertImg({
                        title: `${c.sellerName} ・ [${c.certType}] ${c.certNumber}`,
                        src: c.imageBase64,
                      })
                    }
                    className="group relative shrink-0 rounded-lg border border-slate-300 overflow-hidden bg-white"
                    title="點擊放大檢視憑證圖片"
                  >
                    <img src={c.imageBase64} alt="憑證原件" className="w-32 h-24 object-contain p-1" />
                    <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-slate-900/80 text-white text-[10px] inline-flex items-center gap-0.5">
                      <ZoomIn className="w-2.5 h-2.5" /> 放大
                    </span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
                <input
                  type="text"
                  value={noteVal}
                  onChange={(e) =>
                    setCertReviewNotes((prev) => ({ ...prev, [c.id]: e.target.value }))
                  }
                  placeholder="輸入審核備註（選填：如核對統一編號、憑證印鑑或補件說明）..."
                  className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                />

                {c.status === 'pending_admin_review' ? (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onReviewCert(c.id, true, noteVal)}
                      className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-sm"
                    >
                      ✅ 核准通過 (+{certDelta} 分)
                    </button>
                    <button
                      type="button"
                      onClick={() => onReviewCert(c.id, false, noteVal)}
                      className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold shadow-sm"
                    >
                      ❌ 駁回申請
                    </button>
                  </div>
                ) : c.status === 'verified' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                      ✅ 管理員已核准 (+{certDelta}分)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onReviewCert(c.id, false, noteVal || '管理員複查撤銷核准並改為駁回')
                      }
                      className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 font-bold"
                    >
                      ↩️ 撤銷核准改駁回
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-full bg-rose-100 text-rose-800 font-bold">
                      ❌ 管理員已駁回
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onReviewCert(c.id, true, noteVal || '管理員人工複查改判核准')
                      }
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                    >
                      ✅ 改判核准通過 (+{certDelta} 分)
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        };

        return (
          <div className="space-y-5">
            <div className="bg-white rounded-2xl border border-amber-300 p-5 space-y-3 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  ⏳ 待管理員審核源頭憑證佇列（{pendingCerts.length} 件待審）
                </h3>
                <span className="text-xs text-slate-500">
                  賣家上傳憑證並完成政府資料庫自動初查後，需經管理員核准才正式發放 +10 / +5 分
                </span>
              </div>
              {pendingCerts.length === 0 ? (
                <div className="text-xs text-slate-400 py-8 text-center">目前無待審核源頭憑證</div>
              ) : (
                <div className="space-y-3">{pendingCerts.map(renderCertCard)}</div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-sm">
              <h3 className="text-sm font-bold text-slate-900">
                📁 已完成憑證審核歸檔（{reviewedCerts.length}）
              </h3>
              {reviewedCerts.length === 0 ? (
                <div className="text-xs text-slate-400 py-6 text-center">尚無已完成審核紀錄</div>
              ) : (
                <div className="space-y-3">{reviewedCerts.map(renderCertCard)}</div>
              )}
            </div>
          </div>
        );
      })()}

      {adminTab === 'bank' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">🏦 銀行轉帳對帳確認佇列</h3>
          {pendingBankOrders.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">目前無待對帳之銀行轉帳訂單</div>
          ) : (
            pendingBankOrders.map((o) => (
              <div key={o.id} className="p-4 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div>
                  <div className="font-bold text-slate-900">
                    {o.id} ・ 買家 {o.buyerName} ・ 金額 NT$ {o.totalAmount.toLocaleString()}
                  </div>
                  <div className="text-slate-600 mt-1">
                    帳號後五碼：<strong className="font-mono text-sky-700">{o.transferProof?.last5Digits}</strong>
                  </div>
                  {o.transferProof?.screenshot && (
                    <img src={o.transferProof.screenshot} alt="轉帳截圖" className="w-32 h-24 object-cover rounded border mt-2" />
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onConfirmBankTransfer(o.id)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                >
                  ✅ 確認收到款項並放行賣家出貨
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {adminTab === 'legal' && (
        <div className="space-y-5 text-xs">
          <form onSubmit={handleSaveLegal} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">
              📜 雲端台灣網購 6 大法定標準維護（儲存後立即同步全站賣家模板並批次重算分數）
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">1. 法定最低鑑賞期（天）</label>
                <input
                  type="number"
                  value={legalDraft.coolingDays}
                  onChange={(e) => setLegalDraft((d) => ({ ...d, coolingDays: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">2. 法定退貨運費負擔</label>
                <select
                  value={legalDraft.returnShippingOwner}
                  onChange={(e) => setLegalDraft((d) => ({ ...d, returnShippingOwner: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="seller">賣家全額負擔</option>
                  <option value="buyer">買家負擔</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">3. 法定最晚退款期限（天）</label>
                <input
                  type="number"
                  value={legalDraft.refundDays}
                  onChange={(e) => setLegalDraft((d) => ({ ...d, refundDays: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <div>4. 拆封檢視權：允許合理檢視</div>
              <div>5. 7 大合理例外情事：需事前明確告知</div>
              <div>6. 法定必載聯絡資訊與禁止霸王條款</div>
            </div>
            <button type="submit" className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold">
              儲存並發布新版法定標準（批次重算所有賣家條款分）
            </button>
          </form>

          {/* Full-Site Internal NLP Compliance Periodic Scanner */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  🔍 全站內部 NLP 定期掃描（條款 ＋ 全店商品圖文 ＋ 客服退貨對話紀錄）
                </h3>
                <p className="text-slate-500 mt-0.5">
                  自動抓出隱含「特價不退」、「拆封概不退」、「加 Line 私下匯款」等違規文字並定位違規賣家。
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setSiteNlpAuditResults(
                    sellers.map((s) => ({
                      sellerId: s.id,
                      sellerName: s.name,
                      ...runInternalStoreNlpAudit(s, products, returns),
                    }))
                  )
                }
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
              >
                執行全站賣場內部 NLP 掃描
              </button>
            </div>
            {siteNlpAuditResults.length > 0 && (
              <div className="space-y-2">
                {siteNlpAuditResults.map((res) => (
                  <div
                    key={res.sellerId}
                    className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                      res.passed ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    <div>
                      <strong>{res.sellerName}</strong>（掃描 {res.scannedItemsCount} 處內容）
                      {res.violations.map((v, i) => (
                        <div key={i} className="text-[11px] mt-0.5">
                          • [{v.source}｜{v.targetName}] {v.ruleLabel}：{v.excerpt}
                        </div>
                      ))}
                    </div>
                    <span className="font-bold">
                      {res.passed ? '✅ 0 違規' : `🚨 檢出 ${res.violationCount} 項違規`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {adminTab === 'antifraud' && (
        <AntiFraudGraphPanel
          graph={antiFraudGraph}
          currentDeviceFingerprint={currentDeviceFingerprint}
          products={products}
          sellers={sellers}
          onSimulateFraudRing={onSimulateFraudRing}
          onClearFraudRing={onClearFraudRing}
          onUnbanGhostComment={onUnbanGhostComment}
          onUnlinkAccountDevice={onUnlinkAccountDevice}
          onDeleteCustomAccount={onDeleteCustomAccount}
        />
      )}

      {adminTab === 'unban' && (
        <div className="space-y-5 text-xs">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Unlock className="w-4 h-4 text-emerald-600" /> 賣家停權／紅燈封鎖與解封權限管理
                </h3>
                <p className="text-slate-500 mt-0.5">
                  管理員擁有最高解封權限：可撤銷紅燈停權紀錄（空包彈／重大違規裁決）、解除黃燈警示與極速撥款撤銷限制，並恢復凍結訂單與前台商品顯示。
                </p>
              </div>
              <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-700 font-bold">
                受限賣家數：{restrictedSellers.length}
              </span>
            </div>

            <div className="space-y-2.5">
              {sellers.map((s) => {
                const c = sellerCreditMap[s.id];
                if (!c) return null;
                const isRestricted = c.light.key === 'RED' || s.yellowAppealActive || s.fastPayoutRevoked;
                return (
                  <div
                    key={s.id}
                    className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                      c.light.key === 'RED'
                        ? 'border-rose-300 bg-rose-50/60'
                        : isRestricted
                        ? 'border-amber-300 bg-amber-50/40'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`px-2.5 py-0.5 rounded-full font-bold border ${c.light.badgeClass}`}>
                          {c.light.icon} {c.light.label} ({c.score}分)
                        </span>
                        <strong className="text-slate-900 text-sm">{s.name}</strong>
                        {s.fastPayoutRevoked && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-semibold">
                            ⚠️ 極速撥款已撤銷
                          </span>
                        )}
                        {s.yellowAppealActive && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                            🕒 黃燈 72h 觀察／申訴中
                          </span>
                        )}
                        {s.adminUnbannedAt && !isRestricted && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                            ✅ 曾由管理員解封恢復
                          </span>
                        )}
                      </div>
                      <div className="text-slate-500">
                        帳號 ID：<span className="font-mono">{s.id}</span> ・ 累計無爭議訂單：{s.totalCleanOrders || 0} 筆
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {isRestricted && onUnbanSeller && (
                        <button
                          type="button"
                          onClick={() => onUnbanSeller(s.id)}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 shadow-sm"
                        >
                          <Unlock className="w-3.5 h-3.5" /> 解除封鎖／恢復營業
                        </button>
                      )}
                      {c.light.key !== 'RED' && (
                        <button
                          type="button"
                          onClick={() => onTriggerCounterfeitRed(s.id)}
                          className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" /> 封鎖賣家（紅燈 -20分）
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <UserCheck className="w-4 h-4 text-sky-600" /> 買家帳號封鎖／解封與免運退貨資格恢復
                </h3>
                <p className="text-slate-500 mt-0.5">
                  可對異常買家執行帳號停權或解除封鎖，並恢復因退貨率超標被剝奪之免運退貨資格。
                </p>
              </div>
              <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-700 font-bold">
                買家總數：{buyerUsers.length}（受限 {restrictedBuyersCount}）
              </span>
            </div>

            {buyerUsers.length === 0 ? (
              <div className="text-slate-400 text-center py-6">目前無註冊買家帳號</div>
            ) : (
              <div className="space-y-2.5">
                {buyerUsers.map((b) => {
                  const retStatus = computeBuyerReturnStatus(b.id, orders, returns, b);
                  return (
                    <div
                      key={b.id}
                      className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                        b.banned ? 'border-rose-300 bg-rose-50/60' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="text-slate-900 text-sm">{b.name}</strong>
                          <span className="text-slate-500 font-mono">({b.email})</span>
                          {b.banned ? (
                            <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white font-bold">
                              🔒 帳號已停權封鎖
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                              ✅ 帳號正常
                            </span>
                          )}
                          {retStatus.freeReturnRevoked ? (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                              🚫 已剝奪免運退貨（歸責買方 {retStatus.returnRatePct}%）
                            </span>
                          ) : retStatus.adminRestored ? (
                            <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 font-semibold">
                              🔓 管理員已恢復免運資格
                            </span>
                          ) : null}
                        </div>
                        <div className="text-slate-500">
                          近 30 天訂單：{retStatus.totalOrders} 筆 ｜ 歸責買方退貨：{retStatus.returnCount} 筆（{retStatus.returnRatePct}%）
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {retStatus.freeReturnRevoked && onRestoreBuyerFreeReturn && (
                          <button
                            type="button"
                            onClick={() => onRestoreBuyerFreeReturn(b.id)}
                            className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold inline-flex items-center gap-1"
                          >
                            <Unlock className="w-3.5 h-3.5" /> 恢復免運退貨資格
                          </button>
                        )}
                        {onToggleBanBuyer &&
                          (b.banned ? (
                            <button
                              type="button"
                              onClick={() => onToggleBanBuyer(b.id, false)}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 shadow-sm"
                            >
                              <Unlock className="w-3.5 h-3.5" /> 解封買家帳號
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onToggleBanBuyer(b.id, true)}
                              className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1"
                            >
                              <Lock className="w-3.5 h-3.5" /> 停權封鎖買家
                            </button>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {adminTab === 'crawler' && (
        <div className="space-y-5 text-xs">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  🌐 全網輿情爬蟲控制台（PTT 文章＋推文 / Dcard / Threads / Mobile01 / 台灣新聞）
                </h3>
                <p className="text-slate-500 mt-0.5">
                  可直接指定賣家或商品，透過後端爬蟲抓回網路真實評論並經語意過濾寫入對應目標與五燈獎評分
                </p>
              </div>
              <button
                type="button"
                disabled={crawlingNow}
                onClick={async () => {
                  if (!onBatchCrawlAll) return;
                  setCrawlingNow(true);
                  setCrawlSummary('正在批次爬取所有常駐賣家與上架商品的網路評論...');
                  try {
                    const msg = await onBatchCrawlAll();
                    setCrawlSummary(msg);
                    fetchBackendCrawlLogs().then(setBackendLogs);
                  } finally {
                    setCrawlingNow(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50"
              >
                ⚡ 一鍵批次爬取所有賣家與商品網路評論
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">目標類型</label>
                <select
                  value={crawlTargetType}
                  onChange={(e) => handleTargetTypeChange(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="seller">賣家評論（寫入賣場評價）</option>
                  <option value="product">商品評論（寫入指定商品）</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  選擇{crawlTargetType === 'seller' ? '賣家' : '商品'}
                </label>
                <select
                  value={crawlTargetId}
                  onChange={(e) => handleTargetSelectionChange(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  {(crawlTargetType === 'seller' ? sellers : products || []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">搜尋關鍵字（可自訂真實商品/品牌詞）</label>
                <input
                  type="text"
                  value={crawlKeyword}
                  onChange={(e) => setCrawlKeyword(e.target.value)}
                  placeholder="例如：iPhone 15、MacBook Air"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="button"
                disabled={crawlingNow || !crawlTargetId || !crawlKeyword.trim()}
                onClick={async () => {
                  if (!onCrawlTargetOpinion) return;
                  setCrawlingNow(true);
                  setCrawlSummary('');
                  try {
                    const msg = await onCrawlTargetOpinion(crawlTargetType, crawlTargetId, crawlKeyword.trim());
                    setCrawlSummary(msg);
                    fetchBackendCrawlLogs().then(setBackendLogs);
                  } finally {
                    setCrawlingNow(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Search className="w-4 h-4" />
                {crawlingNow ? '爬取中...' : '🚀 立即爬取網路評論'}
              </button>
            </div>

            {crawlSummary && (
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 font-semibold">
                {crawlSummary}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900">📜 後端爬蟲歷史執行紀錄（來自 GET /api/crawl-logs）</h3>
            {backendLogs.length === 0 ? (
              <div className="text-slate-400 py-6 text-center">尚無後端爬蟲執行紀錄，點擊上方按鈕即可立即爬取</div>
            ) : (
              <div className="space-y-2">
                {backendLogs.map((log, i) => (
                  <div key={i} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-slate-900">
                        [{log.target_type === 'seller' ? '賣家' : '商品'}] 關鍵字「{log.keyword}」
                      </span>
                      <div className="text-slate-500 mt-0.5">
                        各來源筆數：
                        {Object.entries(log.source_stats || {})
                          .map(([k, v]) => `${k} ${v}`)
                          .join(' ・ ')}
                      </div>
                    </div>
                    <div className="text-right font-mono">
                      <span className="text-emerald-700 font-bold">採納 {log.accepted_count}</span>
                      {' / '}
                      <span className="text-rose-600 font-bold">過濾 {log.rejected_count}</span>
                      {' ・ '}
                      <span className="text-slate-700">扣分 -{log.deduction}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Yellow Light 72-Hour Appeal Auto-Benchmark Adjudication Queue */}
          <div className="lg:col-span-2 bg-white rounded-2xl border border-amber-300 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              🟡 黃燈 72 小時申訴基準比對與裁決佇列（{yellowAppealSellers.length}）
            </h3>
            {yellowAppealSellers.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">目前無黃燈警示待申訴裁決賣家</div>
            ) : (
              yellowAppealSellers.map((ys) => {
                const sProds = (products || []).filter((p) => p.sellerId === ys.id);
                const sRets = (returns || []).filter((r) => r.sellerId === ys.id);
                const comparison = evaluateYellowAppealEvidence({
                  seller: ys,
                  sellerProducts: sProds,
                  relatedReturns: sRets,
                });
                return (
                  <div key={ys.id} className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/40 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900 text-sm">{ys.name}</span>
                        <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold">
                          {ys.yellowAppealStatus === 'pending_adjudication' ? '⏳ 已送出申訴待裁決' : '🕒 72h 申訴期限內'}
                        </span>
                      </div>
                      <span className="font-semibold text-indigo-800">
                        自動比對建議：{comparison.recommendedOutcome === 'approve' ? '建議通過解除黃燈' : '建議駁回並撤銷極速撥款'}
                      </span>
                    </div>
                    <div className="text-slate-700 bg-white p-2.5 rounded-lg border border-amber-100">
                      {comparison.analysisSummary}
                    </div>
                    {ys.yellowAppealNotes && (
                      <div className="text-slate-700">賣家申訴說明：{ys.yellowAppealNotes}</div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onAdjudicateYellowAppeal && onAdjudicateYellowAppeal(ys.id, true)}
                        className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                      >
                        ✅ 裁決申訴通過（解除黃燈並更新基準）
                      </button>
                      <button
                        type="button"
                        onClick={() => onAdjudicateYellowAppeal && onAdjudicateYellowAppeal(ys.id, false)}
                        className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold"
                      >
                        ❌ 裁決申訴失敗（扣 8 分＋撤銷極速撥款特權）
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {adminTab === 'system' && (
        <div className="space-y-5">
          {/* Settlement Scheduler */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                📸 Product Face ID 掃描評分回傳紀錄（後端即時接收並計入賣家 10% 信用加分）
              </h3>
              <button
                type="button"
                onClick={() => fetchBackendScanHistory().then(setScanLogs)}
                className="px-3 py-1 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 font-semibold text-slate-700"
              >
                重新讀取掃描紀錄
              </button>
            </div>
            {scanLogs.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-3 py-2">時間 / 報告 ID</th>
                      <th className="px-3 py-2">模式 / 商品</th>
                      <th className="px-3 py-2 text-center">掃描總分</th>
                      <th className="px-3 py-2 text-center">後台 10% 加分</th>
                      <th className="px-3 py-2">後端驗證摘要</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {scanLogs.slice(0, 12).map((log, i) => (
                      <tr key={log.transaction_id || i}>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          <div>{(log.saved_at || '').slice(0, 19).replace('T', ' ')}</div>
                          <div className="text-[10px] text-slate-400">{log.transaction_id}</div>
                        </td>
                        <td className="px-3 py-2">
                          <span className="font-bold text-slate-900">[{log.operation_mode}]</span> {log.model}
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-bold text-sky-700">
                          {log.scan_score ?? '--'} 分
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-bold text-emerald-700">
                          +{log.dynamic_ten_percent_delta ?? 0} 分
                        </td>
                        <td className="px-3 py-2 text-slate-600">{log.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {(products || []).map((p) => {
                const sc = p.scanScore;
                const creditEntry = sellerCreditMap[p.sellerId]?.auditEntries?.find(
                  (a) => a.ruleCode === 'PRODUCT_SCAN_10PCT'
                );
                return (
                  <div key={p.id} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-800 truncate">{p.name}</div>
                      <div className="text-[10px] text-slate-500 font-mono truncate">{p.scanTxId || '未掃描'}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`font-mono font-bold ${p.scanPassed ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {sc ?? '--'} 分
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {creditEntry ? `10% 欄 +${creditEntry.effectiveDelta} 分` : '未計入'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-sky-600" /> 動態圈存極速撥款與 T+15 自動結算排程
            </h3>
            <p className="text-slate-500">
              依據訂單狀態執行結算：送達滿 24 小時且無退貨觸發金盾 90% / 綠燈 80% 極速撥款（受 90 天日均 3 倍上限管制）；藍燈/黃燈或滿 15 天解鎖全額。
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onRunSettlement(0)}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold"
              >
                立即執行即時結算
              </button>
              <button
                type="button"
                onClick={() => onRunSettlement(24)}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold"
              >
                ⏱️ 模擬推進 +24 小時（驗證極速撥款）
              </button>
              <button
                type="button"
                onClick={() => onRunSettlement(15 * 24)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              >
                ⏱️ 模擬推進 +15 天（驗證 T+15 全額解鎖）
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2 text-xs">
            <h3 className="text-sm font-bold text-slate-900">🔌 外部真實 API 串接狀態總覽</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
              <div className="p-3 rounded-xl border bg-slate-50 space-y-1.5">
                <div className="text-slate-500">Product Face ID 後端</div>
                <div className="font-bold">
                  {INTEGRATION_FLAGS.hasPythonApi ? `✅ ${ENV.PYTHON_API_URL}` : '⚠️ 未設定 VITE_PYTHON_API_URL'}
                </div>
                <div className="flex items-center gap-1 pt-1">
                  <input
                    type="text"
                    value={customApiInput}
                    onChange={(e) => setCustomApiInput(e.target.value)}
                    placeholder="填入 Render/本機 API 網址"
                    className="flex-1 min-w-0 px-2 py-1 border border-slate-300 rounded bg-white text-[11px] font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setCustomPythonApiUrl(customApiInput);
                      window.location.reload();
                    }}
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-semibold shrink-0"
                  >
                    套用並重載
                  </button>
                </div>
              </div>
              <div className="p-3 rounded-xl border bg-slate-50">
                <div className="text-slate-500">Gemini 語意 / OCR</div>
                <div className="font-bold mt-1">
                  {INTEGRATION_FLAGS.hasGeminiKey ? '✅ 已填入 API Key' : '⚠️ 本地規則模式'}
                </div>
              </div>
              <div className="p-3 rounded-xl border bg-slate-50">
                <div className="text-slate-500">跨瀏覽器共享資料庫</div>
                <div className="font-bold mt-1">
                  {INTEGRATION_FLAGS.hasFirebase
                    ? '✅ 雲端 Firestore 連線'
                    : INTEGRATION_FLAGS.hasPythonApi
                      ? '✅ FastAPI 共享資料庫 (/api/state)'
                      : '⚠️ 僅本機 localStorage'}
                </div>
              </div>
              <div className="p-3 rounded-xl border bg-slate-50">
                <div className="text-slate-500">Cloudinary 影音儲存</div>
                <div className="font-bold mt-1">
                  {INTEGRATION_FLAGS.hasCloudinary ? '✅ 已啟用雲端儲存' : '⚠️ 本地預覽模式'}
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">🚨 全站賣家五燈獎監控與重大違規裁決 / 解封</h3>
              <button
                type="button"
                onClick={onResetToCleanState}
                className="px-3.5 py-1.5 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 font-bold inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> 重置為預設初始資料（常駐賣家＋空白測試賣家）
              </button>
            </div>
            {sellers.map((s) => {
              const c = sellerCreditMap[s.id];
              if (!c) return null;
              const isRestricted = c.light.key === 'RED' || s.yellowAppealActive || s.fastPayoutRevoked;
              return (
                <div key={s.id} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className={`px-2.5 py-0.5 rounded-full font-bold border mr-2 ${c.light.badgeClass}`}>
                      {c.light.icon} {c.light.label} ({c.score}分)
                    </span>
                    <strong className="text-slate-900">{s.name}</strong>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {isRestricted && onUnbanSeller && (
                      <button
                        type="button"
                        onClick={() => onUnbanSeller(s.id)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1"
                      >
                        <Unlock className="w-3.5 h-3.5" /> 解封賣家（解除紅燈／限制）
                      </button>
                    )}
                    {c.light.key !== 'RED' && (
                      <button
                        type="button"
                        onClick={() => onTriggerCounterfeitRed(s.id)}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" /> 裁決空包彈/假貨 (-20分並鎖定紅燈)
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {zoomCertImg && (
        <div
          onClick={() => setZoomCertImg(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-3xl w-full p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="text-sm font-bold text-slate-900">{zoomCertImg.title}</span>
              <button
                type="button"
                onClick={() => setZoomCertImg(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={zoomCertImg.src}
              alt={zoomCertImg.title}
              className="w-full max-h-[75vh] object-contain rounded-xl bg-slate-50"
            />
          </div>
        </div>
      )}
    </div>
  );
}
