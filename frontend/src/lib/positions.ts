// Pure reconstruction of live positions from Predict events. No IO → unit-testable.
// netQty = Σ minted.quantity − Σ redeemed.quantity per MarketKey (oracle,expiry,strike,is_up).
import type { RawEvent } from './graphql';

export interface MarketKey {
  oracleId: string;
  expiry: string;
  strike: string;
  isUp: boolean;
}

export interface RawPosition {
  key: MarketKey;
  managerId: string; // the PredictManager that holds this position (redeem is owner-bound to it)
  netQty: bigint;
  costPaid: bigint;
  realizedPayout: bigint;
  lastDigest: string;
}

// manager_id is part of the identity: a position is redeemed against the specific manager that
// minted it, so positions across different managers must NOT merge even on the same market.
function keyOf(j: any): string {
  return `${j.oracle_id}|${j.expiry}|${j.strike}|${!!j.is_up}|${j.manager_id ?? ''}`;
}

export function reconstructPositions(minted: RawEvent[], redeemed: RawEvent[]): RawPosition[] {
  const acc = new Map<string, RawPosition>();
  const ensure = (j: any): RawPosition => {
    const k = keyOf(j);
    let p = acc.get(k);
    if (!p) {
      p = {
        key: { oracleId: j.oracle_id, expiry: String(j.expiry), strike: String(j.strike), isUp: !!j.is_up },
        managerId: String(j.manager_id ?? ''),
        netQty: 0n, costPaid: 0n, realizedPayout: 0n, lastDigest: '',
      };
      acc.set(k, p);
    }
    return p;
  };
  for (const e of minted) {
    const p = ensure(e.json);
    p.netQty += BigInt(e.json.quantity ?? 0);
    p.costPaid += BigInt(e.json.cost ?? 0);
    p.lastDigest = e.digest;
  }
  for (const e of redeemed) {
    const p = ensure(e.json);
    p.netQty -= BigInt(e.json.quantity ?? 0);
    p.realizedPayout += BigInt(e.json.payout ?? 0);
  }
  return [...acc.values()]
    .filter((p) => p.netQty > 0n)
    .sort((a, b) => (b.costPaid > a.costPaid ? 1 : b.costPaid < a.costPaid ? -1 : 0));
}
