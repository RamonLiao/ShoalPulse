// CAL end-to-end real-bet integration (testnet).
//
// Proves spec §11 BLOCKING item: a real `predict::mint` signed on-chain, with
// `featured_market::record_bet_via` as an atomic sibling call in the SAME PTB.
//
// Flow:
//   tx1: predict::create_manager + featured_market::feature()  -> manager id + FeaturedMarket id
//   tx2 (the star): deposit<DUSDC> + market_key::up + mint<DUSDC> + record_bet_via  (one atomic PTB)
//   assert: PositionMinted (Predict) AND BetPlacedVia (CAL) both emitted, same digest.
//
// 30s staleness window: the bet PTB re-fetches the freshest live oracle right
// before signing; the Block Scholes keeper updates BTC oracles every ~16s.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { SuiClient, getFullnodeUrl } from '@mysten/sui/client';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Secp256k1Keypair } from '@mysten/sui/keypairs/secp256k1';
import { Secp256r1Keypair } from '@mysten/sui/keypairs/secp256r1';
import { fromBase64, normalizeSuiAddress } from '@mysten/sui/utils';
import { bcs } from '@mysten/sui/bcs';

// --- CAL package (deployed, see progress.md) ---
const CAL_PKG = '0x91497fbf72b7c41a1584301d91b172db1dc4f58761a2a0d2f1c668d0cc97cbb8';
const REGISTRY = '0x23c45a0e48f8e194c913ac6e59d2b549fca2413bf5744e157130c92fd257c834';
const CURATOR = '0x615fbb027fe2acbd729c3e71f173ef8645186b486346607a2b263d015dc74541';
const ATTENTION = '0x2ff8bf7c05b93262cdda19a2be4e44c05fa87ede3c37a1760b8386ec42d3e024';
// --- DeepBook Predict (testnet) ---
const PREDICT_PKG = '0xf5ea2b3749c65d6e56507cc35388719aadb28f9cab873696a2f8687f5c785138';
const PREDICT_OBJ = '0xc8736204d12f0a7277c86388a68bf8a194b0a14c5538ad13f22cbd8e2a38028a';
const DUSDC = '0xe95040085976bfd54a1a07225cd46c8a2b4e8e2b6732f140a0fc49850ba73e1a::dusdc::DUSDC';
const CLOCK = '0x6';
const ORACLES_URL = 'https://predict-server.testnet.mystenlabs.com/oracles';

const QUANTITY = 100_000_000n; // 0.1 contract (1e9 scale); previewed before mint
const SIDE_IS_UP = true;       // betting BTC above strike
const CATEGORY = 'defi';

const client = new SuiClient({ url: getFullnodeUrl('testnet') });

function loadActiveKeypair() {
  const active = process.env.ACTIVE_ADDR!;
  const ks: string[] = JSON.parse(readFileSync(`${homedir()}/.sui/sui_config/sui.keystore`, 'utf8'));
  for (const b64 of ks) {
    const raw = fromBase64(b64);
    const flag = raw[0];
    const sk = raw.slice(1);
    let kp;
    if (flag === 0x00) kp = Ed25519Keypair.fromSecretKey(sk);
    else if (flag === 0x01) kp = Secp256k1Keypair.fromSecretKey(sk);
    else if (flag === 0x02) kp = Secp256r1Keypair.fromSecretKey(sk);
    else continue;
    if (kp.toSuiAddress() === active) return kp;
  }
  throw new Error('no keypair matches active address ' + active);
}

type OracleInfo = { oracle_id: string; expiry: number; min_strike: number; tick_size: number; spot: number };

// Fetch a live BTC oracle and read its on-chain freshness + spot to pick a strike.
async function freshestLiveOracle(): Promise<OracleInfo> {
  const res = await fetch(ORACLES_URL).then((r) => r.json());
  const arr: any[] = Array.isArray(res) ? res : res.oracles ?? res.data ?? [];
  const now = Date.now();
  const candidates = arr.filter(
    (o) => o.underlying_asset === 'BTC' && o.status === 'active' && !o.settlement_price && o.expiry > now,
  );
  if (!candidates.length) throw new Error('no active BTC oracle from predict-server');

  // Probe on-chain for the one with the freshest price update (<30s staleness).
  for (const c of candidates) {
    const obj = await client.getObject({ id: c.oracle_id, options: { showContent: true } });
    const f = (obj.data?.content as any)?.fields;
    if (!f) continue;
    const ts = Number(f.timestamp);
    const age = (Date.now() - ts) / 1000;
    if (age < 25) {
      const spot = Number(f.prices?.fields?.spot ?? f.prices?.fields?.spot_price ?? 0);
      console.log(`  picked oracle ${c.oracle_id} ts-age=${age.toFixed(1)}s spot=$${(spot / 1e9).toFixed(0)}`);
      return { oracle_id: c.oracle_id, expiry: Number(f.expiry), min_strike: Number(c.min_strike), tick_size: Number(c.tick_size), spot };
    }
  }
  throw new Error('no oracle within 25s staleness window — keeper may be down');
}

