// Events read path. gRPC has no event query, so events go via GraphQL.
// SuiGraphQLClient API verified against installed client.d.mts (2.17):
//   new SuiGraphQLClient({ url, network }) → .query({ query, variables }) → { data, errors }
// Schema verified live against graphql.testnet.sui.io (2026-06-18):
//   EventFilter field is `type` (NOT `eventType`); Event has `transaction { digest }`
//   (NOT `transactionBlock`), `sender { address }`, `timestamp` (ISO DateTime),
//   `contents { type { repr } json }`.
import { SuiGraphQLClient } from '@mysten/sui/graphql';
import { GRAPHQL_URL, NETWORK } from '../config/contracts';

export const gql = new SuiGraphQLClient({ url: GRAPHQL_URL, network: NETWORK as any });

export interface RawEvent {
  digest: string;
  sender: string;
  type: string;
  json: any;
  timestampMs: number;
}

const EVENTS_QUERY = `
query Ev($type: String!, $sender: SuiAddress, $after: String) {
  events(filter: { type: $type, sender: $sender }, first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      transaction { digest }
      sender { address }
      timestamp
      contents { type { repr } json }
    }
  }
}`;

// Paginates the full event set for `type` (optionally filtered by sender).
export async function fetchEventsByType(
  type: string,
  opts: { sender?: string; limit?: number } = {},
): Promise<RawEvent[]> {
  const out: RawEvent[] = [];
  let after: string | null = null;
  const hardCap = opts.limit ?? 500; // backstop; surfaced if hit
  for (let page = 0; page < 50; page++) {
    const r: any = await gql.query({
      query: EVENTS_QUERY,
      variables: { type, sender: opts.sender ?? null, after },
    });
    if (r.errors?.length) throw new Error(`GraphQL events query failed: ${r.errors[0].message}`);
    const conn = r.data?.events;
    for (const n of conn?.nodes ?? []) {
      out.push({
        digest: n.transaction?.digest ?? '',
        sender: n.sender?.address ?? '',
        type: n.contents?.type?.repr ?? type,
        json: n.contents?.json ?? {},
        timestampMs: n.timestamp ? Number(new Date(n.timestamp)) : 0,
      });
      if (out.length >= hardCap) return out;
    }
    if (!conn?.pageInfo?.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }
  return out;
}
