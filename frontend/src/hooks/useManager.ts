// Finds-or-creates the user's PredictManager.
//
// PredictManager is SHARED with an internal owner field (probe-verified: listOwnedObjects
// returns 0), so we can't discover it by ownership. We cache its id per-address in
// localStorage; on a fresh user we create one via a sponsored create_manager tx and parse
// the new id from effects.changedObjects (idOperation === 'Created').
import { useCallback } from 'react';
import type { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { sponsorAndExecute } from '../lib/sponsor';
import { PREDICT_PACKAGE_ID, MANAGER_TYPE } from '../config/contracts';

type SignTransaction = (args: { transaction: string }) => Promise<{ signature: string }>;

const cacheKey = (address: string) => `cal.manager.${address}`;

export function useManager() {
  const ensureManager = useCallback(
    async (client: SuiGrpcClient, sender: string, signTransaction: SignTransaction): Promise<string> => {
      // 1. cached + still valid?
      const cached = localStorage.getItem(cacheKey(sender));
      if (cached) {
        try {
          const { object } = await client.getObject({ objectId: cached, include: {} });
          if (object?.type?.includes('predict_manager::PredictManager')) return cached;
        } catch {
          localStorage.removeItem(cacheKey(sender)); // pruned/invalid
        }
      }

      // 2. create one (sponsored).
      const tx = new Transaction();
      tx.moveCall({ target: `${PREDICT_PACKAGE_ID}::predict::create_manager` });
      const res = await sponsorAndExecute(client, tx, sender, signTransaction);
      if (!res.success) throw new Error(`create_manager failed: ${JSON.stringify(res.error)}`);

      const created = res.created.find((o) => o.type === MANAGER_TYPE || o.type.includes('predict_manager::PredictManager'));
      if (!created) throw new Error('create_manager produced no PredictManager');

      localStorage.setItem(cacheKey(sender), created.objectId);
      return created.objectId;
    },
    [],
  );

  // Read-only: resolve the owner's manager from cache without creating one.
  // redeem is owner-bound, so a missing cache means "redeem from the device you bet on".
  const getManager = useCallback(
    async (client: SuiGrpcClient, sender: string): Promise<string> => {
      const cached = localStorage.getItem(cacheKey(sender));
      if (!cached) throw new Error('No PredictManager found in this browser — redeem from the device you placed the bet on.');
      try {
        const { object } = await client.getObject({ objectId: cached, include: {} });
        if (object?.type?.includes('predict_manager::PredictManager')) return cached;
      } catch {
        // fall through to the throw below
      }
      localStorage.removeItem(cacheKey(sender));
      throw new Error('Cached PredictManager is no longer valid — redeem from the device you placed the bet on.');
    },
    [],
  );

  return { ensureManager, getManager };
}
