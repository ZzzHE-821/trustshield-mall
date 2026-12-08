import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  INITIAL_CERT_SUBMISSIONS,
  INITIAL_CREDIT_LOGS,
  INITIAL_NOTIFICATIONS,
  INITIAL_ORDERS,
  INITIAL_PRODUCTS,
  INITIAL_RETURNS,
  INITIAL_SELLERS,
  INITIAL_USERS,
  DEFAULT_LEGAL_STANDARDS,
  CATEGORY_BENCHMARKS,
} from './data/seedData.js';
import {
  computeBuyerReturnStatus,
  computeSellerCreditState,
  evaluateSellerTerms,
} from './engines/creditEngine.js';
import { buildProductOpinionReport, classifySingleOpinionLocal } from './engines/opinionEngine.js';
import { evaluateSettlementBatch } from './engines/settlementEngine.js';
import {
  computeBrowserDeviceFingerprint,
  buildAccountDeviceGraph,
  evaluateReviewGhostban,
  evaluateCheckoutFraudGate,
} from './engines/antiFraudGraphEngine.js';
import {
  fetchBackendAppState,
  runBackendSettlement,
  saveBackendAppState,
  triggerExternalOpinionCrawl,
} from './engines/apiClient.js';
import {
  cloudSignInOrRegister,
  cloudSignOut,
  saveCloudState,
  subscribeCloudState,
} from './services/cloudSync.js';
import AuthScreen from './components/AuthScreen.jsx';
import Navbar from './components/Navbar.jsx';
import LightBadgeModal from './components/LightBadgeModal.jsx';
import ProductDetailPage from './components/ProductDetailPage.jsx';
import { CartDrawerModal, CheckoutCashierModal } from './components/CartAndCheckoutModals.jsx';
import ReturnChatPage from './components/ReturnChatPage.jsx';
import BuyerDashboard from './components/BuyerDashboard.jsx';
import SellerCenter from './components/SellerCenter.jsx';
import AdminCenter from './components/AdminCenter.jsx';
import SellerReviewsModal from './components/SellerReviewsModal.jsx';

const STORAGE_KEY = 'trustshield_mall_state_v17';

const SEARCH_URL_REGEX = /(\/search\?|googlesearch\.php|bing\.com\/search|google\.com\/search)/i;
const NON_REVIEW_TITLE_REGEX = /\[(購機|問題|情報|新聞|販售|徵求|交易|公告|問卦|爆卦|請益|挑選|閒聊|求救|發問|徵|買賣)\]/;

function isValidPersistedOpinion(o) {
  if (!o || typeof o !== 'object') return false;
  if (o.platform === '站內評論') return true;
  return (
    o.crawlerSchemaVersion === 4 &&
    Boolean(o.isLiveCrawled) &&
    Boolean(o.hasVerifiedContent) &&
    Boolean(o.isProductReview) &&
    Boolean(o.reviewSummary) &&
    Array.isArray(o.evaluatedAspects) &&
    o.evaluatedAspects.length > 0 &&
    typeof o.url === 'string' &&
    /^https?:\/\//i.test(o.url.trim()) &&
    !SEARCH_URL_REGEX.test(o.url) &&
    !NON_REVIEW_TITLE_REGEX.test(o.sourceTitle || '')
  );
}

function reevaluateUserSiteOpinion(o, context) {
  if (!o || o.platform !== '站內評論') return o;
  const oid = String(o.id || '');
  if (!/^s?op-\d+$/.test(oid)) return o;
  const re = classifySingleOpinionLocal(o.rawText, o.rating, context);
  if (o.ghostbanned) {
    return {
      ...o,
      accepted: false,
      polarity: 'rejected',
      score: 0,
      keywords: [],
      mismatchWarning: false,
    };
  }
  return {
    ...o,
    accepted: Boolean(re.accepted),
    polarity: re.polarity,
    score: Number(re.score || 0),
    rejectReason: re.rejectReason || '',
    keywords: re.keywords || [],
    mismatchWarning: Boolean(re.mismatchWarning),
  };
}

function sanitizePersistedState(rawState) {
  if (!rawState || typeof rawState !== 'object') return rawState;
  return {
    ...rawState,
    sellers: Array.isArray(rawState.sellers)
      ? rawState.sellers.map((s) => ({
          ...s,
          sellerOpinions: Array.isArray(s.sellerOpinions)
            ? s.sellerOpinions
                .filter(isValidPersistedOpinion)
                .map((o) => reevaluateUserSiteOpinion(o, { sellerName: s.name, isSellerReview: true }))
            : [],
        }))
      : [],
    products: Array.isArray(rawState.products)
      ? rawState.products.map((p) => {
          const isNewUserProduct = Boolean(
            p.isUserCreatedNew || p.disableAutoCrawl || /^prod-\d+$/.test(String(p.id || ''))
          );
          return {
            ...p,
            isUserCreatedNew: isNewUserProduct,
            disableAutoCrawl: isNewUserProduct,
            opinions: Array.isArray(p.opinions)
              ? p.opinions
                  .filter(isValidPersistedOpinion)
                  .map((o) =>
                    reevaluateUserSiteOpinion(o, { productName: p.name, categoryCode: p.categoryCode })
                  )
              : [],
          };
        })
      : [],
  };
}

function buildCleanInitialState() {
  return {
    users: INITIAL_USERS,
    sellers: INITIAL_SELLERS,
    creditLogs: INITIAL_CREDIT_LOGS,
    products: INITIAL_PRODUCTS,
    orders: INITIAL_ORDERS,
    returns: INITIAL_RETURNS,
    certSubmissions: INITIAL_CERT_SUBMISSIONS,
    notifications: INITIAL_NOTIFICATIONS,
    legalStandards: DEFAULT_LEGAL_STANDARDS,
    simulatedFraudEvents: [],
  };
}

function loadInitialState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.products)) {
        return sanitizePersistedState(parsed);
      }
    } else {
      // Fresh reset: purge legacy browser storage keys and active session
      for (const oldKey of [
        'trustshield_mall_state_v12',
        'trustshield_mall_state_v13',
        'trustshield_mall_state_v14',
        'trustshield_mall_state_v15',
        'trustshield_mall_state_v16',
        'trustshield_uid',
      ]) {
        localStorage.removeItem(oldKey);
      }
    }
  } catch {
    // ignore
  }
  return buildCleanInitialState();
}

