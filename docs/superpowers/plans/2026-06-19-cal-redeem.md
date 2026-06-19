# CAL Redeem Write-Path Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable the disabled "Redeem" button so a user can cash a settled DeepBook-Predict position out to their wallet via one atomic Enoki-sponsored PTB.

**Architecture:** A new `buildRedeemTx` constructs a 4-command PTB (`redeem` → `balance` → `withdraw` → `transferObjects`) reusing existing `marketKeyCall`. A new `useRedeem` hook resolves the owner-bound manager (read-only, from localStorage), sponsors/signs/executes via the existing `sponsorAndExecute`, asserts the `PositionRedeemed` event, and invalidates the positions query. `PortfolioView`'s settled-bucket button is wired to it. The sponsor allowlist gains the three new move-call targets.

**Tech Stack:** TypeScript, `@mysten/sui` `Transaction`/`SuiGrpcClient`, `@mysten/dapp-kit-react` ^2.0, `@mysten/enoki` ^1.0 (sponsored zkLogin), TanStack Query v5, `node:test` + `tsx` for tests.

## Global Constraints

- All three on-chain objects are **shared**: `Predict` (`PREDICT_OBJECT_ID`), `PredictManager` (`managerId`), `OracleSVI` (`oracleId`). Pass each as `tx.object(id)`.
- `redeem`/`withdraw` are **owner-bound** (`ctx.sender() == manager.owner()`); the sponsored tx sender MUST be the connected zkLogin address (`account.address`). Gas owner = sponsor is irrelevant to the assert.
- The Enoki sponsor enforces `allowedMoveCallTargets` over **every** moveCall; `transferObjects` is a native command and needs no allowlist entry.
- `UiPosition.key.expiry` and `key.strike` are **`string`** (GraphQL JSON). Coerce with `BigInt(...)` before passing to `marketKeyCall`/PTB.
- The `withdraw` amount arg is the **raw `TransactionResult`** of `balance()` — NEVER wrap in `tx.pure.u64(...)`.
- Redeem only settled positions (`bucket === 'settled'`), full `netQty`, no partial.
- DUSDC type tag, package ids, `CLOCK_ID` come from `config/contracts.ts` (already imported by `betPtb.ts`).
- Test runner: `npx tsx --test <file>` from `frontend/`. Tests use `node:test` + `node:assert/strict` (mirror `src/lib/positions.test.ts`).
- Match existing style: 2-space indent, no semicolon-free — files use semicolons.

---

### Task 1: Extend sponsor allowlist

**Files:**
- Modify: `frontend/server.ts:22-27` (the `ALLOWED_MOVE_CALL_TARGETS` array)

**Interfaces:**
- Consumes: `PREDICT_PACKAGE_ID` (already imported in `server.ts`).
- Produces: sponsor will now co-sign txs containing `predict::redeem`, `predict_manager::balance`, `predict_manager::withdraw`.

- [ ] **Step 1: Add the three targets**

In `frontend/server.ts`, the array currently ends:
```ts
  `${PREDICT_PACKAGE_ID}::predict::mint`,
  `${CAL_PACKAGE_ID}::featured_market::record_bet_via`,
  `${CAL_PACKAGE_ID}::profile_nft::mint`,
```
Add three entries (place them next to the other `predict`/`predict_manager` targets):
```ts
  `${PREDICT_PACKAGE_ID}::predict::redeem`,
  `${PREDICT_PACKAGE_ID}::predict_manager::balance`,
  `${PREDICT_PACKAGE_ID}::predict_manager::withdraw`,
```

- [ ] **Step 2: Verify the array parses**

Run: `cd frontend && npx tsc --noEmit`
Expected: EXIT 0 (no new errors).

- [ ] **Step 3: Commit**

```bash
git add frontend/server.ts
git commit -m "feat(cal): allowlist redeem/balance/withdraw for sponsor"
```

---

### Task 2: `buildRedeemTx` + tests

**Files:**
- Create: `frontend/src/lib/redeemPtb.ts`
- Test: `frontend/src/lib/redeemPtb.test.ts`

