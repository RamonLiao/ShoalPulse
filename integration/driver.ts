// CAL featured_market::feature() oracle-branch integration test (testnet).
// happy => execute on-chain, read back FeaturedMarket mirror fields.
// 4 failure branches => devInspect dry-run, assert MoveAbort code.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { SuiClient, getFullnodeUrl } from '@mysten/sui/client';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Secp256k1Keypair } from '@mysten/sui/keypairs/secp256k1';
import { Secp256r1Keypair } from '@mysten/sui/keypairs/secp256r1';
import { fromBase64 } from '@mysten/sui/utils';

const PKG = '0x91497fbf72b7c41a1584301d91b172db1dc4f58761a2a0d2f1c668d0cc97cbb8';
const REGISTRY = '0x23c45a0e48f8e194c913ac6e59d2b549fca2413bf5744e157130c92fd257c834';
const CURATOR = '0x615fbb027fe2acbd729c3e71f173ef8645186b486346607a2b263d015dc74541';
const ATTENTION = '0x2ff8bf7c05b93262cdda19a2be4e44c05fa87ede3c37a1760b8386ec42d3e024';
const CLOCK = '0x6';
const ACTIVE_ORACLE = '0x5169649f6bf3ba756bbbef3a90a8e0da60883bbd7f0bb0fcb8acc2321ef6d63d';
const SETTLED_ORACLE = '0x4ee464fa1c1a1ca9e25cd269970b99d5cf9f89224c606cbdf27e3c8a7620acc1';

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

// Build a feature() PTB with overridable params.
function buildFeatureTx(opts: {
  oracle: string; underlying: string; side: number; category: string;
}) {
  const tx = new Transaction();
  tx.moveCall({
    target: `${PKG}::featured_market::feature`,
    arguments: [
      tx.object(REGISTRY),
      tx.object(CURATOR),
      tx.object(opts.oracle),
      tx.pure.string(opts.underlying),
      tx.pure.u64(110_000_000_000_000n), // strike: stored only, not validated
      tx.pure.u8(opts.side),
      tx.pure.string(opts.category),
      tx.pure.string('Integration test narrative'),
      tx.object(ATTENTION),
      tx.object(CLOCK),
    ],
  });
  return tx;
}

function abortCode(effects: any): number | null {
  const err = effects?.status?.error ?? '';
  const m = /MoveAbort\([^)]*\)\s*,\s*(\d+)\)/.exec(err) ?? /, (\d+)\)/.exec(err);
  return m ? Number(m[1]) : null;
}

async function expectAbort(label: string, opts: any, want: number) {
  const tx = buildFeatureTx(opts);
  const r = await client.devInspectTransactionBlock({
    transactionBlock: tx,
    sender: process.env.ACTIVE_ADDR!,
  });
  const code = abortCode(r.effects);
  const ok = r.effects.status.status === 'failure' && code === want;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label}: want abort ${want}, got status=${r.effects.status.status} code=${code}`);
  if (!ok) console.log('   raw error:', r.effects.status.error);
  return ok;
}

async function happyPath(kp: any) {
  const tx = buildFeatureTx({ oracle: ACTIVE_ORACLE, underlying: 'BTC', side: 0, category: 'defi' });
  tx.setGasBudget(50_000_000);
  const res = await client.signAndExecuteTransaction({
    signer: kp, transaction: tx,
    options: { showEffects: true, showObjectChanges: true, showEvents: true },
  });
  if (res.effects?.status.status !== 'success') {
    console.log('[FAIL] happy: execution failed', res.effects?.status.error);
    return false;
  }
  const created = res.objectChanges?.find(
    (o: any) => o.type === 'created' && o.objectType?.endsWith('::featured_market::FeaturedMarket'),
  ) as any;
  if (!created) { console.log('[FAIL] happy: no FeaturedMarket created'); return false; }

  await client.waitForTransaction({ digest: res.digest }); // read-after-write consistency
  // read back, assert oracle-sourced mirror fields
  const fm = await client.getObject({ id: created.objectId, options: { showContent: true } });
  const fields = (fm.data?.content as any)?.fields ?? {};
  const oracle = await client.getObject({ id: ACTIVE_ORACLE, options: { showContent: true } });
  const oFields = (oracle.data?.content as any)?.fields ?? {};

  const mirrorOracleId = fields.oracle_id;
  const mirrorExpiry = fields.expiry_ms;
  const oracleExpiry = oFields.expiry ?? oFields.expiry_ms ?? oFields.expiration;
  const idOk = mirrorOracleId === ACTIVE_ORACLE;
  const expiryOk = String(mirrorExpiry) === String(oracleExpiry);
  const ok = idOk && expiryOk;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] happy: FeaturedMarket=${created.objectId}`);
  console.log(`   oracle_id mirror: ${mirrorOracleId} (==oracle ${idOk})`);
  console.log(`   expiry mirror: ${mirrorExpiry} vs oracle ${oracleExpiry} (${expiryOk})`);
  console.log(`   tx: ${res.digest}`);
  return ok;
}

(async () => {
  const kp = loadActiveKeypair();
  console.log('signer:', kp.toSuiAddress());
  const results: boolean[] = [];
  // failure branches first (no gas, dry-run). assert order: side(104)->category(105)->underlying(101)->expiry(102)
  results.push(await expectAbort('EInvalidSide(104)',     { oracle: ACTIVE_ORACLE,  underlying: 'BTC', side: 2, category: 'defi' }, 104));
  results.push(await expectAbort('EInvalidCategory(105)', { oracle: ACTIVE_ORACLE,  underlying: 'BTC', side: 0, category: 'garbage' }, 105));
  results.push(await expectAbort('EOracleMismatch(101)',  { oracle: ACTIVE_ORACLE,  underlying: 'ETH', side: 0, category: 'defi' }, 101));
  results.push(await expectAbort('EAlreadyExpired(102)',  { oracle: SETTLED_ORACLE, underlying: 'BTC', side: 0, category: 'defi' }, 102));
  results.push(await happyPath(kp));

  const passed = results.filter(Boolean).length;
  console.log(`\n=== ${passed}/${results.length} branches PASS ===`);
  process.exit(passed === results.length ? 0 : 1);
})();
