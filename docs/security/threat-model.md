# CAL — Threat Model

**Version:** 1.0 · **Date:** 2026-05-30 · **Scope:** CAL on-chain package + keeper + frontend (Path A, curation-only)
**Source of truth:** `docs/specs/2026-05-28-cal-architecture-spec.md` v0.3
**Companion:** `docs/architecture/module-dependency.mmd`

---

## 1. Security posture (one line)

**CAL never holds user funds and never settles bets.** All payout authority lives in Block Scholes' `OracleSVICap` inside DeepBook Predict, which CAL never touches. CAL is a **publisher** (attention index + curation labels + cosmetic NFTs), not a money transmitter. This collapses the worst-case of every CAL-side compromise to "wrong/misleading UI data" — never "stolen funds."

---

## 2. Assets & what an attacker would want

| Asset | Where | Attacker goal | Fund risk |
|---|---|---|---|
| User bet funds | DeepBook Predict vault (DUSDC) | Steal / divert payouts | **Out of CAL scope** — same risk as betting on Predict directly |
| `AttentionIndex` scores | CAL shared object | Manipulate heatmap ranking to pump a narrative | None (discovery-only; never an input to any payout) |
| Featured-market curation | CAL `FeaturedMarket` objects | Inject spam/scam labels into CAL UI | None |
| `ProfileNFT` tier/streak | CAL owned objects | Inflate own rank / fake reputation | None (cosmetic) |
| Index methodology doc | Walrus blob, hash on-chain | Swap weights without provenance | None (tamper-evident via on-chain hash) |
| Caps (Admin/Curator/Keeper/LevelUp) | multisig + hot wallet | Gain CAL-side write authority | None reaches payout |

---

## 3. Trust boundaries

```
[User wallet / zkLogin]  --PTB-->  [DeepBook Predict + Block Scholes oracle]   <-- payout authority lives HERE, not in CAL
        |                                   ^
        | same PTB (atomic, optional)       | (settlement; CAL never calls)
        v                                   |
[CAL featured_market::record_bet_via]  ..event only..  [CAL keeper / indexer]
        ^                                                      |
        | reads (provenance copy)                              | holds KeeperCap+CuratorCap+LevelUpCap (no funds)
        v                                                      v
[CAL attention_index (shared)]                         [CAL profile_nft]
```

**Key boundary:** the line between CAL and Predict is **one-directional and fund-free**. CAL reads Predict's public events off-chain; CAL's only on-chain "write" near a bet is an event-emitting sibling call (`record_bet_via`) that takes **no Predict objects** — so a CAL bug can never abort, front-run, or brick a user's `predict::mint`.

---

## 4. Capability blast radius

| Cap | Holder | If compromised | Mitigation |
|---|---|---|---|
| `AdminCap` | 2/3 multisig | Rotate caps, swap index methodology blob | Multisig; `UpgradeCap` behind 90-day timelock; methodology change emits `MethodologyUpdated` (publicly auditable) |
| `CuratorCap` | 2/3 multisig | Spam/scam labels in CAL UI only | Multisig; humans can `unfeature`; no fund path |
| `KeeperCap` | Hot wallet (gas-only) | Write garbage scores → wrong heatmap | Treated as low-value/expendable; **optimistic lock (`expected_version`) blocks lost-update races**; `AdminCap` can `rotate_keeper` → freeze to `@0x0` |
| `LevelUpCap` | Same wallet as `KeeperCap` | Inflate NFT tiers/streaks | Cosmetic only; rotatable |

Worst-case if the **entire keeper hot wallet** is drained: attacker can write a wrong heatmap and inflate NFTs until `AdminCap` (cold multisig) rotates the caps. **No funds, no payouts, no user positions affected.**

---

## 5. Attack vectors & defenses

### 5.1 `attention_index` (audited — 18/18 tests pass, 3-stage review clean)

| Vector | Defense | Status |
|---|---|---|
| Forged `KeeperCap` to write scores | `update_scores` checks `cap.id == idx.keeper_cap_id` (ID match, not type-only) | ✅ tested |
| Lost-update race (two keepers overwrite) | Optimistic lock: caller passes `expected_version`, abort on mismatch | ✅ tested |
| Replay an old update PTB | `version` monotonic bump; stale `expected_version` aborts | ✅ tested (`version replay`) |
| `u64::MAX` / overflow on score writes | VecMap overwrite-not-grow; scores are bps, no arithmetic overflow path | ✅ tested (u64::MAX, 200-write) |
| Keeper key theft → freeze grief | **S1 fixed**: `rotate_keeper` to `@0x0` cleanly freezes writes (no dangling auth) | ✅ fixed + tested |

