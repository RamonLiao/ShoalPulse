// Builds the atomic bet PTB, mirroring integration/bet-driver.ts tx2 (testnet-verified):
//   deposit<DUSDC>(Σcost + buffer)  +  for each item: market_key + predict::mint + record_bet_via
// All calls are siblings in ONE Transaction — every mint shares the single deposit, and
// record_bet_via never gates the mint (event-only, spec §14 #10).
//
// Funding model (move-notes 2026-06-08): mint pulls from the PredictManager's internal
// balance, NOT a wallet coin — so we deposit the summed cost up front, then mint N times.
import { Transaction } from '@mysten/sui/transactions';
import type { Side } from './oracles';
import { marketKeyCall } from './oracles';
import { PREDICT_PACKAGE_ID, PREDICT_OBJECT_ID, CAL_PACKAGE_ID, DUSDC_TYPE, CLOCK_ID } from '../config/contracts';

export interface BetPtbItem {
  oracleId: string;
  expiry: bigint;
  strike: bigint;
  side: Side;
  quantity: bigint;
  marketId?: string; // FeaturedMarket id from /api/feature; when present → record_bet_via
}

export interface BuildBetBatchParams {
  managerId: string;
  fundingCoinIds: string[]; // user-owned DUSDC coins; tail merged into head, then split
  depositRaw: bigint; // raw DUSDC (6 decimals) to deposit = Σcost + buffer
  items: BetPtbItem[];
}

export function buildBetBatchTx({ managerId, fundingCoinIds, depositRaw, items }: BuildBetBatchParams): Transaction {
  if (fundingCoinIds.length === 0) throw new Error('no DUSDC coin to fund the deposit');
  const tx = new Transaction();

  // Consolidate scattered DUSDC into the primary coin, then split the deposit from it.
  const primary = tx.object(fundingCoinIds[0]);
  if (fundingCoinIds.length > 1) {
    tx.mergeCoins(primary, fundingCoinIds.slice(1).map((id) => tx.object(id)));
  }
  const [funding] = tx.splitCoins(primary, [tx.pure.u64(depositRaw)]);
  tx.moveCall({
    target: `${PREDICT_PACKAGE_ID}::predict_manager::deposit`,
    typeArguments: [DUSDC_TYPE],
    arguments: [tx.object(managerId), funding],
  });

  for (const item of items) {
    const key = marketKeyCall(tx, item);
    tx.moveCall({
      target: `${PREDICT_PACKAGE_ID}::predict::mint`,
      typeArguments: [DUSDC_TYPE],
      arguments: [
        tx.object(PREDICT_OBJECT_ID),
        tx.object(managerId),
        tx.object(item.oracleId),
        key,
        tx.pure.u64(item.quantity),
        tx.object(CLOCK_ID),
      ],
    });
    if (item.marketId) {
      tx.moveCall({
        target: `${CAL_PACKAGE_ID}::featured_market::record_bet_via`,
        arguments: [tx.object(item.marketId)],
      });
    }
  }

  return tx;
}
