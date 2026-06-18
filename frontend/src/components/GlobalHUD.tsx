import React from 'react';
import { Flame } from 'lucide-react';
import { LivePulse } from './LivePulse';

export function GlobalHUD() {
  return (
    <div className="w-full flex items-center justify-between p-4 border-b border-white/5 bg-white/[0.02]">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1.5 px-3 py-1 bg-orange-500/10 border border-orange-500/20 rounded-full">
          <Flame className="w-4 h-4 text-orange-400" />
          <span className="text-orange-400 font-bold text-sm">3</span>
        </div>
        <span className="text-xs uppercase font-bold tracking-widest text-slate-500 hidden sm:inline-block">CAL <span className="opacity-50">/</span> ATTENTION LAYER</span>
      </div>
      <LivePulse />
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1 text-xs text-slate-400 font-mono">
          <span>v142</span>
          <span className="text-emerald-400">⟳</span>
        </div>
        <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20">
          <div className="w-2 h-2 rounded-full bg-indigo-400"></div>
          <span className="text-xs font-mono text-indigo-300">0x4f..b8</span>
        </div>
      </div>
    </div>
  );
}
