# CAL — Redeem Write Path (Design)

Date: 2026-06-19
Status: approved (pending spec review)
Track: Plan

## Goal

Enable the disabled "Redeem" button in `PortfolioView`. A user who bet on CAL can
cash out a **settled** position: redeem the predict contracts and sweep the DUSDC
payout back to their wallet — one atomic, Enoki-sponsored PTB, zero exposed keys.

This is the last disabled interaction in the portfolio; after this the read+write
loop (bet → hold → settle → redeem) is feature-complete in-browser.

## Constraints (source-verified, not assumed)

From `move/build/cal/sources/dependencies/deepbook_predict/`:

- `predict::redeem<Quote>(predict, manager, oracle, key, quantity, clock, ctx)` is
  **owner-bound**: `assert!(ctx.sender() == manager.owner(), ENotOwner)`. The payout
  is deposited back into the manager's internal balance, **not** the wallet.
- `redeem_internal → oracle_config::assert_quoteable_oracle` returns OK immediately
  when `oracle.status == settled` (oracle_config.move:218). So a settled position
  redeems cleanly and never hits the code-6 `assert_quoteable_oracle` abort that an
  open+stale oracle produces during `previewPayout`.
- `predict_manager::withdraw<T>(manager, amount, ctx)` is also owner-bound and returns
  `Coin<T>`. `predict_manager::balance<T>(manager): u64` is a public reader.
- The sponsor (`server.ts`) enforces `allowedMoveCallTargets` over **every** moveCall
  in the tx, so each new target must be allowlisted.
- `managerId` is owner-bound and **not** present in `PositionMinted` event json
  (only `oracle_id/expiry/strike/is_up/quantity/cost`). It lives only in
  `localStorage` (`cal.manager.<address>`, written by `useManager`). → redeem is only
  possible from the same browser that placed the bet.

## Product decisions

- **Payout destination**: redeem + withdraw → wallet (atomic). The user sees DUSDC
  return to their actual balance.
- **Eligibility**: settled positions only. UI already splits Open / Settled-ready-to-
  redeem; only the settled bucket's button is live.
- **Quantity**: redeem the full `netQty`. No partial redeem.

## Architecture

### Object kinds (source-verified, all SHARED)

All three objects are `transfer::share_object`'d at init (verified in deepbook_predict
source). None is owned — the manager's owner check is an internal `owner` field, not Sui
ownership.

| Object | Kind | In PTB |
|---|---|---|
| `Predict` (`PREDICT_OBJECT_ID`) | shared, mutable | `tx.object(PREDICT_OBJECT_ID)` |
| `PredictManager` (`managerId`) | shared, mutable, internal `owner` field | one shared `tx.object(managerId)` handle reused by all 3 calls |
| `OracleSVI` (`oracleId`) | shared | `tx.object(oracleId)` |

Because the manager is shared (not owned), concurrent redeems are sequenced by consensus,
not owned-object versioning — each redeem's PTB atomically does redeem(+payout)→balance→
withdraw, so even interleaved redeems read a correct post-redeem balance. No equivocation
risk. (`useManager` already documents PredictManager as shared, probe-verified.)

### PTB (single atomic, sponsored)

```
redeem<DUSDC>(predict, manager, oracle, marketKey, netQty, clock)  // payout → manager balance
bal  = predict_manager::balance<DUSDC>(manager)                    // raw Result handle, NOT a JS number
coin = predict_manager::withdraw<DUSDC>(manager, bal)              // sweep ALL idle balance
tx.transferObjects([coin], sender)                                 // not a moveCall
```

