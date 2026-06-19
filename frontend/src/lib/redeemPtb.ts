// Builds the atomic redeem PTB: cash a settled predict position out to the wallet.
//   redeem<DUSDC>(predict, manager, oracle, key, netQty, clock)  // payout → manager balance
//   bal  = predict_manager::balance<DUSDC>(manager)              // raw Result handle
//   coin = predict_manager::withdraw<DUSDC>(manager, bal)        // sweep ALL idle balance
//   transferObjects([coin], sender)                              // native, not a moveCall
// redeem/withdraw are owner-bound: sender must equal manager.owner (the zkLogin address).
import { Transaction } from '@mysten/sui/transactions';
import type { Side } from './oracles';
import { marketKeyCall } from './oracles';
import { PREDICT_PACKAGE_ID, PREDICT_OBJECT_ID, DUSDC_TYPE, CLOCK_ID } from '../config/contracts';

export interface RedeemPtbParams {
  managerId: string;
  oracleId: string;
  side: Side;
  expiry: bigint;
  strike: bigint;
  netQty: bigint;
  sender: string;
}

export function buildRedeemTx({ managerId, oracleId, side, expiry, strike, netQty, sender }: RedeemPtbParams): Transaction {
  if (!managerId) throw new Error('redeem: missing managerId');
  if (!oracleId) throw new Error('redeem: missing oracleId');
  if (netQty <= 0n) throw new Error('redeem: netQty must be positive');

  const tx = new Transaction();
  const manager = tx.object(managerId); // one shared handle reused by all 3 calls
  const key = marketKeyCall(tx, { oracleId, expiry, strike, side });

  tx.moveCall({
    target: `${PREDICT_PACKAGE_ID}::predict::redeem`,
    typeArguments: [DUSDC_TYPE],
    arguments: [tx.object(PREDICT_OBJECT_ID), manager, tx.object(oracleId), key, tx.pure.u64(netQty), tx.object(CLOCK_ID)],
  });

  const bal = tx.moveCall({
    target: `${PREDICT_PACKAGE_ID}::predict_manager::balance`,
    typeArguments: [DUSDC_TYPE],
    arguments: [manager],
  });

  const [coin] = tx.moveCall({
    target: `${PREDICT_PACKAGE_ID}::predict_manager::withdraw`,
    typeArguments: [DUSDC_TYPE],
    arguments: [manager, bal], // bal is the raw Result handle — do NOT tx.pure.u64(bal)
  });

  tx.transferObjects([coin], tx.pure.address(sender));
  return tx;
}
