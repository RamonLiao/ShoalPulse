// Cash a settled position out to the wallet. Serialized (one redeem at a time) so the
// scalar pendingKey/error stay unambiguous; on-chain the shared manager is consensus-safe.
import { useCallback, useRef, useState } from 'react';
import { useCurrentClient, useCurrentAccount, useDAppKit } from '@mysten/dapp-kit-react';
import { useQueryClient } from '@tanstack/react-query';
import { buildRedeemTx } from '../lib/redeemPtb';
import { sponsorAndExecute } from '../lib/sponsor';
import type { UiPosition } from './usePositions';

// Full market identity + manager: two settled positions on the same oracle/side but different
// expiry/strike/manager must produce distinct keys (else the wrong row is marked pending).
export const posKey = (p: UiPosition) =>
  `${p.key.oracleId}-${p.key.isUp}-${p.key.expiry}-${p.key.strike}-${p.managerId}`;

export function useRedeem() {
  const client = useCurrentClient();
  const account = useCurrentAccount();
  const dAppKit = useDAppKit();
  const queryClient = useQueryClient();

  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ key: string; error: Error } | null>(null);
  const inFlight = useRef(false); // global guard: one redeem at a time

  const redeem = useCallback(
    async (pos: UiPosition): Promise<string> => {
      if (!account) throw new Error('connect a wallet first');
      if (inFlight.current) throw new Error('a redeem is already in flight');
      if (!pos.managerId) throw new Error('position has no manager id — cannot redeem');
      inFlight.current = true;
      const sender = account.address;
      const signTransaction = (args: { transaction: string }) => dAppKit.signTransaction(args);

      const key = posKey(pos);
      setPendingKey(key);
      setFailed(null);
      try {
        const tx = buildRedeemTx({
          managerId: pos.managerId, // the manager that minted this position (from the event)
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
        setFailed({ key, error: err });
        throw err;
      } finally {
        setPendingKey(null);
        inFlight.current = false;
      }
    },
    [account, client, dAppKit, queryClient],
  );

  return { redeem, pendingKey, failed };
}
