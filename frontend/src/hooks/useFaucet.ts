// DUSDC onboarding. There is no public DUSDC faucet (the dusdc module has zero public
// functions, probe-verified), so the server transfers a fixed amount from a reserve wallet
// via POST /api/faucet. ensureFunds tops the user up only when their balance is short.
import { useCallback } from 'react';
import type { SuiGrpcClient } from '@mysten/sui/grpc';
import { DUSDC_TYPE } from '../config/contracts';

export function useFaucet() {
  const balanceRaw = useCallback(async (client: SuiGrpcClient, address: string): Promise<bigint> => {
    const { balance } = await client.getBalance({ owner: address, coinType: DUSDC_TYPE });
    return BigInt(balance.balance);
  }, []);

  // Ensures the user holds >= neededRaw DUSDC, requesting a faucet drip if short.
  // Returns the post-drip balance. Throws if the drip fails or still falls short.
  const ensureFunds = useCallback(
    async (client: SuiGrpcClient, address: string, neededRaw: bigint): Promise<bigint> => {
      let have = await balanceRaw(client, address);
      if (have >= neededRaw) return have;

      const res = await fetch('/api/faucet', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? `faucet → ${res.status}`);
      if (data?.digest) await client.waitForTransaction({ digest: data.digest, include: {} });

      have = await balanceRaw(client, address);
      if (have < neededRaw) {
        throw new Error(`insufficient DUSDC after faucet: have ${have}, need ${neededRaw}`);
      }
      return have;
    },
    [balanceRaw],
  );

  return { balanceRaw, ensureFunds };
}