export default function App() {
  const [state, setState] = useState(loadInitialState);
  const [currentUserId, setCurrentUserId] = useState(() => localStorage.getItem('trustshield_uid') || '');
  const [activeView, setActiveView] = useState('buyer');
  const [impersonatedSellerId, setImpersonatedSellerId] = useState(INITIAL_SELLERS[0].id);

  const [selectedProductId, setSelectedProductId] = useState(null);
  const [activeReturnChatId, setActiveReturnChatId] = useState(null);
  const [lightModalSellerId, setLightModalSellerId] = useState(null);
  const [reviewsModalSellerId, setReviewsModalSellerId] = useState(null);
  const [cart, setCart] = useState([]);
  const [showCartDrawer, setShowCartDrawer] = useState(false);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [toast, setToast] = useState('');
  const deviceFingerprint = useMemo(() => computeBrowserDeviceFingerprint(), []);

  const lastSyncedAtRef = useRef('');
  const localUpdatedAtRef = useRef(state.updatedAt || '');
  const skipNextUploadRef = useRef(false);
  const backendHydratedRef = useRef(false);
  const syncTimerRef = useRef(null);

  // HMR-proof mount purge + hydrate shared FastAPI backend state (/api/state)
  useEffect(() => {
    setState((prev) => sanitizePersistedState(prev));

    fetchBackendAppState()
      .then((res) => {
        if (
          res?.status === 'ok' &&
          res.exists &&
          res.state &&
          Array.isArray(res.state.users) &&
          Array.isArray(res.state.sellers)
        ) {
          const backendTs = res.updated_at || res.state.updatedAt || '';
          const localTs = localUpdatedAtRef.current || '';
          if (!localTs || (backendTs && backendTs > localTs)) {
            skipNextUploadRef.current = true;
            lastSyncedAtRef.current = backendTs;
            localUpdatedAtRef.current = backendTs;
            setState(sanitizePersistedState({ ...res.state, updatedAt: backendTs }));
          } else {
            lastSyncedAtRef.current = backendTs;
          }
        } else if (res?.status === 'ok' && !res.exists) {
          const ts = localUpdatedAtRef.current || new Date().toISOString();
          const clean = sanitizePersistedState({ ...state, updatedAt: ts });
          lastSyncedAtRef.current = ts;
          saveBackendAppState(clean, ts);
        }
      })
      .finally(() => {
        backendHydratedRef.current = true;
      });
  }, []);

  // Cross-tab instant synchronization via storage event
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== STORAGE_KEY || !e.newValue) return;
      try {
        const parsed = JSON.parse(e.newValue);
        if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.sellers)) {
          skipNextUploadRef.current = true;
          const ts = parsed.updatedAt || '';
          if (ts) {
            lastSyncedAtRef.current = ts;
            localUpdatedAtRef.current = ts;
          }
          setState(sanitizePersistedState(parsed));
        }
      } catch {
        // ignore parse error
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Cross-browser live sync polling (4s interval when tab visible)
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (!backendHydratedRef.current) return;
      fetchBackendAppState().then((res) => {
        if (
          res?.status === 'ok' &&
          res.exists &&
          res.state &&
          res.updated_at &&
          res.updated_at !== lastSyncedAtRef.current &&
          (!localUpdatedAtRef.current || res.updated_at > localUpdatedAtRef.current)
        ) {
          skipNextUploadRef.current = true;
          lastSyncedAtRef.current = res.updated_at;
          localUpdatedAtRef.current = res.updated_at;
          setState(sanitizePersistedState({ ...res.state, updatedAt: res.updated_at }));
        }
      });
    }, 4000);
    return () => clearInterval(timer);
  }, []);

  // Persist locally + sync to shared FastAPI backend (/api/state) + Firestore
  useEffect(() => {
    const clean = sanitizePersistedState(state);
    const hadStaleOpinions =
      (clean.sellers || []).some((s, idx) => s.sellerOpinions.length !== (state.sellers?.[idx]?.sellerOpinions?.length || 0)) ||
      (clean.products || []).some((p, idx) => p.opinions.length !== (state.products?.[idx]?.opinions?.length || 0));
    if (hadStaleOpinions) {
      setState(clean);
      return;
    }

    const fromRemote = skipNextUploadRef.current;
    skipNextUploadRef.current = false;
    const syncTs = fromRemote
      ? clean.updatedAt || lastSyncedAtRef.current || new Date().toISOString()
      : new Date().toISOString();
    localUpdatedAtRef.current = syncTs;
    const payloadToPersist = { ...clean, updatedAt: syncTs };

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payloadToPersist));
    } catch {
      // ignore storage quota errors
    }

    if (!fromRemote) {
      saveCloudState(payloadToPersist);
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      syncTimerRef.current = setTimeout(() => {
        saveBackendAppState(payloadToPersist, syncTs).then((res) => {
          if (res?.updated_at) lastSyncedAtRef.current = res.updated_at;
        });
      }, 250);
    }
  }, [state]);

  // Real-time Firestore listener (no-op if Firebase env vars aren't set)
  useEffect(() => {
    const unsub = subscribeCloudState((cloudState) => {
      setState(sanitizePersistedState(cloudState));
    });
    return () => unsub();
  }, []);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const currentUser = useMemo(
    () => state.users.find((u) => u.id === currentUserId) || null,
    [state.users, currentUserId]
  );

  // Strict role isolation
  useEffect(() => {
    if (!currentUser) return;
    if (currentUser.role === 'buyer') setActiveView('buyer');
    else if (currentUser.role === 'seller') setActiveView('seller');
    else if (currentUser.role === 'admin') setActiveView('admin');
  }, [currentUser]);

  // Compute seller credit state & dynamic 10% opinion deduction (from both seller & product opinions)
  const sellerCreditMap = useMemo(() => {
    const map = {};
    for (const s of state.sellers) {
      const sProds = state.products.filter((p) => p.sellerId === s.id);
      const sellerOpDed = buildProductOpinionReport(s.sellerOpinions || []).deduction;
      const maxOpinionDed = sProds.reduce((maxD, p) => {
        const rep = buildProductOpinionReport(p.opinions || []);
        return Math.max(maxD, rep.deduction);
      }, sellerOpDed);
      map[s.id] = computeSellerCreditState(s, state.creditLogs, sProds, maxOpinionDed);
    }
    return map;
  }, [state.sellers, state.creditLogs, state.products]);

  const buyerReturnStatus = useMemo(() => {
    if (!currentUser) {
      return { totalOrders: 0, returnCount: 0, returnRatePct: 0, freeReturnRevoked: false };
    }
    return computeBuyerReturnStatus(currentUser.id, state.orders, state.returns, currentUser);
  }, [currentUser, state.orders, state.returns]);

  const antiFraudGraph = useMemo(
    () =>
      buildAccountDeviceGraph(
        state.users,
        state.orders,
        state.products,
        state.sellers,
        state.simulatedFraudEvents || []
      ),
    [state.users, state.orders, state.products, state.sellers, state.simulatedFraudEvents]
  );

  const checkoutFraudCheck = useMemo(() => {
    const sellerIds = Array.from(new Set(cart.map((c) => c.sellerId)));
    return evaluateCheckoutFraudGate({
      userId: currentUser?.id,
      deviceFingerprint,
      sellerIds,
      orders: state.orders,
      graph: antiFraudGraph,
    });
  }, [cart, currentUser?.id, deviceFingerprint, state.orders, antiFraudGraph]);

  const pushNotification = (notif) => ({
    ...notif,
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    read: false,
    timestamp: new Date().toISOString(),
  });

  // Auth handlers
  const handleLogin = (email, password) => {
    const found = state.users.find(
      (u) => u.email.toLowerCase() === email.toLowerCase() && u.password === password
    );
    if (!found) return { ok: false, error: '信箱或密碼錯誤' };
    if (found.banned) {
      return { ok: false, error: '🚫 此帳號目前已被管理員停權封鎖，請聯繫平台管理員解封後再登入。' };
    }
    cloudSignInOrRegister('login', email, password);
    setCurrentUserId(found.id);
    localStorage.setItem('trustshield_uid', found.id);
    setSelectedProductId(null);
    setActiveReturnChatId(null);
    return { ok: true };
  };

  const handleRegister = ({ email, password, name, role, taxId, kycDocs }) => {
    if (state.users.some((u) => u.email.toLowerCase() === email.toLowerCase())) {
      return { ok: false, error: '此電子信箱已被註冊' };
    }
    cloudSignInOrRegister('register', email, password);
    const uid = `user-${Date.now()}`;
    const nowIso = new Date().toISOString();

    if (role === 'seller') {
      const sid = `seller-${Date.now()}`;
      const isKycOk = Boolean(kycDocs && kycDocs.idCardDocUrl && kycDocs.liveSnapshot);
      const newSeller = {
        id: sid,
        name,
        taxId: taxId || '',
        kycVerified: isKycOk,
        kycData: kycDocs ? { taxId, ...kycDocs } : null,
        joinedAt: nowIso,
        totalCleanOrders: 0,
        consecutiveCleanOrders: 0,
        totalRevenue: 0,
        dailyAvgRevenue90d: 0,
        fastPayoutUsedToday: 0,
        fastPayoutRevoked: false,
        yellowAppealActive: false,
        yellowAppealDeadline: null,
        terms: {
          coolingDays: state.legalStandards.coolingDays,
          returnShippingOwner: 'seller',
          refundDays: state.legalStandards.refundDays,
          openBoxPolicy: 'reasonable_fee',
          exceptionsDisclosed: true,
          freeSupplement: '',
        },
        sellerOpinions: [],
      };
      const newUser = {
        id: uid,
        email,
        password,
        name,
        role: 'seller',
        sellerId: sid,
        deviceFingerprint,
        joinedAt: nowIso,
      };
      setState((prev) => ({
        ...prev,
        users: [...prev.users, newUser],
        sellers: [...prev.sellers, newSeller],
        notifications: [
          pushNotification({
            targetRole: 'seller',
            targetSellerId: sid,
            title: isKycOk
              ? '✅ eKYC 通過！歡迎進駐盾信沙盒（初始 60 分・🔵藍燈）'
              : '歡迎進駐盾信沙盒（初始 60 分・🔵藍燈）',
            message: isKycOk
              ? '營業登記、身分證件與活體驗證已建檔，您可上傳 BSMI/SGS/Google Maps 憑證並以 APP 相機掃描上架商品。'
              : '請先完成雙重 eKYC 活體驗證、上傳源頭憑證，並透過 Product Face ID 掃描上架商品！',
          }),
          ...prev.notifications,
        ],
      }));
      setCurrentUserId(uid);
      localStorage.setItem('trustshield_uid', uid);
      return { ok: true };
    }

    const newBuyer = {
      id: uid,
      email,
      password,
      name,
      role: 'buyer',
      creditTier: '一般買家',
      deviceFingerprint,
      joinedAt: nowIso,
    };
    setState((prev) => ({ ...prev, users: [...prev.users, newBuyer] }));
    setCurrentUserId(uid);
    localStorage.setItem('trustshield_uid', uid);
    return { ok: true };
  };

  const handleLogout = () => {
    cloudSignOut();
    setCurrentUserId('');
    localStorage.removeItem('trustshield_uid');
    setSelectedProductId(null);
    setActiveReturnChatId(null);
    setCart([]);
  };

  // Seller eKYC completion
  const handleCompleteKyc = (sellerId, kycData) => {
    setState((prev) => ({
      ...prev,
      sellers: prev.sellers.map((s) =>
        s.id === sellerId ? { ...s, kycVerified: true, taxId: kycData.taxId, kycData } : s
      ),
      notifications: [
        pushNotification({
          targetRole: 'seller',
          targetSellerId: sellerId,
          title: '✅ 雙重 eKYC 與活體辨識驗證通過',
          message: '您已解鎖 Product Face ID 商品掃描與上架權限！',
        }),
        ...prev.notifications,
      ],
    }));
    showToast('✅ eKYC 活體驗證通過，已解鎖商品上架權限');
  };

  // Cart & Checkout
  const handleAddToCart = (product, qty) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id);
      if (existing) {
        return prev.map((i) => (i.productId === product.id ? { ...i, qty: i.qty + qty } : i));
      }
      return [
        ...prev,
        {
          productId: product.id,
          sellerId: product.sellerId,
          name: product.name,
          price: product.price,
          imageUrl: product.imageUrl,
          qty,
        },
      ];
    });
    showToast(`已將 ${product.name} × ${qty} 加入購物車`);
  };

  const handleConfirmCheckout = ({ recipient, paymentMethod, ecpayCheckMacValue }) => {
    if (checkoutFraudCheck?.blocked) {
      showToast('🚫 結帳已遭圖論裝置指紋反詐欺機制攔截');
      return;
    }
    const bySeller = new Map();
    for (const item of cart) {
      if (!bySeller.has(item.sellerId)) bySeller.set(item.sellerId, []);
      bySeller.get(item.sellerId).push(item);
    }

    const newOrders = [];
    const newNotifs = [];
    for (const [sid, items] of bySeller.entries()) {
      const seller = state.sellers.find((s) => s.id === sid);
      const totalAmount = items.reduce((a, b) => a + b.price * b.qty, 0);
      const ordId = `ORD-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 4).toUpperCase()}`;
      const payStatus =
        paymentMethod === 'COD'
          ? '貨到付款成立'
          : paymentMethod === 'ECPAY_SANDBOX'
          ? ecpayCheckMacValue
            ? '綠界沙盒已簽章成立'
            : '綠界沙盒刷卡成功'
          : '待買家回填轉帳證明';

      newOrders.push({
        id: ordId,
        buyerId: currentUser.id,
        buyerName: currentUser.name,
        deviceFingerprint,
        sellerId: sid,
        sellerName: seller?.name || '賣家',
        items,
        totalAmount,
        paymentMethod,
        paymentStatus: payStatus,
        shippingStatus: 'pending_shipment',
        payoutStatus: 'pending_delivery',
        settledAmount: 0,
        heldEscrowAmount: totalAmount,
        settlementNote: '待賣家出貨',
        carrier: '',
        trackingNumber: '',
        recipient,
        transferProof: null,
        buyerUnboxingResult: null,
        createdAt: new Date().toISOString(),
      });

      newNotifs.push(
        pushNotification({
          targetRole: 'seller',
          targetSellerId: sid,
          title: `新訂單成立：${ordId}`,
          message: `買家 ${currentUser.name} 下單金額 NT$ ${totalAmount.toLocaleString()}（${payStatus}）。`,
        })
      );
    }

    setState((prev) => ({
      ...prev,
      orders: [...newOrders, ...prev.orders],
      notifications: [...newNotifs, ...prev.notifications],
    }));
    setCart([]);
    setShowCheckoutModal(false);
    setShowCartDrawer(false);
    showToast(`✅ 訂單成立！共建立 ${newOrders.length} 筆訂單`);
  };

  // Buyer reviews
  const handleSubmitReview = async (productId, { rating, rawText, hasPhoto, photoUrl, analysis }) => {
    const targetProduct = state.products.find((p) => p.id === productId);
    const gb = evaluateReviewGhostban({
      userId: currentUser.id,
      deviceFingerprint,
      rawText,
      existingOpinions: targetProduct?.opinions || [],
      graph: antiFraudGraph,
    });
    const isGhost = gb.ghostbanned;

    const newOpinion = {
      id: `op-${Date.now()}`,
      platform: '站內評論',
      url: `#review-${Date.now()}`,
      authorId: currentUser.id,
      author: currentUser.name,
      deviceFingerprint,
      buyerCreditTier: currentUser.creditTier || '一般買家',
      hasPhoto,
      photoUrl,
      rating,
      rawText,
      ghostbanned: isGhost,
      accepted: isGhost ? false : Boolean(analysis.accepted),
      polarity: isGhost ? 'rejected' : analysis.polarity,
      score: isGhost ? 0 : Number(analysis.score || 0),
      rejectReason: isGhost ? gb.reason : analysis.rejectReason || '',
      keywords: isGhost ? [] : analysis.keywords || [],
      mismatchWarning: isGhost ? false : Boolean(analysis.mismatchWarning),
      createdAt: new Date().toISOString(),
    };

    setState((prev) => {
      const nextProducts = prev.products.map((p) =>
        p.id === productId ? { ...p, opinions: [newOpinion, ...(p.opinions || [])] } : p
      );
      let nextSellers = prev.sellers;
      if (!isGhost && targetProduct && analysis.accepted && rating === 1 && analysis.polarity?.startsWith('negative')) {
        nextSellers = prev.sellers.map((s) =>
          s.id === targetProduct.sellerId ? { ...s, consecutiveCleanOrders: 0 } : s
        );
      }
      return {
        ...prev,
        products: nextProducts,
        sellers: nextSellers,
      };
    });
  };

  const mapCrawledRecords = (rawRecords, existingList) => {
    const existingUrls = new Set((existingList || []).map((o) => `${o.url}|${o.rawText}`));
    return rawRecords
      .filter((r) => Boolean(r.has_verified_content) && Boolean(r.url) && Boolean(r.accepted))
      .filter((r) => !existingUrls.has(`${r.url}|${r.raw_text}`))
      .map((r, idx) => ({
        id: `crawl-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        platform: r.platform,
        url: r.url,
        sourceTitle: r.source_title || '',
        board: r.board || r.platform || '',
        commentType: r.comment_type || 'article_body',
        pushTag: r.push_tag || null,
        floor: r.floor || '',
        postedAt: r.posted_at || '',
        articleExcerpt: r.article_excerpt || '',
        reviewSummary: r.review_summary || r.raw_text || '',
        evaluatedAspects: Array.isArray(r.evaluated_aspects) ? r.evaluated_aspects : [],
        relevanceReason: r.relevance_reason || '',
        isProductReview: Boolean(r.is_product_review ?? true),
        crawlerSchemaVersion: Number(r.crawler_schema_version || 4),
        hasVerifiedContent: Boolean(r.has_verified_content),
        isVerbatimScraped: Boolean(r.is_verbatim_scraped ?? true),
        isSeedDemo: false,
        isLiveCrawled: true,
        author: r.author || r.platform,
        hasPhoto: false,
        rating: r.rating,
        rawText: r.raw_text,
        accepted: Boolean(r.accepted),
        polarity: r.polarity,
        score: Number(r.score || 0),
        rejectReason: r.reject_reason || '',
        keywords: r.keywords || [],
      }));
  };

  // Seller Store-Level Buyer Reviews
  const handleSubmitSellerReview = async (sellerId, { rating, rawText, hasPhoto, photoUrl, analysis }) => {
    const targetSeller = state.sellers.find((s) => s.id === sellerId);
    const gb = evaluateReviewGhostban({
      userId: currentUser.id,
      deviceFingerprint,
      rawText,
      existingOpinions: targetSeller?.sellerOpinions || [],
      graph: antiFraudGraph,
    });
    const isGhost = gb.ghostbanned;

    const newOpinion = {
      id: `sop-${Date.now()}`,
      platform: '站內評論',
      url: `#seller-review-${Date.now()}`,
      authorId: currentUser.id,
      author: currentUser.name,
      deviceFingerprint,
      buyerCreditTier: currentUser.creditTier || '一般買家',
      hasPhoto,
      photoUrl,
      rating,
      rawText,
      ghostbanned: isGhost,
      accepted: isGhost ? false : Boolean(analysis.accepted),
      polarity: isGhost ? 'rejected' : analysis.polarity,
      score: isGhost ? 0 : Number(analysis.score || 0),
      rejectReason: isGhost ? gb.reason : analysis.rejectReason || '',
      keywords: isGhost ? [] : analysis.keywords || [],
      mismatchWarning: isGhost ? false : Boolean(analysis.mismatchWarning),
      createdAt: new Date().toISOString(),
    };
    setState((prev) => ({
      ...prev,
      sellers: prev.sellers.map((s) =>
        s.id === sellerId
          ? {
              ...s,
              consecutiveCleanOrders:
                !isGhost && analysis.accepted && rating === 1 && analysis.polarity?.startsWith('negative')
                  ? 0
                  : s.consecutiveCleanOrders,
              sellerOpinions: [newOpinion, ...(s.sellerOpinions || [])],
            }
          : s
      ),
    }));
  };

  // Live External Crawl for Seller Store Reputation
  const handleCrawlSellerOpinion = async (sellerId, customKeyword) => {
    const seller = state.sellers.find((s) => s.id === sellerId);
    if (!seller) return '找不到賣家';
    const kw = (customKeyword || seller.name || '').trim();
    const res = await triggerExternalOpinionCrawl(kw, seller.id, 'seller');
    if (res.status !== 'ok') return `⚠️ ${res.reason || '爬取失敗'}`;

    const rawRecords = res.raw_records || [];
    const filteredOut = Number(res.filtered_irrelevant_count || 0);
    const statsText = Object.entries(res.source_stats || {})
      .map(([k, v]) => `${k} ${v}`)
      .join('・');
    if (rawRecords.length === 0) {
      return `ℹ️ 後台爬蟲已掃描「${kw}」（並濾除 ${filteredOut} 則問購機／閒聊推文），目前未發現針對商品品質本體的實測評價，可換用品牌或產品簡稱重試。`;
    }

    setState((prev) => ({
      ...prev,
      sellers: prev.sellers.map((s) => {
        if (s.id !== sellerId) return s;
        const mapped = mapCrawledRecords(rawRecords, s.sellerOpinions);
        return { ...s, sellerOpinions: [...mapped, ...(s.sellerOpinions || [])] };
      }),
    }));
    return `✅ 後台已精選「${kw}」共 ${rawRecords.length} 則真實商品評價（自動濾除 ${filteredOut} 則閒聊／問購機／無關推文；${statsText}；採納 ${res.accepted_count} 則、過濾 ${res.rejected_count} 則）。`;
  };

  // Live External Crawl (PTT / Dcard / Threads / Mobile01 / TW News) for Product
  const handleCrawlProductOpinion = async (productId, customKeyword) => {
    const product = state.products.find((p) => p.id === productId);
    if (!product) return '找不到商品';
    const kw = (customKeyword || product.name || '').trim();

    const res = await triggerExternalOpinionCrawl(kw, product.id, 'product');
    if (res.status !== 'ok') {
      return `⚠️ ${res.reason || '爬取失敗'}`;
    }

    const rawRecords = res.raw_records || [];
    const filteredOut = Number(res.filtered_irrelevant_count || 0);
    const statsText = Object.entries(res.source_stats || {})
      .map(([k, v]) => `${k} ${v}`)
      .join('・');
    if (rawRecords.length === 0) {
      return `ℹ️ 後台爬蟲已掃描「${kw}」（濾除 ${filteredOut} 則問購機／閒聊文），目前尚無針對該商品本體的實測評價，可試著縮短關鍵字（例如「iPhone 15」）。`;
    }

    setState((prev) => ({
      ...prev,
      products: prev.products.map((p) => {
        if (p.id !== productId) return p;
        const mappedNew = mapCrawledRecords(rawRecords, p.opinions);
        return { ...p, opinions: [...mappedNew, ...(p.opinions || [])] };
      }),
    }));

    return `✅ 後台已精選「${kw}」共 ${rawRecords.length} 則真實商品評價（自動濾除 ${filteredOut} 則閒聊／問購機／無關推文；${statsText}；採納 ${res.accepted_count} 則、過濾 ${res.rejected_count} 則）。`;
  };

  const handleBatchCrawlAll = async () => {
    let totalFound = 0;
    const targets = [
      ...state.sellers
        .filter((s) => s.id !== 'seller-demo-1' && s.id !== 'seller-red-resident')
        .map((s) => ({ type: 'seller', id: s.id, kw: s.name.split(' ')[0] })),
      ...state.products
        .filter((p) => p.scanPassed)
        .map((p) => ({ type: 'product', id: p.id, kw: p.name.split(' ').slice(0, 2).join(' ') })),
    ];
    for (const t of targets) {
      const res = await triggerExternalOpinionCrawl(t.kw, t.id, t.type);
      if (res.status !== 'ok') return `⚠️ 批次爬取中斷：${res.reason}`;
      const rawRecords = res.raw_records || [];
      totalFound += rawRecords.length;
      if (rawRecords.length > 0) {
        if (t.type === 'seller') {
          setState((prev) => ({
            ...prev,
            sellers: prev.sellers.map((s) =>
              s.id === t.id
                ? { ...s, sellerOpinions: [...mapCrawledRecords(rawRecords, s.sellerOpinions), ...(s.sellerOpinions || [])] }
                : s
            ),
          }));
        } else {
          setState((prev) => ({
            ...prev,
            products: prev.products.map((p) =>
              p.id === t.id
                ? { ...p, opinions: [...mapCrawledRecords(rawRecords, p.opinions), ...(p.opinions || [])] }
                : p
            ),
          }));
        }
      }
    }
    return `✅ 一鍵批次爬取完成！共掃描 ${targets.length} 個賣家與商品目標，累計抓回 ${totalFound} 筆網路公開討論。`;
  };

  // Order & Shipping actions
  const handleShipOrder = (orderId, carrier, trackingNumber) => {
    const target = state.orders.find((o) => o.id === orderId);
    const nowIso = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              shippingStatus: 'shipped',
              shippedAt: nowIso,
              deliveredAt: null,
              payoutStatus: 'held_escrow',
              settlementNote: '物流運送中／T+15 鑑賞期圈存中',
              carrier,
              trackingNumber,
            }
          : o
      ),
      products: target
        ? prev.products.map((p) =>
            target.items.some((it) => it.productId === p.id)
              ? { ...p, weeklyOrders: Number(p.weeklyOrders || 0) + 1 }
              : p
          )
        : prev.products,
      notifications: target
        ? [
            pushNotification({
              targetRole: 'buyer',
              targetUserId: target.buyerId,
              title: `商品已出貨：${orderId}`,
              message: `${target.sellerName} 已透過 ${carrier} 出貨（單號：${trackingNumber}）。`,
            }),
            ...prev.notifications,
          ]
        : prev.notifications,
    }));
    showToast(`🚚 訂單 ${orderId} 已通知買家出貨`);
  };

  const handleMarkDelivered = (orderId) => {
    const target = state.orders.find((o) => o.id === orderId);
    const nowIso = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              shippingStatus: 'delivered',
              deliveredAt: nowIso,
              settlementNote: '物流已送達（買家 24h 無退貨將自動觸發極速撥款）',
            }
          : o
      ),
      notifications: target
        ? [
            pushNotification({
              targetRole: 'buyer',
              targetUserId: target.buyerId,
              title: `商品已送達取貨地點：${orderId}`,
              message: '包裹已送達，歡迎使用 Product Face ID 開箱驗貨並確認收貨！',
            }),
            ...prev.notifications,
          ]
        : prev.notifications,
    }));
    showToast(`📬 訂單 ${orderId} 物流狀態已更新為「已送達」`);
  };

  const handleConfirmReceipt = (orderId) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return;

    setState((prev) => {
      let nextLogs = [...prev.creditLogs];
      const nextSellers = prev.sellers.map((s) => {
        if (s.id !== order.sellerId) return s;
        const newTotalClean = Number(s.totalCleanOrders || 0) + 1;
        let newStreak = Number(s.consecutiveCleanOrders || 0) + 1;
        if (newStreak >= 50) {
          newStreak = 0;
          nextLogs.push({
            id: `log-streak-${Date.now()}`,
            sellerId: s.id,
            ruleCode: 'CLEAN_STREAK_50',
            title: '連續 50 筆無退貨與無 1 星負評達標（循環累加）',
            delta: 5,
            evidence: `第 ${newTotalClean} 筆結案訂單達標，自動歸零進入下一輪 50 筆`,
            timestamp: new Date().toISOString(),
          });
        }
        const newTotalRev = Number(s.totalRevenue || 0) + Number(order.totalAmount || 0);
        const joinedDays = Math.max(
          1,
          Math.floor((Date.now() - new Date(s.joinedAt || Date.now()).getTime()) / (24 * 60 * 60 * 1000))
        );
        const computedDailyAvg = Math.round(newTotalRev / Math.min(90, joinedDays));
        return {
          ...s,
          totalCleanOrders: newTotalClean,
          consecutiveCleanOrders: newStreak,
          totalRevenue: newTotalRev,
          dailyAvgRevenue90d: Math.max(Number(s.dailyAvgRevenue90d || 0), computedDailyAvg),
        };
      });

      return {
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                shippingStatus: 'completed',
                payoutStatus: 'settled_full',
                settledAmount: o.totalAmount,
                heldEscrowAmount: 0,
                settlementNote: '買家確認收貨・全額結算入帳',
              }
            : o
        ),
        sellers: nextSellers,
        creditLogs: nextLogs,
        notifications: [
          pushNotification({
            targetRole: 'seller',
            targetSellerId: order.sellerId,
            title: `買家已確認收貨：${orderId}`,
            message: '訂單無爭議結案，貨款已解鎖入帳並累加連續 50 筆無爭議進度！',
          }),
          ...prev.notifications,
        ],
      };
    });
    showToast('✅ 已確認收貨，並為賣家解鎖貨款與累加無爭議進度');
  };

  const handleSubmitTransferProof = (orderId, proof) => {
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId ? { ...o, paymentStatus: '待管理員對帳', transferProof: proof } : o
      ),
      notifications: [
        pushNotification({
          targetRole: 'admin',
          title: `銀行轉帳待對帳：${orderId}`,
          message: `買家已回填帳號後五碼 ${proof.last5Digits}，請至管理員後台確認核帳。`,
        }),
        ...prev.notifications,
      ],
    }));
    showToast('✅ 已送出轉帳後五碼與截圖，等待管理員對帳');
  };

  const handleConfirmBankTransfer = (orderId) => {
    const order = state.orders.find((o) => o.id === orderId);
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId ? { ...o, paymentStatus: '管理員已對帳確認' } : o
      ),
      notifications: order
        ? [
            pushNotification({
              targetRole: 'seller',
              targetSellerId: order.sellerId,
              title: `轉帳款項已確認：${orderId}`,
              message: '平台已完成銀行對帳放行，請安排出貨。',
            }),
            ...prev.notifications,
          ]
        : prev.notifications,
    }));
    showToast(`✅ 訂單 ${orderId} 已核帳放行給賣家出貨`);
  };

  // Buyer Unboxing Verification + Auto-Freeze & Auto-Dispute Ticket on Failure!
  const handleSaveBuyerUnboxing = (orderId, scanRes) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return;

    const failed =
      scanRes.scanScore === null ||
      scanRes.scanScore === undefined ||
      !scanRes.scanPassed ||
      Number(scanRes.scanScore) < 60;

    if (!failed) {
      setState((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === orderId ? { ...o, buyerUnboxingResult: scanRes } : o
        ),
      }));
      showToast(`✅ 開箱 6 面驗貨通過（${scanRes.scanScore} 分），確認與賣家基準相符！`);
      return;
    }

    // Unboxing mismatch: freeze order payout, alert seller/admin, auto-create dispute ticket!
    const tid = `RET-UNBOX-${Date.now().toString().slice(-6)}`;
    const firstItem = order.items[0];
    const firstThumbUrl = Object.values(scanRes.faceThumbnails || {})[0] || '';
    const autoTicket = {
      id: tid,
      orderId: order.id,
      productId: firstItem.productId,
      productName: firstItem.name,
      buyerId: currentUser.id,
      buyerName: currentUser.name,
      sellerId: order.sellerId,
      sellerName: order.sellerName,
      reason: `Product Face ID 開箱驗貨異常（${scanRes.scanScore ?? '未通過'} 分）`,
      faultParty: 'seller',
      status: 'escalated_to_admin',
      resolutionNote: '',
      buyerSellerMessages: [
        {
          id: `msg-${Date.now()}`,
          senderRole: 'buyer',
          senderName: currentUser.name,
          text: `🚨 系統自動開箱比對異常（評分 ${scanRes.scanScore ?? 0} 分）：${scanRes.scanSummary || '與賣家建檔基準不符'}`,
          media: firstThumbUrl ? { url: firstThumbUrl, mediaType: 'image', name: 'unboxing_forensic.jpg' } : null,
          timestamp: new Date().toISOString(),
        },
      ],
      sellerPlatformMessages: [],
      createdAt: new Date().toISOString(),
    };

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              buyerUnboxingResult: scanRes,
              payoutStatus: 'frozen_dispute',
              settledAmount: 0,
              heldEscrowAmount: o.totalAmount,
              settlementNote: '開箱驗貨比對異常・已暫停撥款並自動立案',
            }
          : o
      ),
      sellers: prev.sellers.map((s) =>
        s.id === order.sellerId
          ? {
              ...s,
              yellowAppealActive: true,
              yellowAppealStatus:
                s.yellowAppealStatus === 'pending_adjudication' ? 'pending_adjudication' : 'awaiting_submission',
              yellowAppealDeadline:
                s.yellowAppealDeadline || new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
            }
          : s
      ),
      returns: [autoTicket, ...prev.returns],
      notifications: [
        pushNotification({
          targetRole: 'seller',
          targetSellerId: order.sellerId,
          title: `🚨 開箱驗貨異常警示：${order.id}`,
          message: `買家開箱比對未通過（${scanRes.scanScore} 分），款項已暫停撥付並自動建立爭議單 ${tid}。`,
        }),
        pushNotification({
          targetRole: 'admin',
          title: `🚨 開箱防偽比對異常自動立案：${tid}`,
          message: `訂單 ${order.id} 買家開箱掃描未通過，請檢視基準防偽檔進行仲裁。`,
        }),
        ...prev.notifications,
      ],
    }));

    setActiveReturnChatId(tid);
    showToast('🚨 開箱驗貨未通過！已自動凍結撥款並開啟退貨爭議溝通室');
  };

  const restoreOrderEscrowFields = (order, note) => {
    if (!order || order.shippingStatus === 'cancelled' || order.shippingStatus === 'returned_refunded') {
      return order;
    }
    if (order.shippingStatus === 'pending_shipment') {
      return {
        ...order,
        payoutStatus: 'pending_delivery',
        settledAmount: 0,
        heldEscrowAmount: order.totalAmount,
        settlementNote: note || '待賣家出貨',
      };
    }
    if (order.shippingStatus === 'completed') {
      return {
        ...order,
        payoutStatus: 'settled_full',
        settledAmount: order.totalAmount,
        heldEscrowAmount: 0,
        settlementNote: note || '買家確認收貨・全額結算入帳',
      };
    }
    return {
      ...order,
      payoutStatus: 'held_escrow',
      settledAmount: 0,
      heldEscrowAmount: order.totalAmount,
      settlementNote: note || '恢復正常 T+15 託管結算流程',
    };
  };

  // Returns & Dual-track Communication
  const handleCreateReturnTicket = ({ orderId, productId, productName, sellerId, sellerName, reason, faultParty, note, media }) => {
    const targetOrder = state.orders.find((o) => o.id === orderId);
    const tid = `RET-${Date.now().toString().slice(-6)}`;
    const newTicket = {
      id: tid,
      orderId,
      productId,
      productName,
      buyerId: currentUser.id,
      buyerName: currentUser.name,
      sellerId,
      sellerName,
      reason,
      faultParty,
      requestedBeforeShipment: targetOrder?.shippingStatus === 'pending_shipment',
      status: 'negotiating',
      resolutionNote: '',
      buyerSellerMessages: [
        {
          id: `msg-${Date.now()}`,
          senderRole: 'buyer',
          senderName: currentUser.name,
          text: note,
          media,
          timestamp: new Date().toISOString(),
        },
      ],
      sellerPlatformMessages: [],
      createdAt: new Date().toISOString(),
    };

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              payoutStatus: 'frozen_dispute',
              settledAmount: 0,
              heldEscrowAmount: o.totalAmount,
              settlementNote: '買家申請退貨中・款項已圈存凍結',
            }
          : o
      ),
      returns: [newTicket, ...prev.returns],
      notifications: [
        pushNotification({
          targetRole: 'seller',
          targetSellerId: sellerId,
          title: `收到退貨協商申請：${tid}`,
          message: `買家針對「${productName}」申請退貨（尚未扣分，請先於溝通室協調或申請平台介入）。`,
        }),
        ...prev.notifications,
      ],
    }));
    setActiveReturnChatId(tid);
    showToast(`💬 已建立退貨單 ${tid} 並凍結貨款託管，已為您開啟退貨溝通室`);
  };

  const handleCancelOrderBeforeShipment = (orderId) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order || order.shippingStatus !== 'pending_shipment') return;

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              shippingStatus: 'cancelled',
              paymentStatus: '買家已取消・全額退款',
              payoutStatus: 'refunded_to_buyer',
              settledAmount: 0,
              heldEscrowAmount: 0,
              refundedAmount: o.totalAmount,
              settlementNote: '出貨前取消訂單・款項已全額退回買家',
            }
          : o
      ),
      notifications: [
        pushNotification({
          targetRole: 'seller',
          targetSellerId: order.sellerId,
          title: `買家出貨前取消訂單：${order.id}`,
          message: `買家已於出貨前取消訂單 ${order.id}，系統已自動全額退款給買家（不計入賣家退貨率）。`,
        }),
        ...prev.notifications,
      ],
    }));
    showToast('✅ 訂單已於出貨前取消，款項已全額退回買家！');
  };

  const handleBuyerEscalateReturn = (ticketId) => {
    const ticket = state.returns.find((r) => r.id === ticketId);
    if (!ticket) return;
    setState((prev) => ({
      ...prev,
      returns: prev.returns.map((r) =>
        r.id === ticketId
          ? {
              ...r,
              status: 'escalated_to_admin',
              buyerSellerMessages: [
                ...(r.buyerSellerMessages || []),
                {
                  id: `msg-esc-${Date.now()}`,
                  senderRole: 'buyer',
                  senderName: currentUser.name,
                  text: '⚖️ 買家已申請平台管理員介入仲裁此退貨案件，請管理員依雙方上傳舉證裁決。',
                  media: null,
                  timestamp: new Date().toISOString(),
                },
              ],
            }
          : r
      ),
      notifications: [
        pushNotification({
          targetRole: 'admin',
          title: `買家申請平台仲裁：${ticketId}`,
          message: `${currentUser.name} 針對訂單 ${ticket.orderId} 申請平台管理員介入裁決。`,
        }),
        pushNotification({
          targetRole: 'seller',
          targetSellerId: ticket.sellerId,
          title: `退貨單已升級平台仲裁：${ticketId}`,
          message: `買家已申請平台介入「${ticket.productName}」退貨爭議，請至溝通室補充封箱舉證。`,
        }),
        ...prev.notifications,
      ],
    }));
    showToast('⚖️ 已申請平台管理員介入仲裁，請等待裁決結果');
  };

  const handleWithdrawReturnTicket = (ticketId) => {
    const ticket = state.returns.find((r) => r.id === ticketId);
    if (!ticket) return;
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === ticket.orderId
          ? restoreOrderEscrowFields(o, '買家主動撤回退貨申請・恢復正常託管結算')
          : o
      ),
      returns: prev.returns.map((r) =>
        r.id === ticketId
          ? {
              ...r,
              status: 'closed_withdrawn',
              resolutionNote: '買家已主動撤回退貨申請並關閉溝通室',
            }
          : r
      ),
      notifications: [
        pushNotification({
          targetRole: 'seller',
          targetSellerId: ticket.sellerId,
          title: `買家已撤回退貨申請：${ticketId}`,
          message: `訂單 ${ticket.orderId} 之退貨單已由買家主動撤回，恢復正常履約與結算。`,
        }),
        ...prev.notifications,
      ],
    }));
    showToast('↩️ 已撤回退貨申請，該筆訂單恢復正常狀態');
  };

  const handleSendBuyerSellerMsg = (ticketId, msg) => {
    setState((prev) => ({
      ...prev,
      returns: prev.returns.map((r) =>
        r.id === ticketId
          ? {
              ...r,
              buyerSellerMessages: [
                ...(r.buyerSellerMessages || []),
                { ...msg, id: `msg-${Date.now()}`, timestamp: new Date().toISOString() },
              ],
            }
          : r
      ),
    }));
  };

  const handleEscalateOrSendPlatformMsg = (ticketId, msg) => {
    setState((prev) => ({
      ...prev,
      returns: prev.returns.map((r) =>
        r.id === ticketId
          ? {
              ...r,
              status: 'escalated_to_admin',
              sellerPlatformMessages: [
                ...(r.sellerPlatformMessages || []),
                { ...msg, id: `pmsg-${Date.now()}`, timestamp: new Date().toISOString() },
              ],
            }
          : r
      ),
      notifications: [
        pushNotification({
          targetRole: 'admin',
          title: `退貨爭議申請平台介入：${ticketId}`,
          message: `${msg.senderName} 已提交封箱舉證，請至仲裁頁面裁決。`,
        }),
        ...prev.notifications,
      ],
    }));
  };

  const finalizeSellerFaultMetrics = (prevState, ticket, resolutionNote) => {
    const nextProducts = prevState.products.map((p) => {
      if (p.id !== ticket.productId) return p;
      return {
        ...p,
        weeklyOrders: Math.max(1, Number(p.weeklyOrders || 0)),
        weeklySellerReturns: Number(p.weeklySellerReturns || 0) + 1,
      };
    });

    const updatedProd = nextProducts.find((p) => p.id === ticket.productId);
    const nextLogs = [...prevState.creditLogs];
    let triggeredReturnAnomaly = false;

    if (updatedProd && updatedProd.weeklyOrders >= 5) {
      const bench = CATEGORY_BENCHMARKS[updatedProd.categoryCode] || CATEGORY_BENCHMARKS.other;
      const rate = (updatedProd.weeklySellerReturns / updatedProd.weeklyOrders) * 100;
      const alreadyPenalized = nextLogs.some(
        (l) => l.sellerId === ticket.sellerId && l.ruleCode === 'RETURN_ANOMALY' && l.productId === ticket.productId
      );
      if (rate > bench.avgWeeklyReturnRate * 1.5 && !alreadyPenalized) {
        triggeredReturnAnomaly = true;
        nextLogs.push({
          id: `log-ret-${Date.now()}`,
          sellerId: ticket.sellerId,
          productId: ticket.productId,
          ruleCode: 'RETURN_ANOMALY',
          title: `單一商品單週退貨率超標類別平均 1.5 倍（${updatedProd.name}）`,
          delta: -2,
          evidence: `近 7 日退貨率 ${rate.toFixed(1)}%（類別平均 ${bench.avgWeeklyReturnRate}% × 1.5）`,
          timestamp: new Date().toISOString(),
        });
      }
    }

    const nextSellers = prevState.sellers.map((s) =>
      s.id === ticket.sellerId
        ? {
            ...s,
            consecutiveCleanOrders: 0,
            ...(triggeredReturnAnomaly
              ? {
                  yellowAppealActive: true,
                  yellowAppealStatus:
                    s.yellowAppealStatus === 'pending_adjudication' ? 'pending_adjudication' : 'awaiting_submission',
                  yellowAppealDeadline:
                    s.yellowAppealDeadline || new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
                }
              : {}),
          }
        : s
    );

    return {
      ...prevState,
      products: nextProducts,
      sellers: nextSellers,
      creditLogs: nextLogs,
      orders: prevState.orders.map((o) =>
        o.id === ticket.orderId
          ? {
              ...o,
              shippingStatus: 'returned_refunded',
              paymentStatus: '已核准退貨・完成全額退款',
              payoutStatus: 'refunded_to_buyer',
              settledAmount: 0,
              heldEscrowAmount: 0,
              refundedAmount: o.totalAmount,
              settlementNote: '退貨結案・款項已全額退回買家',
            }
          : o
      ),
      returns: prevState.returns.map((r) =>
        r.id === ticket.id
          ? { ...r, faultParty: 'seller', status: 'closed_approved', resolutionNote }
          : r
      ),
    };
  };

  const handleSellerApproveReturn = (ticketId) => {
    const ticket = state.returns.find((r) => r.id === ticketId);
    if (!ticket) return;
    setState((prev) => {
      const updated = finalizeSellerFaultMetrics(prev, ticket, '賣家已同意退貨，款項退回買家並關閉聊天室');
      return {
        ...updated,
        notifications: [
          pushNotification({
            targetRole: 'buyer',
            targetUserId: ticket.buyerId,
            title: `退貨已核准結案：${ticket.id}`,
            message: `賣家已同意「${ticket.productName}」退貨並完成全額退款。`,
          }),
          ...updated.notifications,
        ],
      };
    });
    showToast('✅ 已同意退貨、完成買家退款並關閉聊天室');
  };

  const handleAdminArbitrate = (ticketId, outcome) => {
    const ticket = state.returns.find((r) => r.id === ticketId);
    if (!ticket) return;

    setState((prev) => {
      if (outcome === 'closed_approved') {
        const updated = finalizeSellerFaultMetrics(prev, ticket, '平台仲裁：維持歸責賣家並核准退貨退款結案');
        return {
          ...updated,
          notifications: [
            pushNotification({
              targetRole: 'seller',
              targetSellerId: ticket.sellerId,
              title: `仲裁結案（歸責賣家）：${ticket.id}`,
              message: '平台裁決維持歸責賣家，已計入退貨率、退款買家並將 50 筆計數器歸零。',
            }),
            pushNotification({
              targetRole: 'buyer',
              targetUserId: ticket.buyerId,
              title: `退貨仲裁通過並完成退款：${ticket.id}`,
              message: '平台已核准退貨申請，款項全額退回給您。',
            }),
            ...updated.notifications,
          ],
        };
      }

      const isBuyerFaultRefund = outcome === 'closed_buyer_fault';
      const note = isBuyerFaultRefund
        ? '平台仲裁：核准買家退貨但改判歸責買家（保護賣家免扣分）'
        : '平台仲裁：駁回退貨申請並結案';

      return {
        ...prev,
        orders: prev.orders.map((o) => {
          if (o.id !== ticket.orderId) return o;
          if (isBuyerFaultRefund) {
            return {
              ...o,
              shippingStatus: 'returned_refunded',
              paymentStatus: '已退貨結案（歸責買家）・完成退款',
              payoutStatus: 'refunded_to_buyer',
              settledAmount: 0,
              heldEscrowAmount: 0,
              refundedAmount: o.totalAmount,
              settlementNote: '平台仲裁核准退貨（歸責買家）・款項退回買家',
            };
          }
          return restoreOrderEscrowFields(o, '平台駁回退貨・恢復賣家正常託管結算');
        }),
        returns: prev.returns.map((r) =>
          r.id === ticketId
            ? {
                ...r,
                faultParty: isBuyerFaultRefund ? 'buyer' : r.faultParty,
                status: outcome,
                resolutionNote: note,
              }
            : r
        ),
        notifications: [
          pushNotification({
            targetRole: 'seller',
            targetSellerId: ticket.sellerId,
            title: `仲裁結案：${ticket.id}`,
            message: note,
          }),
          pushNotification({
            targetRole: 'buyer',
            targetUserId: ticket.buyerId,
            title: `退貨仲裁結案：${ticket.id}`,
            message: note,
          }),
          ...prev.notifications,
        ],
      };
    });
    showToast('✅ 仲裁完成並已同步更新訂單狀態與關閉聊天室');
  };

  // Seller compliance & Admin management
  const handleCreateProduct = (sellerId, prodData) => {
    const newProd = {
      id: `prod-${Date.now()}`,
      sellerId,
      isUserCreatedNew: true,
      disableAutoCrawl: true,
      ...prodData,
      weeklyOrders: 0,
      weeklySellerReturns: 0,
      opinions: [],
    };
    setState((prev) => ({ ...prev, products: [newProd, ...prev.products] }));
    showToast(`✅ 商品「${prodData.name}」已通過 Product Face ID 掃描（${prodData.scanScore} 分）並寫入後台評分！`);
  };

  const handleUpdateProductScan = (sellerId, productId, scanData) => {
    setState((prev) => ({
      ...prev,
      products: prev.products.map((p) =>
        p.id === productId && p.sellerId === sellerId
          ? {
              ...p,
              scanScore: scanData.scanScore,
              scanPassed: scanData.scanPassed,
              scanTxId: scanData.scanTxId || p.scanTxId,
              scanSummary: scanData.scanSummary || p.scanSummary,
              imageUrl:
                scanData.imageUrl ||
                Object.values(scanData.officialReferenceImages || {})[0] ||
                Object.values(scanData.scanFaceThumbnails || {})[0] ||
                p.imageUrl,
              scanFaceThumbnails:
                Object.keys(scanData.scanFaceThumbnails || {}).length > 0
                  ? scanData.scanFaceThumbnails
                  : p.scanFaceThumbnails,
              officialReferenceImages:
                Object.keys(scanData.officialReferenceImages || {}).length > 0
                  ? scanData.officialReferenceImages
                  : p.officialReferenceImages,
              scanReport: scanData.scanReport || p.scanReport,
              isUserCreatedNew:
                scanData.isUserCreatedNew ?? p.isUserCreatedNew ?? /^prod-\d+$/.test(String(p.id || '')),
              disableAutoCrawl:
                scanData.disableAutoCrawl ?? p.disableAutoCrawl ?? /^prod-\d+$/.test(String(p.id || '')),
            }
          : p
      ),
    }));
    showToast(`✅ 已從 Product Face ID 更新真實評分（${scanData.scanScore} 分）並同步重算賣家 10% 信用加分！`);
  };

  const handleSubmitCert = (sellerId, { certType, certNumber, imageBase64, apiResult }) => {
    const seller = state.sellers.find((s) => s.id === sellerId);
    const certId = `cert-${Date.now()}`;
    const sub = {
      id: certId,
      sellerId,
      sellerName: seller?.name || '賣家',
      certType,
      certNumber,
      imageBase64,
      status: 'pending_admin_review',
      apiResult,
      createdAt: new Date().toISOString(),
    };

    const preCheckLabel =
      apiResult?.status === 'verified'
        ? '✅ 政府資料庫初查通過（待管理員核准給分）'
        : apiResult?.status === 'rejected'
          ? '⚠️ 自動初查異常（請管理員覆核決定）'
          : '⏳ 待管理員人工核對憑證';

    setState((prev) => ({
      ...prev,
      certSubmissions: [sub, ...prev.certSubmissions],
      notifications: [
        pushNotification({
          targetRole: 'admin',
          title: `📄 源頭憑證待審核：[${certType}] ${certNumber}`,
          message: `${seller?.name || '賣家'} 已上傳憑證（${preCheckLabel}），請至「憑證覆核」審核通過或駁回。`,
        }),
        ...prev.notifications,
      ],
    }));
    showToast('⏳ 憑證已完成自動查核並送交管理員審核，核准後將發放信用加分！');
  };

  const handleReviewCert = (certId, approved, reviewNote = '') => {
    const cert = state.certSubmissions.find((c) => c.id === certId);
    if (!cert) return;
    const gainedDelta = cert.certType === 'GOOGLE_MAPS' ? 5 : Number(cert.apiResult?.credit_delta || 10);
    const normalizedNum = String(cert.certNumber || '').trim().toUpperCase();
    const noteText = String(reviewNote || '').trim();

    const isMatchingCertLog = (log) =>
      log.sellerId === cert.sellerId &&
      log.ruleCode === 'SOURCE_CERT' &&
      (log.certId === cert.id ||
        (normalizedNum && String(log.title || '').toUpperCase().includes(normalizedNum)));

    setState((prev) => {
      let nextLogs = [...prev.creditLogs];
      if (approved) {
        const hasActiveLog = nextLogs.some((l) => isMatchingCertLog(l) && !l.revokedByAdmin);
        if (!hasActiveLog) {
          const hadRevokedLog = nextLogs.some((l) => isMatchingCertLog(l) && l.revokedByAdmin);
          if (hadRevokedLog) {
            nextLogs = nextLogs.map((l) =>
              isMatchingCertLog(l) && l.revokedByAdmin
                ? {
                    ...l,
                    revokedByAdmin: false,
                    evidence: noteText || '管理員人工複查改判通過並恢復加分',
                  }
                : l
            );
          } else {
            nextLogs.push({
              id: `log-cert-adm-${Date.now()}`,
              certId: cert.id,
              sellerId: cert.sellerId,
              ruleCode: 'SOURCE_CERT',
              title: `源頭憑證管理員審核通過（${cert.certType} ${cert.certNumber}）`,
              delta: gainedDelta,
              evidence: noteText || '管理員核對政府公開資料庫初查結果與憑證原件通過',
              timestamp: new Date().toISOString(),
            });
          }
        }
      } else {
        nextLogs = nextLogs.map((l) =>
          isMatchingCertLog(l) && !l.revokedByAdmin ? { ...l, revokedByAdmin: true } : l
        );
      }

      const defaultNote = approved ? '管理員核對通過並發放加分' : '管理員審核駁回／未通過核對';

      return {
        ...prev,
        certSubmissions: prev.certSubmissions.map((c) =>
          c.id === certId
            ? {
                ...c,
                status: approved ? 'verified' : 'rejected',
                adminReviewNote: noteText || defaultNote,
                reviewedAt: new Date().toISOString(),
              }
            : c
        ),
        creditLogs: nextLogs,
        notifications: [
          pushNotification({
            targetRole: 'seller',
            targetSellerId: cert.sellerId,
            title: approved ? `✅ 源頭憑證審核通過 (+${gainedDelta} 分)` : '❌ 源頭憑證審核駁回',
            message: `${cert.certType} (${cert.certNumber}) ${
              approved ? `已由管理員核准並加計 ${gainedDelta} 分` : `未通過審核（${noteText || '請確認編號或憑證原件後重新補件'}）`
            }。`,
          }),
          ...prev.notifications,
        ],
      };
    });
    showToast(approved ? `✅ 已核准憑證並為賣家加計 +${gainedDelta} 分` : '❌ 已駁回該筆源頭憑證申請');
  };

  const handleSaveTerms = (sellerId, termsDraft, evalRes) => {
    setState((prev) => {
      const cleanLogs = prev.creditLogs.filter(
        (l) => !(l.sellerId === sellerId && l.ruleCode === 'FRIENDLY_TERMS')
      );
      if (evalRes.bonusDelta > 0) {
        cleanLogs.push({
          id: `log-terms-${Date.now()}`,
          sellerId,
          ruleCode: 'FRIENDLY_TERMS',
          title: `退貨條款優於法定標準（+${evalRes.bonusDelta} 分）`,
          delta: evalRes.bonusDelta,
          evidence: `鑑賞期 ${termsDraft.coolingDays} 天 / 退款 ${termsDraft.refundDays} 天 / 補充區 0 違規`,
          timestamp: new Date().toISOString(),
        });
      }
      if (evalRes.predatoryViolation) {
        cleanLogs.push({
          id: `log-pred-${Date.now()}`,
          sellerId,
          ruleCode: 'PREDATORY_CLAUSE',
          title: '補充區偵測違規霸王條款（72 小時警告）',
          delta: -3,
          evidence: evalRes.predatoryViolation,
          timestamp: new Date().toISOString(),
        });
      }
      return {
        ...prev,
        sellers: prev.sellers.map((s) => (s.id === sellerId ? { ...s, terms: termsDraft } : s)),
        creditLogs: cleanLogs,
      };
    });

    if (evalRes.predatoryViolation) {
      return `⚠️ 補充區抓到違規霸王條款（${evalRes.predatoryViolation}）！已寫入警告並啟動 90 天首次豁免檢核。`;
    }
    return `✅ 條款已儲存並完成 NLP 掃描，獲得友善度加分 +${evalRes.bonusDelta} 分！`;
  };

  const handleUpdateLegalStandards = (nextLegal) => {
    const newVersion = Number(state.legalStandards.version || 1) + 1;
    const updatedStandards = { ...nextLegal, version: newVersion, updatedAt: new Date().toISOString() };

    setState((prev) => {
      const nextLogs = prev.creditLogs.filter((l) => l.ruleCode !== 'FRIENDLY_TERMS');
      for (const s of prev.sellers) {
        const ev = evaluateSellerTerms(s.terms, s.terms.freeSupplement, updatedStandards);
        if (ev.valid && ev.bonusDelta > 0) {
          nextLogs.push({
            id: `log-terms-v${newVersion}-${s.id}`,
            sellerId: s.id,
            ruleCode: 'FRIENDLY_TERMS',
            title: `退貨條款符合最新法規 v${newVersion} 優於標準（+${ev.bonusDelta} 分）`,
            delta: ev.bonusDelta,
            evidence: `依雲端法定基準 v${newVersion}（鑑賞期 ${updatedStandards.coolingDays} 天）自動重算`,
            timestamp: new Date().toISOString(),
          });
        }
      }
      return {
        ...prev,
        legalStandards: updatedStandards,
        creditLogs: nextLogs,
      };
    });
    showToast(`✅ 已發布法規庫 v${newVersion}，並自動重算所有賣家條款分數`);
  };

  const handleTriggerCounterfeitRed = (sellerId) => {
    setState((prev) => ({
      ...prev,
      creditLogs: [
        ...prev.creditLogs,
        {
          id: `log-red-${Date.now()}`,
          sellerId,
          ruleCode: 'COUNTERFEIT_EMPTY_BOX',
          title: '管理員裁決：寄出空包彈或嚴重仿冒品',
          delta: -20,
          evidence: '系統自動標記紅燈、隱藏前台所有商品並凍結貨款',
          timestamp: new Date().toISOString(),
        },
      ],
      notifications: [
        pushNotification({
          targetRole: 'seller',
          targetSellerId: sellerId,
          title: '🔴 重大違規紅燈凍結通知',
          message: '因確認寄出空包彈或嚴重假貨，您的賣場已凍結貨款並隱藏前台商品。',
        }),
        ...prev.notifications,
      ],
    }));
    showToast('🔴 已對違規賣家執行紅燈鎖定並隱藏所有商品');
  };

  const handleUnbanSeller = (sellerId) => {
    const seller = state.sellers.find((s) => s.id === sellerId);
    if (!seller) return;

    setState((prev) => {
      const updatedLogs = prev.creditLogs.map((l) =>
        l.sellerId === sellerId &&
        (l.ruleCode === 'COUNTERFEIT_EMPTY_BOX' || l.ruleCode === 'YELLOW_APPEAL_FAILED')
          ? { ...l, revokedByAdmin: true }
          : l
      );

      const sProds = prev.products.filter((p) => p.sellerId === sellerId);
      const sellerOpDed = buildProductOpinionReport(seller.sellerOpinions || []).deduction;
      const maxOpinionDed = sProds.reduce((maxD, p) => {
        const rep = buildProductOpinionReport(p.opinions || []);
        return Math.max(maxD, rep.deduction);
      }, sellerOpDed);

      const cleanSeller = {
        ...seller,
        yellowAppealActive: false,
        yellowAppealStatus: 'cleared_by_admin',
        fastPayoutRevoked: false,
      };
      const projected = computeSellerCreditState(cleanSeller, updatedLogs, sProds, maxOpinionDed);
      const neededBoost = projected.score < 60 ? 60 - projected.score : 0;

      const nextLogs = [
        ...updatedLogs,
        {
          id: `log-unban-${Date.now()}`,
          sellerId,
          ruleCode: 'ADMIN_UNBAN_RESTORE',
          title:
            neededBoost > 0
              ? `管理員授權解封復權（分數回補至 60 分）`
              : '管理員授權解封（撤銷紅燈／限制紀錄並恢復營業）',
          delta: neededBoost,
          evidence: '平台管理員核准解除停權封鎖，恢復前台商品展示與貨款結算資格',
          timestamp: new Date().toISOString(),
        },
      ];

      const openReturnOrderIds = new Set(
        prev.returns
          .filter(
            (r) =>
              !['closed_approved', 'closed_buyer_fault', 'closed_rejected', 'closed_withdrawn'].includes(
                r.status
              )
          )
          .map((r) => r.orderId)
      );

      const nextOrders = prev.orders.map((o) => {
        if (o.sellerId !== sellerId || o.payoutStatus !== 'frozen_dispute') return o;
        if (openReturnOrderIds.has(o.id)) return o;
        const unbox = o.buyerUnboxingResult;
        if (unbox && unbox.scanScore !== null && (!unbox.scanPassed || Number(unbox.scanScore) < 60)) {
          return o;
        }
        return restoreOrderEscrowFields(o, '管理員解封賣家・恢復正常託管結算');
      });

      return {
        ...prev,
        sellers: prev.sellers.map((s) =>
          s.id === sellerId
            ? {
                ...s,
                yellowAppealActive: false,
                yellowAppealStatus: 'cleared_by_admin',
                fastPayoutRevoked: false,
                adminUnbannedAt: new Date().toISOString(),
              }
            : s
        ),
        creditLogs: nextLogs,
        orders: nextOrders,
        notifications: [
          pushNotification({
            targetRole: 'seller',
            targetSellerId: sellerId,
            title: '🔓 管理員已解除封鎖・賣場恢復營業',
            message: '您的紅燈停權／限制紀錄已由管理員撤銷並恢復前台展示與撥款資格。',
          }),
          ...prev.notifications,
        ],
      };
    });
    showToast(`🔓 已解除賣家「${seller.name}」的封鎖並恢復營業權限！`);
  };

  const handleToggleBanBuyer = (userId, shouldBan) => {
    const targetUser = state.users.find((u) => u.id === userId);
    if (!targetUser || targetUser.role === 'admin') return;

    setState((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === userId
          ? {
              ...u,
              banned: Boolean(shouldBan),
              freeReturnOverrideAllowed: shouldBan ? u.freeReturnOverrideAllowed : true,
            }
          : u
      ),
      simulatedFraudEvents: shouldBan
        ? prev.simulatedFraudEvents
        : (prev.simulatedFraudEvents || []).filter((ev) => ev.userId !== userId),
      notifications: [
        pushNotification({
          targetRole: 'buyer',
          targetUserId: userId,
          title: shouldBan ? '🔒 帳號停權通知' : '🔓 管理員已解除帳號封鎖',
          message: shouldBan
            ? '您的帳號已由管理員暫時停權，請聯繫平台客服進行覆核。'
            : '您的帳號與免運退貨資格已由管理員正式解封恢復！',
        }),
        ...prev.notifications,
      ],
    }));
    showToast(
      shouldBan
        ? `🔒 已停權封鎖買家「${targetUser.name}」`
        : `🔓 已解封買家「${targetUser.name}」並恢復登入與退貨資格`
    );
  };

  const handleRestoreBuyerFreeReturn = (userId) => {
    const targetUser = state.users.find((u) => u.id === userId);
    if (!targetUser) return;
    setState((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === userId ? { ...u, freeReturnOverrideAllowed: true } : u
      ),
      notifications: [
        pushNotification({
          targetRole: 'buyer',
          targetUserId: userId,
          title: '🔓 已恢復平台免運退貨資格',
          message: '管理員已核准解除您的免運退貨限制。',
        }),
        ...prev.notifications,
      ],
    }));
    showToast(`🔓 已恢復買家「${targetUser.name}」的免運退貨資格`);
  };

  const handleUnbanGhostComment = (commentId) => {
    const unbanOpinion = (op, context) => {
      if (op.id !== commentId) return op;
      const re = classifySingleOpinionLocal(op.rawText, op.rating, context);
      return {
        ...op,
        ghostbanned: false,
        accepted: Boolean(re.accepted),
        polarity: re.polarity,
        score: Number(re.score || 0),
        rejectReason: re.rejectReason || '',
        keywords: re.keywords || [],
      };
    };

    setState((prev) => ({
      ...prev,
      products: prev.products.map((p) => ({
        ...p,
        opinions: (p.opinions || []).map((o) =>
          unbanOpinion(o, { productName: p.name, categoryCode: p.categoryCode })
        ),
      })),
      sellers: prev.sellers.map((s) => ({
        ...s,
        sellerOpinions: (s.sellerOpinions || []).map((o) =>
          unbanOpinion(o, { sellerName: s.name, isSellerReview: true })
        ),
      })),
    }));
    showToast('🔓 已解除該則評論的 Ghostban 隔離並重算分數');
  };

  const handleRunSettlement = async (advanceHours = 0) => {
    const backendRes = await runBackendSettlement({
      orders: state.orders,
      sellers: state.sellers,
      seller_credit_map: sellerCreditMap,
      returns: state.returns,
      simulate_advance_hours: advanceHours,
    });

    const result =
      backendRes && Array.isArray(backendRes.orders)
        ? {
            orders: backendRes.orders,
            fastUsedBySeller: backendRes.fast_used_by_seller || {},
            walletNotifications: backendRes.notifications || [],
          }
        : evaluateSettlementBatch(
            state.orders,
            state.sellers,
            sellerCreditMap,
            state.returns,
            advanceHours
          );

    const newWalletNotifs = (result.walletNotifications || []).map((wn) =>
      pushNotification({
        targetRole: 'seller',
        targetSellerId: wn.sellerId,
        title: wn.title,
        message: wn.message,
      })
    );

    setState((prev) => ({
      ...prev,
      orders: result.orders,
      sellers: prev.sellers.map((s) => ({
        ...s,
        fastPayoutUsedToday: result.fastUsedBySeller[s.id] ?? s.fastPayoutUsedToday,
      })),
      notifications: [...newWalletNotifs, ...prev.notifications],
    }));
    showToast(
      `⏱️ 全站結算排程完成（模擬推進 +${advanceHours} 小時），已更新極速撥款與 T+15 圈存狀態`
    );
  };

  const handleAdjudicateYellowAppeal = (sellerId, approved) => {
    setState((prev) => {
      const nextLogs = [...prev.creditLogs];
      if (!approved) {
        nextLogs.push({
          id: `log-yellow-fail-${Date.now()}`,
          sellerId,
          ruleCode: 'YELLOW_APPEAL_FAILED',
          title: '72 小時黃燈舉證申訴失敗（正式扣分並撤銷極速撥款特權）',
          delta: -8,
          evidence: '經比對第 2 階段基準防偽檔與買家開箱/未拆封舉證，判定賣家應負歸責。',
          timestamp: new Date().toISOString(),
        });
      } else {
        nextLogs.push({
          id: `log-yellow-pass-${Date.now()}`,
          sellerId,
          ruleCode: 'YELLOW_APPEAL_PASSED',
          title: '72 小時黃燈申訴通過（已比對基準檔並更新系統防偽基準）',
          delta: 0,
          evidence: '申訴舉證成立，解除黃燈警告並維持原有撥款權限。',
          timestamp: new Date().toISOString(),
        });
      }
      return {
        ...prev,
        sellers: prev.sellers.map((s) =>
          s.id === sellerId
            ? {
                ...s,
                yellowAppealActive: false,
                yellowAppealStatus: approved ? 'approved' : 'rejected',
                fastPayoutRevoked: approved ? Boolean(s.fastPayoutRevoked) : true,
              }
            : s
        ),
        creditLogs: nextLogs,
        notifications: [
          pushNotification({
            targetRole: 'seller',
            targetSellerId: sellerId,
            title: approved ? '✅ 黃燈申訴通過・已解除警告' : '❌ 黃燈申訴失敗・扣 8 分並撤銷極速撥款特權',
            message: approved
              ? '平台比對第 2 階段基準防偽檔核准您的申訴，已解除黃燈並更新系統基準。'
              : '申訴駁回：已執行扣分模型（-8 分）並正式撤銷極速撥款特權（轉回 T+15 結算）。',
          }),
          ...prev.notifications,
        ],
      };
    });
    showToast(approved ? '✅ 已裁決通過申訴並解除黃燈' : '❌ 已裁決申訴失敗並撤銷極速撥款特權');
  };

  const handleResetToCleanState = () => {
    const ts = new Date().toISOString();
    const clean = { ...buildCleanInitialState(), updatedAt: ts };
    localUpdatedAtRef.current = ts;
    lastSyncedAtRef.current = ts;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    saveBackendAppState(clean, ts);
    setState(clean);
    setSelectedProductId(null);
    setActiveReturnChatId(null);
    setCart([]);
    showToast('🔄 已重置為預設初始資料（並同步更新後端共享資料庫）');
  };

  if (!currentUser) {
    return <AuthScreen onLogin={handleLogin} onRegister={handleRegister} />;
  }

  const effectiveView = currentUser.role === 'admin' ? activeView : currentUser.role;
  const activeSellerId =
    currentUser.role === 'seller' ? currentUser.sellerId : impersonatedSellerId;
  const activeSeller = state.sellers.find((s) => s.id === activeSellerId) || state.sellers[0];

  const selectedProduct = state.products.find((p) => p.id === selectedProductId) || null;
  const activeReturnTicket = state.returns.find((r) => r.id === activeReturnChatId) || null;
  const modalSeller = state.sellers.find((s) => s.id === lightModalSellerId) || null;
  const reviewsModalSeller = state.sellers.find((s) => s.id === reviewsModalSellerId) || null;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <Navbar
        currentUser={currentUser}
        activeView={effectiveView}
        setActiveView={(v) => {
          setActiveView(v);
          setSelectedProductId(null);
          setActiveReturnChatId(null);
        }}
        sellers={state.sellers}
        impersonatedSellerId={impersonatedSellerId}
        setImpersonatedSellerId={setImpersonatedSellerId}
        cartCount={cart.reduce((a, b) => a + b.qty, 0)}
        onOpenCart={() => setShowCartDrawer(true)}
        notifications={state.notifications}
        onMarkAllRead={(ids) =>
          setState((prev) => ({
            ...prev,
            notifications: prev.notifications.map((n) =>
              ids.includes(n.id) ? { ...n, read: true } : n
            ),
          }))
        }
        onLogout={handleLogout}
      />

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl shadow-xl text-xs font-semibold">
          {toast}
        </div>
      )}

      {activeReturnTicket ? (
        <ReturnChatPage
          ticket={activeReturnTicket}
          viewerRole={effectiveView}
          viewerName={effectiveView === 'seller' ? activeSeller.name : currentUser.name}
          onSendBuyerSellerMsg={handleSendBuyerSellerMsg}
          onEscalateOrSendPlatformMsg={handleEscalateOrSendPlatformMsg}
          onBuyerEscalate={handleBuyerEscalateReturn}
          onBuyerWithdraw={handleWithdrawReturnTicket}
          onSellerApproveReturn={handleSellerApproveReturn}
          onAdminArbitrate={handleAdminArbitrate}
          onBack={() => setActiveReturnChatId(null)}
        />
      ) : selectedProduct ? (
        <ProductDetailPage
          product={selectedProduct}
          seller={state.sellers.find((s) => s.id === selectedProduct.sellerId) || activeSeller}
          creditState={sellerCreditMap[selectedProduct.sellerId]}
          legalStandards={state.legalStandards}
          currentUser={currentUser}
          canBuyAndReview={effectiveView === 'buyer'}
          onAddToCart={handleAddToCart}
          onSubmitReview={handleSubmitReview}
          onCrawlOpinion={handleCrawlProductOpinion}
          onOpenLightModal={(sid) => setLightModalSellerId(sid)}
          onOpenSellerReviews={(sid) => setReviewsModalSellerId(sid)}
          onBack={() => setSelectedProductId(null)}
        />
      ) : effectiveView === 'buyer' ? (
        <BuyerDashboard
          currentUser={currentUser}
          products={state.products}
          sellers={state.sellers}
          sellerCreditMap={sellerCreditMap}
          orders={state.orders}
          returns={state.returns}
          buyerReturnStatus={buyerReturnStatus}
          onSelectProduct={(pid) => setSelectedProductId(pid)}
          onAddToCart={handleAddToCart}
          onOpenLightModal={(sid) => setLightModalSellerId(sid)}
          onOpenSellerReviews={(sid) => setReviewsModalSellerId(sid)}
          onConfirmReceipt={handleConfirmReceipt}
          onCancelOrder={handleCancelOrderBeforeShipment}
          onSubmitTransferProof={handleSubmitTransferProof}
          onSaveBuyerUnboxing={handleSaveBuyerUnboxing}
          onCreateReturnTicket={handleCreateReturnTicket}
          onOpenReturnChat={(tid) => setActiveReturnChatId(tid)}
        />
      ) : effectiveView === 'seller' ? (
        <SellerCenter
          seller={activeSeller}
          creditState={sellerCreditMap[activeSeller.id]}
          products={state.products}
          orders={state.orders}
          returns={state.returns}
          certSubmissions={state.certSubmissions}
          legalStandards={state.legalStandards}
          onOpenLightModal={(sid) => setLightModalSellerId(sid)}
          onViewProductReport={(pid) => setSelectedProductId(pid)}
          onCompleteKyc={handleCompleteKyc}
          onCreateProduct={handleCreateProduct}
          onUpdateProductScan={handleUpdateProductScan}
          onShipOrder={handleShipOrder}
          onMarkDelivered={handleMarkDelivered}
          onSubmitCert={handleSubmitCert}
          onSaveTerms={handleSaveTerms}
          onOpenReturnChat={(tid) => setActiveReturnChatId(tid)}
          onCrawlSellerOpinion={handleCrawlSellerOpinion}
          onSubmitYellowAppeal={(sid, payload) => {
            const note = typeof payload === 'string' ? payload : payload?.note || '';
            const evMedia = typeof payload === 'object' ? payload?.evidenceMedia || null : null;
            setState((prev) => ({
              ...prev,
              sellers: prev.sellers.map((s) =>
                s.id === sid
                  ? {
                      ...s,
                      yellowAppealActive: true,
                      yellowAppealStatus: 'pending_adjudication',
                      yellowAppealNotes: note,
                      yellowAppealSubmission: { note, evidenceMedia: evMedia, submittedAt: new Date().toISOString() },
                    }
                  : s
              ),
              notifications: [
                pushNotification({
                  targetRole: 'admin',
                  title: '🟡 賣家提交 72 小時黃燈舉證申訴',
                  message: `請至「退貨爭議仲裁」分頁比對第 2 階段基準防偽檔並進行黃燈裁決。`,
                }),
                ...prev.notifications,
              ],
            }));
            showToast('⏳ 已送出 72 小時黃燈舉證申訴，等待基準防偽檔比對裁決（裁決通過才解除黃燈）');
          }}
        />
      ) : (
        <AdminCenter
          users={state.users}
          sellers={state.sellers}
          products={state.products}
          sellerCreditMap={sellerCreditMap}
          orders={state.orders}
          returns={state.returns}
          certSubmissions={state.certSubmissions}
          legalStandards={state.legalStandards}
          antiFraudGraph={antiFraudGraph}
          currentDeviceFingerprint={deviceFingerprint}
          onOpenReturnChat={(tid) => setActiveReturnChatId(tid)}
          onReviewCert={handleReviewCert}
          onConfirmBankTransfer={handleConfirmBankTransfer}
          onUpdateLegalStandards={handleUpdateLegalStandards}
          onTriggerCounterfeitRed={handleTriggerCounterfeitRed}
          onUnbanSeller={handleUnbanSeller}
          onToggleBanBuyer={handleToggleBanBuyer}
          onRestoreBuyerFreeReturn={handleRestoreBuyerFreeReturn}
          onUnbanGhostComment={handleUnbanGhostComment}
          onAdjudicateYellowAppeal={handleAdjudicateYellowAppeal}
          onRunSettlement={handleRunSettlement}
          onResetToCleanState={handleResetToCleanState}
          onCrawlTargetOpinion={(type, id, kw) =>
            type === 'seller'
              ? handleCrawlSellerOpinion(id, kw)
              : handleCrawlProductOpinion(id, kw)
          }
          onBatchCrawlAll={handleBatchCrawlAll}
          onSimulateFraudRing={() => {
            setState((prev) => ({
              ...prev,
              simulatedFraudEvents: [
                { userId: currentUser.id, userName: currentUser.name, deviceFingerprint },
                { userId: 'user-buyer-demo', userName: '陳小買 (高信用買家)', deviceFingerprint },
                { userId: 'fraud-puppet-1', userName: '可疑免洗小號 A', deviceFingerprint },
                { userId: 'fraud-puppet-2', userName: '可疑免洗小號 B', deviceFingerprint },
              ],
            }));
            showToast(`🧪 已建立同裝置 (${deviceFingerprint}) 4 帳號集團風險群聚，請測試洗評 Ghostban 與結帳攔截！`);
          }}
          onClearFraudRing={() => {
            setState((prev) => ({
              ...prev,
              simulatedFraudEvents: [],
              users: prev.users.map((u) => ({ ...u, deviceFingerprint: '' })),
              orders: prev.orders.map((o) => ({ ...o, deviceFingerprint: '' })),
              products: prev.products.map((p) => ({
                ...p,
                opinions: (p.opinions || []).map((o) => ({ ...o, deviceFingerprint: '' })),
              })),
              sellers: prev.sellers.map((s) => ({
                ...s,
                sellerOpinions: (s.sellerOpinions || []).map((o) => ({ ...o, deviceFingerprint: '' })),
              })),
            }));
            showToast('🧹 已清除所有風險群聚分群與帳號裝置指紋綁定（含自創測試帳號）');
          }}
          onUnlinkAccountDevice={(userId) => {
            setState((prev) => ({
              ...prev,
              simulatedFraudEvents: (prev.simulatedFraudEvents || []).filter(
                (ev) => ev.userId !== userId
              ),
              users: prev.users.map((u) =>
                u.id === userId ? { ...u, deviceFingerprint: '' } : u
              ),
              orders: prev.orders.map((o) =>
                o.buyerId === userId ? { ...o, deviceFingerprint: '' } : o
              ),
              products: prev.products.map((p) => ({
                ...p,
                opinions: (p.opinions || []).map((o) =>
                  o.authorId === userId ? { ...o, deviceFingerprint: '' } : o
                ),
              })),
              sellers: prev.sellers.map((s) => ({
                ...s,
                sellerOpinions: (s.sellerOpinions || []).map((o) =>
                  o.authorId === userId ? { ...o, deviceFingerprint: '' } : o
                ),
              })),
            }));
            showToast('🔓 已解除該帳號的裝置指紋連結與風險分群');
          }}
          onDeleteCustomAccount={(userId) => {
            const builtInIds = ['user-buyer-demo', 'user-seller-demo', 'user-admin-demo'];
            if (builtInIds.includes(userId) || userId === currentUser?.id) {
              showToast('⚠️ 系統預設帳號或目前登入中的管理員不可刪除');
              return;
            }
            const targetUser = state.users.find((u) => u.id === userId);
            if (!targetUser) return;
            const targetSellerId = targetUser.sellerId || '';
            setState((prev) => ({
              ...prev,
              simulatedFraudEvents: (prev.simulatedFraudEvents || []).filter(
                (ev) => ev.userId !== userId
              ),
              users: prev.users.filter((u) => u.id !== userId),
              sellers: targetSellerId
                ? prev.sellers.filter((s) => s.id !== targetSellerId)
                : prev.sellers,
              products: targetSellerId
                ? prev.products.filter((p) => p.sellerId !== targetSellerId)
                : prev.products,
              creditLogs: targetSellerId
                ? prev.creditLogs.filter((l) => l.sellerId !== targetSellerId)
                : prev.creditLogs,
              certSubmissions: targetSellerId
                ? prev.certSubmissions.filter((c) => c.sellerId !== targetSellerId)
                : prev.certSubmissions,
              orders: prev.orders.map((o) =>
                o.buyerId === userId ? { ...o, deviceFingerprint: '' } : o
              ),
            }));
            showToast(`🗑️ 已徹底刪除自創帳號「${targetUser.name}」並清理相關測試資料`);
          }}
        />
      )}

      {showCartDrawer && (
        <CartDrawerModal
          cart={cart}
          onUpdateQty={(pid, q) => {
            if (q <= 0) setCart((p) => p.filter((x) => x.productId !== pid));
            else setCart((p) => p.map((x) => (x.productId === pid ? { ...x, qty: q } : x)));
          }}
          onRemove={(pid) => setCart((p) => p.filter((x) => x.productId !== pid))}
          onCheckout={() => {
            setShowCartDrawer(false);
            setShowCheckoutModal(true);
          }}
          onClose={() => setShowCartDrawer(false)}
        />
      )}

      {showCheckoutModal && (
        <CheckoutCashierModal
          cart={cart}
          sellers={state.sellers}
          legalStandards={state.legalStandards}
          buyerReturnStatus={buyerReturnStatus}
          checkoutFraudCheck={checkoutFraudCheck}
          currentUser={currentUser}
          onConfirmOrder={handleConfirmCheckout}
          onClose={() => setShowCheckoutModal(false)}
        />
      )}

      {modalSeller && (
        <LightBadgeModal
          seller={modalSeller}
          creditState={sellerCreditMap[modalSeller.id]}
          onClose={() => setLightModalSellerId(null)}
        />
      )}

      {reviewsModalSeller && (
        <SellerReviewsModal
          seller={reviewsModalSeller}
          creditState={sellerCreditMap[reviewsModalSeller.id]}
          currentUser={currentUser}
          canReview={effectiveView === 'buyer'}
          onSubmitSellerReview={handleSubmitSellerReview}
          onCrawlSellerOpinion={handleCrawlSellerOpinion}
          onOpenLightModal={(sid) => setLightModalSellerId(sid)}
          onClose={() => setReviewsModalSellerId(null)}
        />
      )}
    </div>
  );
}
