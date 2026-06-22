// The bet engine. Turns staged cart items into ONE atomic, sponsored, real predict::mint
// PTB — mirroring integration/bet-driver.ts but driven from the browser via Enoki.
//
// submit(items):
//   1. ensure manager (find-or-create, sponsored)
//   2. per item: assert oracle fresh → preview cost → size→quantity → /api/feature (marketId)
//   3. ensure DUSDC funds (faucet if short) → pick funding coins
//   4. build PTB (deposit + mint×N + record_bet_via×N) → sponsor → sign → execute
//   5. assert PositionMinted + BetPlacedVia events → clear cart
import { useCallback, useRef, useState } from 'react';
import { useCurrentClient, useCurrentAccount, useDAppKit } from '@mysten/dapp-kit-react';
import { assertFresh, previewCost } from '../lib/oracles';
import { buildBetBatchTx, type BetPtbItem } from '../lib/betPtb';
import { sponsorAndExecute } from '../lib/sponsor';
import { useManager } from './useManager';
import { useFaucet } from './useFaucet';
import { useCart, type CartItem } from '../store/cart';
import { DUSDC_TYPE, DEFAULT_QUANTITY, DUSDC_DECIMALS } from '../config/contracts';

const DUSDC_UNIT = 10n ** BigInt(DUSDC_DECIMALS);

interface SubmitResult {
  digest: string;
  minted: number;
  attributed: number;
}

export function useBetBatch() {
  const client = useCurrentClient();
  const account = useCurrentAccount();
  const dAppKit = useDAppKit();
  const { ensureManager } = useManager();
  const { ensureFunds } = useFaucet();
  const cart = useCart();

  const [isPending, setIsPending] = useState(false);
  const [phase, setPhase] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  // ref guard: state updates are async, so a fast double-click could fire two PTBs
  // (double deposit + double mint) before isPending re-renders. (review W4)
  const inFlight = useRef(false);

  const submit = useCallback(
    async (items: CartItem[] = cart.items): Promise<SubmitResult> => {
      if (!account) throw new Error('connect a wallet first');
      if (!items.length) throw new Error('cart is empty');
      if (inFlight.current) throw new Error('a bet is already in flight');
      inFlight.current = true;

      const sender = account.address;
      console.info('[bet] submitting as sender:', sender);
      const signTransaction = (args: { transaction: string }) => dAppKit.signTransaction(args);

      setIsPending(true);
      setError(null);
      try {
        // 1. manager
        setPhase('Preparing account…');
        const managerId = await ensureManager(client, sender, signTransaction);

        // 2. per item: freshness + cost + quantity + just-in-time featured market
        setPhase('Pricing & featuring markets…');
        const priced: { ptb: BetPtbItem; cost: bigint }[] = [];
        for (const item of items) {
          const m = item.market;
          await assertFresh(client, m.oracleId); // throws StaleOracleError → caller refreshes

          const sizeRaw = BigInt(Math.round(item.size * Number(DUSDC_UNIT)));
          const unitCost = await previewCost(client, m, DEFAULT_QUANTITY);
          if (unitCost <= 0n) throw new Error('market returned zero cost');
          // Linear estimate of quantity for the desired stake. mint cost is mildly convex,
          // so we re-price below and validate the real cost stays near the user's intent.
          const quantity = (DEFAULT_QUANTITY * sizeRaw) / unitCost;
          if (quantity <= 0n) {
            // stake too small to buy any contracts — don't silently inflate to DEFAULT (review W2)
            throw new Error(`stake ${item.size} DUSDC is below the minimum for ${m.title}`);
          }
          const cost = await previewCost(client, m, quantity);
          // Guard against convex blow-up silently charging far more than intended (review W1).
          if (cost > sizeRaw + sizeRaw / 2n) {
            throw new Error(`price moved against ${m.title} — actual cost exceeds your stake; resubmit`);
          }

          const marketId = await featureMarket(m);
          priced.push({
            ptb: { oracleId: m.oracleId, expiry: m.expiry, strike: m.strike, side: m.side, quantity, marketId },
            cost,
          });
        }

        // 3. funds: deposit = Σcost + 20% + 1 DUSDC buffer
        const totalCost = priced.reduce((a, p) => a + p.cost, 0n);
        const depositRaw = totalCost + totalCost / 5n + DUSDC_UNIT;
        setPhase('Funding…');
        await ensureFunds(client, sender, depositRaw);
        const { objects: coins } = await client.listCoins({ owner: sender, coinType: DUSDC_TYPE });
        const fundingCoinIds = coins
          .sort((a, b) => (BigInt(b.balance) > BigInt(a.balance) ? 1 : -1))
          .map((c) => c.objectId);
        if (!fundingCoinIds.length) throw new Error('no DUSDC coins to fund the bet');

        // 4. build + sponsor + sign + execute
        setPhase('Signing & submitting…');
        const tx = buildBetBatchTx({ managerId, fundingCoinIds, depositRaw, items: priced.map((p) => p.ptb) });
        const res = await sponsorAndExecute(client, tx, sender, signTransaction);
        if (!res.success) throw new Error(`bet tx failed: ${JSON.stringify(res.error)}`);

        // 5. verify events
        const minted = res.events.filter((e) => e.eventType.includes('::predict::PositionMinted')).length;
        const attributed = res.events.filter((e) => e.eventType.endsWith('::featured_market::BetPlacedVia')).length;
        if (minted === 0) throw new Error('no PositionMinted event — bet did not land');

        // Remove only the items we actually submitted (caller may pass a subset). (review W3)
        for (const item of items) cart.remove(item.id);
        setPhase(null);
        return { digest: res.digest, minted, attributed };
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        setError(err);
        setPhase(null);
        throw err;
      } finally {
        setIsPending(false);
        inFlight.current = false;
      }
    },
    [account, client, dAppKit, ensureManager, ensureFunds, cart],
  );

  return { submit, isPending, phase, error };
}

// Ask the server (CuratorCap holder) to feature this market; returns the FeaturedMarket id.
async function featureMarket(m: { oracleId: string; strike: bigint; side: 'UP' | 'DOWN'; category: string; copy: string }): Promise<string | undefined> {
  try {
    const res = await fetch('/api/feature', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        oracleId: m.oracleId,
        strike: m.strike.toString(),
        isUp: m.side === 'UP',
        category: m.category,
        narrative: m.copy,
      }),
    });
    const data = await res.json().catch(() => ({}));
    // record_bet_via is optional and never gates the mint — a feature() failure must not
    // block the bet, so we degrade to no-attribution rather than throw.
    return res.ok ? data?.marketId : undefined;
  } catch {
    return undefined;
  }
}
