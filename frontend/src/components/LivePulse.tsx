import React from 'react';
import { Activity } from 'lucide-react';
import { useCalEvents } from '../hooks/useCalEvents';

const short = (addr: string) => (addr ? `${addr.slice(0, 6)}…` : '0x?');

// Compact live ticker of the most recent global BetPlacedVia events.
export function LivePulse() {
  const { data, isLoading } = useCalEvents();
  const events = data ?? [];

  return (
    <div className="hidden md:flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.03] border border-white/5 max-w-[40%] overflow-hidden">
      <Activity className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
      {isLoading || events.length === 0 ? (
        <span className="text-xs text-slate-500 truncate">Waiting for live bets…</span>
      ) : (
        <div className="flex items-center gap-4 overflow-hidden">
          {events.slice(0, 4).map((e) => (
            <span key={e.digest} className="text-xs font-mono text-slate-300 whitespace-nowrap">
              <span className="text-indigo-300">{short(e.user)}</span> bet ·{' '}
              <span className="text-slate-500">attn {(e.attentionSnapshot / 100).toFixed(0)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