// Re-read a specific oracle on-chain, assert it is still within the staleness
// window, and return fresh spot/expiry. Used by the bet tx so the mint targets
// the SAME oracle the FeaturedMarket points at (end-to-end consistency).
async function refreshOracle(oracleId: string, min_strike: number, tick_size: number): Promise<OracleInfo> {
  const obj = await client.getObject({ id: oracleId, options: { showContent: true } });
  const f = (obj.data?.content as any)?.fields;
  if (!f) throw new Error('cannot read oracle ' + oracleId);
  const age = (Date.now() - Number(f.timestamp)) / 1000;
  if (age >= 25) throw new Error(`oracle ${oracleId} stale (${age.toFixed(1)}s) — keeper down or too slow`);
  const spot = Number(f.prices?.fields?.spot ?? f.prices?.fields?.spot_price ?? 0);
  return { oracle_id: oracleId, expiry: Number(f.expiry), min_strike, tick_size, spot };
}

// ATM-ish strike snapped to grid (>= spot, on the tick from min_strike).
function pickStrike(o: OracleInfo): bigint {
  const min = BigInt(o.min_strike);
  const tick = BigInt(o.tick_size);
  const spot = BigInt(Math.floor(o.spot));
  const steps = (spot - min + tick - 1n) / tick; // ceil to >= spot
  return min + steps * tick;
}

function addMarketKeyUp(tx: Transaction, oracleId: string, expiry: bigint, strike: bigint) {
  return tx.moveCall({
    target: `${PREDICT_PKG}::market_key::${SIDE_IS_UP ? 'up' : 'down'}`,
    arguments: [tx.pure.id(oracleId), tx.pure.u64(expiry), tx.pure.u64(strike)],
  });
}

// devInspect predict::get_trade_amounts -> (mint_cost, redeem_payout) in DUSDC raw units.
async function previewCost(oracleId: string, expiry: bigint, strike: bigint): Promise<bigint> {
  const tx = new Transaction();
  const key = addMarketKeyUp(tx, oracleId, expiry, strike);
  tx.moveCall({
    target: `${PREDICT_PKG}::predict::get_trade_amounts`,
    arguments: [tx.object(PREDICT_OBJ), tx.object(oracleId), key, tx.pure.u64(QUANTITY), tx.object(CLOCK)],
  });
  const r = await client.devInspectTransactionBlock({ transactionBlock: tx, sender: process.env.ACTIVE_ADDR! });
  if (r.effects.status.status !== 'success') {
    throw new Error('get_trade_amounts devInspect failed: ' + r.effects.status.error);
  }
  const rv = r.results?.at(-1)?.returnValues;
  if (!rv || rv.length < 1) throw new Error('no return values from get_trade_amounts');
  const cost = bcs.u64().parse(Uint8Array.from(rv[0][0]));
  return BigInt(cost);
}

// tx1: create PredictManager (shared) + feature() the same oracle.
async function setupTx(kp: any, o: OracleInfo, strike: bigint) {
  const tx = new Transaction();
  tx.moveCall({ target: `${PREDICT_PKG}::predict::create_manager` });
  tx.moveCall({
    target: `${CAL_PKG}::featured_market::feature`,
    arguments: [
      tx.object(REGISTRY),
      tx.object(CURATOR),
      tx.object(o.oracle_id),
      tx.pure.string('BTC'),
      tx.pure.u64(strike),
      tx.pure.u8(SIDE_IS_UP ? 0 : 1),
      tx.pure.string(CATEGORY),
      tx.pure.string('E2E real-bet narrative'),
      tx.object(ATTENTION),
      tx.object(CLOCK),
    ],
  });
  tx.setGasBudget(80_000_000);
  const res = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    options: { showEffects: true, showObjectChanges: true },
  });
  if (res.effects?.status.status !== 'success') throw new Error('setup tx failed: ' + res.effects?.status.error);
  const oc = res.objectChanges ?? [];
  const manager = oc.find((c: any) => c.type === 'created' && c.objectType?.includes('::predict_manager::PredictManager')) as any;
  const market = oc.find((c: any) => c.type === 'created' && c.objectType?.endsWith('::featured_market::FeaturedMarket')) as any;
  if (!manager) throw new Error('no PredictManager created');
  if (!market) throw new Error('no FeaturedMarket created');
  await client.waitForTransaction({ digest: res.digest });
  console.log(`  manager=${manager.objectId}`);
  console.log(`  featuredMarket=${market.objectId}`);
  console.log(`  setup tx: ${res.digest}`);
  return { managerId: manager.objectId as string, marketId: market.objectId as string };
}

