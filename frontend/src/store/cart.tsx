// Shared swipe→cart store. SwipeDeck dispatches add(); CartPanel reads items + setSize().
// Kept dependency-free (Context + useReducer). `size` is the DUSDC the user wants to
// stake per item (conviction slider); quantity is derived at submit from previewed cost.
import React, { createContext, useContext, useReducer, useCallback } from 'react';
import type { LiveMarket, Side } from '../lib/oracles';
import { CART_MAX } from '../config/contracts';

export interface CartItem {
  id: string; // `${oracleId}:${side}` — dedupes the same market/side
  market: LiveMarket;
  side: Side;
  size: number; // DUSDC to stake
}

interface CartState {
  items: CartItem[];
}

type Action =
  | { type: 'add'; market: LiveMarket; side: Side; size: number }
  | { type: 'setSize'; id: string; size: number }
  | { type: 'remove'; id: string }
  | { type: 'clear' };

function reducer(state: CartState, action: Action): CartState {
  switch (action.type) {
    case 'add': {
      const id = `${action.market.oracleId}:${action.side}`;
      if (state.items.some((i) => i.id === id)) return state; // already staged
      if (state.items.length >= CART_MAX) return state; // cap: 30s staleness compounds
      return { items: [...state.items, { id, market: action.market, side: action.side, size: action.size }] };
    }
    case 'setSize':
      return { items: state.items.map((i) => (i.id === action.id ? { ...i, size: action.size } : i)) };
    case 'remove':
      return { items: state.items.filter((i) => i.id !== action.id) };
    case 'clear':
      return { items: [] };
  }
}

interface CartApi {
  items: CartItem[];
  add: (market: LiveMarket, side: Side, size?: number) => void;
  setSize: (id: string, size: number) => void;
  remove: (id: string) => void;
  clear: () => void;
  isFull: boolean;
}

const CartContext = createContext<CartApi | null>(null);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(reducer, { items: [] });

  const add = useCallback((market: LiveMarket, side: Side, size = 20) => dispatch({ type: 'add', market, side, size }), []);
  const setSize = useCallback((id: string, size: number) => dispatch({ type: 'setSize', id, size }), []);
  const remove = useCallback((id: string) => dispatch({ type: 'remove', id }), []);
  const clear = useCallback(() => dispatch({ type: 'clear' }), []);

  const value: CartApi = {
    items: state.items,
    add,
    setSize,
    remove,
    clear,
    isFull: state.items.length >= CART_MAX,
  };
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartApi {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
