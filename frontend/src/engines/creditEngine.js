import { analyzeTextWithGemini } from './apiClient.js';

export const SANDBOX_REQUIREMENTS = {
  cleanOrdersTarget: 50,
  revenueTarget: 100000,
  daysTarget: 30,
};

/**
 * Evaluate a seller's return terms against the Cloud 6 Legal Standards.
 * Returns { valid, error, bonusDelta, predatoryViolation, plainTags, violations }.
 */
export function evaluateSellerTerms(terms, freeText, legalStandards) {
  const minCoolingDays = Number(legalStandards?.coolingDays ?? 7);
  const maxRefundDays = Number(legalStandards?.refundDays ?? 15);
  const mustSellerPayShipping = legalStandards?.returnShippingOwner !== 'buyer';

  if (Number(terms.coolingDays) < minCoolingDays) {
    return {
      valid: false,
      error: `鑑賞期天數不可低於法定最低標準 ${minCoolingDays} 天`,
      bonusDelta: 0,
      predatoryViolation: null,
      plainTags: [],
      violations: [],
    };
  }
  if (Number(terms.refundDays) > maxRefundDays) {
    return {
      valid: false,
      error: `退款期限不可超過法定上限 ${maxRefundDays} 天`,
      bonusDelta: 0,
      predatoryViolation: null,
      plainTags: [],
      violations: [],
    };
  }
  if (mustSellerPayShipping && terms.returnShippingOwner === 'buyer') {
    return {
      valid: false,
      error: '依台灣消保法規定，鑑賞期內退貨運費應由賣家負擔，不可設定由買家負擔',
      bonusDelta: 0,
      predatoryViolation: null,
      plainTags: [],
      violations: [],
    };
  }
  if (terms.openBoxPolicy === 'no_return_if_opened') {
    return {
      valid: false,
      error: '依法不得設定「拆封概不退換」',
      bonusDelta: 0,
      predatoryViolation: null,
      plainTags: [],
      violations: [],
    };
  }

  // Scan free supplement text for predatory clauses
  const predatoryPatterns = [
    { re: /特價品不退|出清不退|預購不適用鑑賞期|特價商品恕不退換/i, label: '排除特價/出清/預購品法定鑑賞期' },
    { re: /拆封概不退|拆封不退|一經拆封恕不退換/i, label: '禁止合理拆封檢視（拆封概不退）' },
    { re: /買家自付運費|自付來回運費|負擔.*手續費|扣.*20%.*整新/i, label: '要求買家負擔法定退貨運費或高額手續費' },
    { re: /賣家保留最終解釋權|單方變更/i, label: '單方最終解釋權霸王條款' },
  ];

  const foundViolations = predatoryPatterns
    .filter((p) => p.re.test(freeText || ''))
    .map((p) => p.label);

  const plainTags = [
    `✅ ${terms.coolingDays}天鑑賞期`,
    terms.returnShippingOwner === 'doorstep_free'
      ? '✅ 免費到府收件退貨'
      : '✅ 法定免運退貨保障',
    `✅ ${terms.refundDays}天內完成退款`,
    terms.openBoxPolicy === 'free_inspection'
      ? '✅ 拆封合理檢視免整新費'
      : '⚠️ 影響二次銷售酌收合理整新費',
  ];
  if (terms.exceptionsDisclosed) {
    plainTags.push('ℹ️ 已依規揭露法定合理例外情事');
  }

  if (foundViolations.length > 0) {
    return {
      valid: true,
      error: '',
      bonusDelta: 0,
      predatoryViolation: foundViolations.join('、'),
      plainTags: [...plainTags, `🚨 NLP警告：補充區疑似含違規條款（${foundViolations[0]}）`],
      violations: foundViolations,
    };
  }

  // Tiered +1 to +3 bonus based on how much better than statutory standard
  let exceedCount = 0;
  if (Number(terms.coolingDays) >= minCoolingDays + 3) exceedCount += 1;
  if (Number(terms.coolingDays) >= 30) exceedCount += 1;
  if (Number(terms.refundDays) <= 7) exceedCount += 1;
  if (terms.returnShippingOwner === 'doorstep_free') exceedCount += 1;
  if (terms.openBoxPolicy === 'free_inspection') exceedCount += 1;

  let bonusDelta = 0;
  if (exceedCount >= 3) bonusDelta = 3;
  else if (exceedCount === 2) bonusDelta = 2;
  else if (exceedCount === 1) bonusDelta = 1;

  return {
    valid: true,
    error: '',
    bonusDelta,
    predatoryViolation: null,
    plainTags,
    violations: [],
  };
}

/**
 * Optional Gemini NLP enhancement for free-text return clauses.
 */