**Known Low/Nit (deferred to pre-mainnet, not exploitable):** Q1 `#[error]` annotation migration, Q2 `tvl_updated_at_ms` is really all-lane last-write timestamp, Q3 asymmetric getter API, S2 old-cap dust (harmless), S3 version overflow abort (unreachable), S4 unbounded bps (by design — UI clamps).

### 5.2 `featured_market` (to be built — design-level defenses)

| Vector | Defense |
|---|---|
| Curator features a fake/malicious `(oracle, strike, side)` | Worst case = bad UI card; user funds go to real Predict regardless. 2/3 multisig accountability. Frontend should still validate `oracle_id` exists & is active before rendering. |
| `record_bet_via` spoofed attribution (fake `BetPlacedVia`) | Cosmetic — only inflates "bets via CAL" analytics. `amount` deliberately **omitted** from event (frontend-supplied → spoofable); precise size correlated off-chain from Predict's own `mint` event by sender+digest. |
| `record_bet_via` used to brick a bet | Impossible by construction: it takes no Predict objects and calls nothing in Predict; it only emits. PTB atomicity means it rides along with `mint`, never gates it. |
| Stale featured card after oracle settles | `mark_expired` is permissionless after `expiry_ms`; frontend filters `expired == true`. |
| Provenance forgery (`attention_snapshot`) | Snapshot is copied from `attention_index` at `feature()` time + stamped with `attention_version` → reproducible against the index's event log. |

### 5.3 `profile_nft` (to be built)

| Vector | Defense |
|---|---|
| Self-mint inflated NFT | `mint` gives Newbie tier 0 only; tier/class only mutable via `LevelUpCap` (keeper). |
| Forge wins via fake outcomes | `record_outcome` requires `LevelUpCap`; keeper derives outcome from Predict `OracleSettled` events (authoritative source), not user claims. |
| Tampered NFT art | `image_blob_id` is a Walrus content hash; tampering changes the hash. |

### 5.4 Off-chain / economic

| Vector | Defense / note |
|---|---|
| Attention-score manipulation (Twitter brigading, wash TVL) | Winsorize social at p95; composite blends 3 independent sources (0.4 TVL / 0.3 social / 0.3 market). Discovery-only → no payout leverage even if skewed. |
| PLP liquidity exploit (whale moves fill price) | Empirically **size-independent** slippage; binding constraint is Predict's 80% exposure cap, not CAL. Demo locked to ATM±$2k strikes; UX surfaces ~2% round-trip entry cost. (See `move-notes.md` 2026-05-30.) |
| OTM tail unredeemable (`min_ask=0.01` floor) | Out of CAL control (Predict config). Mitigation: CAL UI refuses to feature deep-OTM strikes. |
| Keeper single point of failure | MVP single-instance; leader election deferred to v1.5. Keeper outage = stale heatmap, **not** stuck funds. |
| Sponsored-TX provider abuse (gas drain) | Per-flow gas budget; provider (Enoki/Shinami) rate limits. Low priority — fixed 2% entry cost ≫ gas. |

---

## 6. Explicitly out of scope (by design)

- **Settlement correctness / oracle manipulation** — owned by Block Scholes `OracleSVICap`. CAL has no settlement code and cannot influence payouts.
- **Predict vault solvency / payout** — DeepBook Predict's responsibility.
- **DUSDC / stablecoin de-peg** — upstream.

These are the user's risk when betting on Predict at all; CAL neither adds nor removes them.

---

## 7. Open items before mainnet

- [ ] Build `featured_market` + `profile_nft`, then re-run `move-code-quality → sui-security-guard → sui-red-team` on each.
- [ ] Resolve `attention_index` Q1–Q3 Low findings.
- [ ] Decide Sponsored-TX provider (Enoki vs Shinami) + set per-flow gas cap.
- [ ] Frontend validation: reject rendering featured cards whose `oracle_id` is inactive or deep-OTM.
- [ ] `UpgradeCap` → 90-day timelock object (public commitment) before mainnet publish.
