/**
 * Rolling Reserve Fast-Payout & T+15 Escrow Settlement Engine
 * Implements SOP Phase 4 Step 1:
 *  - Delivered >= 24h & no active return/dispute -> GOLD (90%) / GREEN (80%) fast payout up to 90-day 3x daily cap
 *  - Blocked if seller.fastPayoutRevoked (Yellow Light appeal failed)
 *  - Excess / zero remaining cap or BLUE/YELLOW sellers stay in T+15 escrow
 *  - Completed (buyer confirmed) or >= 15 days -> full settlement
 *  - Active return / failed buyer unboxing / RED seller -> frozen_dispute
 */
export function evaluateSettlementBatch(
  orders = [],
  sellers = [],
  sellerCreditMap = {},
  returns = [],
  simulateAdvanceHours = 0
) {
  const nowMs = Date.now() + Number(simulateAdvanceHours || 0) * 3600 * 1000;
  const sellersById = Object.fromEntries(sellers.map((s) => [s.id, s]));

  const closedStatuses = ['closed_approved', 'closed_buyer_fault', 'closed_rejected', 'closed_withdrawn'];
  const openReturnOrderIds = new Set(
    returns
      .filter((r) => !closedStatuses.includes(r.status))
      .map((r) => r.orderId)
  );
  const refundedOrderIds = new Set(
    returns
      .filter((r) => r.status === 'closed_approved' || r.status === 'closed_buyer_fault')
      .map((r) => r.orderId)
  );

  const fastUsedBySeller = {};
  for (const s of sellers) {
    fastUsedBySeller[s.id] = Number(s.fastPayoutUsedToday || 0);
  }
  const walletNotifications = [];

  const updatedOrders = orders.map((order) => {
    const sid = order.sellerId;
    const totalAmount = Number(order.totalAmount || 0);
    const seller = sellersById[sid] || {};
    const credit = sellerCreditMap[sid];
    const lightKey = credit?.light?.key || 'BLUE';
    const revoked = Boolean(seller.fastPayoutRevoked);

    if (
      order.payoutStatus === 'refunded_to_buyer' ||
      order.shippingStatus === 'cancelled' ||
      order.shippingStatus === 'returned_refunded' ||
      refundedOrderIds.has(order.id)
    ) {
      return {
        ...order,
        payoutStatus: 'refunded_to_buyer',
        settledAmount: 0,
        heldEscrowAmount: 0,
        settlementNote: order.settlementNote || '訂單已取消或退貨退款結案（款項退回買家）',
      };
    }

    const hasOpenReturn = openReturnOrderIds.has(order.id);
    const unbox = order.buyerUnboxingResult;
    const unboxFailed =
      unbox &&
      unbox.scanScore !== null &&
      unbox.scanScore !== undefined &&
      (!unbox.scanPassed || Number(unbox.scanScore) < 60);

    if (hasOpenReturn || unboxFailed || lightKey === 'RED') {
      return {
        ...order,
        payoutStatus: 'frozen_dispute',
        settledAmount: 0,
        heldEscrowAmount: Math.round(totalAmount),
        settlementNote: unboxFailed
          ? '買家開箱驗貨異常・自動凍結圈存'
          : lightKey === 'RED'
          ? '賣家紅燈全面凍結'
          : '退貨爭議處理中・暫停撥款',
      };
    }

    if (order.shippingStatus === 'pending_shipment') {
      return {
        ...order,
        payoutStatus: 'pending_delivery',
        settledAmount: 0,
        heldEscrowAmount: Math.round(totalAmount),
        settlementNote: '待賣家出貨',
      };
    }

    const refIso = order.deliveredAt || order.shippedAt || order.createdAt;
    const refMs = new Date(refIso).getTime() || nowMs;
    const elapsedHours = Math.max(0, (nowMs - refMs) / (3600 * 1000));

    if (order.shippingStatus === 'completed' || elapsedHours >= 15 * 24) {
      return {
        ...order,
        payoutStatus: 'settled_full',
        settledAmount: Math.round(totalAmount),
        heldEscrowAmount: 0,
        settlementNote:
          order.shippingStatus === 'completed'
            ? '買家確認收貨・全額結算入帳'
            : 'T+15 鑑賞期滿・自動全額解鎖入帳',
      };
    }

    if (elapsedHours >= 24 && (lightKey === 'GOLD' || lightKey === 'GREEN') && !revoked) {
      const rate = lightKey === 'GOLD' ? 0.9 : 0.8;
      const dailyAvg = Number(seller.dailyAvgRevenue90d || 0);
      const dailyCap = dailyAvg > 0 ? dailyAvg * 3 : 50000;
      const remainingCap = Math.max(0, dailyCap - (fastUsedBySeller[sid] || 0));
      const desiredFast = Math.round(totalAmount * rate);
      const actualFast = Math.min(desiredFast, remainingCap);

      if (actualFast <= 0) {
        return {
          ...order,
          payoutStatus: 'held_escrow',
          settledAmount: 0,
          heldEscrowAmount: Math.round(totalAmount),
          settlementNote: '已達日極速撥款上限（90天日均3倍），超額部分強制轉回 T+15 結算',
        };
      }

      fastUsedBySeller[sid] = (fastUsedBySeller[sid] || 0) + actualFast;
      const held = Math.max(0, Math.round(totalAmount - actualFast));
      const nextStatus = lightKey === 'GOLD' ? 'fast_paid_90' : 'fast_paid_80';

      if (!['fast_paid_90', 'fast_paid_80', 'settled_full'].includes(order.payoutStatus)) {
        const tierMsg =
          lightKey === 'GOLD'
            ? '金盾特權生效，90% 貨款已極速入帳'
            : '綠燈特權生效，貨款已極速入帳';
        walletNotifications.push({
          sellerId: sid,
          orderId: order.id,
          title: tierMsg,
          message: `訂單 ${order.id} 已達送達 24 小時無退貨條件，極速解鎖入帳 NT$ ${actualFast.toLocaleString()}（餘額 NT$ ${held.toLocaleString()} 續留 T+15 結算）。`,
        });
      }

      return {
        ...order,
        payoutStatus: nextStatus,
        settledAmount: actualFast,
        heldEscrowAmount: held,
        settlementNote:
          actualFast < desiredFast
            ? `已達日極速撥款上限（90天日均3倍），已撥 NT$ ${actualFast.toLocaleString()}，餘額轉 T+15`
            : `送達滿24h極速撥款 ${rate * 100}% 已入帳（餘額 T+15 結算）`,
      };
    }

    return {
      ...order,
      payoutStatus: 'held_escrow',
      settledAmount: 0,
      heldEscrowAmount: Math.round(totalAmount),
      settlementNote: revoked
        ? '申訴失敗已撤銷極速撥款特權・強制 T+15 結算'
        : lightKey === 'BLUE' || lightKey === 'YELLOW'
        ? '沙盒/觀察期強制 T+15 鑑賞期圈存中'
        : '尚未滿送達 24 小時（24h 後無退貨將觸發極速撥款）',
    };
  });

  return {
    evaluatedAt: new Date(nowMs).toISOString(),
    orders: updatedOrders,
    fastUsedBySeller,
    walletNotifications,
  };
}