export async function scanClauseWithNlp(freeText, legalStandards) {
  if (!freeText || !freeText.trim()) return { hasViolation: false, violations: [] };
  const prompt = `請檢查以下電商賣家補充退換貨條款是否違反台灣現行法定標準（鑑賞期至少${legalStandards.coolingDays}天、退貨免運費、${legalStandards.refundDays}天內退款、不得禁拆封檢視或排除特價品）。\n條款：「${freeText}」\n請回傳 JSON：{"hasViolation":false,"violations":[]}`;
  const aiRes = await analyzeTextWithGemini(prompt);
  if (aiRes && typeof aiRes.hasViolation === 'boolean') {
    return aiRes;
  }
  return null;
}

/**
 * Compute seller's auditable credit score, 90-day exemption status, and Five-Light status.
 * Strictly implements:
 *  - Base 60 + sum(verified bonuses) - sum(effective penalties), clamped 0..100
 *  - 90-day first-time exemption ONLY for predatory clauses (-3)
 *  - NO physical verification (+5), NO logistics weight (-5), NO Ghostban
 */
export function computeSellerCreditState(seller, creditLogs, sellerProducts, opinionDeductionTotal = 0) {
  const logs = (creditLogs || []).filter((l) => l.sellerId === seller.id);
  const now = Date.now();
  const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;

  let bonusSum = 0;
  let penaltySum = 0;
  let hasFatalCounterfeit = false;
  let predatoryExemptionUsedAt = null;
  const auditEntries = [
    {
      id: `${seller.id}-base`,
      ruleCode: 'INITIAL_BASE',
      title: '新進駐賣家初始基準分',
      delta: 60,
      effectiveDelta: 60,
      evidence: '雙重 eKYC 驗證通過，進入沙盒期',
      isExempted: false,
      timestamp: seller.joinedAt,
    },
  ];

  const sortedLogs = [...logs].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

  for (const log of sortedLogs) {
    let effectiveDelta = Number(log.delta || 0);
    let isExempted = Boolean(log.isExempted);

    if (log.revokedByAdmin) {
      isExempted = true;
      effectiveDelta = 0;
    } else {
      if (log.ruleCode === 'PREDATORY_CLAUSE' && effectiveDelta < 0) {
        const logTime = new Date(log.timestamp).getTime();
        const canExempt =
          !predatoryExemptionUsedAt ||
          logTime - new Date(predatoryExemptionUsedAt).getTime() > ninetyDaysMs;
        if (canExempt && !log.forceDeduct) {
          isExempted = true;
          effectiveDelta = 0;
          predatoryExemptionUsedAt = log.timestamp;
        }
      }

      if (log.ruleCode === 'COUNTERFEIT_EMPTY_BOX') {
        hasFatalCounterfeit = true;
      } else if (log.ruleCode === 'ADMIN_UNBAN_RESTORE') {
        hasFatalCounterfeit = false;
      }
    }

    if (effectiveDelta > 0) bonusSum += effectiveDelta;
    if (effectiveDelta < 0) penaltySum += Math.abs(effectiveDelta);

    auditEntries.push({
      ...log,
      title: log.revokedByAdmin ? `${log.title}（已由管理員解封撤銷）` : log.title,
      effectiveDelta,
      isExempted,
    });
  }

  // Dynamic 10% Product Scan contribution (from real Product Face ID scan scores >= 60; 0 if unconnected/null)
  const scannedProducts = (sellerProducts || []).filter(
    (p) => p.scanScore !== null && p.scanScore !== undefined && p.scanPassed
  );
  let productScanDelta = 0;
  if (scannedProducts.length > 0) {
    const avgScan =
      scannedProducts.reduce((acc, p) => acc + Number(p.scanScore || 0), 0) /
      scannedProducts.length;
    productScanDelta = avgScan >= 85 ? 10 : Math.max(6, Math.min(10, Math.round((avgScan / 100) * 10)));
    bonusSum += productScanDelta;
    auditEntries.push({
      id: `${seller.id}-scan-10pct`,
      ruleCode: 'PRODUCT_SCAN_10PCT',
      title: 'Product Face ID 產品掃描動態評分（佔 10%）',
      delta: productScanDelta,
      effectiveDelta: productScanDelta,
      evidence: `${scannedProducts.length} 件商品通過 OpenCV 多面鑑識（平均 ${Math.round(avgScan)} 分）`,
      isExempted: false,
      timestamp: new Date().toISOString(),
    });
  }

  // Dynamic 10% Opinion Score deduction (-1 to -10)
  const clampedOpinionDed = Math.min(10, Math.max(0, Number(opinionDeductionTotal || 0)));
  if (clampedOpinionDed > 0) {
    penaltySum += clampedOpinionDed;
    auditEntries.push({
      id: `${seller.id}-opinion-10pct`,
      ruleCode: 'OPINION_ENGINE_10PCT',
      title: '內外網輿情評分動態扣分（佔 10%）',
      delta: -clampedOpinionDed,
      effectiveDelta: -clampedOpinionDed,
      evidence: '站內五星評論 + PTT / Dcard / Threads 語意過濾與加權負評分析',
      isExempted: false,
      timestamp: new Date().toISOString(),
    });
  }

  const score = Math.max(0, Math.min(100, 60 + bonusSum - penaltySum));

  const joinedDays = Math.max(
    0,
    Math.floor((now - new Date(seller.joinedAt).getTime()) / (24 * 60 * 60 * 1000))
  );
  const sandboxGraduated =
    Number(seller.totalCleanOrders || 0) >= SANDBOX_REQUIREMENTS.cleanOrdersTarget &&
    Number(seller.totalRevenue || 0) >= SANDBOX_REQUIREMENTS.revenueTarget &&
    joinedDays >= SANDBOX_REQUIREMENTS.daysTarget;

  const hasActiveYellowAppeal = Boolean(seller.yellowAppealActive);

  let lightKey = 'BLUE';
  if (hasFatalCounterfeit || score <= 49) {
    lightKey = 'RED';
  } else if (hasActiveYellowAppeal || score <= 59 || (sandboxGraduated && score <= 79)) {
    lightKey = 'YELLOW';
  } else if (!sandboxGraduated) {
    lightKey = 'BLUE';
  } else if (score >= 95) {
    lightKey = 'GOLD';
  } else {
    lightKey = 'GREEN';
  }

  const LIGHT_META = {
    GOLD: {
      key: 'GOLD',
      icon: '🌟',
      label: '金盾 VIP',
      payoutRate: 0.9,
      payoutDesc: '90% 極速撥款・最高曝光・專屬通道',
      badgeClass: 'bg-amber-100 text-amber-800 border-amber-300',
      dotColor: 'bg-amber-400',
    },
    GREEN: {
      key: 'GREEN',
      icon: '🟢',
      label: '綠燈標準',
      payoutRate: 0.8,
      payoutDesc: '80% 極速撥款・正常曝光流量',
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
      dotColor: 'bg-emerald-500',
    },
    BLUE: {
      key: 'BLUE',
      icon: '🔵',
      label: '藍燈沙盒',
      payoutRate: 0,
      payoutDesc: 'T+15 鑑賞期滿撥款・平台無條件退貨保障',
      badgeClass: 'bg-sky-100 text-sky-800 border-sky-300',
      dotColor: 'bg-sky-500',
    },
    YELLOW: {
      key: 'YELLOW',
      icon: '🟡',
      label: '黃燈警告',
      payoutRate: 0,
      payoutDesc: '暫停極速撥款・72小時申訴倒數・近期退貨率偏高',
      badgeClass: 'bg-yellow-100 text-yellow-800 border-yellow-400',
      dotColor: 'bg-yellow-500',
    },
    RED: {
      key: 'RED',
      icon: '🔴',
      label: '紅燈限制',
      payoutRate: 0,
      payoutDesc: '全面凍結貨款・降權隱藏商品・人工封鎖審核',
      badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
      dotColor: 'bg-rose-600',
    },
  };

  return {
    score,
    light: LIGHT_META[lightKey],
    sandboxGraduated,
    joinedDays,
    productScanDelta,
    opinionDeduction: clampedOpinionDed,
    predatoryExemptionAvailable:
      !predatoryExemptionUsedAt ||
      now - new Date(predatoryExemptionUsedAt).getTime() > ninetyDaysMs,
    predatoryExemptionUsedAt,
    auditEntries: auditEntries.reverse(),
  };
}

