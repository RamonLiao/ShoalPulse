import React, { useState } from 'react';
import { useCart } from '../store/cart';
import { useBetBatch } from '../hooks/useBetBatch';
import { StaleOracleError } from '../lib/oracles';

export function CartPanel() {
  const cart = useCart();
  const { submit, isPending, phase, error } = useBetBatch();
  const [digest, setDigest] = useState<string | null>(null);

  const total = cart.items.reduce((a, i) => a + i.size, 0);
  const fees = total * 0.02;

  const onSubmit = async () => {
    setDigest(null);
    try {
      const res = await submit();
      setDigest(res.digest);
    } catch {
      /* error surfaced via hook state */
    }
  };

  const friendlyError = error
    ? error instanceof StaleOracleError
      ? 'A market price went stale — swipe it again to refresh, then resubmit.'
      : error.message
    : null;

  return (
    <div className="p-6 h-full flex flex-col pt-10">
      <div className="flex items-center justify-between mb-8">
        <h2 className="font-display font-medium text-lg text-white">CART ({cart.items.length})</h2>
        {cart.items.length > 0 && (
          <button onClick={cart.clear} className="text-xs text-slate-500 hover:text-slate-300">
            clear
          </button>
        )}
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto">
        {cart.items.map((item) => (
          <div key={item.id} className="p-4 bg-white/[0.02] border border-white/5 rounded-2xl flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <span className="font-medium text-slate-200">▸ {item.market.title}</span>
              <div className="flex items-center gap-2">
                <span
                  className={`text-xs font-bold px-2 py-1 rounded ${
                    item.side === 'UP' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'
                  }`}
                >
                  {item.side}
                </span>
                <button onClick={() => cart.remove(item.id)} className="text-slate-600 hover:text-rose-400 text-xs" aria-label="remove">
                  ✕
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Conviction</span>
                <span className="font-mono text-white">{item.size} DUSDC</span>
              </div>
              <input
                type="range"
                min="10"
                max="100"
                step="5"
                value={item.size}
                onChange={(e) => cart.setSize(item.id, Number(e.target.value))}
                className="w-full accent-indigo-500"
                aria-label={`Conviction for ${item.market.title}`}
              />
              <div className="flex items-center justify-between mt-1 text-[10px] uppercase font-bold text-slate-500">
                <span>😐 small</span>
                <span>🔥 max</span>
              </div>
            </div>
          </div>
        ))}

        {cart.items.length === 0 && (
          <div className="text-center text-slate-500 mt-10">Swipe right (UP) or left (DOWN) to stage predictions.</div>
        )}
      </div>

      {cart.items.length > 0 && (
        <div className="mt-8 pt-6 border-t border-white/10 flex flex-col gap-4">
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-400">Total Stake</span>
            <span className="font-mono font-bold text-white">~{total} DUSDC</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-400">Entry cost (~2%)</span>
            <span className="font-mono text-orange-400">~{fees.toFixed(1)} DUSDC</span>
          </div>

          {phase && <div className="text-xs text-indigo-300 font-mono">{phase}</div>}
          {friendlyError && <div className="text-xs text-rose-400">{friendlyError}</div>}
          {digest && (
            <a
              href={`https://suiscan.xyz/testnet/tx/${digest}`}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-emerald-400 hover:underline break-all"
            >
              ✓ Bet landed — view tx
            </a>
          )}

          <button
            onClick={onSubmit}
            disabled={isPending}
            className="w-full py-4 mt-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-xl transition-colors"
          >
            {isPending ? 'Placing bet…' : `Submit (1 PTB · ${cart.items.length})`}
          </button>
        </div>
      )}
    </div>
  );
}