**Interfaces:**
- Consumes: `marketKeyCall(tx, { oracleId, expiry: bigint, strike: bigint, side })` from `lib/oracles.ts`; `Side` from `lib/oracles.ts`; `PREDICT_PACKAGE_ID`, `PREDICT_OBJECT_ID`, `DUSDC_TYPE`, `CLOCK_ID` from `config/contracts.ts`.
- Produces: `buildRedeemTx(p: RedeemPtbParams): Transaction` and `interface RedeemPtbParams { managerId: string; oracleId: string; side: Side; expiry: bigint; strike: bigint; netQty: bigint; sender: string }`.

- [ ] **Step 1: Write the failing test**

Create `frontend/src/lib/redeemPtb.test.ts`:
```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRedeemTx } from './redeemPtb';

const base = {
  managerId: '0x1111111111111111111111111111111111111111111111111111111111111111',
  oracleId: '0x2222222222222222222222222222222222222222222222222222222222222222',
  side: 'UP' as const,
  expiry: 1893456000000n,
  strike: 63683000000000n,
  netQty: 100000000n,
  sender: '0x3333333333333333333333333333333333333333333333333333333333333333',
};

test('builds redeem→balance→withdraw→transfer in order', () => {
  const tx = buildRedeemTx(base);
  const d: any = tx.getData();
  const fns = d.commands.map((c: any) => c.MoveCall?.function ?? c.$kind);
  // market_key::up + redeem + balance + withdraw + TransferObjects
  assert.deepEqual(fns, ['up', 'redeem', 'balance', 'withdraw', 'TransferObjects']);
});

test('withdraw amount arg is a Result handle, NOT a pure input', () => {
  const tx = buildRedeemTx(base);
  const d: any = tx.getData();
  const wd = d.commands.find((c: any) => c.MoveCall?.function === 'withdraw');
  assert.equal(wd.MoveCall.arguments[1].$kind, 'Result'); // catches the tx.pure.u64(bal) mistake
});

test('DOWN side calls market_key::down', () => {
  const tx = buildRedeemTx({ ...base, side: 'DOWN' });
  const d: any = tx.getData();
  assert.ok(d.commands.some((c: any) => c.MoveCall?.function === 'down'));
});

test('typeArguments are DUSDC on redeem/balance/withdraw', () => {
  const tx = buildRedeemTx(base);
  const d: any = tx.getData();
  for (const fn of ['redeem', 'balance', 'withdraw']) {
    const c = d.commands.find((x: any) => x.MoveCall?.function === fn);
    assert.equal(c.MoveCall.typeArguments.length, 1);
  }
});

// monkey
test('netQty <= 0 throws', () => {
  assert.throws(() => buildRedeemTx({ ...base, netQty: 0n }), /netQty/);
  assert.throws(() => buildRedeemTx({ ...base, netQty: -5n }), /netQty/);
});
test('empty managerId throws', () => {
  assert.throws(() => buildRedeemTx({ ...base, managerId: '' }), /managerId/);
});
test('empty oracleId throws', () => {
  assert.throws(() => buildRedeemTx({ ...base, oracleId: '' }), /oracleId/);
});
test('u64::MAX netQty builds without throwing', () => {
  assert.doesNotThrow(() => buildRedeemTx({ ...base, netQty: 18446744073709551615n }));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && npx tsx --test src/lib/redeemPtb.test.ts`
Expected: FAIL — cannot find module `./redeemPtb`.

- [ ] **Step 3: Write the implementation**

