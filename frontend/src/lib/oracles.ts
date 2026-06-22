// Live-market provider: bridges DeepBook Predict's BTC oracles into CAL bet cards.
//
// Ported from integration/bet-driver.ts (testnet-verified 2026-06-08) but rewritten
// for the unified @mysten/sui 2.x core client (SuiGrpcClient). Key differences vs the
// old 1.45 JSON-RPC client (probe-verified 2026-06-15):
//   - getObject({ objectId, include:{json:true} }) → object.json is FLAT (no `.fields`):
//     { timestamp, expiry, prices:{spot}, settlement_price, active, underlying_asset } (all strings).
//   - simulateTransaction({ transaction, sender, include:{commandResults:true} })
//     → commandResults[last].returnValues[0].bcs (Uint8Array) = mint cost (u64 raw DUSDC).
import type { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { bcs } from '@mysten/sui/bcs';
import {
  PREDICT_PACKAGE_ID,
  PREDICT_OBJECT_ID,
  PREDICT_ORACLES_URL,
  CLOCK_ID,
  ORACLE_STALENESS_MS,
} from '../config/contracts';

export type Side = 'UP' | 'DOWN';

// A concrete, bettable market derived from one live oracle + a snapped ATM strike.
export interface LiveMarket {
  oracleId: string;
  expiry: bigint; // ms
  minStrike: bigint;
  tickSize: bigint;
  strike: bigint;
  spot: bigint; // USD (whole units, derived from on-chain 1e9-scaled spot)
  side: Side;
  category: string;
  title: string;
  copy: string;
}

interface OracleServerEntry {
  oracle_id: string;
  underlying_asset: string;
  status: string;
  expiry: number;
  min_strike: number;
  tick_size: number;
  settlement_price: number | null;
}

interface OracleOnChain {
  timestamp: bigint; // ms of last price update
  expiry: bigint; // ms
  spot: bigint; // 1e9-scaled USD
  active: boolean;
  settlementPrice: string | null;
}

export class StaleOracleError extends Error {
  constructor(public oracleId: string, public ageMs: number) {
    super(`oracle ${oracleId} stale (${(ageMs / 1000).toFixed(1)}s) — keeper down or too slow`);
    this.name = 'StaleOracleError';
  }
}

// Read an oracle's freshness + spot straight from chain (gRPC json).
async function readOracle(client: SuiGrpcClient, oracleId: string): Promise<OracleOnChain> {
  const { object } = await client.getObject({ objectId: oracleId, include: { json: true } });
  const j = object.json as Record<string, any> | null;
  if (!j) throw new Error(`cannot read oracle ${oracleId}`);
  return {
    timestamp: BigInt(j.timestamp),
    expiry: BigInt(j.expiry),
    spot: BigInt(j.prices?.spot ?? 0),
    active: Boolean(j.active),
    settlementPrice: j.settlement_price ?? null,
  };
}

// ATM-ish strike snapped to the oracle grid (>= spot, on the tick from min_strike).
export function pickStrike(spotScaled: bigint, minStrike: bigint, tick: bigint): bigint {
  if (spotScaled <= minStrike) return minStrike;
  const steps = (spotScaled - minStrike + tick - 1n) / tick; // ceil to >= spot
  return minStrike + steps * tick;
}

export function marketKeyCall(tx: Transaction, m: { oracleId: string; expiry: bigint; strike: bigint; side: Side }) {
  return tx.moveCall({
    target: `${PREDICT_PACKAGE_ID}::market_key::${m.side === 'UP' ? 'up' : 'down'}`,
    arguments: [tx.pure.id(m.oracleId), tx.pure.u64(m.expiry), tx.pure.u64(m.strike)],
  });
}

// devInspect-equivalent: predict::get_trade_amounts → (mint_cost, redeem_payout).
// Returns mint_cost in raw DUSDC units (6 decimals).
export async function previewCost(
  client: SuiGrpcClient,
  m: { oracleId: string; expiry: bigint; strike: bigint; side: Side },
  quantity: bigint,
): Promise<bigint> {
  const tx = new Transaction();
  const key = marketKeyCall(tx, m);
  tx.moveCall({
    target: `${PREDICT_PACKAGE_ID}::predict::get_trade_amounts`,
    arguments: [
      tx.object(PREDICT_OBJECT_ID),
      tx.object(m.oracleId),
      key,
      tx.pure.u64(quantity),
      tx.object(CLOCK_ID),
    ],
  });
  // get_trade_amounts reads only shared/immutable inputs — no sender needed.
  const sim = await client.simulateTransaction({ transaction: tx, include: { commandResults: true } });
  if (sim.$kind === 'FailedTransaction') {
    throw new Error(`get_trade_amounts failed: ${JSON.stringify(sim.FailedTransaction.status.error)}`);
  }
  const rv = sim.commandResults?.at(-1)?.returnValues;
  if (!rv?.length) throw new Error('no return values from get_trade_amounts');
  return BigInt(bcs.u64().parse(Uint8Array.from(rv[0].bcs)));
}

// Re-read a specific oracle, assert it is still within the staleness window. Used right
// before signing so the mint targets a still-fresh price (mirrors bet-driver.refreshOracle).
export async function assertFresh(client: SuiGrpcClient, oracleId: string): Promise<OracleOnChain> {
  const o = await readOracle(client, oracleId);
  const age = Date.now() - Number(o.timestamp);
  if (age >= ORACLE_STALENESS_MS) throw new StaleOracleError(oracleId, age);
  return o;
}

export interface OracleSettlement {
  settled: boolean;
  expiryMs: number;
}

// Read whether the oracle has frozen a settlement price (settled) + its expiry.
export async function readOracleSettlement(
  client: SuiGrpcClient,
  oracleId: string,
): Promise<OracleSettlement> {
  const { object } = await client.getObject({ objectId: oracleId, include: { json: true } });
  const j = (object.json ?? {}) as Record<string, any>;
  return { settled: j.settlement_price != null, expiryMs: Number(j.expiry ?? 0) };
}

// Estimated redeem payout for an open position. get_trade_amounts → (mint_cost, redeem_payout);
// we want returnValues[1]. Same simulateTransaction pattern as previewCost.
export async function previewPayout(
  client: SuiGrpcClient,
  m: { oracleId: string; expiry: bigint; strike: bigint; side: Side },
  quantity: bigint,
): Promise<bigint> {
  const tx = new Transaction();
  const key = marketKeyCall(tx, m);
  tx.moveCall({
    target: `${PREDICT_PACKAGE_ID}::predict::get_trade_amounts`,
    arguments: [tx.object(PREDICT_OBJECT_ID), tx.object(m.oracleId), key, tx.pure.u64(quantity), tx.object(CLOCK_ID)],
  });
  const sim = await client.simulateTransaction({ transaction: tx, include: { commandResults: true } });
  if (sim.$kind === 'FailedTransaction') {
    throw new Error(`get_trade_amounts failed: ${JSON.stringify(sim.FailedTransaction.status.error)}`);
  }
  const rv = sim.commandResults?.at(-1)?.returnValues;
  if (!rv || rv.length < 2) throw new Error('get_trade_amounts returned <2 values');
  return BigInt(bcs.u64().parse(Uint8Array.from(rv[1].bcs)));
}

// Keys MUST match the deployed featured_market::is_valid_category taxonomy
// ("defi" | "meme" | "nft_gaming") — feature() aborts EInvalidCategory(105) otherwise,
// and the category drives attention_index::composite_score_of for the BetPlacedVia snapshot.
const NARRATIVES: Record<string, { title: string; copy: string }> = {
  defi: { title: 'DEFI MOMENTUM', copy: 'TVL climbing — does BTC hold above strike at expiry?' },
  meme: { title: 'MEME SEASON', copy: 'Risk-on rotation. Ride it or fade it?' },
  nft_gaming: { title: 'NFT & GAMING', copy: 'Mints and player counts heating up. Does BTC close above strike?' },
};
const CATEGORIES = Object.keys(NARRATIVES);

// Fetch live BTC oracles from predict-server, keep only those fresh on-chain, and
// build bettable LiveMarket cards (one UP card per oracle, ATM±grid strike).
export async function fetchLiveMarkets(client: SuiGrpcClient, limit = 8): Promise<LiveMarket[]> {
  const res = await fetch(PREDICT_ORACLES_URL).then((r) => r.json());
  const arr: OracleServerEntry[] = Array.isArray(res) ? res : (res.oracles ?? res.data ?? []);
  const now = Date.now();
  const candidates = arr.filter(
    (o) => o.underlying_asset === 'BTC' && o.status === 'active' && !o.settlement_price && o.expiry > now,
  );

  const out: LiveMarket[] = [];
  for (const c of candidates) {
    if (out.length >= limit) break;
    let oc: OracleOnChain;
    try {
      oc = await readOracle(client, c.oracle_id);
    } catch {
      continue;
    }
    if (!oc.active || oc.settlementPrice) continue;
    if (Date.now() - Number(oc.timestamp) >= ORACLE_STALENESS_MS) continue; // skip stale

    const minStrike = BigInt(c.min_strike);
    const tick = BigInt(c.tick_size);
    const strike = pickStrike(oc.spot, minStrike, tick);
    const category = CATEGORIES[out.length % CATEGORIES.length];
    const n = NARRATIVES[category];
    out.push({
      oracleId: c.oracle_id,
      expiry: oc.expiry,
      minStrike,
      tickSize: tick,
      strike,
      spot: oc.spot / 1_000_000_000n,
      side: 'UP',
      category,
      title: n.title,
      copy: n.copy,
    });
  }
  return out;
}
