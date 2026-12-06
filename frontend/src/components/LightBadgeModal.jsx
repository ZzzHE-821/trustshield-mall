import React from 'react';
import { X, CheckCircle2, AlertTriangle, ShieldAlert } from 'lucide-react';

export default function LightBadgeModal({ seller, creditState, onClose }) {
  if (!seller || !creditState) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="p-5 border-b border-slate-100 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold border ${creditState.light.badgeClass}`}
              >
                {creditState.light.icon} {creditState.light.label} ・ {creditState.score} 分
              </span>
              <h3 className="font-bold text-slate-900 text-base">{seller.name}</h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              可稽核透明信用帳本（每一分皆由資料庫加扣分明細與演算法即時加總，非固定假數字）
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          <div className="grid grid-cols-3 gap-3 text-xs bg-slate-50 p-3 rounded-xl border border-slate-200">
            <div>
              <div className="text-slate-500">沙盒畢業狀態</div>
              <div className="font-bold text-slate-800 mt-0.5">
                {creditState.sandboxGraduated ? '✅ 已畢業解鎖' : '🔵 沙盒觀察期'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">90天霸王條款首次豁免</div>
              <div className="font-bold text-slate-800 mt-0.5">
                {creditState.predatoryExemptionAvailable ? '🛡️ 額度可用' : '⚠️ 本週期已使用'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">撥款與曝光權重</div>
              <div className="font-bold text-sky-700 mt-0.5">{creditState.light.payoutDesc}</div>
            </div>
          </div>

          <div className="space-y-2">
            {creditState.auditEntries.map((entry) => {
              const isPos = entry.effectiveDelta > 0;
              const isZeroExempt = entry.isExempted && entry.effectiveDelta === 0;
              return (
                <div
                  key={entry.id}
                  className="flex items-start justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-white text-xs"
                >
                  <div className="flex items-start gap-2.5">
                    {isPos ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 mt-0.5 shrink-0" />
                    ) : isZeroExempt ? (
                      <AlertTriangle className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-rose-500 mt-0.5 shrink-0" />
                    )}
                    <div>
                      <div className="font-semibold text-slate-800">{entry.title}</div>
                      <div className="text-slate-500 mt-0.5">{entry.evidence}</div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`font-mono font-bold text-sm ${
                        isPos
                          ? 'text-emerald-600'
                          : isZeroExempt
                          ? 'text-amber-600'
                          : 'text-rose-600'
                      }`}
                    >
                      {entry.effectiveDelta > 0
                        ? `+${entry.effectiveDelta}`
                        : entry.effectiveDelta}{' '}
                      分
                    </span>
                    {entry.isExempted && (
                      <div className="text-[10px] text-amber-600 font-semibold">首次豁免實扣 0</div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