`bal` is the **raw `TransactionResult` handle** returned by `tx.moveCall(balance)`, passed
directly as the `amount` arg of `withdraw`. It is an on-chain `u64` value, NOT a decoded JS
number — **never wrap it in `tx.pure.u64(...)`** (that throws; it's not a number). On-chain
this is `Argument::Result(idx, 0)` and the PTB type-checker accepts it as the `u64` param.
This sweeps exactly the post-redeem balance (payout + any idle deposit buffer) without an
off-chain `previewPayout` estimate that could over/under-shoot. Sweeping idle buffer is
intended — it is the user's money, but note it forces a fresh deposit on the next bet.

Atomicity: all 4 commands are one PTB; any abort (e.g. a `withdraw` failure) rolls back the
`redeem` too, so payout is never stranded in the manager. The final `transferObjects` is a
native command, not a moveCall, so it needs no allowlist entry.

### Type coercion (BLOCKING gotcha)

`UiPosition.key.expiry` and `key.strike` are **`string`** (from GraphQL event JSON, see
`lib/positions.ts`). `marketKeyCall` and the PTB expect `bigint`. `buildRedeemTx` (or its
`useRedeem` callsite) MUST `BigInt(pos.key.expiry)` / `BigInt(pos.key.strike)` before use.

### Manager resolution

`redeem` needs `managerId`. `useManager` gains a read-only `getManager(client, sender)`
that reads the localStorage cache and verifies the object is a live `PredictManager`.
It does **not** create one (unlike `ensureManager`). Missing/invalid cache → throws a
clear error: redeem must happen from the device the bet was placed on. (Rule 12: fail
loud, do not silently mint a fresh empty manager.)

## Components

| File | Action | Responsibility |
|---|---|---|
| `lib/redeemPtb.ts` | new | `buildRedeemTx({managerId, oracleId, side, expiry, strike, netQty})` → `Transaction`. Reuses `marketKeyCall`. Guards: throws on `netQty <= 0`, empty `managerId`, empty `oracleId`. |
| `hooks/useManager.ts` | patch | add `getManager(client, sender): Promise<string>` (read-only, throws if absent). |
| `hooks/useRedeem.ts` | new | `redeem(pos: UiPosition)`: getManager → buildRedeemTx → `sponsorAndExecute` → assert `PositionRedeemed` event → invalidate positions. See in-flight model below. |
| `server.ts` | patch | allowlist += `predict::redeem`, `predict_manager::balance`, `predict_manager::withdraw`. |
| `components/PortfolioView.tsx` | patch | settled-bucket button → `onClick={() => redeem(p)}`, disabled while that row is pending, inline error, refetch on success. |
| `lib/redeemPtb.test.ts` | new | structural (target/typeArgs/arg shape) + monkey (netQty=0, missing managerId, missing oracleId, u64::MAX netQty). |

## Data flow

1. `usePositions` already produces settled `UiPosition`s (has `key{oracleId,expiry,strike,isUp}`, `netQty`).
2. User clicks Redeem → `useRedeem.redeem(p)`.
3. `getManager` resolves owner-bound managerId from cache.
4. `buildRedeemTx` builds the 4-step PTB.
5. `sponsorAndExecute` → sponsor → wallet sign → execute → wait.
6. Assert a `::predict::PositionRedeemed` event landed; else throw.
7. Invalidate `['positions']` → list refetches → position drops out / shows redeemed.

### useRedeem in-flight & invalidation model

- **Serialize redeems**: one boolean `inFlight` ref blocks ALL re-entry while any redeem is
  running (not per-row). On-chain concurrency is safe (shared manager), but serializing
  keeps the `error`/`pendingKey` state unambiguous and avoids racing two `invalidateQueries`.
- **Per-row UX**: a `pendingKey: string | null` state holds the position key currently
  redeeming (e.g. `` `${oracleId}-${isUp}` ``) so `PortfolioView` can show a spinner on just
  that row. Scalar `error: Error | null` is unambiguous precisely because redeems serialize.
- **Invalidation**: `const queryClient = useQueryClient()` at hook init; on success call
  `queryClient.invalidateQueries({ queryKey: ['positions'] })`. TanStack Query v5 prefix-
  matches, so this correctly invalidates `usePositions`' `['positions', addr]`.
- **Sponsor sender**: `sponsorAndExecute(client, tx, sender, signTransaction)` with
  `sender = account.address` (zkLogin). The owner assert reads `ctx.sender()` = this sender
  (gas owner = sponsor, irrelevant to the assert) — same proven path as `useBetBatch`.

Exposes `{ redeem, pendingKey, error }`.

## Error handling

- No wallet → button only renders when connected (parent already gates on `account`).
- No cached manager → `getManager` throws; surfaced inline on the row.
- Sponsor/sign/execute failure → `sponsorAndExecute` returns `success=false` → throw with chain error.
- Tx success but no `PositionRedeemed` → throw "redeem did not land" (never claim success silently).
- Double-click → per-position `pendingKey` + ref guard rejects re-entry.

## Testing

- `redeemPtb.test.ts`: pure structural assertions on the built `Transaction` (command
  count, targets in order, typeArguments=[DUSDC], netQty pure arg) + monkey guards.
  **Pin the load-bearing PTB shape**: assert `withdraw`'s amount arg is a `Result`-kind
  argument (`Argument::Result`), NOT a pure input — this catches the `tx.pure.u64(bal)`
  mistake. Assert string→bigint coercion happens (e.g. passing string expiry/strike still
  produces correct pure-arg bytes, or the build throws if not coerced).
- `tsc --noEmit` EXIT=0.
- `simulateTransaction` (zero key, per 2026-06-15 lesson) on the redeem PTB against the
  known dev position. Its oracle is **not** settled, so the expected result is an abort
  with `EOracleNotSettled` — which positively proves the PTB is structurally valid and
  the settlement gate is enforced on-chain. A clean settled-path simulation is only
  possible once a seeded oracle settles; noted as a follow-up, not silently skipped.

## Out of scope

- Partial redeem (always full `netQty`).
- Cross-device redeem (managerId not recoverable from events).
- `redeem_permissionless` path (keeper-driven settle sweep) — separate concern.
- Real browser e2e with zkLogin login (tracked separately in progress TODO).

## Known limitations (fail loud)

- Redeem requires the same browser/localStorage as the original bet.
- Settled-path on-chain simulation deferred until a seeded oracle settles.