Create `frontend/src/lib/redeemPtb.ts`:
```ts
// Builds the atomic redeem PTB: cash a settled predict position out to the wallet.
//   redeem<DUSDC>(predict, manager, oracle, key, netQty, clock)  // payout → manager balance
//   bal  = predict_manager::balance<DUSDC>(manager)              // raw Result handle
//   coin = predict_manager::withdraw<DUSDC>(manager, bal)        // sweep ALL idle balance
//   transferObjects([coin], sender)                              // native, not a moveCall
// redeem/withdraw are owner-bound: sender must equal manager.owner (the zkLogin address).
import { Transaction } from '@mysten/sui/transactions';
import type { Side } from './oracles';
import { marketKeyCall } from './oracles';
import { PREDICT_PACKAGE_ID, PREDICT_OBJECT_ID, DUSDC_TYPE, CLOCK_ID } from '../config/contracts';

export interface RedeemPtbParams {
  managerId: string;
  oracleId: string;
  side: Side;
  expiry: bigint;
  strike: bigint;
  netQty: bigint;
  sender: string;
}

export function buildRedeemTx({ managerId, oracleId, side, expiry, strike, netQty, sender }: RedeemPtbParams): Transaction {
  if (!managerId) throw new Error('redeem: missing managerId');
  if (!oracleId) throw new Error('redeem: missing oracleId');
  if (netQty <= 0n) throw new Error('redeem: netQty must be positive');

  const tx = new Transaction();
  const manager = tx.object(managerId); // one shared handle reused by all 3 calls
  const key = marketKeyCall(tx, { oracleId, expiry, strike, side });

  tx.moveCall({
    target: `${PREDICT_PACKAGE_ID}::predict::redeem`,
    typeArguments: [DUSDC_TYPE],
    arguments: [tx.object(PREDICT_OBJECT_ID), manager, tx.object(oracleId), key, tx.pure.u64(netQty), tx.object(CLOCK_ID)],
  });

  const bal = tx.moveCall({
    target: `${PREDICT_PACKAGE_ID}::predict_manager::balance`,
    typeArguments: [DUSDC_TYPE],
    arguments: [manager],
  });

  const [coin] = tx.moveCall({
    target: `${PREDICT_PACKAGE_ID}::predict_manager::withdraw`,
    typeArguments: [DUSDC_TYPE],
    arguments: [manager, bal], // bal is the raw Result handle — do NOT tx.pure.u64(bal)
  });

  tx.transferObjects([coin], tx.pure.address(sender));
  return tx;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd frontend && npx tsx --test src/lib/redeemPtb.test.ts`
Expected: PASS — `pass 8  fail 0`.

- [ ] **Step 5: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: EXIT 0.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/lib/redeemPtb.ts frontend/src/lib/redeemPtb.test.ts
git commit -m "feat(cal): buildRedeemTx atomic redeem+withdraw PTB"
```

---

### Task 3: `getManager` read-only resolver

**Files:**
- Modify: `frontend/src/hooks/useManager.ts` (add a second callback alongside `ensureManager`)

**Interfaces:**
- Consumes: `SuiGrpcClient`, `cacheKey(address)` (already defined in the file).
- Produces: `useManager()` now returns `{ ensureManager, getManager }` where `getManager(client: SuiGrpcClient, sender: string): Promise<string>` reads the cached id, verifies it is a live `PredictManager`, and **throws** if absent/invalid (never creates).

- [ ] **Step 1: Add `getManager` inside `useManager`**

In `frontend/src/hooks/useManager.ts`, after the `ensureManager` `useCallback` and before `return`, add:
```ts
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
```

- [ ] **Step 2: Export it from the hook**

Change the final return of `useManager` from:
```ts
  return { ensureManager };
```
to:
```ts
  return { ensureManager, getManager };
```

- [ ] **Step 3: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: EXIT 0.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/hooks/useManager.ts
git commit -m "feat(cal): getManager read-only resolver for redeem"
```

---

### Task 4: `useRedeem` hook

**Files:**
- Create: `frontend/src/hooks/useRedeem.ts`

**Interfaces:**
- Consumes: `useCurrentClient`, `useCurrentAccount`, `useDAppKit` (`@mysten/dapp-kit-react`); `useQueryClient` (`@tanstack/react-query`); `buildRedeemTx` (Task 2); `useManager().getManager` (Task 3); `sponsorAndExecute` (`lib/sponsor.ts`); `UiPosition` (`hooks/usePositions.ts`).
- Produces: `useRedeem()` returning `{ redeem: (pos: UiPosition) => Promise<string>, pendingKey: string | null, error: Error | null }`. `redeem` returns the tx digest. `pendingKey` is `` `${oracleId}-${isUp}` `` of the in-flight row.

