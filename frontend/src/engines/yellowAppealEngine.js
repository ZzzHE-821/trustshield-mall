/**
 * Phase 4 Step 2: 72-Hour Yellow Light Appeal Countdown & Baseline Evidence Comparator
 */

export function getYellowCountdown(deadlineIso) {
  if (!deadlineIso) {
    return { expired: false, hoursLeft: 72, minutesLeft: 0, label: '剩餘約 72 小時' };
  }
  const diffMs = new Date(deadlineIso).getTime() - Date.now();
  if (Number.isNaN(diffMs) || diffMs <= 0) {
    return { expired: true, hoursLeft: 0, minutesLeft: 0, label: '已超過 72 小時期限' };
  }
  const totalMin = Math.floor(diffMs / 60000);
  const hoursLeft = Math.floor(totalMin / 60);
  const minutesLeft = totalMin % 60;
  return {
    expired: false,
    hoursLeft,
    minutesLeft,
    label: `倒數 ${hoursLeft} 小時 ${minutesLeft} 分`,
  };
}

/**
 * Automatically cross-check seller's appeal statement/evidence and buyer's unboxing/unopened proof
 * against Phase 2 baseline scan archive to recommend approval or rejection.
 */
export function evaluateYellowAppealEvidence({
  seller,
  sellerProducts = [],
  relatedReturns = [],
}) {
  const appeal = seller?.yellowAppealSubmission || null;
  const scannedProducts = (sellerProducts || []).filter(
    (p) => p.scanPassed && p.scanScore !== null && p.scanScore !== undefined
  );
  const avgBaselineScore =
    scannedProducts.length > 0
      ? Math.round(
          scannedProducts.reduce((acc, p) => acc + Number(p.scanScore || 0), 0) /
            scannedProducts.length
        )
      : 0;
  const latestTxId = scannedProducts[0]?.scanTxId || 'NONE';

  const buyerProofCount = (relatedReturns || []).filter((r) =>
    (r.buyerSellerMessages || []).some((m) => m.senderRole === 'buyer' && m.media?.url)
  ).length;

  const sellerAppealNote = appeal?.note || seller?.yellowAppealNotes || '';
  const sellerHasBaselineRef = Boolean(appeal?.evidenceMedia || latestTxId !== 'NONE');

  // If seller submitted substantial explanation + baseline >= 75 and no unresolved severe buyer unboxing failure
  const hasSevereUnboxFail = (relatedReturns || []).some((r) =>
    String(r.reason || '').includes('開箱驗貨異常')
  );

  const recommendedOutcome =
    !hasSevereUnboxFail && sellerAppealNote.trim().length >= 8 && avgBaselineScore >= 75
      ? 'approve'
      : 'reject';

  const analysisSummary = [
    `第二階段基準防偽檔：${scannedProducts.length} 件建檔（平均 ${avgBaselineScore} 分 / TX: ${latestTxId}）`,
    `買家舉證附件（未拆封照/開箱片）：${buyerProofCount} 筆`,
    `賣家申訴佐證：${sellerAppealNote ? '已提交說明' : '尚未提交'}${appeal?.evidenceMedia ? '＋附圖/片' : ''}`,
    hasSevereUnboxFail ? '偵測到買家開箱基準比對異常（建議判定申訴失敗）' : '基準比對與佐證可提供裁決參考',
  ].join(' ｜ ');

  return {
    baselineScore: avgBaselineScore,
    baselineTxId: latestTxId,
    buyerEvidenceCount: buyerProofCount,
    sellerEvidencePresent: Boolean(sellerAppealNote || appeal?.evidenceMedia),
    sellerHasBaselineRef,
    recommendedOutcome,
    analysisSummary,
  };
}
