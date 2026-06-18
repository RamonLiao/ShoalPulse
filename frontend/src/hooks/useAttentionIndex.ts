// Reads the shared AttentionIndex (on-chain attention-score primitive). Returns an
// empty `categories` array until the keeper seeds scores — callers render an empty state.
import { useQuery } from '@tanstack/react-query';
import { useCurrentClient } from '@mysten/dapp-kit-react';
import { fetchAttentionIndex } from '../lib/calReads';

export function useAttentionIndex() {
  const client = useCurrentClient();
  return useQuery({
    queryKey: ['attentionIndex'],
    queryFn: () => fetchAttentionIndex(client),
    refetchInterval: 60_000, // keeper writes are infrequent
    staleTime: 30_000,
  });
}
