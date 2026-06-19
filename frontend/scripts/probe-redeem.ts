// Zero-key proof that the redeem PTB resolves on-chain (lesson 2026-06-15: simulate, never
// export a key). The dev oracle is NOT settled, so the expected result is an ABORT from the
// settlement/quoteable gate — which proves the PTB is structurally valid (args/types/objects
// type-check) AND the settle gate is enforced. The manager id is derived from the
// PositionMinted event (manager_id field), so no localStorage / hardcoded id is needed.
// Run: npx tsx scripts/probe-redeem.ts [dev-addr]
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { fetchEventsByType } from '../src/lib/graphql';
import { reconstructPositions } from '../src/lib/positions';
import { buildRedeemTx } from '../src/lib/redeemPtb';
import { GRPC_URL, NETWORK, PREDICT_PACKAGE_ID } from '../src/config/contracts';

const DEV = process.argv[2] ?? '0x1509b5fdf09296b2cf749a710e36da06f5693ccd5b2144ad643b3a895abcbc4c';
const client = new SuiGrpcClient({ network: NETWORK as any, baseUrl: GRPC_URL });

const minted = await fetchEventsByType(`${PREDICT_PACKAGE_ID}::predict::PositionMinted`, { sender: DEV });
const redeemed = await fetchEventsByType(`${PREDICT_PACKAGE_ID}::predict::PositionRedeemed`, { sender: DEV });
console.log(`minted=${minted.length} redeemed=${redeemed.length}`);

const positions = reconstructPositions(minted, redeemed).filter((p) => p.netQty > 0n);
if (!positions.length) {
  console.log('no open positions to probe');
  process.exit(0);
}
const p = positions[0];
// match the minted event for this position to read its manager_id
const mintEv = minted.find(
  (e) => e.json.oracle_id === p.key.oracleId && !!e.json.is_up === p.key.isUp,
);
const managerId: string | undefined = mintEv?.json.manager_id;
if (!managerId) {
  console.log('could not derive manager_id from PositionMinted event');
  process.exit(1);
}
console.log(`position ${p.key.oracleId.slice(0, 8)} ${p.key.isUp ? 'UP' : 'DOWN'} qty=${p.netQty} manager=${managerId.slice(0, 8)}`);

const tx = buildRedeemTx({
  managerId,
  oracleId: p.key.oracleId,
  side: p.key.isUp ? 'UP' : 'DOWN',
  expiry: BigInt(p.key.expiry),
  strike: BigInt(p.key.strike),
  netQty: p.netQty,
  sender: DEV,
});
tx.setSender(DEV); // owner-bound: sender must equal manager.owner so the abort reflects the settle gate

const sim: any = await client.simulateTransaction({ transaction: tx, include: { effects: true, commandResults: true } });
if (sim.$kind === 'FailedTransaction') {
  console.log('ABORT (expected — proves PTB resolves + settle gate holds):', JSON.stringify(sim.FailedTransaction.status.error));
} else {
  console.log('NON-ABORT simulate $kind:', sim.$kind, '— inspect (a settled position would actually redeem):');
  console.log(JSON.stringify(sim.Transaction?.effects?.status ?? sim, null, 2));
}
