/**
 * Phase 3 Anti-Fraud Engine:
 * - Browser Device Fingerprint generation
 * - Account-Device Graph construction & BFS Connected-Component Clustering
 * - Review Ghostban evaluation (hidden from public, visible only to author/admin, 0 score weight)
 * - Checkout Fraud Gate interception (blocks clustered/burst multi-account orders)
 */

const FP_STORAGE_KEY = 'trustshield_device_fp';

function fnv1aHash(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/**
 * Deterministic browser device fingerprint (cached in localStorage when available).
 */
export function computeBrowserDeviceFingerprint() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const cached = window.localStorage.getItem(FP_STORAGE_KEY);
      if (cached && cached.startsWith('DFP-')) return cached;
    }
  } catch {
    // Ignore storage access errors in headless/sandbox environments
  }

  let canvasSig = 'no-canvas';
  try {
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 36;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, 160, 36);
        ctx.fillStyle = '#38bdf8';
        ctx.font = '13px sans-serif';
        ctx.fillText('TrustShield-DFP', 8, 22);
        canvasSig = fnv1aHash(canvas.toDataURL());
      }
    }
  } catch {
    canvasSig = 'canvas-err';
  }

  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const scr = typeof screen !== 'undefined' ? screen : {};
  let tz = 'UTC';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    tz = 'UTC';
  }

  const rawTraits = [
    nav.userAgent || 'node',
    nav.language || 'zh-TW',
    nav.hardwareConcurrency || 4,
    `${scr.width || 1920}x${scr.height || 1080}`,
    tz,
    canvasSig,
  ].join('|');

  const fp = `DFP-${fnv1aHash(rawTraits)}`;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(FP_STORAGE_KEY, fp);
    }
  } catch {
    // Ignore
  }
  return fp;
}

/**
 * Build bipartite Account <-> Device Fingerprint graph and run BFS to find shared-device clusters.
 */
export function buildAccountDeviceGraph(
  users = [],
  orders = [],
  products = [],
  sellers = [],
  simulatedFraudEvents = []
) {
  const userDevices = new Map(); // userId -> Set<fp>
  const deviceUsers = new Map(); // fp -> Set<userId>
  const accountLabels = new Map();
  const orderTimestampsByUser = new Map();

  for (const u of users) {
    accountLabels.set(u.id, u.name || u.email || u.id);
    if (u.deviceFingerprint) {
      addLink(u.id, u.deviceFingerprint);
    }
  }

  function addLink(userId, fp) {
    if (!userId || !fp) return;
    if (!userDevices.has(userId)) userDevices.set(userId, new Set());
    if (!deviceUsers.has(fp)) deviceUsers.set(fp, new Set());
    userDevices.get(userId).add(fp);
    deviceUsers.get(fp).add(userId);
  }

  for (const ord of orders) {
    if (ord.buyerId && ord.deviceFingerprint) {
      addLink(ord.buyerId, ord.deviceFingerprint);
      accountLabels.set(ord.buyerId, ord.buyerName || accountLabels.get(ord.buyerId) || ord.buyerId);
    }
    if (ord.buyerId && ord.createdAt) {
      if (!orderTimestampsByUser.has(ord.buyerId)) orderTimestampsByUser.set(ord.buyerId, []);
      orderTimestampsByUser.get(ord.buyerId).push(new Date(ord.createdAt).getTime());
    }
  }

  const allOpinions = [
    ...(products || []).flatMap((p) => p.opinions || []),
    ...(sellers || []).flatMap((s) => s.sellerOpinions || []),
  ];
  for (const op of allOpinions) {
    if (op.authorId && op.deviceFingerprint) {
      addLink(op.authorId, op.deviceFingerprint);
      accountLabels.set(op.authorId, op.author || op.authorId);
    }
  }

  for (const ev of simulatedFraudEvents || []) {
    if (ev.userId && ev.deviceFingerprint) {
      accountLabels.set(ev.userId, ev.userName || ev.userId);
      addLink(ev.userId, ev.deviceFingerprint);
    }
  }

  // BFS Connected Components over bipartite Account <-> Device graph
  const visitedUsers = new Set();
  const clusters = [];
  const nodeClusterInfo = new Map();
  const flaggedUserIds = new Set();
  const flaggedFingerprints = new Set();

  for (const uid of userDevices.keys()) {
    if (visitedUsers.has(uid)) continue;
    const compUsers = [];
    const compDevices = new Set();
    const queue = [uid];
    visitedUsers.add(uid);

    while (queue.length > 0) {
      const curUser = queue.shift();
      compUsers.push(curUser);
      const fps = userDevices.get(curUser) || new Set();
      for (const fp of fps) {
        compDevices.add(fp);
        for (const neighborUser of deviceUsers.get(fp) || []) {
          if (!visitedUsers.has(neighborUser)) {
            visitedUsers.add(neighborUser);
            queue.push(neighborUser);
          }
        }
      }
    }

    const clusterId = `CLU-${clusters.length + 1}`;
    const clusterSize = compUsers.length;
    const fpList = Array.from(compDevices);
    const isRing = clusterSize >= 2;

    if (isRing) {
      compUsers.forEach((u) => flaggedUserIds.add(u));
      fpList.forEach((f) => flaggedFingerprints.add(f));
    }

    const nowMs = Date.now();
    const recentOrderBurst = compUsers.reduce((acc, u) => {
      const tsList = orderTimestampsByUser.get(u) || [];
      return acc + tsList.filter((ts) => nowMs - ts <= 10 * 60 * 1000).length;
    }, 0);

    const riskScore = isRing
      ? Math.min(100, 55 + clusterSize * 15 + recentOrderBurst * 5)
      : Math.min(45, recentOrderBurst * 10);

    const clusterObj = {
      clusterId,
      clusterSize,
      isRing,
      userIds: compUsers,
      userLabels: compUsers.map((id) => accountLabels.get(id) || id),
      fingerprints: fpList,
      recentOrderBurst,
      riskScore,
    };
    clusters.push(clusterObj);
    compUsers.forEach((u) => nodeClusterInfo.set(u, clusterObj));
  }

  const edges = [];
  for (const [uid, fps] of userDevices.entries()) {
    for (const fp of fps) {
      edges.push({
        userId: uid,
        userLabel: accountLabels.get(uid) || uid,
        deviceFingerprint: fp,
        flagged: flaggedFingerprints.has(fp) || flaggedUserIds.has(uid),
      });
    }
  }

  const nodes = [
    ...Array.from(userDevices.keys()).map((uid) => ({
      id: uid,
      kind: 'account',
      label: accountLabels.get(uid) || uid,
      flagged: flaggedUserIds.has(uid),
      clusterSize: nodeClusterInfo.get(uid)?.clusterSize || 1,
      riskScore: nodeClusterInfo.get(uid)?.riskScore || 0,
    })),
    ...Array.from(deviceUsers.keys()).map((fp) => ({
      id: fp,
      kind: 'device',
      label: fp,
      flagged: flaggedFingerprints.has(fp),
      accountCount: deviceUsers.get(fp)?.size || 1,
    })),
  ];

  return {
    nodes,
    edges,
    clusters,
    flaggedUserIds: Array.from(flaggedUserIds),
    flaggedFingerprints: Array.from(flaggedFingerprints),
  };
}

