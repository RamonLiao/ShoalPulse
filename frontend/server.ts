import dotenv from 'dotenv';
dotenv.config({ path: ['.env.local', '.env'] }); // .env.local holds the real secrets (gitignored)
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { EnokiClient } from '@mysten/enoki';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { isValidSuiAddress } from '@mysten/sui/utils';

// --- On-chain constants (mirror src/config/contracts.ts) ---
const CAL_PACKAGE_ID = '0x91497fbf72b7c41a1584301d91b172db1dc4f58761a2a0d2f1c668d0cc97cbb8';
const PREDICT_PACKAGE_ID = '0xf5ea2b3749c65d6e56507cc35388719aadb28f9cab873696a2f8687f5c785138';
const FEATURED_REGISTRY_ID = '0x23c45a0e48f8e194c913ac6e59d2b549fca2413bf5744e157130c92fd257c834';
const CURATOR_CAP_ID = '0x615fbb027fe2acbd729c3e71f173ef8645186b486346607a2b263d015dc74541';
const ATTENTION_INDEX_ID = '0x2ff8bf7c05b93262cdda19a2be4e44c05fa87ede3c37a1760b8386ec42d3e024';
const DUSDC_TYPE = '0xe95040085976bfd54a1a07225cd46c8a2b4e8e2b6732f140a0fc49850ba73e1a::dusdc::DUSDC';
const CLOCK_ID = '0x6';
const GRPC_URL = 'https://fullnode.testnet.sui.io:443';

// Server-side sponsor allowlist. The sponsor gas wallet only ever pays for these exact
// Move calls — never blind-sign arbitrary txs (spec §7.3), or the gas wallet gets drained.
const ALLOWED_MOVE_CALL_TARGETS = [
  `${PREDICT_PACKAGE_ID}::predict::create_manager`,
  `${PREDICT_PACKAGE_ID}::predict_manager::deposit`,
  `${PREDICT_PACKAGE_ID}::predict::mint`,
  `${PREDICT_PACKAGE_ID}::predict::redeem`,
  `${PREDICT_PACKAGE_ID}::predict_manager::balance`,
  `${PREDICT_PACKAGE_ID}::predict_manager::withdraw`,
  `${CAL_PACKAGE_ID}::featured_market::record_bet_via`,
  `${CAL_PACKAGE_ID}::profile_nft::mint`,
];

// Faucet: there is no public DUSDC faucet, so the server transfers from a reserve wallet.
const FAUCET_DUSDC_RAW = 20_000_000n; // 20 DUSDC (6 decimals) — covers a full 3-item cart (15 stake + ~30% deposit buffer)
const FAUCET_COOLDOWN_MS = 6 * 60 * 60 * 1000; // one drip per address per 6h

// Crude per-IP rate limit (demo-grade). Swap for a real limiter in production.
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 20;
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > RATE_MAX;
}

const faucetLast = new Map<string, number>(); // address → last drip ms
const featureCache = new Map<string, string>(); // `${oracleId}:${strike}:${isUp}` → marketId

// Serializes reserve-signed txs (faucet + feature). Concurrent requests would otherwise
// pick the SAME reserve coin / build conflicting txs from one address → Sui equivocation
// locks the objects. Promise-chain mutex keeps reserve signing strictly sequential. (review C3)
let reserveChain: Promise<unknown> = Promise.resolve();
function withReserveLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = reserveChain.then(fn, fn);
  reserveChain = next.catch(() => {});
  return next;
}

