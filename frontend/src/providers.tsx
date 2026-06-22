import { createDAppKit, DAppKitProvider, useCurrentClient, useCurrentNetwork } from '@mysten/dapp-kit-react';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { registerEnokiWallets, isEnokiNetwork } from '@mysten/enoki';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { useEffect } from 'react';
import { ENOKI_PUBLIC_KEY, GOOGLE_CLIENT_ID, GRPC_URL, NETWORK } from './config/contracts';
import { CartProvider } from './store/cart';

export const dAppKit = createDAppKit({
  networks: [NETWORK] as const,
  defaultNetwork: NETWORK,
  createClient: (network) => new SuiGrpcClient({ network, baseUrl: GRPC_URL }),
});

// Makes useDAppKit() / hooks return properly typed values without passing the instance.
declare module '@mysten/dapp-kit-react' {
  interface Register {
    dAppKit: typeof dAppKit;
  }
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 10_000 } },
});

/**
 * Registers Enoki zkLogin wallets into the wallet-standard list so they appear in
 * <ConnectButton/>. enoki ^1.0 accepts the gRPC-native dapp-kit client (ClientWithCoreApi).
 * Skips silently when Enoki is not configured or the network is unsupported.
 */
function RegisterEnokiWallets() {
  const client = useCurrentClient();
  const network = useCurrentNetwork();

  useEffect(() => {
    if (!ENOKI_PUBLIC_KEY || !GOOGLE_CLIENT_ID) return;
    if (!isEnokiNetwork(network)) return;

    const { unregister } = registerEnokiWallets({
      apiKey: ENOKI_PUBLIC_KEY,
      providers: {
        // Pin redirect_uri to the bare origin (no trailing slash, no path). Enoki's default
        // is window.location.href which yields http://localhost:3000/ — that must EXACTLY
        // match a Google "Authorized redirect URI", and the trailing slash was the mismatch.
        google: { clientId: GOOGLE_CLIENT_ID, redirectUrl: window.location.origin },
      },
      client,
      network,
    });
    return unregister;
  }, [client, network]);

  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <DAppKitProvider dAppKit={dAppKit}>
        <RegisterEnokiWallets />
        <CartProvider>{children}</CartProvider>
      </DAppKitProvider>
    </QueryClientProvider>
  );
}
