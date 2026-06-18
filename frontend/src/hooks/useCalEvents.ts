// Global LivePulse feed of recent BetPlacedVia events (all users), polled.
import { useQuery } from '@tanstack/react-query';
import { fetchEventsByType } from '../lib/graphql';
import { CAL_PACKAGE_ID } from '../config/contracts';

export interface PulseEvent {
  user: string;
  oracleId: string;
  attentionSnapshot: number;
  digest: string;
  timestampMs: number;
}

const BET_VIA = `${CAL_PACKAGE_ID}::featured_market::BetPlacedVia`;

export function useCalEvents() {
  return useQuery({
    queryKey: ['calEvents'],
    refetchInterval: 15_000,
    queryFn: async (): Promise<PulseEvent[]> => {
      const evs = await fetchEventsByType(BET_VIA, { limit: 30 });
      return evs
        .map((e) => ({
          user: e.json.user ?? e.sender,
          oracleId: e.json.oracle_id ?? '',
          attentionSnapshot: Number(e.json.attention_snapshot ?? 0),
          digest: e.digest,
          timestampMs: e.timestampMs,
        }))
        .sort((a, b) => b.timestampMs - a.timestampMs);
    },
  });
}
