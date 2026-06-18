import React, { useState, useEffect } from 'react';
import { motion, useAnimation, PanInfo } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import { useCurrentClient } from '@mysten/dapp-kit-react';
import { fetchLiveMarkets, type LiveMarket } from '../lib/oracles';
import { useCart } from '../store/cart';

function formatExpiry(expiryMs: bigint): string {
  const ms = Number(expiryMs) - Date.now();
  if (ms <= 0) return 'expired';
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h${m}m` : `${m}m`;
}

export function SwipeDeck({ isActive }: { isActive: boolean }) {
  const client = useCurrentClient();
  const cart = useCart();
  const { data: markets, isLoading, error } = useQuery({
    queryKey: ['liveMarkets'],
    queryFn: () => fetchLiveMarkets(client),
    refetchInterval: 30_000, // markets expire ~75min; price staleness 30s
    staleTime: 15_000,
  });

  // Local deck order; rebuilds when the live market set changes.
  const [deck, setDeck] = useState<LiveMarket[]>([]);
  useEffect(() => {
    if (markets) setDeck(markets);
  }, [markets]);

  if (!isActive) return null;

  const onSwipe = (market: LiveMarket, dir: string) => {
    if (dir === 'RIGHT') cart.add(market, 'UP');
    else if (dir === 'LEFT') cart.add(market, 'DOWN');
    // UP = skip
    setDeck((prev) => prev.filter((m) => m.oracleId !== market.oracleId));
  };

  return (
    <div className="flex-1 w-full max-w-md mx-auto flex flex-col pt-6 pb-20 justify-center">
      <div className="mb-6 flex items-center justify-between px-4 py-2 bg-indigo-500/10 border border-indigo-500/20 rounded-xl mx-4">
        <div className="flex flex-col">
          <span className="text-[10px] uppercase font-bold tracking-widest text-indigo-400">⚡ TODAY'S MODE: BLITZ</span>
          <span className="text-xs text-indigo-200">Live BTC markets · DeepBook Predict</span>
        </div>
        {cart.isFull && <span className="text-[10px] font-bold text-orange-400">CART FULL (3)</span>}
      </div>

      <div className="relative flex-1 w-full flex items-center justify-center">
        {isLoading ? (
          <div className="text-slate-500 text-sm">Loading live markets…</div>
        ) : error ? (
          <div className="text-rose-400 text-sm px-6 text-center">Couldn't reach predict-server. Retrying…</div>
        ) : deck.length === 0 ? (
          <div className="text-slate-500 text-sm">No fresh markets right now. Check back shortly.</div>
        ) : (
          deck.map((market, idx) => (
            <SwipeCard key={market.oracleId} market={market} isTop={idx === 0} onSwipe={(dir) => onSwipe(market, dir)} />
          ))
        )}
      </div>

      <div className="flex items-center justify-between px-10 mt-8 text-slate-500 text-xs font-bold uppercase tracking-widest">
        <span>👈 DOWN</span>
        <span>SKIP ⬆</span>
        <span>UP 👉</span>
      </div>
    </div>
  );
}

function SwipeCard({ market, isTop, onSwipe }: { market: LiveMarket; isTop: boolean; onSwipe: (dir: string) => void }) {
  const controls = useAnimation();

  const handleDragEnd = async (_event: any, info: PanInfo) => {
    const { offset, velocity } = info;
    if (offset.x > 100 || velocity.x > 500) {
      await controls.start({ x: 500, opacity: 0, transition: { duration: 0.2 } });
      onSwipe('RIGHT');
    } else if (offset.x < -100 || velocity.x < -500) {
      await controls.start({ x: -500, opacity: 0, transition: { duration: 0.2 } });
      onSwipe('LEFT');
    } else if (offset.y < -100 || velocity.y < -500) {
      await controls.start({ y: -500, opacity: 0, transition: { duration: 0.2 } });
      onSwipe('UP');
    } else {
      controls.start({ x: 0, y: 0, transition: { type: 'spring', stiffness: 300, damping: 20 } });
    }
  };

  const strikeUsd = (Number(market.strike) / 1e9).toLocaleString(undefined, { maximumFractionDigits: 0 });

  return (
    <motion.div
      className="absolute w-[calc(100%-2rem)] max-w-sm aspect-[3/4] bg-[#11131A] border border-white/10 rounded-3xl shadow-2xl overflow-hidden flex flex-col backdrop-blur-xl"
      style={{ zIndex: isTop ? 10 : 0, scale: isTop ? 1 : 0.95, y: isTop ? 0 : 20 }}
      animate={controls}
      drag={isTop ? true : false}
      dragConstraints={{ left: 0, right: 0, top: 0, bottom: 0 }}
      onDragEnd={handleDragEnd}
      whileDrag={{ scale: 1.05 }}
    >
      <div className="p-6 flex-1 flex flex-col">
        <div className="flex items-start justify-between mb-6">
          <div className="flex flex-col">
            <span className="text-xs font-bold text-rose-400 mb-1">🔥 {market.title}</span>
            <span className="text-sm font-mono text-emerald-400 uppercase">{market.category}</span>
          </div>
        </div>

        <div className="flex-1 flex items-center justify-center">
          <h3 className="text-2xl font-display font-medium text-white text-center leading-tight">"{market.copy}"</h3>
        </div>

        <div className="mt-8 flex flex-col items-center gap-2">
          <div className="px-4 py-2 bg-white/5 rounded-full border border-white/10 text-sm font-bold text-white">
            BTC &gt; ${strikeUsd} <span className="text-slate-400 ml-2">· ⏳ {formatExpiry(market.expiry)}</span>
          </div>
        </div>
      </div>

      <div className="h-16 bg-white/[0.03] border-t border-white/10 flex items-center">
        <div className="flex-1 h-full flex items-center justify-center border-r border-white/10 text-rose-400 font-bold font-mono">
          ◀ DOWN
        </div>
        <div className="flex-1 h-full flex items-center justify-center text-emerald-400 font-bold font-mono">UP ▶</div>
      </div>
    </motion.div>
  );
}
