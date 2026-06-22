import React, { useState } from 'react';
import { GlobalHUD } from './GlobalHUD';
import { SwipeDeck } from './SwipeDeck';
import { AttentionRadar } from './AttentionRadar';
import { CartPanel } from './CartPanel';
import { PortfolioView } from './PortfolioView';
import { ProfileView } from './ProfileView';
import { Radar, Compass, ShoppingCart, Briefcase, User, ChevronRight } from 'lucide-react';
import { useCurrentAccount } from '@mysten/dapp-kit-react';
import { ConnectButton } from '@mysten/dapp-kit-react/ui';
import { useCart } from '../store/cart';

export function AppShell() {
  const [activeTab, setActiveTab] = useState<'deck'|'radar'|'cart'|'portfolio'|'profile'>('deck');
  const [cartCollapsed, setCartCollapsed] = useState(false);
  const address = useCurrentAccount()?.address;
  const cartCount = useCart().items.length;

  if (!address) {
    return (
      <div className="min-h-screen bg-[#0A0B0F] text-slate-200 flex flex-col items-center justify-center p-6">
        <h1 className="text-3xl font-display font-medium text-white mb-4">Crypto Attention Layer</h1>
        <p className="text-slate-400 mb-8 max-w-sm text-center">
          Sign in with Google (zkLogin) or connect a wallet to access the prediction deck.
        </p>
        {/* zkLogin (Enoki) wallets are registered into the wallet-standard list, so they
            appear inside the standard ConnectButton modal alongside browser wallets. */}
        <ConnectButton />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0A0B0F] overflow-hidden flex flex-col text-slate-200 font-sans">
      <GlobalHUD />
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden pb-16 lg:pb-0 relative">
        <div className="hidden lg:flex flex-col w-72 border-r border-white/10 shrink-0 overflow-y-auto">
          <AttentionRadar onSelectCategory={() => {}} />
        </div>
        <div className="flex-1 flex flex-col items-center relative overflow-hidden px-4 md:px-0">
          <SwipeDeck isActive={activeTab === 'deck' || window.innerWidth >= 1024} />
          <div className={`lg:hidden w-full h-full absolute top-0 left-0 bg-[#0A0B0F] transition-transform ${activeTab === 'radar' ? 'translate-x-0' : 'translate-x-full'}`}>
            <AttentionRadar onSelectCategory={(c) => { setActiveTab('deck') }} />
          </div>
          <div className={`lg:hidden w-full h-full absolute top-0 left-0 bg-[#0A0B0F] transition-transform ${activeTab === 'portfolio' ? 'translate-x-0' : 'translate-x-[200%]'}`}>
            <PortfolioView />
          </div>
          <div className={`lg:hidden w-full h-full absolute top-0 left-0 bg-[#0A0B0F] transition-transform ${activeTab === 'profile' ? 'translate-x-0' : 'translate-x-[200%]'}`}>
            <ProfileView />
          </div>
          <div className={`lg:hidden w-full h-full z-20 absolute top-0 left-0 bg-[#0A0B0F] transition-transform ${activeTab === 'cart' ? 'translate-x-0' : 'translate-x-[200%]'}`}>
            <CartPanel />
          </div>
        </div>
        {/* Desktop cart: collapsible. Collapsed → floating icon button with count badge. */}
        {cartCollapsed ? (
          <button
            onClick={() => setCartCollapsed(false)}
            aria-label="Expand cart"
            className="hidden lg:flex items-center justify-center fixed top-20 right-4 z-40 w-12 h-12 rounded-full bg-indigo-500/10 border border-indigo-500/20 hover:bg-indigo-500/20 transition-colors"
          >
            <ShoppingCart className="w-5 h-5 text-indigo-300" />
            {cartCount > 0 && (
              <span className="absolute -top-1 -right-2 bg-indigo-500 text-white rounded-full text-[10px] w-4 h-4 flex items-center justify-center font-bold">
                {cartCount}
              </span>
            )}
          </button>
        ) : (
          <div className="hidden lg:flex flex-col w-80 border-l border-white/10 shrink-0 overflow-y-auto bg-white/[0.01] relative">
            <button
              onClick={() => setCartCollapsed(true)}
              aria-label="Collapse cart"
              className="absolute top-3 right-3 z-10 p-1.5 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-white/5 transition-colors"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
            <CartPanel />
          </div>
        )}
      </div>
      <div className="lg:hidden fixed bottom-0 left-0 right-0 h-16 bg-gray-950/80 backdrop-blur-md border-t border-white/10 flex items-center justify-around z-50">
        <NavButton icon={Compass} label="Deck" active={activeTab === 'deck'} onClick={() => setActiveTab('deck')} />
        <NavButton icon={Radar} label="Radar" active={activeTab === 'radar'} onClick={() => setActiveTab('radar')} />
        <NavButton icon={ShoppingCart} label="Cart" active={activeTab === 'cart'} onClick={() => setActiveTab('cart')} badge={cartCount} />
        <NavButton icon={Briefcase} label="Port" active={activeTab === 'portfolio'} onClick={() => setActiveTab('portfolio')} />
        <NavButton icon={User} label="Profile" active={activeTab === 'profile'} onClick={() => setActiveTab('profile')} />
      </div>
    </div>
  );
}

function NavButton({ icon: Icon, label, active, onClick, badge }: { icon: any, label: string, active: boolean, onClick: () => void, badge?: number }) {
  return (
    <button onClick={onClick} className={`flex flex-col items-center justify-center flex-1 h-full gap-1 transition-colors ${active ? 'text-indigo-400' : 'text-slate-500 hover:text-slate-300'}`}>
      <div className="relative">
        <Icon className="w-6 h-6" />
        {badge && badge > 0 && (
          <span className="absolute -top-1 -right-2 bg-indigo-500 text-white rounded-full text-[10px] w-4 h-4 flex items-center justify-center font-bold">
            {badge}
          </span>
        )}
      </div>
      <span className="text-[10px] uppercase font-semibold tracking-wider">{label}</span>
    </button>
  );
}