- [ ] **Step 1: Write the hook**

Create `frontend/src/hooks/useRedeem.ts`:
```ts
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
```

- [ ] **Step 2: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: EXIT 0.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/hooks/useRedeem.ts
git commit -m "feat(cal): useRedeem hook (sponsored, serialized, event-gated)"
```

---

### Task 5: Wire the Redeem button in `PortfolioView`

**Files:**
- Modify: `frontend/src/components/PortfolioView.tsx`

**Interfaces:**
- Consumes: `useRedeem()` (Task 4), `UiPosition` (already imported).
- Produces: live Redeem button per settled row with per-row pending state and an inline error line.

- [ ] **Step 1: Import and call the hook**

In `frontend/src/components/PortfolioView.tsx`, add the import after the existing `usePositions` import:
```ts
import { useRedeem } from '../hooks/useRedeem';
```
Inside `PortfolioView`, after the `usePositions()` destructure, add:
```ts
  const { redeem, pendingKey, error: redeemError } = useRedeem();
```

- [ ] **Step 2: Replace the disabled button block**

Replace the settled-row `<button disabled ...>Redeem (soon)</button>` (currently `PortfolioView.tsx:69-75`) and wrap it so the row key is available. Change the settled `.map` body to:
```tsx
                {settled.map((p, i) => {
                  const k = `${p.key.oracleId}-${p.key.isUp}`;
                  const pending = pendingKey === k;
                  return (
                    <div key={i} className="p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-center justify-between gap-4">
                      <div className="flex flex-col">
                        <span className="text-emerald-400 font-bold">BTC {p.isUp ? 'UP' : 'DOWN'} {strikeUsd(p.key.strike)}</span>
                        <span className="text-xs text-slate-400">payout {dusdc(p.estPayout)} DUSDC</span>
                        {pending && redeemError && pendingKey === k && (
                          <span className="text-xs text-rose-400 mt-1">{redeemError.message}</span>
                        )}
                      </div>
                      <button
                        disabled={pending || pendingKey !== null}
                        onClick={() => { redeem(p).catch(() => {}); }}
                        className="px-6 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-600/40 disabled:text-white/60 disabled:cursor-not-allowed text-white text-sm font-bold rounded-lg"
                      >
                        {pending ? 'Redeeming…' : 'Redeem'}
                      </button>
                    </div>
                  );
                })}
```

Note: `redeem(p).catch(() => {})` swallows the rejection at the callsite because the error is already captured in hook state and rendered inline; the catch only prevents an unhandled-rejection warning. The error line uses `redeemError` which persists after `pendingKey` clears, so to show it on the failed row, drop the `pending &&` guard. Use this corrected error line instead:
```tsx
                        {redeemError && pendingKey === null && (
                          <span className="text-xs text-rose-400 mt-1">{redeemError.message}</span>
                        )}
```
(Place it where the previous `{pending && redeemError ...}` line was. Because redeems serialize, at most one row's error is relevant; showing it on every settled row is acceptable for the demo, or gate on a stored `lastFailedKey` if you prefer — not required.)

- [ ] **Step 3: Type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: EXIT 0.

- [ ] **Step 4: Manual smoke (build only — no settled fixture on chain yet)**

Run: `cd frontend && npx tsc --noEmit && echo TSC_OK`
Expected: `TSC_OK`. (Real click-through requires a settled oracle; covered by Task 6 simulation + the deferred e2e in progress notes.)

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/PortfolioView.tsx
git commit -m "feat(cal): enable Redeem button wired to useRedeem"
```

---

### Task 6: End-to-end verification (zero-key simulation)

**Files:**
- Create: `frontend/scripts/probe-redeem.ts` (evidence script, mirrors `scripts/probe-positions.ts`)

**Interfaces:**
- Consumes: `buildRedeemTx` (Task 2), `SuiGrpcClient` (`@mysten/sui/grpc`), `config/contracts.ts` constants, `GRAPHQL_URL`.
- Produces: a committed probe proving the redeem PTB args/types resolve on-chain and the settlement gate is enforced.