async function startServer() {
  const app = express();
  const PORT = 3000;
  app.use(express.json({ limit: '256kb' }));

  const enokiApiKey = process.env.ENOKI_API_KEY;
  const enokiClient = enokiApiKey ? new EnokiClient({ apiKey: enokiApiKey }) : null;

  // Dedicated server account: holds the DUSDC reserve + the CuratorCap. dev main-account
  // key is never exposed (plan: 專建 reserve 帳號).
  const serverKey = process.env.SERVER_PRIVATE_KEY;
  const serverSigner = serverKey ? Ed25519Keypair.fromSecretKey(serverKey) : null;
  const suiClient = new SuiGrpcClient({ network: 'testnet', baseUrl: GRPC_URL });

  // Step 1: build a sponsored tx. Client sends the transaction KIND bytes + its sender.
  // Security posture (demo): Enoki enforces `allowedMoveCallTargets` + `allowedAddresses`
  // server-side, so the sponsor can only ever pay for the listed CAL/Predict calls on the
  // caller's own behalf. Residual exposure is gas-pool drain via allowed calls, capped by
  // the Enoki project budget — acceptable since CAL holds no funds (threat-model posture).
  // Production: also decode the kind bytes here and cap command count / mint quantity.
  app.post('/api/sponsor', async (req, res) => {
    try {
      if (!enokiClient) return res.status(500).json({ error: 'ENOKI_API_KEY is not configured' });
      const ip = req.ip ?? 'unknown';
      if (rateLimited(ip)) return res.status(429).json({ error: 'Rate limit exceeded' });

      const { transactionKindBytes, sender } = req.body ?? {};
      if (typeof transactionKindBytes !== 'string' || typeof sender !== 'string') {
        return res.status(400).json({ error: 'transactionKindBytes and sender are required' });
      }

      const sponsored = await enokiClient.createSponsoredTransaction({
        network: 'testnet',
        transactionKindBytes,
        sender,
        allowedAddresses: [sender],
        allowedMoveCallTargets: ALLOWED_MOVE_CALL_TARGETS,
      });
      res.json(sponsored); // { bytes, digest }
    } catch (error) {
      console.error('sponsor error:', error);
      res.status(500).json({ error: 'Failed to sponsor transaction' });
    }
  });

  // Step 2: execute. Client returns the user signature over the sponsored bytes.
  app.post('/api/execute', async (req, res) => {
    try {
      if (!enokiClient) return res.status(500).json({ error: 'ENOKI_API_KEY is not configured' });
      const { digest, signature } = req.body ?? {};
      if (typeof digest !== 'string' || typeof signature !== 'string') {
        return res.status(400).json({ error: 'digest and signature are required' });
      }
      const result = await enokiClient.executeSponsoredTransaction({ digest, signature });
      res.json(result); // { digest }
    } catch (error) {
      console.error('execute error:', error);
      res.status(500).json({ error: 'Failed to execute sponsored transaction' });
    }
  });

  // Faucet: transfer a fixed DUSDC drip from the reserve wallet to a new user.
  app.post('/api/faucet', async (req, res) => {
    try {
      if (!serverSigner) return res.status(500).json({ error: 'SERVER_PRIVATE_KEY is not configured' });
      const ip = req.ip ?? 'unknown';
      if (rateLimited(ip)) return res.status(429).json({ error: 'Rate limit exceeded' });

      const { address } = req.body ?? {};
      if (typeof address !== 'string' || !isValidSuiAddress(address)) {
        return res.status(400).json({ error: 'valid address is required' });
      }
      const now = Date.now();
      const last = faucetLast.get(address) ?? 0;
      if (now - last < FAUCET_COOLDOWN_MS) {
        return res.status(409).json({ error: 'Faucet cooldown active for this address' });
      }

      // Reserve coin selection + signing must be serialized to avoid equivocation. (review C3)
      const result = await withReserveLock(async () => {
        const reserve = serverSigner.toSuiAddress();
        const { objects: coins } = await suiClient.listCoins({ owner: reserve, coinType: DUSDC_TYPE });
        const funded = coins.find((c) => BigInt(c.balance) >= FAUCET_DUSDC_RAW);
        if (!funded) return null;

        const tx = new Transaction();
        tx.setSender(reserve);
        const [drip] = tx.splitCoins(tx.object(funded.objectId), [tx.pure.u64(FAUCET_DUSDC_RAW)]);
        tx.transferObjects([drip], tx.pure.address(address));
        return suiClient.signAndExecuteTransaction({ transaction: tx, signer: serverSigner, include: { effects: true } });
      });
      if (!result) return res.status(503).json({ error: 'Faucet reserve depleted' });
      if (result.$kind !== 'Transaction') {
        return res.status(500).json({ error: 'faucet tx failed' });
      }
      faucetLast.set(address, now);
      res.json({ digest: result.Transaction.digest });
    } catch (error) {
      console.error('faucet error:', error);
      res.status(500).json({ error: 'Failed to drip DUSDC' });
    }
  });

  // Just-in-time feature(): server (CuratorCap holder) seeds a FeaturedMarket for a fresh
  // oracle so the client can attach record_bet_via. Cached by (oracle,strike,isUp) to avoid
  // object proliferation within an oracle's lifetime.
  app.post('/api/feature', async (req, res) => {
    try {
      if (!serverSigner) return res.status(500).json({ error: 'SERVER_PRIVATE_KEY is not configured' });
      const ip = req.ip ?? 'unknown';
      if (rateLimited(ip)) return res.status(429).json({ error: 'Rate limit exceeded' });

      const { oracleId, strike, isUp, category, narrative } = req.body ?? {};
      if (typeof oracleId !== 'string' || !isValidSuiAddress(oracleId) || typeof strike !== 'string') {
        return res.status(400).json({ error: 'oracleId and strike are required' });
      }
      const cacheKey = `${oracleId}:${strike}:${isUp ? 1 : 0}`;
      const cached = featureCache.get(cacheKey);
      if (cached) return res.json({ marketId: cached });

      // Validate the oracle exists before spending reserve gas on a feature() tx — stops
      // attackers spamming arbitrary ids to drain gas / litter FeaturedMarkets. (review W6)
      const oracle = await suiClient.getObject({ objectId: oracleId, include: {} }).catch(() => null);
      if (!oracle?.object?.type?.includes('::oracle::')) {
        return res.status(400).json({ error: 'unknown oracle' });
      }

      const result = await withReserveLock(() => {
        const tx = new Transaction();
        tx.setSender(serverSigner.toSuiAddress());
        tx.moveCall({
          target: `${CAL_PACKAGE_ID}::featured_market::feature`,
          arguments: [
            tx.object(FEATURED_REGISTRY_ID),
            tx.object(CURATOR_CAP_ID),
            tx.object(oracleId),
            tx.pure.string('BTC'),
            tx.pure.u64(BigInt(strike)),
            tx.pure.u8(isUp ? 0 : 1),
            tx.pure.string(typeof category === 'string' ? category : 'defi'),
            tx.pure.string(typeof narrative === 'string' ? narrative.slice(0, 256) : ''),
            tx.object(ATTENTION_INDEX_ID),
            tx.object(CLOCK_ID),
          ],
        });
        return suiClient.signAndExecuteTransaction({
          transaction: tx,
          signer: serverSigner,
          include: { effects: true, objectTypes: true },
        });
      });
      if (result.$kind !== 'Transaction') {
        return res.status(500).json({ error: 'feature tx failed' });
      }
      const objectTypes = (result.Transaction.objectTypes ?? {}) as Record<string, string>;
      const created = (result.Transaction.effects?.changedObjects ?? []).find(
        (o) => o.idOperation === 'Created' && objectTypes[o.objectId]?.endsWith('::featured_market::FeaturedMarket'),
      );
      if (!created) return res.status(500).json({ error: 'no FeaturedMarket created' });

      featureCache.set(cacheKey, created.objectId);
      res.json({ marketId: created.objectId });
    } catch (error) {
      console.error('feature error:', error);
      res.status(500).json({ error: 'Failed to feature market' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
