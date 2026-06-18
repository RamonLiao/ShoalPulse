// Probe the live testnet GraphQL events shape BEFORE coding the real client.
// Run: npx tsx scripts/probe-events.ts <senderAddress>
import { SuiGraphQLClient } from '@mysten/sui/graphql';

const URL = 'https://graphql.testnet.sui.io/graphql';
const PREDICT = '0xf5ea2b3749c65d6e56507cc35388719aadb28f9cab873696a2f8687f5c785138';
const sender = process.argv[2];

const gql = new SuiGraphQLClient({ url: URL, network: 'testnet' as any });

const Q = `
query Ev($type: String!, $sender: SuiAddress, $after: String) {
  events(filter: { type: $type, sender: $sender }, first: 20, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      transaction { digest }
      sender { address }
      timestamp
      contents { type { repr } json }
    }
  }
}`;

const r = await gql.query({
  query: Q,
  variables: { type: `${PREDICT}::predict::PositionMinted`, sender, after: null },
});
console.log('errors:', JSON.stringify(r.errors, null, 2));
console.log('data:', JSON.stringify(r.data, null, 2));