/**
 * Compute buyer's 30-day return rate (buyer-fault returns only) to enforce
 * the >60% free-return-shipping revocation matrix.
 */
export function computeBuyerReturnStatus(buyerId, orders, returns, buyerUser = null) {
  const now = Date.now();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  const recentOrders = (orders || []).filter(
    (o) =>
      o.buyerId === buyerId &&
      now - new Date(o.createdAt).getTime() <= thirtyDaysMs
  );
  const buyerFaultReturns = (returns || []).filter(
    (r) =>
      r.buyerId === buyerId &&
      r.faultParty === 'buyer' &&
      !['rejected', 'closed_rejected', 'closed_withdrawn'].includes(r.status) &&
      now - new Date(r.createdAt).getTime() <= thirtyDaysMs
  );

  const totalOrders = recentOrders.length;
  const returnCount = buyerFaultReturns.length;
  const returnRatePct =
    totalOrders > 0 ? Math.round((returnCount / totalOrders) * 100) : 0;
  const rawRevoked = totalOrders >= 2 && returnRatePct > 60;
  const adminRestored = Boolean(buyerUser?.freeReturnOverrideAllowed);
  const freeReturnRevoked = adminRestored ? false : rawRevoked;

  return {
    totalOrders,
    returnCount,
    returnRatePct,
    freeReturnRevoked,
    rawRevoked,
    adminRestored,
  };
}
