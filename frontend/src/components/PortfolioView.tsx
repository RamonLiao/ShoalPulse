import React from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit-react';
import { usePositions, type UiPosition } from '../hooks/usePositions';
import { useRedeem } from '../hooks/useRedeem';
import { DUSDC_DECIMALS } from '../config/contracts';

function dusdc(v: bigint | null): string {
  if (v == null) return '—';
  return (Number(v) / 10 ** DUSDC_DECIMALS).toFixed(2);
}
function strikeUsd(s: string): string {
  return `$${(Number(s) / 1e9).toFixed(0)}`;
}

function PositionRow({ p }: { p: UiPosition }) {
  return (
    <div className="p-4 bg-white/[0.02] border border-white/5 rounded-xl flex items-center justify-between">
      <div className="flex flex-col">
        <span className="text-white font-medium mb-1">BTC {p.isUp ? 'UP' : 'DOWN'} {strikeUsd(p.key.strike)}</span>
        <span className="text-xs text-slate-400">qty {p.netQty.toString()} · paid {dusdc(p.costPaid)} DUSDC</span>
      </div>
      <div className="flex flex-col items-end">
        <span className={`font-bold mb-1 ${p.isUp ? 'text-emerald-400' : 'text-rose-400'}`}>{p.isUp ? 'UP' : 'DOWN'}</span>
        <span className="text-xs font-mono text-slate-300">Est. Payout: {dusdc(p.estPayout)} DUSDC</span>
      </div>
    </div>
  );
}

export function PortfolioView() {
  const account = useCurrentAccount();
  const { data, isLoading, isError, refetch } = usePositions();

  const { redeem, pendingKey, error: redeemError } = useRedeem();

  const open = (data ?? []).filter((p) => p.bucket !== 'settled');
  const settled = (data ?? []).filter((p) => p.bucket === 'settled');

  return (
    <div className="p-6 h-full flex flex-col pt-10 w-full overflow-y-auto">
      <h2 className="font-display font-medium text-xl text-white mb-8">PORTFOLIO</h2>

      {!account && <p className="text-slate-400">Connect your wallet to see positions.</p>}
      {account && isLoading && <p className="text-slate-400">Loading positions…</p>}
      {account && isError && (
        <button onClick={() => refetch()} className="text-rose-400 underline self-start">Failed to load — retry</button>
      )}

      {account && !isLoading && !isError && (
        <div className="space-y-6">
          <div>
            <h3 className="text-xs uppercase font-bold tracking-widest text-slate-500 mb-4">Open Positions</h3>
            {open.length === 0 ? (
              <p className="text-slate-500 text-sm">No open positions yet.</p>
            ) : (
              <div className="space-y-3">{open.map((p, i) => <PositionRow key={i} p={p} />)}</div>
            )}
          </div>

          <div className="pt-6 border-t border-white/5">
            <h3 className="text-xs uppercase font-bold tracking-widest text-slate-500 mb-4">Settled (Ready to Redeem)</h3>
            {settled.length === 0 ? (
              <p className="text-slate-500 text-sm">Nothing to redeem.</p>
            ) : (
              <div className="space-y-3">
                {settled.map((p, i) => {
                  const k = `${p.key.oracleId}-${p.key.isUp}`;
                  const pending = pendingKey === k;
                  return (
                    <div key={i} className="p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-center justify-between gap-4">
                      <div className="flex flex-col">
                        <span className="text-emerald-400 font-bold">BTC {p.isUp ? 'UP' : 'DOWN'} {strikeUsd(p.key.strike)}</span>
                        <span className="text-xs text-slate-400">payout {dusdc(p.estPayout)} DUSDC</span>
                        {redeemError && pendingKey === null && (
                          <span className="text-xs text-rose-400 mt-1">{redeemError.message}</span>
                        )}
                      </div>
                      <button
                        disabled={pending || pendingKey !== null}
                        onClick={() => { redeem(p).catch(() => {}); }}
                        className="px-6 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-600/40 disabled:text-white/60 disabled:cursor-not-allowed text-white text-sm font-bold rounded-lg"
                      >
                        {pending ? 'Redeeming…' : 'Redeem'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
