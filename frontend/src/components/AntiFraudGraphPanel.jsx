import React from 'react';
import { Network, ShieldAlert, Trash2, Zap, EyeOff, Unlink } from 'lucide-react';

/**
 * Admin visual dashboard for Phase 3 Device Fingerprint + BFS Graph Clustering + Ghostban monitoring.
 */
export default function AntiFraudGraphPanel({
  graph,
  currentDeviceFingerprint,
  products = [],
  sellers = [],
  onSimulateFraudRing,
  onClearFraudRing,
  onUnbanGhostComment,
  onUnlinkAccountDevice,
  onDeleteCustomAccount,
}) {
  const ghostbannedItems = [
    ...products.flatMap((p) =>
      (p.opinions || [])
        .filter((o) => o.ghostbanned)
        .map((o) => ({ target: p.name, ...o }))
    ),
    ...sellers.flatMap((s) =>
      (s.sellerOpinions || [])
        .filter((o) => o.ghostbanned)
        .map((o) => ({ target: `${s.name} (賣場)`, ...o }))
    ),
  ];

  const accountNodes = (graph?.nodes || []).filter((n) => n.kind === 'account');
  const deviceNodes = (graph?.nodes || []).filter((n) => n.kind === 'device');
  const edges = graph?.edges || [];
  const ringClusters = (graph?.clusters || []).filter((c) => c.isRing);

  return (
    <div className="space-y-5 text-xs">
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Network className="w-4 h-4 text-rose-600" />
              裝置指紋與圖論（BFS 連通分量）反詐欺監控中心
            </h3>
            <p className="text-slate-500 mt-0.5">
              目前瀏覽器裝置指紋：<code className="bg-slate-100 px-1.5 py-0.5 rounded font-mono text-slate-800">{currentDeviceFingerprint}</code>
              ・偵測共用同裝置之多帳號集團，對其洗評設為 Ghostban（僅本人可見）並於結帳頁強制攔截下單。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onSimulateFraudRing}
              className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1.5"
            >
              <Zap className="w-3.5 h-3.5" /> 🧪 模擬「同裝置指紋多帳號集團洗評／刷單」
            </button>
            <button
              type="button"
              onClick={onClearFraudRing}
              className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" /> 清除全部風險分群與指紋綁定
            </button>
          </div>
        </div>

        {/* Cluster Risk Summary */}
        {ringClusters.length > 0 ? (
          <div className="space-y-2">
            {ringClusters.map((c) => (
              <div
                key={c.clusterId}
                className="p-3.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <div className="font-bold flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-rose-600" />
                    🚨 偵測到高風險共謀群聚 [{c.clusterId}]（風險指數 {c.riskScore}/100）
                  </div>
                  <div className="mt-1">
                    重合帳號（{c.clusterSize}）：{c.userLabels.join('、')} ｜ 裝置指紋：
                    <code className="font-mono ml-1">{c.fingerprints.join(', ')}</code>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-rose-600 text-white font-bold">
                  已啟動 Ghostban ＋ 結帳交易攔截
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
            ✅ 目前圖論網路中未發現同裝置指紋多帳號共謀洗單／洗評集群（點擊上方「🧪 模擬」即可實測攔截效果）。
          </div>
        )}

        {/* Bipartite Graph SVG Visualization */}
        <div className="bg-slate-900 rounded-xl p-4 border border-slate-800 overflow-x-auto">
          <div className="text-[11px] text-slate-300 font-semibold mb-2">
            帳號（左）↔ 裝置指紋（右）連通圖拓樸（紅線＝高風險共用裝置群聚）：
          </div>
          {accountNodes.length === 0 ? (
            <div className="text-slate-400 text-center py-6">尚無帳號裝置連線紀錄</div>
          ) : (
            <svg
              viewBox={`0 0 640 ${Math.max(160, Math.max(accountNodes.length, deviceNodes.length) * 44 + 20)}`}
              className="w-full min-w-[520px] h-auto"
            >
              {edges.map((e, idx) => {
                const ai = accountNodes.findIndex((a) => a.id === e.userId);
                const di = deviceNodes.findIndex((d) => d.id === e.deviceFingerprint);
                if (ai < 0 || di < 0) return null;
                return (
                  <line
                    key={idx}
                    x1={190}
                    y1={30 + ai * 44}
                    x2={430}
                    y2={30 + di * 44}
                    stroke={e.flagged ? '#f43f5e' : '#38bdf8'}
                    strokeWidth={e.flagged ? 2.5 : 1.5}
                    strokeDasharray={e.flagged ? '' : '4 3'}
                  />
                );
              })}

              {accountNodes.map((a, idx) => (
                <g key={a.id} transform={`translate(16, ${14 + idx * 44})`}>
                  <rect
                    width="174"
                    height="30"
                    rx="8"
                    fill={a.flagged ? '#4c0519' : '#0f172a'}
                    stroke={a.flagged ? '#f43f5e' : '#38bdf8'}
                    strokeWidth="1.5"
                  />
                  <text x="10" y="19" fill="#f8fafc" fontSize="11" fontWeight="bold">
                    {String(a.label).slice(0, 18)}
                  </text>
                </g>
              ))}

              {deviceNodes.map((d, idx) => (
                <g key={d.id} transform={`translate(430, ${14 + idx * 44})`}>
                  <rect
                    width="194"
                    height="30"
                    rx="8"
                    fill={d.flagged ? '#4c0519' : '#1e293b'}
                    stroke={d.flagged ? '#f43f5e' : '#94a3b8'}
                    strokeWidth="1.5"
                  />
                  <text x="10" y="19" fill={d.flagged ? '#fda4af' : '#e2e8f0'} fontSize="11" fontFamily="monospace">
                    {d.label} ({d.accountCount}帳號)
                  </text>
                </g>
              ))}
            </svg>
          )}
        </div>

        {accountNodes.length > 0 && (
          <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-2">
            <div className="font-bold text-slate-800">
              🔗 關聯帳號裝置指紋管理（可單獨解除裝置風險或刪除自創測試帳號）：
            </div>
            <div className="space-y-2">
              {accountNodes.map((a) => {
                const isCustomAccount = !/^(user-(buyer|seller|admin)-demo|fraud-puppet-)/.test(a.id);
                return (
                  <div
                    key={a.id}
                    className="p-2.5 rounded-lg bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${
                          a.flagged ? 'bg-rose-100 text-rose-800' : 'bg-sky-100 text-sky-800'
                        }`}
                      >
                        {a.flagged ? '🚨 共謀群聚風險' : '正常關聯'}
                      </span>
                      <strong className="text-slate-900">{a.label}</strong>
                      <span className="text-[11px] text-slate-400 font-mono">({a.id})</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {onUnlinkAccountDevice && (
                        <button
                          type="button"
                          onClick={() => onUnlinkAccountDevice(a.id)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1"
                        >
                          <Unlink className="w-3 h-3" /> 解除此帳號指紋風險
                        </button>
                      )}
                      {isCustomAccount && onDeleteCustomAccount && (
                        <button
                          type="button"
                          onClick={() => onDeleteCustomAccount(a.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" /> 刪除此自創帳號
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Ghostban Audit Table */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
          <EyeOff className="w-4 h-4 text-slate-700" /> Ghostban 隔離評論紀錄（{ghostbannedItems.length}・僅發文者本人可見、評分權重為 0）
        </h3>
        {ghostbannedItems.length === 0 ? (
          <div className="text-slate-400 text-center py-6">目前尚無遭 Ghostban 隱形隔離之留言</div>
        ) : (
          <div className="space-y-2">
            {ghostbannedItems.map((g) => (
              <div key={g.id} className="p-3 rounded-xl border border-rose-200 bg-rose-50/60 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">[{g.target}] {g.author}：</span>
                  <span className="text-slate-700">{g.rawText}</span>
                  <div className="text-[11px] text-rose-700 font-semibold mt-0.5">{g.rejectReason}</div>
                </div>
                {onUnbanGhostComment && (
                  <button
                    type="button"
                    onClick={() => onUnbanGhostComment(g.id)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shrink-0"
                  >
                    🔓 管理員解除 Ghostban
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