/**
 * Determine whether a newly submitted buyer review must be Ghostbanned (visible only to author/admin, 0 score).
 */
export function evaluateReviewGhostban({
  userId,
  deviceFingerprint,
  rawText = '',
  existingOpinions = [],
  graph,
}) {
  if (graph) {
    if (
      (userId && graph.flaggedUserIds.includes(userId)) ||
      (deviceFingerprint && graph.flaggedFingerprints.includes(deviceFingerprint))
    ) {
      const matched = graph.clusters.find(
        (c) =>
          c.isRing &&
          (c.userIds.includes(userId) || c.fingerprints.includes(deviceFingerprint))
      );
      return {
        ghostbanned: true,
        reason: `裝置指紋圖論偵測：偵測到 ${matched?.clusterSize || 2} 個帳號共用同裝置（${deviceFingerprint}）疑似集團洗評，已自動設為 Ghostban（僅您自己可見且不計分）`,
      };
    }
  }

  const nowMs = Date.now();
  const normalized = String(rawText || '').trim();
  const recentSameFp = (existingOpinions || []).filter(
    (o) =>
      o.deviceFingerprint &&
      deviceFingerprint &&
      o.deviceFingerprint === deviceFingerprint &&
      o.createdAt &&
      nowMs - new Date(o.createdAt).getTime() <= 10 * 60 * 1000
  );
  if (recentSameFp.length >= 2) {
    return {
      ghostbanned: true,
      reason: `同裝置指紋（${deviceFingerprint}）10 分鐘內高頻重複洗評，已設為 Ghostban 僅自己可見`,
    };
  }

  const dupOtherAuthor = (existingOpinions || []).some(
    (o) =>
      o.rawText &&
      normalized.length >= 6 &&
      o.rawText.trim() === normalized &&
      o.authorId &&
      userId &&
      o.authorId !== userId
  );
  if (dupOtherAuthor) {
    return {
      ghostbanned: true,
      reason: '不同帳號出現完全相同罐頭洗評內容，已自動設為 Ghostban（僅自己可見）',
    };
  }

  return { ghostbanned: false, reason: '' };
}

/**
 * Evaluate whether checkout payment should be blocked due to shared-device ring or rapid multi-order bursts.
 */
export function evaluateCheckoutFraudGate({
  userId,
  deviceFingerprint,
  sellerIds = [],
  orders = [],
  graph,
}) {
  if (graph) {
    const matchedCluster = graph.clusters.find(
      (c) =>
        c.isRing &&
        ((userId && c.userIds.includes(userId)) ||
          (deviceFingerprint && c.fingerprints.includes(deviceFingerprint)))
    );
    if (matchedCluster) {
      return {
        blocked: true,
        riskScore: matchedCluster.riskScore,
        clusterAccounts: matchedCluster.userLabels,
        reason: `🚨 圖論裝置指紋反詐欺攔截：偵測到同裝置指紋 (${deviceFingerprint}) 與 ${matchedCluster.clusterSize} 個帳號（${matchedCluster.userLabels.join('、')}）高度重合（風險分數 ${matchedCluster.riskScore}/100），為防範集團洗單與惡意刷評，系統已於結帳付款環節直接攔截交易！`,
      };
    }
  }

  const nowMs = Date.now();
  const recentOrdersToTarget = (orders || []).filter(
    (o) =>
      o.deviceFingerprint === deviceFingerprint &&
      sellerIds.includes(o.sellerId) &&
      o.createdAt &&
      nowMs - new Date(o.createdAt).getTime() <= 10 * 60 * 1000
  );
  if (recentOrdersToTarget.length >= 3) {
    return {
      blocked: true,
      riskScore: 82,
      clusterAccounts: [userId],
      reason: `🚨 異常密集下單攔截：同裝置 (${deviceFingerprint}) 於 10 分鐘內對同賣場連續建立 ${recentOrdersToTarget.length} 筆訂單，疑似機器人惡意卡庫存或刷單。`,
    };
  }

  return {
    blocked: false,
    riskScore: 10,
    clusterAccounts: [],
    reason: '',
  };
}
