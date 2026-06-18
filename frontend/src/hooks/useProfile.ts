// Reads the connected user's ProfileNFT (owned object). `data === null` means the user
// has never minted one; `enabled` gates the query until a wallet is connected.
import { useQuery } from '@tanstack/react-query';
import { useCurrentClient, useCurrentAccount } from '@mysten/dapp-kit-react';
import { fetchProfile } from '../lib/calReads';

export function useProfile() {
  const client = useCurrentClient();
  const address = useCurrentAccount()?.address;
  return useQuery({
    queryKey: ['profile', address],
    queryFn: () => fetchProfile(client, address!),
    enabled: !!address,
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}