async function pickDusdcCoin(owner: string): Promise<string> {
  const { data } = await client.getCoins({ owner, coinType: DUSDC });
  if (!data.length) throw new Error('no DUSDC coins owned');
  return data[0].coinObjectId;
}

// tx2 (the star): deposit + mint + record_bet_via, all atomic.
async function betTx(kp: any, managerId: string, marketId: string, setupOracle: OracleInfo, setupStrike: bigint) {
  // Re-read the SAME oracle the FeaturedMarket points at, assert still fresh.
  const o = await refreshOracle(setupOracle.oracle_id, setupOracle.min_strike, setupOracle.tick_size);
  const expiry = BigInt(o.expiry);
  const strike = setupStrike; // same (oracle, strike) as the FeaturedMarket card
  const cost = await previewCost(o.oracle_id, expiry, strike);
  const deposit = cost + cost / 5n + 1_000_000n; // cost + 20% + 1 DUSDC buffer
  console.log(`  strike=$${(Number(strike) / 1e9).toFixed(0)} qty=${QUANTITY} previewCost=${cost} (raw DUSDC) deposit=${deposit}`);

  const owner = kp.toSuiAddress();
  const dusdc = await pickDusdcCoin(owner);

  const tx = new Transaction();
  const [funding] = tx.splitCoins(tx.object(dusdc), [tx.pure.u64(deposit)]);
  tx.moveCall({
    target: `${PREDICT_PKG}::predict_manager::deposit`,
    typeArguments: [DUSDC],
    arguments: [tx.object(managerId), funding],
  });
  const key = addMarketKeyUp(tx, o.oracle_id, expiry, strike);
  tx.moveCall({
    target: `${PREDICT_PKG}::predict::mint`,
    typeArguments: [DUSDC],
    arguments: [
      tx.object(PREDICT_OBJ),
      tx.object(managerId),
      tx.object(o.oracle_id),
      key,
      tx.pure.u64(QUANTITY),
      tx.object(CLOCK),
    ],
  });
  tx.moveCall({
    target: `${CAL_PKG}::featured_market::record_bet_via`,
    arguments: [tx.object(marketId)],
  });
  tx.setGasBudget(100_000_000);

  const res = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    options: { showEffects: true, showEvents: true },
  });
  if (res.effects?.status.status !== 'success') {
    console.log('[FAIL] bet PTB failed:', res.effects?.status.error);
    return false;
  }
  const events = res.events ?? [];
  const minted = events.find((e) => e.type.includes('::predict::PositionMinted'));
  const via = events.find((e) => e.type.endsWith('::featured_market::BetPlacedVia'));
  const mintedOk = !!minted;
  const viaOk = !!via;
  const viaMarketOk =
    via && normalizeSuiAddress((via.parsedJson as any).featured_market_id) === normalizeSuiAddress(marketId);

  console.log(`  bet tx: ${res.digest}`);
  console.log(`  PositionMinted emitted: ${mintedOk}`);
  if (minted) console.log(`    cost=${(minted.parsedJson as any).cost} ask=${(minted.parsedJson as any).ask_price} qty=${(minted.parsedJson as any).quantity}`);
  console.log(`  BetPlacedVia emitted: ${viaOk} (market matches: ${viaMarketOk})`);
  const ok = mintedOk && viaOk && viaMarketOk;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] atomic mint + record_bet_via`);
  return ok;
}

(async () => {
  const kp = loadActiveKeypair();
  process.env.ACTIVE_ADDR ??= kp.toSuiAddress();
  console.log('signer:', kp.toSuiAddress());

  console.log('\n[1/2] setup: create_manager + feature()');
  const oSetup = await freshestLiveOracle();
  const strikeSetup = pickStrike(oSetup);
  const { managerId, marketId } = await setupTx(kp, oSetup, strikeSetup);

  console.log('\n[2/2] atomic real bet: deposit + mint + record_bet_via');
  const ok = await betTx(kp, managerId, marketId, oSetup, strikeSetup);

  console.log(`\n=== ${ok ? '1/1 PASS' : '0/1 FAIL'} ===`);
  process.exit(ok ? 0 : 1);
})();
