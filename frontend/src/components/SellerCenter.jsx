import React, { useEffect, useMemo, useState } from 'react';
import {
  Package,
  PlusCircle,
  Wallet,
  FileCheck,
  ScrollText,
  MessageSquare,
  AlertTriangle,
  Eye,
  Truck,
  CheckCircle2,
  Circle,
  Search,
} from 'lucide-react';
import { SANDBOX_REQUIREMENTS, evaluateSellerTerms, scanClauseWithNlp } from '../engines/creditEngine.js';
import { buildProductOpinionReport } from '../engines/opinionEngine.js';
import { runInternalStoreNlpAudit } from '../engines/nlpComplianceEngine.js';
import { getYellowCountdown } from '../engines/yellowAppealEngine.js';
import { verifySourceCertApi, uploadMediaFile } from '../engines/apiClient.js';
import { CATEGORY_BENCHMARKS } from '../data/seedData.js';
import ProductScannerModal from './ProductScannerModal.jsx';
import SellerKycPanel from './SellerKycPanel.jsx';
import OpinionReportPanel from './OpinionReportPanel.jsx';

export default function SellerCenter({
  seller,
  creditState,
  products,
  orders,
  returns,
  certSubmissions,
  legalStandards,
  onOpenLightModal,
  onViewProductReport,
  onCompleteKyc,
  onCreateProduct,
  onUpdateProductScan,
  onShipOrder,
  onMarkDelivered,
  onSubmitCert,
  onSaveTerms,
  onOpenReturnChat,
  onSubmitYellowAppeal,
  onCrawlSellerOpinion,
}) {
  const [sellerTab, setSellerTab] = useState('compliance'); // default to onboarding/compliance when brand new
  const [carrierByOrder, setCarrierByOrder] = useState({});
  const [trackingByOrder, setTrackingByOrder] = useState({});

  // Add Product + Original Product Face ID Scanner state
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [newProdName, setNewProdName] = useState('');
  const [newProdCat, setNewProdCat] = useState('cell phone');
  const [newProdPrice, setNewProdPrice] = useState('24900');
  const [newProdDesc, setNewProdDesc] = useState('');
  const [rescanProduct, setRescanProduct] = useState(null);
  const [showScannerModal, setShowScannerModal] = useState(false);

  // Source Cert upload state
  const [certType, setCertType] = useState('BSMI');
  const [certNumber, setCertNumber] = useState('');
  const [certImage, setCertImage] = useState('');
  const [certMsg, setCertMsg] = useState('');
  const [lastCertResult, setLastCertResult] = useState(null);
  const [verifyingCert, setVerifyingCert] = useState(false);

  // Terms Template state (Schema-driven from Cloud legalStandards)
  const [termsDraft, setTermsDraft] = useState(seller.terms);
  const [termsMsg, setTermsMsg] = useState('');
  const [appealText, setAppealText] = useState('');
  const [appealMedia, setAppealMedia] = useState(null);
  const [nlpAuditReport, setNlpAuditReport] = useState(null);
  const [sellerCrawlKw, setSellerCrawlKw] = useState(seller.name || '');
  const [sellerCrawling, setSellerCrawling] = useState(false);
  const [sellerCrawlNotice, setSellerCrawlNotice] = useState('');

  useEffect(() => {
    setTermsDraft(seller.terms);
    setSellerCrawlKw(seller.name || '');
  }, [seller.id, seller.name, seller.terms, legalStandards.version]);

  const sellerOpinionReport = useMemo(
    () => buildProductOpinionReport(seller.sellerOpinions || []),
    [seller.sellerOpinions]
  );

  const myProducts = products.filter((p) => p.sellerId === seller.id);
  const myOrders = orders.filter((o) => o.sellerId === seller.id);
  const myReturns = returns.filter((r) => r.sellerId === seller.id);
  const myCerts = (certSubmissions || []).filter((c) => c.sellerId === seller.id);

  const unboxingAnomalyOrders = myOrders.filter(
    (o) =>
      o.buyerUnboxingResult &&
      o.buyerUnboxingResult.scanScore !== null &&
      o.buyerUnboxingResult.scanScore !== undefined &&
      (!o.buyerUnboxingResult.scanPassed || Number(o.buyerUnboxingResult.scanScore) < 60)
  );
  const yellowCountdown = getYellowCountdown(seller.yellowAppealDeadline);

  const closedReturnStatuses = ['closed_approved', 'closed_buyer_fault', 'closed_rejected', 'closed_withdrawn'];
  const activeReturns = myReturns.filter((r) => !closedReturnStatuses.includes(r.status));
  const closedReturns = myReturns.filter((r) => closedReturnStatuses.includes(r.status));

  const termsPreview = useMemo(
    () => evaluateSellerTerms(termsDraft, termsDraft.freeSupplement, legalStandards),
    [termsDraft, legalStandards]
  );

  const dailyFastCap = Math.round(Number(seller.dailyAvgRevenue90d || 0) * 3);
  const fastCapRemaining = Math.max(0, dailyFastCap - Number(seller.fastPayoutUsedToday || 0));

  // Onboarding checklist status
  const hasVerifiedCert = myCerts.some((c) => c.status === 'verified') ||
    creditState.auditEntries.some((a) => a.ruleCode === 'SOURCE_CERT');
  const hasSavedTermsBonus = creditState.auditEntries.some((a) => a.ruleCode === 'FRIENDLY_TERMS');
  const hasScannedProduct = myProducts.some((p) => p.scanPassed && p.scanScore !== null);

  const handleCertFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const uploaded = await uploadMediaFile(file);
    setCertImage(uploaded?.url || '');
  };

  const handleCertSubmit = async (e) => {
    e.preventDefault();
    if (!certNumber.trim()) return;
    setVerifyingCert(true);
    setCertMsg('');
    try {
      const result = await verifySourceCertApi({
        cert_type: certType,
        cert_number: certNumber.trim(),
        seller_tax_id: seller.taxId || '',
        seller_name: seller.name,
        image_base64: certImage,
      });
      onSubmitCert(seller.id, {
        certType,
        certNumber: certNumber.trim(),
        imageBase64: certImage,
        apiResult: result,
      });
      setCertMsg(
        `${result.reason || '已完成系統查核'}（已送交管理員「憑證覆核」佇列，核准後正式發放加分）`
      );
      setLastCertResult(result);
      setCertNumber('');
      setCertImage('');
    } finally {
      setVerifyingCert(false);
    }
  };

  const handleTermsSave = async (e) => {
    e.preventDefault();
    setTermsMsg('');
    let evalRes = evaluateSellerTerms(termsDraft, termsDraft.freeSupplement, legalStandards);
    if (!evalRes.valid) {
      setTermsMsg(`❌ 送出遭攔截：${evalRes.error}`);
      return;
    }
    const aiNlp = await scanClauseWithNlp(termsDraft.freeSupplement, legalStandards);
    if (aiNlp?.hasViolation) {
      evalRes = {
        ...evalRes,
        bonusDelta: 0,
        predatoryViolation: (aiNlp.violations || []).join('、') || 'AI 偵測疑似霸王條款',
      };
    }
    const resMsg = onSaveTerms(seller.id, termsDraft, evalRes);
    setTermsMsg(resMsg);
  };

  const handleStartAddWithScan = (e) => {
    e.preventDefault();
    if (!seller.kycVerified) {
      alert('請先完成第一階段「雙重 eKYC 與活體辨識驗證」，才能進行商品掃描與上架！');
      return;
    }
    if (!newProdName.trim()) return;
    setRescanProduct(null);
    setShowScannerModal(true);
  };

  const handleScanCompletedForListing = (scanResult) => {
    setShowScannerModal(false);
    if (
      scanResult.scanScore === null ||
      scanResult.scanScore === undefined ||
      !scanResult.scanPassed ||
      scanResult.scanScore < 60
    ) {
      setRescanProduct(null);
      alert(
        `❌ Product Face ID 系統掃描未通過（${scanResult.scanScore ?? '未取得'} 分，門檻需 ≥ 60 分且通過同產品驗證）！\n原因：${scanResult.scanSummary}\n請重新實拍掃描通過後才能上架。`
      );
      return;
    }

    const resolvedCover =
      scanResult.officialCoverUrl || Object.values(scanResult.faceThumbnails || {})[0] || '';

    if (rescanProduct && onUpdateProductScan) {
      onUpdateProductScan(seller.id, rescanProduct.id, {
        imageUrl: resolvedCover || rescanProduct.imageUrl || '',
        scanScore: scanResult.scanScore,
        scanPassed: scanResult.scanPassed,
        scanTxId: scanResult.scanTxId,
        scanSummary: scanResult.scanSummary || `Product Face ID 掃描通過（${scanResult.scanScore} 分）`,
        scanFaceThumbnails: scanResult.faceThumbnails || {},
        officialReferenceImages: scanResult.officialReferenceImages || {},
        scanReport: scanResult.scanReport || null,
        isUserCreatedNew: true,
        disableAutoCrawl: true,
      });
      setRescanProduct(null);
      return;
    }

    onCreateProduct(seller.id, {
      name: newProdName.trim(),
      categoryCode: newProdCat,
      productType: 'standard',
      price: Number(newProdPrice || 1000),
      description: newProdDesc.trim() || '賣家實拍建檔通過商品',
      imageUrl: resolvedCover,
      scanScore: scanResult.scanScore,
      scanPassed: scanResult.scanPassed,
      scanTxId: scanResult.scanTxId,
      scanSummary: scanResult.scanSummary || `Product Face ID 掃描通過（${scanResult.scanScore} 分）`,
      scanFaceThumbnails: scanResult.faceThumbnails || {},
      officialReferenceImages: scanResult.officialReferenceImages || {},
      scanReport: scanResult.scanReport || null,
      isUserCreatedNew: true,
      disableAutoCrawl: true,
    });
    setShowAddProduct(false);
    setNewProdName('');
    setNewProdDesc('');
  };

  const tabs = [
    { id: 'compliance', label: '🛡️ 認證建檔、條款與錢包', icon: Wallet },
    { id: 'products', label: `🛍️ 商品掃描上架與輿情 (${myProducts.length})`, icon: Eye },
    { id: 'seller_reviews', label: `💬 賣家評論與網路爬蟲 (${(seller.sellerOpinions || []).length})`, icon: MessageSquare },
    { id: 'orders', label: `📦 訂單與出貨管理 (${myOrders.length})`, icon: Package },
    { id: 'returns', label: `⚖️ 退貨溝通與退貨率 (${activeReturns.length})`, icon: MessageSquare },
  ];

  const payoutLabel = (status) => {
    switch (status) {
      case 'settled_full':
        return '✅ 已全額結算入帳';
      case 'fast_paid_90':
        return '🌟 90% 極速撥款已入帳';
      case 'fast_paid_80':
        return '🟢 80% 極速撥款已入帳';
      case 'frozen_dispute':
        return '🚨 爭議/異常凍結圈存';
      case 'held_escrow':
        return '⏳ T+15 鑑賞期圈存中';
      default:
        return '📦 待出貨結算';
    }
  };

  return (
    <div className="max-w-6xl mx-auto p-4 lg:p-6 space-y-6">
      {/* Phase 3 Immediate Unboxing Anomaly Alert Banner */}
      {unboxingAnomalyOrders.length > 0 && (
        <div className="bg-rose-50 border-2 border-rose-400 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-900 shadow-sm">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
            <div>
              <div className="font-bold text-sm text-rose-800">
                🚨 開箱防偽比對異常警示：共有 {unboxingAnomalyOrders.length} 筆訂單已自動暫停撥款並凍結圈存！
              </div>
              <div className="mt-0.5">
                買家開箱拍攝比對第 2 階段基準防偽檔未通過（低於 60 分），系統已自動立案（訂單：
                {unboxingAnomalyOrders.map((o) => o.id).join('、')}），請進入退貨溝通室提交出貨封箱佐證。
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSellerTab('returns')}
            className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold shrink-0"
          >
            前往處理異常案件 →
          </button>
        </div>
      )}

      {/* Top Seller Credit & Sandbox Banner */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        <div className="lg:col-span-5 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900">{seller.name}</h2>
            <button
              type="button"
              onClick={() => onOpenLightModal(seller.id)}
              className={`px-3 py-1 rounded-full text-xs font-bold border ${creditState.light.badgeClass}`}
            >
              {creditState.light.icon} {creditState.light.label} ・ {creditState.score} 分
            </button>
          </div>
          <p className="text-xs text-slate-500">
            統編：{seller.taxId || '未登記（請先完成 eKYC）'} ・ 撥款規則：{creditState.light.payoutDesc}
          </p>
          {seller.fastPayoutRevoked && (
            <div className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-lg">
              🚫 黃燈申訴失敗懲處：已撤銷極速撥款特權，所有訂單強制 T+15 結算。
            </div>
          )}
        </div>

        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
            <div className="flex justify-between font-bold text-slate-700">
              <span>🔵 高壁壘沙盒畢業進度條</span>
              <span>{creditState.sandboxGraduated ? '✅ 已畢業解鎖綠燈' : 'T+15 強制圈存中'}</span>
            </div>
            <div>
              <div className="flex justify-between text-[11px]">
                <span>無爭議訂單</span>
                <span className="font-mono font-bold">{seller.totalCleanOrders} / {SANDBOX_REQUIREMENTS.cleanOrdersTarget} 筆</span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden mt-0.5">
                <div className="h-full bg-sky-500" style={{ width: `${Math.min(100, (Number(seller.totalCleanOrders || 0) / SANDBOX_REQUIREMENTS.cleanOrdersTarget) * 100)}%` }} />
              </div>
            </div>
            <div>
              <div className="flex justify-between text-[11px]">
                <span>累積營業額</span>
                <span className="font-mono font-bold">NT$ {Number(seller.totalRevenue).toLocaleString()} / {SANDBOX_REQUIREMENTS.revenueTarget.toLocaleString()}</span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden mt-0.5">
                <div className="h-full bg-sky-500" style={{ width: `${Math.min(100, (Number(seller.totalRevenue || 0) / SANDBOX_REQUIREMENTS.revenueTarget) * 100)}%` }} />
              </div>
            </div>
            <div>
              <div className="flex justify-between text-[11px]">
                <span>註冊滿 30 天</span>
                <span className="font-mono font-bold">{creditState.joinedDays} / {SANDBOX_REQUIREMENTS.daysTarget} 天</span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden mt-0.5">
                <div className="h-full bg-sky-500" style={{ width: `${Math.min(100, (creditState.joinedDays / SANDBOX_REQUIREMENTS.daysTarget) * 100)}%` }} />
              </div>
            </div>
          </div>

          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
            <div className="flex justify-between font-bold text-emerald-900 mb-1">
              <span>🏆 連續 50 筆無爭議 (+5分循環)</span>
              <span className="font-mono">{seller.consecutiveCleanOrders} / 50</span>
            </div>
            <div className="w-full h-2.5 bg-emerald-200 rounded-full overflow-hidden mt-2">
              <div
                className="h-full bg-emerald-600 transition-all"
                style={{ width: `${Math.min(100, (seller.consecutiveCleanOrders / 50) * 100)}%` }}
              />
            </div>
            <div className="text-[11px] text-emerald-800 mt-1.5">
              發生歸責賣家退貨或有效 1 星負評時歸零重算
            </div>
          </div>
        </div>
      </div>

      {/* 4-Step Real Onboarding Checklist */}
      <div className="bg-white rounded-2xl border border-sky-200 p-4 shadow-sm">
        <div className="text-xs font-bold text-sky-900 mb-2.5">
          🧭 賣家真實開通與加分流程檢核（全部由實際操作即時驅動，初始 60 分無預先假分）：
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          {[
            { done: seller.kycVerified, label: '1. 雙重 eKYC 與活體鏡頭驗證', tab: 'compliance' },
            { done: hasVerifiedCert, label: '2. 上傳 BSMI / SGS 源頭憑證 (+10分)', tab: 'compliance' },
            { done: hasSavedTermsBonus, label: '3. 設定優於法規退換貨條款 (+1~3分)', tab: 'compliance' },
            { done: hasScannedProduct, label: '4. Product Face ID 6 面掃描上架 (10%)', tab: 'products' },
          ].map((step) => (
            <button
              key={step.label}
              type="button"
              onClick={() => setSellerTab(step.tab)}
              className={`p-2.5 rounded-xl border text-left flex items-center gap-2 transition ${
                step.done
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-sky-50'
              }`}
            >
              {step.done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <Circle className="w-4 h-4 text-slate-400 shrink-0" />
              )}
              <span className="font-semibold">{step.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 bg-white p-2 rounded-2xl border border-slate-200 shadow-sm">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSellerTab(t.id)}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${
              sellerTab === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab: Compliance (eKYC + Source Cert + Legal Terms + Rolling Reserve Wallet) */}
      {sellerTab === 'compliance' && (
        <div className="space-y-6">
          <SellerKycPanel seller={seller} onCompleteKyc={onCompleteKyc} />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Rolling Reserve Wallet */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-sm text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Wallet className="w-4 h-4 text-emerald-600" /> 動態圈存與極速撥款錢包
              </h3>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div>當前燈號撥款比例：<strong>{creditState.light.payoutRate > 0 ? `${creditState.light.payoutRate * 100}% 極速撥款` : '0%（T+15 或凍結）'}</strong></div>
                <div>過去 90 天日均營業額：NT$ {Number(seller.dailyAvgRevenue90d).toLocaleString()}</div>
                <div>日極速撥款上限（3 倍）：NT$ {dailyFastCap.toLocaleString()}（今日剩餘 NT$ {fastCapRemaining.toLocaleString()}）</div>
              </div>

              {/* Order settlement breakdown */}
              <div className="space-y-1.5">
                <div className="font-bold text-slate-700">各筆訂單圈存與結算狀態：</div>
                {myOrders.length === 0 ? (
                  <div className="text-slate-400 py-3 text-center bg-slate-50 rounded-lg">尚無交易撥款紀錄</div>
                ) : (
                  myOrders.map((o) => (
                    <div key={o.id} className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-mono font-bold text-slate-800">{o.id}</div>
                        <div className="text-slate-500">{o.settlementNote || payoutLabel(o.payoutStatus)}</div>
                      </div>
                      <div className="text-right font-mono">
                        <div className="text-emerald-700 font-bold">已撥 NT$ {(o.settledAmount || 0).toLocaleString()}</div>
                        <div className="text-amber-700">圈存 NT$ {(o.heldEscrowAmount ?? o.totalAmount).toLocaleString()}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {creditState.light.key === 'YELLOW' && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-amber-900 flex items-center gap-1">
                      <AlertTriangle className="w-4 h-4" /> 🟡 72 小時黃燈舉證申訴表單
                    </span>
                    <span className="px-2 py-0.5 rounded bg-amber-200 text-amber-950 font-mono font-bold">
                      ⏱️ {yellowCountdown.label}
                    </span>
                  </div>
                  {seller.yellowAppealStatus === 'pending_adjudication' ? (
                    <div className="p-2.5 rounded-lg bg-white border border-amber-200 text-amber-900">
                      ⏳ <strong>申訴佐證已送出，系統與管理員正在比對第 2 階段基準防偽檔中</strong>（裁決通過才解除黃燈，未過將正式扣分並撤銷極速撥款）。
                      <div className="mt-1 text-slate-600">已送出說明：{seller.yellowAppealNotes}</div>
                    </div>
                  ) : (
                    <>
                      <textarea
                        rows={2}
                        value={appealText}
                        onChange={(e) => setAppealText(e.target.value)}
                        placeholder="提交改善說明與第 2 階段防偽基準／出貨實拍佐證..."
                        className="w-full p-2 border border-amber-300 rounded-lg bg-white text-xs"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 cursor-pointer font-medium text-amber-900">
                          {appealMedia ? `✅ 已附佐證：${appealMedia.name}` : '📎 上傳封箱／基準佐證照或影片'}
                          <input
                            type="file"
                            accept="image/*,video/*"
                            className="hidden"
                            onChange={async (e) => setAppealMedia(await uploadMediaFile(e.target.files?.[0]))}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            if (!appealText.trim()) return;
                            onSubmitYellowAppeal(seller.id, {
                              note: appealText.trim(),
                              evidenceMedia: appealMedia,
                            });
                            setAppealText('');
                            setAppealMedia(null);
                          }}
                          className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold"
                        >
                          送出 72 小時舉證申訴（待基準比對裁決）
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Source Certificate Upload -> /api/verify-cert */}
            <form onSubmit={handleCertSubmit} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-sm text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <FileCheck className="w-4 h-4 text-sky-600" /> 源頭憑證上傳與自動查核 (+10 分)
              </h3>
              <p className="text-slate-500">
                串接後端 <code className="bg-slate-100 px-1 rounded">/api/verify-cert</code> 即時連線政府公開資料庫初查（經濟部標檢局 BSMI、商工登記統編）或檢驗報告；所有上傳憑證皆會<strong>送交平台管理員「憑證覆核」審核通過</strong>後正式發放 +10 分（Google Maps 為 +5 分）。
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={certType}
                  onChange={(e) => setCertType(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="BSMI">BSMI 標檢局證書即時查核 (+10分)</option>
                  <option value="GCIS_TAX_ID">經濟部公司／商業登記統編即時查核 (+10分)</option>
                  <option value="SGS">SGS 檢驗報告 (+10分 / 覆核)</option>
                  <option value="GOOGLE_MAPS">實體店面 Google Maps 連結 (+5分)</option>
                  <option value="BRAND_AUTH">原廠品牌授權書 (人工覆核)</option>
                </select>
                <input
                  type="text"
                  value={certNumber}
                  onChange={(e) => setCertNumber(e.target.value)}
                  placeholder={
                    certType === 'GOOGLE_MAPS'
                      ? '貼上 Google Maps 商家連結 (https://www.google.com/maps/place/...)'
                      : certType === 'GCIS_TAX_ID'
                        ? '輸入 8 碼公司/商業統一編號 (例：22099131)'
                        : certType === 'SGS'
                          ? '輸入 SGS 報告編號 (例：CY-2026-10023)'
                          : '輸入 BSMI 字軌/證書號 (例：R33057 或 CI339060573209)'
                  }
                  className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  required
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">上傳憑證圖片檔（供 Gemini Vision OCR / 管理員覆核）</label>
                <input type="file" accept="image/*" onChange={handleCertFile} />
              </div>
              <button
                type="submit"
                disabled={verifyingCert}
                className="w-full py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold"
              >
                {verifyingCert ? '連線政府公開資料庫查核中...' : '送出源頭憑證驗證'}
              </button>
              {certMsg && (
                <div
                  className={`p-3 rounded-xl border space-y-1.5 ${
                    lastCertResult?.status === 'verified'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                      : lastCertResult?.status === 'rejected'
                        ? 'bg-rose-50 border-rose-200 text-rose-950'
                        : 'bg-slate-50 border-slate-200 text-slate-800'
                  }`}
                >
                  <div className="font-semibold">{certMsg}</div>
                  {lastCertResult?.gov_record && (
                    <div className="p-2 rounded-lg bg-white/80 border border-slate-200 text-[11px] space-y-0.5 text-slate-700">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-slate-900">
                        <span>🏛️ {lastCertResult.gov_record.source}</span>
                        {lastCertResult.gov_record.source_url && (
                          <a
                            href={lastCertResult.gov_record.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sky-600 hover:underline font-semibold"
                          >
                            官方資料庫查詢頁 ↗
                          </a>
                        )}
                      </div>
                      {lastCertResult.gov_record.certificate_no && (
                        <div>
                          證書：<span className="font-mono font-bold">{lastCertResult.gov_record.certificate_no}</span> ・ 申請人：
                          {lastCertResult.gov_record.applicant} ・ 品項：{lastCertResult.gov_record.product_name}（{lastCertResult.gov_record.cert_status}／期限：{lastCertResult.gov_record.expiry_date}）
                        </div>
                      )}
                      {lastCertResult.gov_record.company_name && (
                        <div>
                          登記名稱：{lastCertResult.gov_record.company_name}（統編 <span className="font-mono">{lastCertResult.gov_record.tax_id}</span>） ・ 負責人：
                          {lastCertResult.gov_record.responsible_name || '—'} ・ 狀態：{lastCertResult.gov_record.status}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {myCerts.length > 0 && (
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <div className="font-bold text-slate-700">我的憑證送審紀錄：</div>
                  {myCerts.map((c) => (
                    <div key={c.id} className="text-[11px] bg-slate-50 px-2.5 py-2 rounded-lg space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-800">[{c.certType}] {c.certNumber}</span>
                        <span className="font-bold">
                          {c.status === 'verified'
                            ? `✅ 管理員已核准 (+${c.apiResult?.credit_delta ?? (c.certType === 'GOOGLE_MAPS' ? 5 : 10)}分)`
                            : c.status === 'rejected'
                              ? '❌ 管理員已駁回'
                              : c.apiResult?.status === 'verified'
                                ? '⏳ 初查通過・待管理員審核'
                                : c.apiResult?.status === 'rejected'
                                  ? '⏳ 初查異常・待管理員審核'
                                  : '⏳ 待管理員審核'}
                        </span>
                      </div>
                      {c.adminReviewNote && (
                        <div className="text-[10px] text-indigo-700 font-medium">
                          管理員備註：{c.adminReviewNote}
                        </div>
                      )}
                      {c.apiResult?.gov_record?.certificate_no && (
                        <div className="text-slate-600">
                          🏛️ 標檢局證書 {c.apiResult.gov_record.certificate_no} ・ {c.apiResult.gov_record.applicant} ・ {c.apiResult.gov_record.cert_status}（{c.apiResult.gov_record.expiry_date}）
                        </div>
                      )}
                      {c.apiResult?.gov_record?.company_name && (
                        <div className="text-slate-600">
                          🏛️ 經濟部登記：{c.apiResult.gov_record.company_name}（{c.apiResult.gov_record.status}）
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </form>

            {/* Schema-Driven Dynamic Legal Terms Template */}
            <form onSubmit={handleTermsSave} className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-sm text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <ScrollText className="w-4 h-4 text-sky-600" /> 退換貨條款模板（即時同步雲端法規 v{legalStandards.version}）
                </h3>
                <span className="px-2.5 py-1 rounded-full bg-sky-50 text-sky-800 font-semibold">
                  {termsPreview.predatoryViolation
                    ? '🚨 偵測到疑似霸王條款（90 天首次豁免或 -3 分）'
                    : `預估條款友善加分：+${termsPreview.bonusDelta} 分`}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    鑑賞期天數（法定最低 {legalStandards.coolingDays} 天）
                  </label>
                  <input
                    type="number"
                    value={termsDraft.coolingDays}
                    onChange={(e) => setTermsDraft((d) => ({ ...d, coolingDays: Number(e.target.value) }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">退貨運費歸屬</label>
                  <select
                    value={termsDraft.returnShippingOwner}
                    onChange={(e) => setTermsDraft((d) => ({ ...d, returnShippingOwner: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  >
                    <option value="doorstep_free">賣家免費到府收件</option>
                    <option value="seller">賣家負擔退貨運費（法定）</option>
                    <option value="buyer">買家負擔（違反法規會擋下）</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    退款期限（法定上限 {legalStandards.refundDays} 天）
                  </label>
                  <input
                    type="number"
                    value={termsDraft.refundDays}
                    onChange={(e) => setTermsDraft((d) => ({ ...d, refundDays: Number(e.target.value) }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">拆封檢視規範</label>
                  <select
                    value={termsDraft.openBoxPolicy}
                    onChange={(e) => setTermsDraft((d) => ({ ...d, openBoxPolicy: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  >
                    <option value="free_inspection">拆封合理檢視免整新費</option>
                    <option value="reasonable_fee">影響二次銷售酌收合理整新費</option>
                    <option value="no_return_if_opened">拆封概不退換（違反法規）</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  下半部：賣家自由補充條款區（受 NLP 掃描防偷渡霸王條款，例如試填「特價品不退」）
                </label>
                <textarea
                  rows={2}
                  value={termsDraft.freeSupplement}
                  onChange={(e) => setTermsDraft((d) => ({ ...d, freeSupplement: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={Boolean(termsDraft.exceptionsDisclosed)}
                    onChange={(e) => setTermsDraft((d) => ({ ...d, exceptionsDisclosed: e.target.checked }))}
                  />
                  已明確事前揭露 7 大合理例外情事適用商品
                </label>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold"
                >
                  儲存並進行 NLP 法規條款掃描
                </button>
              </div>
              {termsMsg && (
                <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-semibold">{termsMsg}</div>
              )}

              {/* Phase 2 Full-Store Internal NLP Audit (Terms + Product Descriptions + Chat Logs) */}
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-800">
                    🔍 內部全店 NLP 定期掃描（條款 ＋ 全商品圖文描述 ＋ 退貨客服對話紀錄）
                  </span>
                  <button
                    type="button"
                    onClick={() => setNlpAuditReport(runInternalStoreNlpAudit(seller, products, returns))}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
                  >
                    立即執行全店 NLP 違規掃描
                  </button>
                </div>
                {nlpAuditReport && (
                  <div
                    className={`p-3 rounded-xl border ${
                      nlpAuditReport.passed
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    <div className="font-bold">
                      {nlpAuditReport.passed
                        ? `✅ 全店掃描共 ${nlpAuditReport.scannedItemsCount} 處內容（條款/商品圖文/客服訊息），0 項霸王條款違規！`
                        : `🚨 掃描 ${nlpAuditReport.scannedItemsCount} 處內容，發現 ${nlpAuditReport.violationCount} 項違規條款！`}
                    </div>
                    {nlpAuditReport.violations.map((v, i) => (
                      <div key={i} className="mt-1 text-[11px]">
                        • [{v.source}｜{v.targetName}] {v.ruleLabel}（摘錄：{v.excerpt}）
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Tab: Products & Mandatory Product Face ID Scan */}
      {sellerTab === 'products' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-slate-900">自家商品與三段式輿情管理</h3>
            <button
              type="button"
              onClick={() => {
                if (!seller.kycVerified) {
                  alert('請先到「認證建檔、條款與錢包」完成雙重 eKYC 與活體驗證，才能解鎖上架！');
                  setSellerTab('compliance');
                  return;
                }
                setShowAddProduct((v) => !v);
              }}
              className={`px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 ${
                seller.kycVerified
                  ? 'bg-sky-600 hover:bg-sky-700 text-white'
                  : 'bg-slate-200 text-slate-500 cursor-not-allowed'
              }`}
            >
              <PlusCircle className="w-4 h-4" />
              {seller.kycVerified ? '+ 上架新商品（強制 Product Face ID 掃描）' : '🔒 請先完成 eKYC 活體驗證'}
            </button>
          </div>

          {showAddProduct && seller.kycVerified && (
            <form
              onSubmit={handleStartAddWithScan}
              className="bg-white rounded-2xl border-2 border-sky-200 p-5 space-y-3 shadow-sm"
            >
              <div className="text-sm font-bold text-sky-900">
                新增商品（直接開啟原始 Product Face ID 6 面 OpenCV 掃描器，真實得分 ≥ 60 分即時回傳後台並上架）
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={newProdName}
                  onChange={(e) => setNewProdName(e.target.value)}
                  placeholder="商品名稱／型號（例如 iPhone 15）"
                  className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  required
                />
                <select
                  value={newProdCat}
                  onChange={(e) => setNewProdCat(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                >
                  <option value="cell phone">智慧型手機</option>
                  <option value="cup">馬克杯 / 隨行杯</option>
                  <option value="bottle">水壺 / 保溫瓶</option>
                  <option value="laptop">筆記型電腦</option>
                  <option value="mouse">電腦滑鼠</option>
                  <option value="remote">遙控器 / 手把</option>
                  <option value="book">書籍 / 盒裝商品</option>
                  <option value="other">其他自訂商品</option>
                </select>
                <input
                  type="number"
                  value={newProdPrice}
                  onChange={(e) => setNewProdPrice(e.target.value)}
                  placeholder="售價 NT$"
                  className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  required
                />
              </div>
              <textarea
                rows={2}
                value={newProdDesc}
                onChange={(e) => setNewProdDesc(e.target.value)}
                placeholder="商品規格描述（將自動受內部 NLP 條款合規監控）..."
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-xs text-slate-500">
                  點擊右側按鈕將直接啟動您原本的 Product Face ID 6 面實拍掃描系統，掃描完成後會自動將真實評分寫入後台與賣場 10% 動態評分。
                </span>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0"
                >
                  📸 開啟 Product Face ID 掃描器並上架 →
                </button>
              </div>
            </form>
          )}

          {myProducts.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-400">
              尚未有任何已掃描上架的商品，請點擊右上角「+ 上架新商品」完成 Product Face ID 掃描。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {myProducts.map((p) => (
                <div key={p.id} className="bg-white rounded-2xl border border-slate-200 p-4 flex gap-4 shadow-sm">
                  <img src={p.imageUrl} alt={p.name} className="w-24 h-24 rounded-xl object-cover border shrink-0" />
                  <div className="flex-1 space-y-1.5 text-xs">
                    <div className="font-bold text-sm text-slate-900">{p.name}</div>
                    <div className="text-sky-700 font-bold">NT$ {Number(p.price).toLocaleString()}</div>
                    <div className="text-emerald-700 font-semibold">
                      ✅ 掃描評分：{p.scanScore} 分（基準報告 {p.scanTxId}）
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onViewProductReport(p.id)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                      >
                        查看商品頁與三段式評論報告 →
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRescanProduct(p);
                          setShowScannerModal(true);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 font-semibold"
                      >
                        📸 重新開啟原始掃描器更新評分
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab: Orders & Shipping */}
      {sellerTab === 'orders' && (
        <div className="space-y-3">
          {myOrders.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-400">
              尚無買家訂單
            </div>
          ) : (
            myOrders.map((order) => (
              <div key={order.id} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs border-b border-slate-100 pb-2">
                  <span className="font-mono font-bold text-slate-800">
                    {order.id} ・ 買家：{order.buyerName}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-sky-50 text-sky-800 font-semibold">
                    {order.paymentStatus} ｜{' '}
                    {order.shippingStatus === 'pending_shipment'
                      ? '🟡 待您出貨'
                      : order.shippingStatus === 'shipped'
                      ? `🚚 運送中 (${order.carrier} ${order.trackingNumber})`
                      : order.shippingStatus === 'delivered'
                      ? `📬 物流已送達（24h 極速撥款計時中）`
                      : order.shippingStatus === 'cancelled'
                      ? '❌ 買家已取消・全額退款'
                      : order.shippingStatus === 'returned_refunded'
                      ? '💸 已核准退貨・完成退款結案'
                      : '✅ 買家已確認收貨'}
                  </span>
                </div>

                <div className="text-sm text-slate-700">
                  {order.items.map((it) => `${it.name} × ${it.qty}`).join('、')} ・ 總額{' '}
                  <strong className="text-sky-700">NT$ {order.totalAmount.toLocaleString()}</strong>
                </div>

                {order.shippingStatus === 'shipped' && onMarkDelivered && (
                  <div className="flex justify-end pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => onMarkDelivered(order.id)}
                      className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold"
                    >
                      📬 物流 API 狀態更新：標記「已送達」（啟動 24h 撥款倒數）
                    </button>
                  </div>
                )}

                {order.shippingStatus === 'pending_shipment' &&
                  order.paymentStatus !== '待買家回填轉帳證明' &&
                  order.paymentStatus !== '待管理員對帳' && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                      <select
                        value={carrierByOrder[order.id] || '黑貓宅急便'}
                        onChange={(e) =>
                          setCarrierByOrder((p) => ({ ...p, [order.id]: e.target.value }))
                        }
                        className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                      >
                        <option value="黑貓宅急便">黑貓宅急便</option>
                        <option value="7-11 交貨便">7-11 交貨便</option>
                        <option value="全家店到店">全家店到店</option>
                      </select>
                      <input
                        type="text"
                        value={trackingByOrder[order.id] || ''}
                        onChange={(e) =>
                          setTrackingByOrder((p) => ({ ...p, [order.id]: e.target.value }))
                        }
                        placeholder="輸入物流單號（例如 TCAT-991022）"
                        className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs flex-1 min-w-[200px]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onShipOrder(
                            order.id,
                            carrierByOrder[order.id] || '黑貓宅急便',
                            (trackingByOrder[order.id] || '').trim() || `TRK-${Date.now().toString().slice(-6)}`
                          )
                        }
                        className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"
                      >
                        <Truck className="w-3.5 h-3.5" /> 確認出貨並通知買家
                      </button>
                    </div>
                  )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab: Return Tickets + 7-Day Return Rate Monitor */}
      {sellerTab === 'returns' && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900">📊 各商品近 7 天退貨率監控（超標同類平均 1.5 倍扣 2 分）</h3>
            {myProducts.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">尚無已上架商品</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {myProducts.map((p) => {
                  const bench = CATEGORY_BENCHMARKS[p.categoryCode] || CATEGORY_BENCHMARKS.other;
                  const rate = p.weeklyOrders > 0 ? Number(((p.weeklySellerReturns / p.weeklyOrders) * 100).toFixed(1)) : 0;
                  const over = p.weeklyOrders >= 5 && rate > bench.avgWeeklyReturnRate * 1.5;
                  return (
                    <div key={p.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between">
                      <div>
                        <div className="font-bold text-slate-800">{p.name}</div>
                        <div className="text-slate-500">
                          {p.weeklySellerReturns}/{p.weeklyOrders} 筆（類別平均 {bench.avgWeeklyReturnRate}%）
                        </div>
                      </div>
                      <span className={`font-mono font-bold px-2.5 py-1 rounded-full ${over ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                        {rate}% {over ? '⚠️超標1.5倍' : '正常'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">💬 進行中退貨協商 / 平台仲裁（{activeReturns.length}）</h3>
              {activeReturns.length === 0 ? (
                <div className="text-xs text-slate-400 py-6 text-center">無進行中案件</div>
              ) : (
                activeReturns.map((t) => (
                  <div key={t.id} className="p-3 rounded-xl border border-amber-200 bg-amber-50/40 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-slate-800">{t.productName}</div>
                      <div className="text-slate-500">{t.buyerName} ・ {t.reason}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenReturnChat(t.id)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold shrink-0"
                    >
                      進入雙軌退貨溝通室 →
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">📁 已結案歸檔退貨單（{closedReturns.length}）</h3>
              {closedReturns.length === 0 ? (
                <div className="text-xs text-slate-400 py-6 text-center">尚無已結案紀錄</div>
              ) : (
                closedReturns.map((t) => (
                  <div key={t.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-slate-800">{t.productName}</div>
                      <div className="text-slate-500">{t.resolutionNote || '已結案'}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenReturnChat(t.id)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold shrink-0"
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

      {/* Tab: Seller Store Reviews & Backend Web Crawler */}
      {sellerTab === 'seller_reviews' && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-sm text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  🌐 賣家評價網路爬蟲（PTT 推文 / Dcard / Threads / Mobile01 / 台灣新聞）
                </h3>
                <p className="text-slate-500 mt-0.5">
                  從外部公開論壇與新聞搜尋賣家或品牌關鍵字，並經語意引擎過濾後計入賣場 10% 輿情評分
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={sellerCrawlKw}
                  onChange={(e) => setSellerCrawlKw(e.target.value)}
                  placeholder="輸入賣家名稱或品牌關鍵字"
                  className="px-3 py-2 border border-slate-300 rounded-xl text-xs w-56"
                />
                <button
                  type="button"
                  disabled={sellerCrawling}
                  onClick={async () => {
                    if (!onCrawlSellerOpinion || !sellerCrawlKw.trim()) return;
                    setSellerCrawling(true);
                    setSellerCrawlNotice('');
                    try {
                      const msg = await onCrawlSellerOpinion(seller.id, sellerCrawlKw.trim());
                      setSellerCrawlNotice(msg);
                    } finally {
                      setSellerCrawling(false);
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Search className="w-3.5 h-3.5" />
                  {sellerCrawling ? '後台爬取網路評論中...' : '立即爬取網路評論'}
                </button>
              </div>
            </div>
            {sellerCrawlNotice && (
              <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-semibold">
                {sellerCrawlNotice}
              </div>
            )}
          </div>

          <OpinionReportPanel report={sellerOpinionReport} showFormulaButton={true} />
        </div>
      )}

      {showScannerModal && (
        <ProductScannerModal
          mode="SELLER"
          productName={rescanProduct ? rescanProduct.name : newProdName}
          categoryCode={rescanProduct ? rescanProduct.categoryCode : newProdCat}
          onScanComplete={handleScanCompletedForListing}
          onClose={() => {
            setShowScannerModal(false);
            setRescanProduct(null);
          }}
        />
      )}
    </div>
  );
}
