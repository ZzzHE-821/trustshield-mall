import React, { useMemo, useState } from 'react';
import { Cpu, ExternalLink, ShieldAlert, CheckCircle2, Ban, FileText, Search, X, Sparkles } from 'lucide-react';
import { extractNerAndBrandReport } from '../engines/nlpComplianceEngine.js';
import { isCleanExternalOpinion } from '../engines/opinionEngine.js';
import WordCloudSvg from './WordCloudSvg.jsx';

function PieChartSvg({ counts }) {
  const slices = [
    { key: 'positive_strong', label: '高度好評', value: counts.positive_strong, color: '#10b981' },
    { key: 'positive_mild', label: '普通好評', value: counts.positive_mild, color: '#38bdf8' },
    { key: 'negative_mild', label: '輕度負評', value: counts.negative_mild, color: '#f59e0b' },
    { key: 'negative_severe', label: '重度負評', value: counts.negative_severe, color: '#f43f5e' },
  ];
  const total = slices.reduce((acc, s) => acc + s.value, 0);

  if (total === 0) {
    return (
      <div className="h-52 flex items-center justify-center text-xs text-slate-400">
        暫無有效輿論樣本
      </div>
    );
  }

  let accDeg = 0;
  const segments = slices
    .filter((s) => s.value > 0)
    .map((s) => {
      const pct = (s.value / total) * 100;
      const start = accDeg;
      accDeg += pct;
      return `${s.color} ${start.toFixed(1)}% ${accDeg.toFixed(1)}%`;
    });

  return (
    <div className="flex flex-col sm:flex-row items-center justify-center gap-5 py-3">
      <div
        className="w-40 h-40 rounded-full shadow-inner border-4 border-white shrink-0"
        style={{ background: `conic-gradient(${segments.join(', ')})` }}
      />
      <div className="space-y-2 text-xs w-full max-w-[200px]">
        {slices.map((s) => (
          <div key={s.key} className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: s.color }} />
              <span className="text-slate-700 font-medium">{s.label}</span>
            </div>
            <span className="font-mono font-bold text-slate-800">
              {s.value} ({Math.round((s.value / total) * 100)}%)
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function OpinionReportPanel({
  report,
  entityName = '',
  showFormulaButton = true,
  crawling = false,
  onTriggerCrawl = null,
}) {
  const [showFormula, setShowFormula] = useState(false);
  const [snapshotItem, setSnapshotItem] = useState(null);

  const visibleRawRecords = useMemo(
    () => (report?.rawRecords || []).filter((o) => o.platform === '站內評論' || isCleanExternalOpinion(o)),
    [report?.rawRecords]
  );

  const nerReport = useMemo(
    () => extractNerAndBrandReport(visibleRawRecords, entityName),
    [visibleRawRecords, entityName]
  );

  if (!report) return null;

  const siteCount = visibleRawRecords.filter((o) => o.platform === '站內評論').length;
  const externalCount = visibleRawRecords.filter((o) => o.platform !== '站內評論').length;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            三段式輿情分析報告（佔總評分結構 10%・站內買家評論 權重 ×1.0 ＋ 後台實抓 PTT/論壇 權重 ×0.2）
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            站內評論 {siteCount} 則（權重 ×1.0 主評分）・後台實抓站外文章 {externalCount} 則（權重 ×0.2・上限扣 2 分）・有效採納 {report.acceptedTotal} 則・本項目輿情扣分：
            <span className="font-bold text-rose-600 ml-1">-{report.deduction} / 10 分</span>
            {externalCount === 0 && (
              <span className="ml-2 text-sky-700 font-medium">
                （站外文章一律靠後台即時爬蟲驗證抓取，請點上方「立即爬取網路評論」）
              </span>
            )}
            {report.newProductShieldActive && (
              <span className="ml-2 px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 font-semibold">
                🛡️ 新品保護（有效輿論未滿 3 則不扣分）
              </span>
            )}
          </p>
        </div>

        {showFormulaButton && (
          <button
            type="button"
            onClick={() => setShowFormula((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
          >
            <Cpu className="w-3.5 h-3.5 text-amber-400" />
            {showFormula ? '收合扣分公式與水軍過濾明細' : '查看詳細扣分計算方式與水軍過濾'}
          </button>
        )}
      </div>

      {/* Expandable deduction formula & shill/emotion filter details */}
      {showFormula && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-slate-800">
              🧮 輿情動態扣分精算拆解（文字語意優先於買家星號）
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 font-bold">
              🛡️ 已為賣家擋下 {report.savedPoints} 分水軍/髒話/物流誤扣
            </span>
          </div>

          <div className="bg-white p-2.5 rounded-lg border border-indigo-200 text-slate-700 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>來源權重分級：</strong>
              站內已購買評論（{report.formulaBreakdown.siteAccepted ?? siteCount} 則・權重{' '}
              <span className="font-mono font-bold text-emerald-700">×1.0</span> → 扣{' '}
              <span className="font-mono font-bold">{report.formulaBreakdown.siteDeduction ?? 0}</span> 分）
            </span>
            <span>
              外部 PTT／論壇（{report.formulaBreakdown.externalAccepted ?? externalCount} 則・權重{' '}
              <span className="font-mono font-bold text-sky-700">×0.2</span>・上限扣{' '}
              <span className="font-mono font-bold">2</span> 分 → 實扣{' '}
              <span className="font-mono font-bold">{report.formulaBreakdown.externalDeduction ?? 0}</span> 分）
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="bg-white p-3 rounded-lg border border-slate-200">
              <div className="text-slate-500">輕度有效負評 (基礎權重 ×0.6 ×來源)</div>
              <div className="font-mono font-bold text-amber-600 text-sm mt-0.5">
                {report.formulaBreakdown.mildCount} 則 → 加權 {report.formulaBreakdown.mildContrib}
              </div>
            </div>
            <div className="bg-white p-3 rounded-lg border border-slate-200">
              <div className="text-slate-500">重度有效負評 (基礎權重 ×1.4 ×來源)</div>
              <div className="font-mono font-bold text-rose-600 text-sm mt-0.5">
                {report.formulaBreakdown.severeCount} 則 → 加權 {report.formulaBreakdown.severeContrib}
              </div>
            </div>
            <div className="bg-white p-3 rounded-lg border border-slate-200">
              <div className="text-slate-500">加權公式（外部降權 ×0.2・上限 2 分）</div>
              <div className="font-mono font-bold text-slate-900 text-sm mt-0.5">
                {report.formulaBreakdown.weightedNegRatePct}% → 實扣 {report.deduction} 分 (上限 10)
              </div>
            </div>
          </div>

          {report.rejectedRecords.length > 0 && (
            <div>
              <div className="font-semibold text-slate-700 mb-1.5">
                🚫 水軍 / 髒話 / 亂碼 / 物流非賣家責任隔離清單（0 扣分）：
              </div>
              <div className="space-y-1.5">
                {report.rejectedRecords.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 bg-white px-3 py-2 rounded-lg border border-rose-100"
                  >
                    <span className="text-slate-700">
                      <span className="font-semibold">[{r.platform}・{r.author}]</span> 「{r.rawText}」
                    </span>
                    <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-medium">
                      已隔離（0 扣分）：{r.rejectReason}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* LLM / NER Named Entity Recognition & Brand Voice Report */}
      <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-3.5 text-xs space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-indigo-950 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-indigo-600" />
            LLM ＋ 命名實體辨識（NER）與品牌聲量報告
          </span>
          <span className="px-2.5 py-0.5 rounded-full bg-white border border-indigo-200 font-bold text-indigo-900">
            {nerReport.sentimentGrade}（正向 {nerReport.positiveRatioPct}% / 負向 {nerReport.negativeRatioPct}%）
          </span>
        </div>
        <div className="text-slate-700">{nerReport.summaryText}</div>
        {nerReport.entities.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {nerReport.entities.map((ent, idx) => (
              <span
                key={idx}
                className="px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-[11px] font-medium text-slate-800"
              >
                <strong className="text-indigo-700">[{ent.type}]</strong> {ent.name} ×{ent.count}（{ent.sentiment}）
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 1. Word Cloud & 2. Pie Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div>
          <h4 className="text-xs font-bold text-slate-700 mb-2">
            1️⃣ 輿情重點文字雲（阿基米德緊湊排列・僅納入有效採納樣本）
          </h4>
          <WordCloudSvg words={report.wordCloud} />
        </div>
        <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 flex flex-col justify-between">
          <h4 className="text-xs font-bold text-slate-700 mb-1">
            2️⃣ 有效輿論好壞評程度圓餅圖
          </h4>
          <PieChartSvg counts={report.counts} />
        </div>
      </div>

      {/* 3. Full Raw Data Table */}
      <div>
        <h4 className="text-xs font-bold text-slate-700 mb-2">
          3️⃣ 全量原始輿論數據明細表（每一筆來源連結、原文、單則分析分數與採納/過濾原因）
        </h4>
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100 text-slate-700">
              <tr>
                <th className="px-3 py-2">來源平台</th>
                <th className="px-3 py-2">原文內容</th>
                <th className="px-3 py-2 text-center">單則分析分數</th>
                <th className="px-3 py-2">採納狀態與過濾原因</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRawRecords.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-800">
                    <div>{item.platform}</div>
                    {item.platform !== '站內評論' && item.url && item.url.startsWith('http') ? (
                      <div className="flex flex-col items-start gap-1 mt-0.5">
                        <button
                          type="button"
                          onClick={() => setSnapshotItem(item)}
                          className="inline-flex items-center gap-0.5 text-[11px] text-indigo-600 hover:underline font-semibold"
                        >
                          <FileText className="w-3 h-3" /> 原文快照
                        </button>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 text-[11px] text-sky-600 hover:underline"
                        >
                          已驗證真實原文 <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    ) : (
                      <div className="flex flex-col items-start gap-0.5 mt-0.5">
                        <span className="text-[11px] text-slate-400">站內：{item.author}</span>
                        <button
                          type="button"
                          onClick={() => setSnapshotItem(item)}
                          className="inline-flex items-center gap-0.5 text-[11px] text-indigo-600 hover:underline"
                        >
                          <FileText className="w-3 h-3" /> 檢視詳情
                        </button>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-slate-700 max-w-md">
                    {item.rating ? (
                      <span className="mr-1.5 text-amber-500 font-bold">★{item.rating}</span>
                    ) : null}
                    {item.pushTag && (
                      <span
                        className={`mr-1.5 inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          item.pushTag === '推'
                            ? 'bg-emerald-100 text-emerald-700'
                            : item.pushTag === '噓'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {item.pushTag}
                      </span>
                    )}
                    {item.floor && item.platform !== '站內評論' && (
                      <span className="mr-1.5 inline-block px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold">
                        {item.floor}
                      </span>
                    )}
                    {item.sourceTitle && item.platform !== '站內評論' && (
                      <span className="mr-1.5 text-[11px] text-slate-400">
                        [{item.sourceTitle.slice(0, 26)}{item.sourceTitle.length > 26 ? '…' : ''}]
                      </span>
                    )}
                    {Array.isArray(item.evaluatedAspects) &&
                      item.evaluatedAspects.slice(0, 3).map((asp) => (
                        <span
                          key={asp}
                          className="mr-1 inline-block px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200 text-[10px] font-semibold"
                        >
                          {asp}
                        </span>
                      ))}
                    <span className="whitespace-pre-wrap break-words">
                      {(() => {
                        const txt = item.reviewSummary || item.rawText || '';
                        if (item.platform !== '站內評論' && txt.length > 160) {
                          return `${txt.slice(0, 159)}…`;
                        }
                        return txt;
                      })()}
                    </span>
                    {item.mismatchWarning && (
                      <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                        ⚠️ 星文不符・依文字轉負評
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-center font-mono font-bold">
                    <span
                      className={
                        !item.accepted
                          ? 'text-slate-400'
                          : item.score >= 0
                          ? 'text-emerald-600'
                          : 'text-rose-600'
                      }
                    >
                      {item.accepted ? (item.score > 0 ? `+${item.score}` : item.score) : '0 (排除)'}
                    </span>
                    {item.accepted && (
                      <div
                        className={`text-[10px] font-sans font-medium mt-0.5 ${
                          item.platform === '站內評論' ? 'text-emerald-700' : 'text-slate-400'
                        }`}
                      >
                        {item.platform === '站內評論' ? '權重 ×1.0' : '權重 ×0.2'}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {item.accepted ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        已採納計分
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-semibold">
                        <Ban className="w-3.5 h-3.5" />
                        不採納：{item.rejectReason}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {visibleRawRecords.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                    暫無輿論蒐集紀錄
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 4. 站外原始貼文與留言一比一完整複製區 */}
      {(() => {
        const externalRecords = visibleRawRecords.filter((o) => isCleanExternalOpinion(o));
        const threadMap = new Map();
        externalRecords.forEach((rec) => {
          const key = rec.url || rec.id;
          if (!threadMap.has(key)) {
            threadMap.set(key, {
              url: rec.url,
              platform: rec.platform,
              board: rec.board || rec.platform,
              sourceTitle: rec.sourceTitle || '',
              mainPost: null,
              comments: [],
              fallbackExcerpt: rec.articleExcerpt || '',
            });
          }
          const grp = threadMap.get(key);
          if (!grp.sourceTitle && rec.sourceTitle) grp.sourceTitle = rec.sourceTitle;
          if (!grp.fallbackExcerpt && rec.articleExcerpt) grp.fallbackExcerpt = rec.articleExcerpt;
          if (rec.commentType === 'article_body' || rec.floor === '主文' || rec.floor === '1F' || rec.floor === '報導內文') {
            if (!grp.mainPost) grp.mainPost = rec;
            else grp.comments.push(rec);
          } else {
            grp.comments.push(rec);
          }
        });
        const threads = Array.from(threadMap.values());

        return (
          <div className="bg-white rounded-xl border border-indigo-200 p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h4 className="text-sm font-bold text-slate-800">
                  4️⃣ 🌐 站外真實商品評價摘要與原文連結（AI 過濾閒聊／問購機・僅留商品本體實測評價）
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  爬蟲自動識別真正評價「商品品質／續航／拍照／散熱／瑕疵」的貼文與實測推文並摘要呈現，徹底排除問購機、比價及離題推文，每筆皆附可點擊查驗之原始貼文連結。
                </p>
              </div>
              <span className="text-xs px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 font-semibold">
                {threads.length} 篇真實評測・{externalRecords.length} 則精選評價
              </span>
            </div>

            {threads.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500 space-y-2.5">
                {crawling ? (
                  <p className="font-semibold text-sky-700 m-0">
                    ⏳ 後台爬蟲正在連線 PTT / Dcard / Threads / Mobile01 / 台灣新聞並進行「商品實測相關性」過濾與摘要中，請稍候...
                  </p>
                ) : (
                  <>
                    <p className="m-0">
                      目前尚無通過「商品實測相關性」驗證之站外評價。系統僅顯示真正評測商品本體的貼文摘要與原始連結。
                    </p>
                    {onTriggerCrawl && (
                      <button
                        type="button"
                        onClick={() => onTriggerCrawl()}
                        className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs inline-flex items-center gap-1.5"
                      >
                        <Search className="w-3.5 h-3.5" />
                        立即執行即時爬蟲抓取真實評價
                      </button>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {threads.map((th, idx) => {
                  const threadAspects = Array.from(
                    new Set([
                      ...(th.mainPost?.evaluatedAspects || []),
                      ...th.comments.flatMap((c) => c.evaluatedAspects || []),
                    ])
                  );
                  return (
                    <div key={th.url || idx} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-white text-[11px] font-bold">
                            {th.platform}
                          </span>
                          {th.board && th.board !== th.platform && (
                            <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[11px] font-semibold">
                              {th.board}
                            </span>
                          )}
                          <span className="text-sm font-bold text-slate-800">
                            {th.sourceTitle || '站外實測原文'}
                          </span>
                        </div>
                        {th.url && (
                          <a
                            href={th.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold border border-blue-200 break-all"
                          >
                            前往原文貼文 <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>

                      {threadAspects.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-slate-500 font-semibold">實測評估面向：</span>
                          {threadAspects.map((asp) => (
                            <span
                              key={asp}
                              className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200 text-[11px] font-semibold"
                            >
                              {asp}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* 主文重點評價摘要 ＋ 可展開原文片段 */}
                      {(th.mainPost?.reviewSummary || th.mainPost?.rawText || th.fallbackExcerpt) && (
                        <div className="rounded-md bg-white border border-slate-200 p-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                            <div className="flex items-center gap-2">
                              <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 font-bold">
                                主文重點摘要
                              </span>
                              <span className="font-semibold text-slate-700">
                                作者：{th.mainPost?.author || '原文作者'}
                              </span>
                              {th.mainPost?.postedAt && <span>{th.mainPost.postedAt}</span>}
                            </div>
                            {th.mainPost && (
                              <span
                                className={`px-2 py-0.5 rounded-full font-semibold ${
                                  th.mainPost.accepted
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-rose-50 text-rose-600'
                                }`}
                              >
                                {th.mainPost.accepted
                                  ? `已採納 (${th.mainPost.score > 0 ? `+${th.mainPost.score}` : th.mainPost.score})`
                                  : `未採納：${th.mainPost.rejectReason}`}
                              </span>
                            )}
                          </div>
                          <p className="text-xs leading-relaxed text-slate-800 font-medium m-0">
                            {th.mainPost?.reviewSummary || th.mainPost?.rawText || th.fallbackExcerpt}
                          </p>
                          {(th.mainPost?.articleExcerpt || th.fallbackExcerpt) && (
                            <details className="text-[11px] text-slate-500">
                              <summary className="cursor-pointer hover:text-slate-800 font-semibold select-none">
                                展開原文實抓片段（備查）
                              </summary>
                              <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-[11px] leading-relaxed text-slate-600 bg-slate-50 border border-slate-200 rounded p-2.5 m-0">
                                {th.mainPost?.articleExcerpt || th.fallbackExcerpt}
                              </pre>
                            </details>
                          )}
                        </div>
                      )}

                      {/* 精選商品實測推文 */}
                      {th.comments.length > 0 && (
                        <div className="space-y-1.5 pl-2 border-l-2 border-indigo-200">
                          <div className="text-[11px] font-bold text-slate-500">
                            精選商品實測推文（已過濾離題／閒聊・共 {th.comments.length} 則）
                          </div>
                          {th.comments.map((cm) => (
                            <div
                              key={cm.id}
                              className="rounded bg-white border border-slate-200/80 px-3 py-2 text-xs flex flex-col gap-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {cm.pushTag && (
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                        cm.pushTag === '推'
                                          ? 'bg-emerald-100 text-emerald-700'
                                          : cm.pushTag === '噓'
                                            ? 'bg-rose-100 text-rose-700'
                                            : 'bg-slate-100 text-slate-600'
                                      }`}
                                    >
                                      {cm.pushTag}
                                    </span>
                                  )}
                                  {cm.floor && (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-mono">
                                      {cm.floor}
                                    </span>
                                  )}
                                  <span className="font-semibold text-slate-800">{cm.author}</span>
                                  {cm.postedAt && (
                                    <span className="text-[11px] text-slate-400">{cm.postedAt}</span>
                                  )}
                                  {Array.isArray(cm.evaluatedAspects) &&
                                    cm.evaluatedAspects.map((asp) => (
                                      <span
                                        key={asp}
                                        className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 text-[10px] font-medium"
                                      >
                                        {asp}
                                      </span>
                                    ))}
                                </div>
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                    cm.accepted
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-rose-50 text-rose-600'
                                  }`}
                                >
                                  {cm.accepted
                                    ? `採納 (${cm.score > 0 ? `+${cm.score}` : cm.score})`
                                    : `排除：${cm.rejectReason}`}
                                </span>
                              </div>
                              <p className="whitespace-pre-wrap break-words text-slate-700 leading-relaxed m-0">
                                {cm.reviewSummary || cm.rawText}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* Opinion Snapshot & Link Modal */}
      {snapshotItem && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-white text-xs font-bold">
                  {snapshotItem.platform}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    snapshotItem.platform !== '站內評論'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-sky-100 text-sky-800'
                  }`}
                >
                  {snapshotItem.platform !== '站內評論'
                    ? '後台爬蟲實抓・已驗證真實文章'
                    : '站內買家真實評論'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSnapshotItem(null)}
                className="p-1 rounded-lg hover:bg-slate-200 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span>
                  作者／帳號：<strong className="text-slate-900">{snapshotItem.author}</strong>
                </span>
                {snapshotItem.rating ? (
                  <span className="text-amber-500 font-bold text-sm">{'★'.repeat(snapshotItem.rating)} ({snapshotItem.rating} 星)</span>
                ) : null}
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-800 leading-relaxed space-y-2">
                <div>{snapshotItem.rawText}</div>
                {snapshotItem.articleExcerpt && (
                  <div className="pt-2 border-t border-slate-200 text-xs text-slate-600">
                    <span className="font-bold text-slate-700">已驗證原文正文摘要：</span>
                    {snapshotItem.articleExcerpt}
                  </div>
                )}
              </div>

              <div className="p-3 rounded-xl border border-slate-200 space-y-2 bg-white">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700">語意風控分析判定</span>
                  {snapshotItem.accepted ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      已採納計分（{snapshotItem.score > 0 ? `+${snapshotItem.score}` : snapshotItem.score}）
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-semibold">
                      <Ban className="w-3.5 h-3.5" />
                      不採納（0 分）
                    </span>
                  )}
                </div>
                {snapshotItem.rejectReason && (
                  <div className="text-rose-700 font-medium">隔離原因：{snapshotItem.rejectReason}</div>
                )}
                {snapshotItem.mismatchWarning && (
                  <div className="text-amber-800 font-bold">⚠️ 系統偵測星文不符（已依內文負面事實計分）</div>
                )}
                {snapshotItem.keywords?.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-slate-500">關鍵字詞：</span>
                    {snapshotItem.keywords.map((kw, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800 font-medium"
                      >
                        {kw}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                {snapshotItem.platform !== '站內評論' && snapshotItem.url && snapshotItem.url.startsWith('http') && (
                  <a
                    href={snapshotItem.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    開啟已驗證真實原文 ↗
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setSnapshotItem(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold"
                >
                  關閉
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
