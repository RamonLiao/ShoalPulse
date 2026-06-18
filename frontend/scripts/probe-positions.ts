// End-to-end read-path proof (no key). Run: npx tsx scripts/probe-positions.ts 0x<dev-addr>
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { fetchEventsByType } from '../src/lib/graphql';
import { reconstructPositions } from '../src/lib/positions';
import { readOracleSettlement, previewPayout } from '../src/lib/oracles';
import { GRPC_URL, NETWORK, PREDICT_PACKAGE_ID } from '../src/config/contracts';

const addr = process.argv[2];
const client = new SuiGrpcClient({ network: NETWORK as any, baseUrl: GRPC_URL });

const minted = await fetchEventsByType(`${PREDICT_PACKAGE_ID}::predict::PositionMinted`, { sender: addr });
const redeemed = await fetchEventsByType(`${PREDICT_PACKAGE_ID}::predict::PositionRedeemed`, { sender: addr });
console.log(`minted=${minted.length} redeemed=${redeemed.length}`);
const pos = reconstructPositions(minted, redeemed);
for (const p of pos) {
  const s = await readOracleSettlement(client, p.key.oracleId);
  let payout = 'n/a';
  try {
    payout = (
      await previewPayout(
        client,
        { oracleId: p.key.oracleId, expiry: BigInt(p.key.expiry), strike: BigInt(p.key.strike), side: p.key.isUp ? 'UP' : 'DOWN' },
        p.netQty,
      )
    ).toString();
  } catch (e) {
    payout = 'FAIL';
  }
  console.log(`  ${p.key.oracleId.slice(0, 8)} ${p.key.isUp ? 'UP' : 'DOWN'} strike=${p.key.strike} qty=${p.netQty} cost=${p.costPaid} settled=${s.settled} payout=${payout}`);
}
