/**
 * Phase 2 Dual-Track NLP & NER Brand-Voice Compliance Engine
 * 1. Internal Full-Store NLP Audit: scans seller terms, product descriptions, and CS/return chat logs for predatory clauses.
 * 2. External & Site NER + Brand Voice Report: extracts BRAND / COMPONENT / SERVICE / STORE entities & sentiment ratio.
 */

const INTERNAL_PREDATORY_RULES = [
  { re: /特價品不退|出清不退|預購不適用鑑賞期|特價商品恕不退換|售出概不退/i, label: '違法排除特價/預購品法定七天鑑賞期' },
  { re: /拆封概不退|拆封不退|一經拆封恕不退換/i, label: '禁止消費者合理拆封檢視' },
  { re: /買家自付運費|自付來回運費|負擔.*手續費|扣.*20%.*整新/i, label: '轉嫁法定退貨運費或高額整新費' },
  { re: /賣家保留最終解釋權|單方變更/i, label: '單方最終解釋權霸王條款' },
  { re: /私下匯款|Line轉帳|加Line私聊|繞過平台/i, label: '誘導站外私下交易規避履約託管' },
];

export function runInternalStoreNlpAudit(seller, products = [], returns = []) {
  if (!seller) {
    return { scannedItemsCount: 0, violationCount: 0, violations: [], passed: true, scannedAt: new Date().toISOString() };
  }

  const sellerProducts = (products || []).filter((p) => p.sellerId === seller.id);
  const sellerReturns = (returns || []).filter((r) => r.sellerId === seller.id);
  const violations = [];
  let scannedItemsCount = 1; // seller terms always scanned

  const checkText = (text, source, targetName) => {
    const t = String(text || '').trim();
    if (!t) return;
    for (const rule of INTERNAL_PREDATORY_RULES) {
      if (rule.re.test(t)) {
        violations.push({
          source,
          targetName,
          excerpt: t.slice(0, 80),
          ruleLabel: rule.label,
        });
      }
    }
  };

  checkText(seller.terms?.freeSupplement, '賣場補充條款區', seller.name);

  for (const p of sellerProducts) {
    scannedItemsCount += 1;
    checkText(`${p.name || ''} ${p.description || ''}`, '商品圖文描述', p.name || p.id);
  }

  for (const r of sellerReturns) {
    for (const msg of r.buyerSellerMessages || []) {
      if (msg.senderRole === 'seller') {
        scannedItemsCount += 1;
        checkText(msg.text, '客服／退貨對話紀錄', `${r.id} (${r.productName})`);
      }
    }
  }

  return {
    scannedItemsCount,
    violationCount: violations.length,
    violations,
    passed: violations.length === 0,
    scannedAt: new Date().toISOString(),
  };
}

const NER_DICTIONARY = [
  { name: 'Apple / iPhone', type: 'BRAND', patterns: ['iphone', 'apple', '蘋果', 'm3', 'macbook'] },
  { name: 'AeroShield', type: 'BRAND', patterns: ['aeroshield', '機能外套', '鈦金屬'] },
  { name: 'SGS / BSMI', type: 'BRAND', patterns: ['sgs', 'bsmi', '認證', '標檢局'] },
  { name: 'OPPO / 副廠', type: 'BRAND', patterns: ['oppo', '副廠', '山寨', '仿冒'] },
  { name: '電池 / 供電', type: 'COMPONENT', patterns: ['電池', '斷電', '充電', '續航'] },
  { name: '螢幕 / 外觀', type: 'COMPONENT', patterns: ['螢幕', '刮痕', '色差', '外觀', '釉色', '拉鍊'] },
  { name: '鏡頭 / 規格', type: 'COMPONENT', patterns: ['鏡頭', '雙鏡頭', '防偽', '基準圖', '256g'] },
  { name: '音質 / 藍牙', type: 'COMPONENT', patterns: ['耳機', '藍牙', '音質'] },
  { name: '出貨 / 包裝', type: 'SERVICE', patterns: ['出貨', '包裝', '防撞', '到貨'] },
  { name: '客服 / 售後', type: 'SERVICE', patterns: ['客服', '售後', '回應', '推諉', '已讀不回'] },
  { name: '退貨 / 保固', type: 'SERVICE', patterns: ['退貨', '退款', '保固', '鑑賞期', '換尺碼'] },
];

export function extractNerAndBrandReport(opinions = [], entityName = '') {
  const validRecords = (opinions || []).filter((o) => o.accepted && !o.ghostbanned);
  const entityStats = new Map();

  let posCount = 0;
  let negCount = 0;

  for (const item of validRecords) {
    const isNeg = String(item.polarity || '').startsWith('negative');
    if (isNeg) negCount += 1;
    else posCount += 1;

    const lower = String(item.rawText || '').toLowerCase();
    for (const def of NER_DICTIONARY) {
      if (def.patterns.some((pat) => lower.includes(pat))) {
        const cur = entityStats.get(def.name) || {
          name: def.name,
          type: def.type,
          count: 0,
          pos: 0,
          neg: 0,
        };
        cur.count += 1;
        if (isNeg) cur.neg += 1;
        else cur.pos += 1;
        entityStats.set(def.name, cur);
      }
    }

    if (entityName && entityName.length >= 2) {
      const storeToken = entityName.split(' ')[0].slice(0, 6);
      if (storeToken && lower.includes(storeToken.toLowerCase())) {
        const cur = entityStats.get(storeToken) || {
          name: storeToken,
          type: 'STORE',
          count: 0,
          pos: 0,
          neg: 0,
        };
        cur.count += 1;
        if (isNeg) cur.neg += 1;
        else cur.pos += 1;
        entityStats.set(storeToken, cur);
      }
    }
  }

  const total = validRecords.length;
  const positiveRatioPct = total > 0 ? Math.round((posCount / total) * 100) : 100;
  const negativeRatioPct = total > 0 ? Math.round((negCount / total) * 100) : 0;

  const entities = Array.from(entityStats.values())
    .map((e) => ({
      name: e.name,
      type: e.type,
      count: e.count,
      sentiment: e.neg > e.pos ? '負向偏多' : e.pos > e.neg ? '正向肯定' : '正負各半',
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  let sentimentGrade = 'A 級・品牌聲譽優良';
  if (total === 0) sentimentGrade = '尚無足夠實體聲量樣本';
  else if (negativeRatioPct >= 60) sentimentGrade = 'D 級・高風險負面聲量警示';
  else if (negativeRatioPct >= 30) sentimentGrade = 'C 級・品管或售後爭議待改善';
  else if (negativeRatioPct >= 15) sentimentGrade = 'B 級・整體良好偶發輕微反應';

  const topEntitiesText =
    entities.length > 0
      ? entities.slice(0, 4).map((e) => `${e.name}(${e.type}×${e.count})`).join('、')
      : '尚無高頻實體';

  return {
    totalMentions: (opinions || []).length,
    acceptedMentions: total,
    positiveRatioPct,
    negativeRatioPct,
    sentimentGrade,
    entities,
    summaryText: `NER 識別焦點：${topEntitiesText}｜正向聲量比 ${positiveRatioPct}% vs 負向 ${negativeRatioPct}%`,
  };
}
