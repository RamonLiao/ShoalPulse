// Cash a settled position out to the wallet. Serialized (one redeem at a time) so the
// scalar error/pendingKey stay unambiguous; on-chain the shared manager is consensus-safe.
import { useCallback, useRef, useState } from 'react';
import { useCurrentClient, useCurrentAccount, useDAppKit } from '@mysten/dapp-kit-react';
import { useQueryClient } from '@tanstack/react-query';
import { buildRedeemTx } from '../lib/redeemPtb';
import { sponsorAndExecute } from '../lib/sponsor';
import { useManager } from './useManager';
import type { UiPosition } from './usePositions';

const posKey = (p: UiPosition) => `${p.key.oracleId}-${p.key.isUp}`;

export function useRedeem() {
  const client = useCurrentClient();
  const account = useCurrentAccount();
  const dAppKit = useDAppKit();
  const queryClient = useQueryClient();
  const { getManager } = useManager();

  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const inFlight = useRef(false); // global guard: one redeem at a time

  const redeem = useCallback(
    async (pos: UiPosition): Promise<string> => {
      if (!account) throw new Error('connect a wallet first');
      if (inFlight.current) throw new Error('a redeem is already in flight');
      inFlight.current = true;
      const sender = account.address;
      const signTransaction = (args: { transaction: string }) => dAppKit.signTransaction(args);

      setPendingKey(posKey(pos));
      setError(null);
      try {
        const managerId = await getManager(client, sender);
        const tx = buildRedeemTx({
          managerId,
          oracleId: pos.key.oracleId,
          side: pos.key.isUp ? 'UP' : 'DOWN',
          expiry: BigInt(pos.key.expiry), // key.expiry/strike are strings (GraphQL JSON)
          strike: BigInt(pos.key.strike),
          netQty: pos.netQty,
          sender,
        });
        const res = await sponsorAndExecute(client, tx, sender, signTransaction);
        if (!res.success) throw new Error(`redeem tx failed: ${JSON.stringify(res.error)}`);
        const redeemed = res.events.some((e) => e.eventType.includes('::predict::PositionRedeemed'));
        if (!redeemed) throw new Error('no PositionRedeemed event — redeem did not land');

        await queryClient.invalidateQueries({ queryKey: ['positions'] });
        return res.digest;
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        setError(err);
        throw err;
      } finally {
        setPendingKey(null);
        inFlight.current = false;
      }
    },
    [account, client, dAppKit, getManager, queryClient],
  );

  return { redeem, pendingKey, error };
}
