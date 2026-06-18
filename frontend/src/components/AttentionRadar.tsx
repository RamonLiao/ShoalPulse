import React from 'react';
import { useAttentionIndex } from '../hooks/useAttentionIndex';
import type { CategoryScore } from '../lib/calReads';

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// No on-chain time-series → derive a momentum proxy: composite (longer-horizon blend)
// vs market (shorter-horizon) sub-score. composite>market ⇒ rising, < ⇒ cooling.
function trendOf(c: CategoryScore): '▲' | '▼' | '●' {
  if (c.marketBps === 0) return '●';
  if (c.compositeBps > c.marketBps) return '▲';
  if (c.compositeBps < c.marketBps) return '▼';
  return '●';
}

// Radial polygon point for category i of n, radius scaled by composite score (0..100).
function radarPoint(i: number, n: number, score: number): [number, number] {
  const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
  const r = 8 + (score / 100) * 42; // keep inside the 0..100 viewBox with margin
  return [50 + r * Math.cos(angle), 50 + r * Math.sin(angle)];
}

export function AttentionRadar({ onSelectCategory }: { onSelectCategory: (cat: string) => void }) {
  const { data, isLoading } = useAttentionIndex();
  const cats = data?.categories ?? [];

  const view = cats.map((c) => ({
    key: c.category,
    title: titleCase(c.category),
    score: Math.round(c.compositeBps / 100),
    trend: trendOf(c),
  }));

  const polygon = view.map((c, i) => radarPoint(i, view.length, c.score).join(',')).join(' ');

  return (
    <div className="p-6 h-full flex flex-col">
      <div className="flex items-center justify-between mb-8">
        <h2 className="font-display font-medium text-lg text-white">ATTENTION RADAR</h2>
        <span className="text-xs font-mono text-slate-500">{data ? `v${data.version} ⟳` : '⟳'}</span>
      </div>

      <div className="relative aspect-square w-full max-w-[240px] mx-auto mb-10 flex items-center justify-center">
        <div className="absolute inset-0 border border-white/10 rounded-full flex items-center justify-center opacity-50">
          <div className="w-[75%] h-[75%] border border-white/10 rounded-full flex items-center justify-center">
            <div className="w-[50%] h-[50%] border border-white/10 rounded-full"></div>
          </div>
        </div>
        {view.length >= 3 && (
          <div className="relative z-10 w-full h-full">
            <svg className="w-full h-full text-indigo-500/30 overflow-visible" viewBox="0 0 100 100">
              <polygon
                points={polygon}
                fill="currentColor"
                stroke="rgba(99, 102, 241, 0.8)"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              {view.map((c, i) => {
                const [x, y] = radarPoint(i, view.length, c.score);
                return <circle key={c.key} cx={x} cy={y} r={4} fill="#818cf8" />;
              })}
            </svg>
          </div>
        )}
      </div>

      <div className="flex-1 space-y-2">
        {isLoading && <p className="text-xs text-slate-500 text-center py-4">Loading attention index…</p>}
        {!isLoading && view.length === 0 && (
          <p className="text-xs text-slate-500 text-center py-4 leading-relaxed">
            Attention index not seeded yet.
            <br />
            Keeper has not published category scores.
          </p>
        )}
        {view.map((cat) => (
          <button
            key={cat.key}
            onClick={() => onSelectCategory(cat.key)}
            className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-white/5 transition-colors group cursor-pointer text-left"
          >
            <span className="font-medium text-slate-300 group-hover:text-white transition-colors">{cat.title}</span>
            <div className="flex flex-col items-end">
              <span
                className={`text-sm font-mono font-bold ${
                  cat.trend === '▲' ? 'text-emerald-400' : cat.trend === '▼' ? 'text-rose-400' : 'text-slate-500'
                }`}
              >
                {cat.score} {cat.trend}
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
