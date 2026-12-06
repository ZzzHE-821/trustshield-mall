import React, { useMemo, useState } from 'react';

const POS_COLORS = ['#0f766e', '#0369a1', '#15803d', '#4338ca', '#1d4ed8', '#047857'];
const NEG_COLORS = ['#be123c', '#b91c1c', '#c2410c', '#9f1239', '#dc2626'];

/**
 * Archimedes spiral collision-detection compact SVG Word Cloud
 * matching standard Python wordcloud dense zero-overlap horizontal packing.
 */
export default function WordCloudSvg({ words = [] }) {
  const [hovered, setHovered] = useState(null);

  const placedWords = useMemo(() => {
    const W = 540;
    const H = 260;
    const cx = W / 2;
    const cy = H / 2;

    if (!words.length) return [];

    const maxVal = Math.max(...words.map((w) => w.value), 1);
    const minVal = Math.min(...words.map((w) => w.value), 1);
    const placedBoxes = [];
    const results = [];

    const overlaps = (b1, b2) =>
      !(
        b1.x2 + 3 < b2.x1 ||
        b1.x1 - 3 > b2.x2 ||
        b1.y2 + 2 < b2.y1 ||
        b1.y1 - 2 > b2.y2
      );

    words.forEach((w, idx) => {
      const ratio = maxVal === minVal ? 1 : (w.value - minVal) / (maxVal - minVal);
      const fontSize = Math.round(14 + ratio * 30); // 14px .. 44px
      const charCount = Math.max(2, w.text.length);
      const boxW = charCount * fontSize * 0.96 + 6;
      const boxH = fontSize * 1.12;

      let chosen = null;
      for (let step = 0; step < 360; step++) {
        const angle = step * 0.28;
        const radius = 1.6 * angle;
        const x = cx + Math.cos(angle) * radius * 1.55;
        const y = cy + Math.sin(angle) * radius * 0.88;

        const box = {
          x1: x - boxW / 2,
          y1: y - boxH / 2,
          x2: x + boxW / 2,
          y2: y + boxH / 2,
        };

        if (box.x1 < 6 || box.x2 > W - 6 || box.y1 < 6 || box.y2 > H - 6) continue;
        if (!placedBoxes.some((b) => overlaps(box, b))) {
          placedBoxes.push(box);
          const palette = w.polarity === 'negative' ? NEG_COLORS : POS_COLORS;
          chosen = {
            ...w,
            x,
            y: y + fontSize * 0.32,
            fontSize,
            color: palette[idx % palette.length],
          };
          break;
        }
      }

      if (chosen) results.push(chosen);
    });

    return results;
  }, [words]);

  return (
    <div className="relative bg-slate-100 rounded-xl border border-slate-200 p-2 flex flex-col items-center">
      {placedWords.length === 0 ? (
        <div className="h-52 flex items-center justify-center text-xs text-slate-400">
          尚無足夠的有效輿論關鍵字
        </div>
      ) : (
        <svg viewBox="0 0 540 260" className="w-full h-56 select-none">
          {placedWords.map((item) => (
            <text
              key={item.text}
              x={item.x}
              y={item.y}
              textAnchor="middle"
              fontSize={item.fontSize}
              fontWeight={item.fontSize >= 28 ? 800 : 700}
              fill={item.color}
              className="cursor-pointer transition-opacity hover:opacity-75"
              onMouseEnter={() => setHovered(item)}
              onMouseLeave={() => setHovered(null)}
            >
              {item.text}
            </text>
          ))}
        </svg>
      )}
      {hovered && (
        <div className="absolute bottom-2 right-2 bg-slate-900/90 text-white text-[11px] px-2.5 py-1 rounded-lg shadow">
          「{hovered.text}」・出現 {hovered.value} 次（
          {hovered.polarity === 'negative' ? '負面焦點' : '正面口碑'}）
        </div>
      )}
    </div>
  );
}
