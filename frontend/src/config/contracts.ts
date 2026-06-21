export const NETWORK = 'testnet';

// gRPC endpoint for the active network (sui-frontend skill authoritative value).
export const GRPC_URL = 'https://fullnode.testnet.sui.io:443';

// GraphQL endpoint for events (gRPC has no event-query; events go via GraphQL).
export const GRAPHQL_URL = 'https://graphql.testnet.sui.io/graphql';

// --- Packages (testnet, integration-verified 2026-06-03/08) ---
export const CAL_PACKAGE_ID = '0x91497fbf72b7c41a1584301d91b172db1dc4f58761a2a0d2f1c668d0cc97cbb8';
export const PREDICT_PACKAGE_ID = '0xf5ea2b3749c65d6e56507cc35388719aadb28f9cab873696a2f8687f5c785138';
export const PREDICT_OBJECT_ID = '0xc8736204d12f0a7277c86388a68bf8a194b0a14c5538ad13f22cbd8e2a38028a';
export const PREDICT_REGISTRY_ID = '0x43af14fed5480c20ff77e2263d5f794c35b9fab7e2212903127062f4fe2a6e64';
export const DUSDC_TYPE = '0xe95040085976bfd54a1a07225cd46c8a2b4e8e2b6732f140a0fc49850ba73e1a::dusdc::DUSDC';
export const CLOCK_ID = '0x6';

// --- CAL shared objects (created at publish init; from bet-driver integration, integration-verified) ---
export const FEATURED_REGISTRY_ID =
  import.meta.env?.VITE_FEATURED_REGISTRY_ID || '0x23c45a0e48f8e194c913ac6e59d2b549fca2413bf5744e157130c92fd257c834';
export const CURATOR_CAP_ID =
  import.meta.env?.VITE_CURATOR_CAP_ID || '0x615fbb027fe2acbd729c3e71f173ef8645186b486346607a2b263d015dc74541';
export const ATTENTION_INDEX_ID =
  import.meta.env?.VITE_ATTENTION_INDEX_ID || '0x2ff8bf7c05b93262cdda19a2be4e44c05fa87ede3c37a1760b8386ec42d3e024';

export const PREDICT_SERVER = 'https://predict-server.testnet.mystenlabs.com';
export const PREDICT_ORACLES_URL = `${PREDICT_SERVER}/oracles`;

// PredictManager is a SHARED object with an internal owner field — listOwnedObjects
// will NOT find it, so we cache its id per-address in localStorage (see useManager).
export const MANAGER_TYPE = `${PREDICT_PACKAGE_ID}::predict_manager::PredictManager`;

// --- Trading constants (verified via probe + move-notes) ---
export const DUSDC_DECIMALS = 6;
export const ORACLE_STALENESS_MS = 25_000; // mint requires oracle price < 25s old
export const CART_MAX = 3; // batch cap: 30s staleness compounds across N items
export const DEFAULT_FAUCET_DUSDC = 10; // server reserve transfer per new user
export const DEFAULT_QUANTITY = 100_000_000n; // 0.1 contract (1e9 scale); preview probe only — cancels out of the derived stake quantity

// --- Move call targets allowed through the sponsor (server-side allowlist mirror) ---
export const ALLOWED_MOVE_CALL_TARGETS = [
  `${PREDICT_PACKAGE_ID}::predict::create_manager`,
  `${PREDICT_PACKAGE_ID}::predict_manager::deposit`,
  `${PREDICT_PACKAGE_ID}::predict::mint`,
  `${CAL_PACKAGE_ID}::featured_market::record_bet_via`,
  `${CAL_PACKAGE_ID}::profile_nft::mint`,
];

// --- Auth / Enoki (client uses the PUBLIC key only; private key is server-side) ---
export const ENOKI_PUBLIC_KEY = import.meta.env?.VITE_ENOKI_PUBLIC_KEY || '';
export const GOOGLE_CLIENT_ID = import.meta.env?.VITE_GOOGLE_CLIENT_ID || '';