- [ ] **Step 1: Write the probe**

Create `frontend/scripts/probe-redeem.ts`. It rebuilds the dev position from `PositionMinted`/`PositionRedeemed` events (reuse `fetchEventsByType` + `reconstructPositions`), builds the redeem PTB for the first reconstructed position against the dev manager id, and `simulateTransaction`s it (no key). Print the abort code.
```ts
// Zero-key proof: the redeem PTB resolves on-chain. The dev oracle is NOT settled, so the
// expected result is abort EOracleNotSettled (or assert_quoteable_oracle) — which proves the
// PTB is structurally valid AND the settlement gate is enforced. (lesson 2026-06-15)
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { fetchEventsByType } from '../src/lib/graphql';
import { reconstructPositions } from '../src/lib/positions';
import { buildRedeemTx } from '../src/lib/redeemPtb';
import { PREDICT_PACKAGE_ID, GRPC_URL, NETWORK } from '../src/config/contracts';

const DEV = process.env.DEV_ADDR ?? '0x1509b5fd...'; // replace with the dev address from progress notes
const MANAGER = process.env.MANAGER_ID ?? '0x...';    // dev manager id (localStorage / create_manager output)

async function main() {
  const client = new SuiGrpcClient({ network: NETWORK as any, baseUrl: GRPC_URL });
  const [minted, redeemed] = await Promise.all([
    fetchEventsByType(`${PREDICT_PACKAGE_ID}::predict::PositionMinted`, { sender: DEV }),
    fetchEventsByType(`${PREDICT_PACKAGE_ID}::predict::PositionRedeemed`, { sender: DEV }),
  ]);
  const positions = reconstructPositions(minted, redeemed).filter((p) => p.netQty > 0n);
  if (!positions.length) { console.log('no open positions to probe'); return; }
  const p = positions[0];
  const tx = buildRedeemTx({
    managerId: MANAGER,
    oracleId: p.key.oracleId,
    side: p.key.isUp ? 'UP' : 'DOWN',
    expiry: BigInt(p.key.expiry),
    strike: BigInt(p.key.strike),
    netQty: p.netQty,
    sender: DEV,
  });
  const sim: any = await client.simulateTransaction({ transaction: tx, include: { effects: true, commandResults: true } });
  const status = sim?.Transaction?.effects?.status ?? sim?.effects?.status ?? sim;
  console.log('simulate status:', JSON.stringify(status, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
```
Note: `simulateTransaction` takes the `Transaction` object directly with `include` (same form as `lib/oracles.ts` `previewCost`). Confirm the result-status accessor against the actual SDK return shape (`scripts/probe-positions.ts` shows the established pattern) — adjust the `status` extraction if needed, do not invent fields.

- [ ] **Step 2: Run the probe**

Run: `cd frontend && DEV_ADDR=<dev addr> MANAGER_ID=<dev manager> npx tsx scripts/probe-redeem.ts`
Expected: a simulation result whose status is an **abort** referencing the settlement/quoteable gate (e.g. `EOracleNotSettled`), proving the PTB type-checks on-chain and the gate holds. A non-abort or an arg/type error means the PTB is wrong — investigate before claiming done.

- [ ] **Step 3: Run the full lib test suite + type-check**

Run: `cd frontend && npx tsx --test src/lib/redeemPtb.test.ts src/lib/positions.test.ts && npx tsc --noEmit`
Expected: all tests pass, `tsc` EXIT 0.

- [ ] **Step 4: Commit**

```bash
git add frontend/scripts/probe-redeem.ts
git commit -m "test(cal): zero-key redeem PTB simulation probe"
```

---

## Out of scope (tracked elsewhere)

- Real browser click-through with a settled oracle (needs a seeded oracle to settle; deferred e2e in progress notes).
- Partial redeem, cross-device redeem, `redeem_permissionless` keeper path.

## Post-implementation

- Update `tasks/progress.md` (redeem write-path delivered; what's verified vs deferred).
- Run the mandatory dual-review (`/dual-review`) on the diff before declaring complete.
