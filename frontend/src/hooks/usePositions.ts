// Read-only portfolio: GraphQL events → reconstruct → per-position oracle settle + payout.
// Single-position failures degrade gracefully (allSettled), never blank the list.
import { useQuery } from '@tanstack/react-query';
import { useCurrentClient, useCurrentAccount } from '@mysten/dapp-kit-react';
import { fetchEventsByType } from '../lib/graphql';
import { reconstructPositions, type MarketKey } from '../lib/positions';
import { readOracleSettlement, previewPayout } from '../lib/oracles';
import { PREDICT_PACKAGE_ID } from '../config/contracts';

export interface UiPosition {
  key: MarketKey;
  managerId: string; // manager that holds this position; redeem targets it directly (owner-bound)
  netQty: bigint;
  costPaid: bigint;
  bucket: 'open' | 'settled' | 'unknown';
  estPayout: bigint | null;
  isUp: boolean;
}

const MINTED = `${PREDICT_PACKAGE_ID}::predict::PositionMinted`;
const REDEEMED = `${PREDICT_PACKAGE_ID}::predict::PositionRedeemed`;

export function usePositions() {
  const client = useCurrentClient();
  const account = useCurrentAccount();
  const addr = account?.address;

  return useQuery({
    queryKey: ['positions', addr],
    enabled: !!addr,
    refetchInterval: 30_000,
    queryFn: async (): Promise<UiPosition[]> => {
      const [minted, redeemed] = await Promise.all([
        fetchEventsByType(MINTED, { sender: addr }),
        fetchEventsByType(REDEEMED, { sender: addr }),
      ]);
      const raw = reconstructPositions(minted, redeemed);

      const enriched = await Promise.allSettled(
        raw.map(async (p): Promise<UiPosition> => {
          const m = {
            oracleId: p.key.oracleId,
            expiry: BigInt(p.key.expiry),
            strike: BigInt(p.key.strike),
            side: p.key.isUp ? ('UP' as const) : ('DOWN' as const),
          };
          const settle = await readOracleSettlement(client, p.key.oracleId);
          let estPayout: bigint | null = null;
          try {
            estPayout = await previewPayout(client, m, p.netQty);
          } catch {
            estPayout = null; // fallback: UI shows costPaid
          }
          return {
            key: p.key,
            managerId: p.managerId,
            netQty: p.netQty,
            costPaid: p.costPaid,
            bucket: settle.settled ? 'settled' : 'open',
            estPayout,
            isUp: p.key.isUp,
          };
        }),
      );

      return enriched.map((r, i) =>
        r.status === 'fulfilled'
          ? r.value
          : {
              key: raw[i].key, managerId: raw[i].managerId, netQty: raw[i].netQty, costPaid: raw[i].costPaid,
              bucket: 'unknown' as const, estPayout: null, isUp: raw[i].key.isUp,
            },
      );
    },
  });
}
