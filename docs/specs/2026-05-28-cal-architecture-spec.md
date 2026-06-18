# CAL — System Architecture Specification

**Version**: 0.3 (draft) — **major pivot 2026-05-29**: Predict testnet only exposes BTC oracles (3059 records, 100% BTC, all caps held by Block Scholes). Custom narrative oracles impossible in MVP. Pivoted to "AttentionIndex as discovery primitive, bet layer rides Predict's BTC markets." Renamed `narrative_market` → `featured_market` (curation-only, no settlement). Removed `OracleCap`. See §17.
**Date**: 2026-05-29
**Source of truth (business)**: [`../../BUSINESS_SPEC.md`](../../BUSINESS_SPEC.md)
**Source of truth (MVP scope)**: `../../../CAL-MVP-Plan.md` (defers on conflict)
**Target network**: Sui testnet (Protocol 124, v1.72.2), mainnet post-hackathon
**Architect**: sui-architect skill output, 2026-05-28

> Items flagged **[推測]** require explicit confirmation before implementation. Items flagged **[DEFER-v1.5]** are intentionally out of MVP scope.

---

## 1. Executive Summary

CAL is a **Sui-resident discovery layer + identity game** sitting on top of DeepBook Predict. We **do not** create our own prediction markets — Predict only supports oracles authorized by its `AdminCap` (currently Block Scholes, BTC-only). Instead, CAL:

1. Publishes a **3-category Crypto Attention Index** on-chain as a public good (DeFi / Meme / NFT-Gaming). Updated every 30 min from DefiLlama + Twitter + Predict-implied. Other dApps can read it free.
2. **Curates and labels** which Predict BTC binary markets to surface in CAL, with **narrative context** (e.g. "DeFi rotation hot → directional BTC vol play, 1H expiry"). This is the editorial layer.
3. Runs a **dynamic ProfileNFT + League** that levels up based on real Predict outcomes, creating the consumer / SocialFi loop.

The bet layer rides whatever Predict supports — today BTC; as Predict expands underlyings (negotiate with Mysten/Block Scholes), CAL surfaces them with narrative context. The on-chain index is the differentiator and the only thing that needs custom Move code.

Three decoupled on-chain surfaces:
- `attention_index` — **the on-chain primitive**. Public-read shared object, keeper-written. Powers heatmap UI, institutional API, external dApp reference.
- `featured_market` — **curation-only registry** linking a CAL narrative label to an existing Predict `(OracleSVI, strike-grid)`. No settlement, no funds custody. Curator gate via `CuratorCap`.
- `profile_nft` — identity ledger. Keeper records outcomes by **reading Predict events** (`OracleSettled` from `predict-server`), not by being a counterparty.

CAL has no settlement code path. Money flows user ↔ Predict directly via `predict::mint / redeem_permissionless`. CAL's contracts hold zero user funds. This collapses the trust surface from "oracle + cap + keeper + multisig" to "curator + index keeper" — neither of which touches payouts.

---

## 2. System Overview

```mermaid
graph TB
    subgraph "Off-chain"
        FE[Next.js Frontend<br/>zkLogin + dApp Kit]
        KP[Keeper Service<br/>Node.js + @mysten/sui]
        IX[Attention Aggregator<br/>DefiLlama + Twitter v2 + Predict implied]
        API[Institutional Read API<br/>v1.5 — REST/GraphQL]
        SP[Sponsored TX Gateway<br/>Mysten enoki/shinami]
    end

    subgraph "Sui Chain (testnet)"
        FM[featured_market<br/>curation registry, no funds]
        AI[attention_index<br/>shared object]
        PN[profile_nft<br/>dynamic NFT]
        PR[predict::* official<br/>OracleSVI BTC-only<br/>cap held by Block Scholes]
        DB[deepbook_v3 + margin<br/>v1.5 only]
    end

    subgraph "External"
        DL[DefiLlama API]
        TW[Twitter API v2]
        WAL[Walrus<br/>NFT SVG + index methodology]
        PS[predict-server.testnet<br/>Mysten indexer]
    end

    FE -->|read positions + oracles| PS
    FE -->|read heatmap + featured| AI
    FE -->|read featured labels| FM
    FE -->|sign zkLogin tx| SP
    SP -->|sponsored PTB: predict::mint| PR
    KP -->|update_scores KeeperCap| AI
    KP -->|curator updates| FM
    KP -->|poll OracleSettled events| PS
    KP -->|redeem_permissionless| PR
    KP -->|record_outcome LevelUpCap| PN
    IX -->|aggregate| DL
    IX -->|aggregate| TW
    IX -->|implied prob| PS
    KP -.->|pull weights| IX
    PN -->|image_url| WAL
    AI -.->|methodology hash| WAL
    API -.->|v1.5| AI
```

---

## 3. Trust Boundary (simplified after pivot)

CAL holds no user funds and runs no settlement code. The trust surface is asymmetric and small:

| Surface | Trusted party | Worst-case if compromised |
|---|---|---|
| **Settlement of bets** | DeepBook Predict + Block Scholes (`OracleSVICap`) | Out of CAL's scope — same risk as betting on Predict directly |
| **Attention Index values** | CAL `KeeperCap` holder | Wrong heatmap; no payout impact (heatmap is discovery only) |
| **Featured market curation** | CAL `CuratorCap` holder (2/3 multisig) | Wrong/spammy labels in CAL UI; users can still bet directly via Predict |
| **NFT levels & league points** | CAL `LevelUpCap` holder (reading Predict events) | Wrong tier/streak; cosmetic |

**Index methodology document** (weights, source list, dampening rules) is stored on Walrus; blob hash written into `attention_index.methodology_blob_id`. Mutating weights requires `AdminCap` and emits `MethodologyUpdated`. This gives institutional readers cryptographic provenance for the discovery index.

**No CAL code touches the bet hot path.** User → zkLogin → Sponsored TX → `predict::mint` directly. For attribution, the frontend appends a sibling call `cal::featured_market::record_bet_via(market, ctx)` in the **same PTB** — this only emits `BetPlacedVia{featured_market_id, attention_snapshot}` and takes **no Predict objects**, so CAL never sits between the user and `predict::mint`. The PTB's atomicity guarantees the event exists only when the real mint succeeds; the event call cannot abort or brick the bet. Removing CAL's attribution call would not change settlement — users would just lose narrative attribution. (Decision 2026-05-30, see §14 #10.)

---

## 4. Module Architecture (Move)

### 4.1 `attention_index` (shared object)

```move
public struct AttentionIndex has key {
    id: UID,
    // Settlement-grade
    tvl_score: VecMap<String, u64>,        // category → bps (e.g. "defi" → 1800 = +18%)
    tvl_updated_at_ms: u64,
    // Discovery-grade (UI only — DO NOT reference in settle paths)
    social_score: VecMap<String, u64>,
    market_score: VecMap<String, u64>,
    composite_score: VecMap<String, u64>,
    // Provenance
    methodology_blob_id: ID,               // Walrus blob
    version: u64,                          // monotonic, bumped on every update
    keeper_cap_id: ID,                     // only this cap can write
}

public struct KeeperCap has key, store { id: UID }
public struct AdminCap has key, store { id: UID }
```

Entry functions:
- `init(otw, ctx)` — module init, creates shared `AttentionIndex`, transfers `AdminCap` + `KeeperCap` to deployer.
- `update_scores(idx: &mut AttentionIndex, cap: &KeeperCap, category, tvl_bps, social_bps, market_bps, composite_bps, ctx)` — emits `IndexUpdated`.
- `rotate_keeper(idx, admin: &AdminCap, new_cap)` — emergency rotation.
- `update_methodology(idx, admin: &AdminCap, new_blob_id)` — emits `MethodologyUpdated`.

Events: `IndexUpdated{version, category, tvl_bps, social_bps, market_bps, composite_bps, ts}`, `MethodologyUpdated{old_blob, new_blob}`.

### 4.2 `featured_market` (curation-only registry, no funds)

A pure label/metadata layer. Each `FeaturedMarket` is a CAL editorial entry that points at an existing Predict `(oracle_id, strike, side)` triple and attaches narrative context. **No settlement, no funds custody, no PTB delegation.** Users still call `predict::mint` directly; CAL just decides what to surface in the UI and emits an attribution event when a bet originates from a featured card.

```move
public struct FeaturedMarket has key {
    id: UID,
    // What we're labeling
    oracle_id: ID,                         // existing OracleSVI on testnet (BTC for MVP)
    underlying_asset: String,              // mirrored from oracle, e.g. "BTC"
    strike: u64,                           // strike on the grid this card highlights
    side: u8,                              // 0=CALL/YES-above, 1=PUT/NO-below
    expiry_ms: u64,                        // mirrored from oracle
    // CAL editorial layer
    category: String,                      // "defi" | "meme" | "nft_gaming" — drives heatmap grouping
    narrative_label: String,               // "DeFi rotation hot → directional BTC vol play"
    attention_snapshot: u64,               // composite_score at time of featuring (provenance)
    attention_version: u64,                // AttentionIndex.version at time of featuring
    // Lifecycle
    featured_at_ms: u64,
    expired: bool,                         // set true once oracle settles (read from event)
}

public struct CuratorCap has key, store { id: UID }   // 2/3 multisig
```

Entry functions (all ≤ 30 LOC):
- `feature(curator: &CuratorCap, oracle_id, underlying_asset, strike, side, expiry_ms, category, narrative_label, idx: &AttentionIndex, clock, ctx)` — creates the card. **Reads `attention_index` for `attention_snapshot` + `version` — this is the only place index is referenced by another module, and only as a provenance copy (not a control flow input). Allowed because it does not affect payouts.**
- `unfeature(curator: &CuratorCap, market: FeaturedMarket)` — delete (curator yanked a stale card).
- `mark_expired(market: &mut FeaturedMarket, clock)` — permissionless after `expiry_ms` passes; flips `expired` so frontend filters it out.
- `record_bet_via(market: &FeaturedMarket, ctx)` — **event-only attribution** (Decision 2026-05-30, §14 #10). Takes **no Predict objects** and calls nothing in Predict; just emits `BetPlacedVia{featured_market_id, user: ctx.sender(), attention_snapshot, attention_version}`. Frontend appends this as a sibling call in the same PTB as `predict::mint`, so it is atomic with the real bet (mint aborts → event never lands) yet keeps CAL out of the hot path and free of any compile-time dependency on Predict's evolving type signatures. Optional — skipping it loses attribution but the bet still works. `amount` is deliberately omitted (frontend-supplied values would be spoofable); precise size is correlated off-chain from Predict's own `mint` event by sender + tx digest.

**Curation rationale**: Predict markets exist whether we feature them or not. `CuratorCap` is just CAL's editorial gate — what shows up in our heatmap. There is no fund risk from bad curation; worst case is a confusing UI. Held by 2/3 multisig for accountability, not security.

**No `narrative_market::settle`**. CAL's keeper has no settlement code. When the underlying `OracleSVI` settles (Block Scholes pushes the post-expiry price), `predict-server` emits the event; our keeper consumes it to update `ProfileNFT` and trigger `predict::redeem_permissionless` on user positions (Idea Bank #8).

### 4.3 `profile_nft` (dynamic identity)

```move
public struct ProfileNFT has key, store {
    id: UID,
    owner: address,
    class: u8,                             // 0=Newbie .. 4=DeFi_Sage etc.
    tier: u8,                              // 0..5 (Mythic)
    wins: u64, losses: u64, streak: u64,
    category_specialty: VecMap<String, u64>,  // category → wins
    image_blob_id: ID,                     // Walrus SVG
    minted_at_ms: u64,
}

public struct LevelUpCap has key, store { id: UID }  // held by keeper
```

Entry functions:
- `mint(ctx)` — anyone, free, mints Newbie tier 0.
- `record_outcome(nft: &mut ProfileNFT, cap: &LevelUpCap, category, won: bool, ctx)` — keeper-called after settle.
- `evolve(nft: &mut ProfileNFT, cap: &LevelUpCap, new_class, new_tier, new_blob_id)` — keeper recomputes class/tier off-chain, writes back.

Class/tier rules live off-chain (keeper); on-chain only stores result + blob pointer. This keeps logic upgradeable without `package_upgrade`.

### 4.4 Dependencies (`Move.toml`)

```toml
[dependencies]
Sui = { git = "https://github.com/MystenLabs/sui.git", subdir = "crates/sui-framework/packages/sui-framework", rev = "framework/testnet" }
Predict = { git = "https://github.com/MystenLabs/deepbookv3.git", subdir = "packages/predict", rev = "predict-testnet-4-16" }   # confirmed 2026-05-28
DeepBook = { git = "https://github.com/MystenLabs/deepbookv3.git", subdir = "packages/deepbook", rev = "predict-testnet-4-16" } # v1.5 only — strategy cards
```

**Testnet on-chain references** (from `predict-server.testnet.mystenlabs.com`, sampled 2026-05-29):
- Predict package: `0xf5ea2b3749c65d6e56507cc35388719aadb28f9cab873696a2f8687f5c785138`
- Predict object: `0xc8736204d12f0a7277c86388a68bf8a194b0a14c5538ad13f22cbd8e2a38028a`
- Registry: `0x43af14fed5480c20ff77e2263d5f794c35b9fab7e2212903127062f4fe2a6e64`
- DUSDC type: `0xe95040085976bfd54a1a07225cd46c8a2b4e8e2b6732f140a0fc49850ba73e1a::dusdc::DUSDC`
- Block Scholes `OracleSVICap`: `0x09c3dfff1abb4cd648753805c18a05bcc03d2a4c8f9f7a04b928568aed59f9e3` (informational — we never hold this)
- Active oracles: BTC only, rolling expiries every ~75 min, min strike $50k, tick $1k

> **v1.47+ change**: DeepBook must be added explicitly to `Move.toml` (no longer transitive).

---

## 5. Off-chain Architecture

### 5.1 Keeper service

- Runtime: Node.js + TypeScript + `@mysten/sui` SDK
- Three loops:
  - **Index loop** (30 min cron): refresh `AttentionIndex`.
  - **Featured-card loop** (15 min cron): rotate featured Predict markets as old expiries settle and new oracles activate. Holds `CuratorCap` (acceptable for MVP — humans can override via multisig).
  - **NFT loop** (event-driven): poll `predict-server` for `OracleSettled` events on oracles tied to featured markets; for each user position, derive outcome, call `record_outcome` on `ProfileNFT`, then `predict::redeem_permissionless`.
- Hot wallet: `KeeperCap` + `LevelUpCap` + `CuratorCap`. **No funds.** Gas-only; sponsored TX for user flows.
- Failover: single-instance MVP, leader election v1.5.

### 5.2 Attention aggregator

- Pulls DefiLlama `/protocols` filtered by Sui ecosystem, computes 7d delta → `tvl_bps`.
- Twitter API v2 filtered stream on category-specific tracked keyword lists, run through outlier dampening (winsorize at p95) → `social_bps`.
- Predict-implied probability scraped from `predict-server.testnet.mystenlabs.com` per market, aggregated to category mean → `market_bps`.
- Computes `composite_bps = 0.4*tvl + 0.3*social + 0.3*market` and writes all four to chain in one PTB.

### 5.3 Frontend

- Next.js 15 + App Router + Server Components + Cache Components (per Vercel guidance for Sui v1.72.2 era).
- Wallet: `@mysten/dapp-kit-react` + zkLogin (Google + Apple, via Enoki SDK).
- Data:
  - Heatmap → reads `AttentionIndex` shared object via gRPC (`coinBalance`/object read).
  - Positions → reads `predict-server.testnet` REST.
  - User profile → reads owned `ProfileNFT` + Walrus SVG.
- Share card → `html2canvas` → PNG → `navigator.share` / X intent URL.

### 5.4 Data access pattern

| Use case | Path |
|---|---|
| Read current `AttentionIndex` | gRPC (single object read, hot path) |
| Read user positions | Mysten official `predict-server` REST |
| Read historical index | Custom indexer **[DEFER-v1.5]** — for MVP, snapshot table populated by keeper into Supabase / Postgres |
| Institutional API | Postgres-backed REST/GraphQL **[DEFER-v1.5]** |

JSON-RPC is deprecated (April 2026 removal) — **do not use**.

---

## 6. Permission System (Capabilities)

| Cap | Holder | Power | Blast radius if compromised |
|---|---|---|---|
| `AdminCap` | 2/3 multisig | Rotate all caps, update index methodology | Total CAL-side, but no fund risk |
| `CuratorCap` | 2/3 multisig | Feature/unfeature Predict markets in CAL UI | Spammy UI cards only |
| `KeeperCap` | Hot wallet, gas-only | Write `attention_index` scores | Wrong heatmap ranking; no payout impact |
| `LevelUpCap` | Same wallet as `KeeperCap` (low value) | Record NFT outcomes from Predict events | Inflated NFT tiers; cosmetic |

`OracleCap` from v0.2 is **removed** — CAL no longer has any settlement code. All payout authority lives in `OracleSVICap`, which Block Scholes owns and CAL never touches.

**No upgrade authority on protocol-fee multisig until 90-day timelock** (Friend.tech lesson — public commitment via on-chain `UpgradeCap` transferred to a timelock object).

---

## 7. Event System

All state changes emit events for indexer consumption:
- `attention_index::IndexUpdated`, `MethodologyUpdated`
- `featured_market::Featured`, `Unfeatured`, `MarkedExpired`, `BetPlacedVia`
- `profile_nft::Minted`, `OutcomeRecorded`, `Evolved`

Predict events we **consume** (via `predict-server`): `OracleActivated`, `OraclePricesUpdated`, `OracleSettled`, `OracleSVIUpdated` — all sourced from official indexer.

Event payload includes `version: u64` for idempotent indexer replay.

---

## 8. Error Codes (Move abort codes)

```move
// attention_index
const EWrongKeeperCap: u64 = 1;
const EInvalidCategory: u64 = 2;
const EStaleUpdate: u64 = 3;       // version monotonicity

// featured_market
const EWrongCuratorCap: u64 = 100;
const EOracleMismatch: u64 = 101;      // oracle_id doesn't match underlying_asset
const EAlreadyExpired: u64 = 102;
const ENotYetExpired: u64 = 103;

// profile_nft
const ENotOwner: u64 = 200;
const EWrongLevelUpCap: u64 = 201;
```

---

## 9. Security Considerations (threat model summary)

Full threat model: `../security/threat-model.md` (to be generated).

| Vector | Surface | Mitigation |
|---|---|---|
| **Oracle manipulation on Index** (Twitter bot, wash TVL) | `attention_index` only | Affects heatmap ranking only. CAL has no settle code path. Methodology on Walrus. Outlier dampening on social. |
| **Settlement risk** | Predict `OracleSVI` / Block Scholes cap | Inherited from Predict — same risk a user faces betting on Predict directly. Out of CAL's responsibility surface; we disclose dependency in UI. |
| **`KeeperCap` key compromise** | index writes | No payout impact. Worst case: wrong heatmap until `AdminCap` multisig rotates. |
| **`CuratorCap` key compromise** | featured UI cards | No fund risk — users can still bet directly on Predict. Worst case: confusing/spammy cards. Multisig rotation. |
| **Sponsored TX abuse** (free gas farming) | Sponsorship gateway | Per-zkLogin-address rate limit + first-N-tx allowlist at gateway. |
| **NFT sybil farming** | `profile_nft` | Mint is free but level-up requires real Predict outcomes (keeper validates via `OracleSettled` event + on-chain position lookup). Tradeable but provenance trail recorded. |
| **DeepBook Predict instability** | `predict::*` | UI degrades gracefully when no oracles are `active`. Index keeps working. Demo Day fallback: pre-recorded video of working flow. |
| **BTC-only underlying makes "narrative" pitch weak** | Pitch / judging | Reframe AttentionIndex as the independent on-chain primitive; demonstrate utility via featured BTC plays. Roadmap: negotiate with Block Scholes for narrative-underlying oracles in v1.5. |

Red team coverage: run `sui-red-team` on `attention_index` (cap-auth + monotonic version) and `featured_market` (cap-auth + oracle_id integrity). `profile_nft` is cosmetic — lower priority.

---

## 10. Testing Strategy

| Layer | Tool | Scope |
|---|---|---|
| Unit | `sui move test` | Per-module: cap auth, version monotonicity, settle threshold math |
| Integration | `sui move test` w/ `test_scenario` | Full lifecycle: create_market → user bet via predict::mint → lock → keeper update_scores → settle → redeem |
| E2E (off-chain ↔ chain) | Vitest + `@mysten/sui` against localnet | Keeper round-trip; aggregator → on-chain write |
| Monkey | Property tests (move-prop or hand-rolled fuzz) | Random category strings, threshold extremes (0, u64::MAX), version replay attempts |
| Frontend E2E | Playwright | 5-min onboarding flow (zkLogin → bet → share) |

Gas budget per entry function tracked via `sui-tester` skill, target < 10M MIST per user action.

---

## 11. Deployment Plan

| Stage | Network | Trigger | Gate |
|---|---|---|---|
| 1 | localnet | every commit | unit + integration green |
| 2 | devnet | manual, daily during dev | E2E green, keeper running 24h |
| 3 | testnet | weekly during 6-week build | Demo Day rehearsal flows green |
| 4 | testnet (final) | 2026-06-21 submission freeze | All MVP scope shipped per CAL-MVP-Plan §hard-cut |
| 5 | mainnet | post-hackathon, post-legal | dUSDC → real USDC migration ready, geo-block live |

`UpgradeCap` transferred to 2/3 multisig at testnet stage 3; transferred to timelock-wrapped multisig at mainnet stage 5.

---

## 12. Gas Optimization Notes

- `AttentionIndex` uses `VecMap<String, u64>` (3 categories only) — fine for MVP. **[DEFER-v1.5]** migrate to `Table` if categories grow > ~20.
- Batch keeper updates: single PTB writes all 3 categories × 4 fields = 12 entries; one tx instead of 12.
- `ProfileNFT` SVG is **not** stored on-chain (Walrus blob_id only) — keeps NFT mint < 2M MIST.
- Display V2 (Display Registry `0xd`) used for NFT metadata; no per-NFT `Display` object needed.

---

## 13. Tool Integration Plan (Sui ecosystem)

| Tool | Used for | When |
|---|---|---|
| **DeepBook Predict** | Core settlement | MVP — wrapped by `narrative_market` |
| **zkLogin (Enoki)** | Onboarding | MVP — Google + Apple |
| **Sponsored TX (Enoki / Shinami)** | Gasless first tx | MVP |
| **Walrus** | NFT SVG + index methodology doc | MVP |
| **Display V2 Registry** | NFT metadata | MVP |
| **gRPC** | Primary chain reads | MVP |
| **GraphQL (beta)** | Frontend bulk queries | MVP if stable enough; else gRPC only |
| **DeepBook V3 Spot + margin** | Strategy cards | **[DEFER-v1.5]** |
| **Custom indexer** | Attention historical / API | **[DEFER-v1.5]** |
| **SuiNS** | Profile vanity names | **[DEFER-v1.5]** |

---

## 14. Open Questions (architecture-level, blocks implementation)

1. ~~Predict module path & rev~~ — **resolved**: `MystenLabs/deepbookv3`, `packages/predict`, rev `predict-testnet-4-16`.
2. ~~`predict::create_market` authorization~~ — **resolved 2026-05-29**: no such function exists. Markets are `(OracleSVI, strike, side)` tuples on a strike grid; only `&AdminCap` (Mysten) can `create_oracle` / `create_oracle_cap`. CAL cannot create markets. Pivoted to curation-only design.
3. ~~`predict::resolve` authorization~~ — **resolved**: no `resolve` function. Settlement = `OracleSVICap` holder calling `update_prices` after `expiry`. Cap held by Block Scholes. CAL never settles.
4. ~~AttentionIndex settle granularity~~ — **resolved by pivot**: irrelevant, CAL doesn't settle.
5. **Sponsored TX provider** — Enoki (recommended: native Mysten + zkLogin integration) vs Shinami. Decide Week 1.
6. **GraphQL beta stability on testnet v1.72.2** — default to gRPC, GraphQL as enhancement.
7. **NFT tier math** — on-chain pure `compute_tier(wins, losses, streak)` vs off-chain keeper. Lean **on-chain**: it's simple, deterministic, and removes keeper grief vector. Class assignment can stay off-chain.
8. **Methodology document format** — Markdown spec + JSON weights table on Walrus.
9. **PLP liquidity ceiling on BTC oracles** — what bet size before spread explodes? Empirical: deposit 100 dUSDC via faucet, run a 5 / 20 / 100 dUSDC bet on a live oracle, record fill price. **Blocking for Demo Day max-bet-size UI hint.**
10. ~~**Attribution event placement**~~ — **resolved 2026-05-30**: neither "wrap the mint" nor "frontend-only". Use **same-PTB event-only** `record_bet_via(market, ctx)` that emits `BetPlacedVia` but takes no Predict objects. Gets the on-chain attestation (atomic with the real mint, real sender) without the costs of the wrapper option: no compile-time dependency on Predict's mutable type signatures, and CAL can never sit in / brick the bet hot path. Rejected the wrapper (`place_bet_via`) because it demotes CAL from publisher to bet-intermediary — worse legal posture, larger trust surface, brittle against Predict's evolving API — for a "provably ours" claim that is itself gameable (the wrapper only proves someone called our function, not that our narrative drove the bet).
11. **Tier-up trigger for NFT** — should the keeper re-derive tier on every Predict `OracleSettled` event, or batch nightly? Settled events are ~every 75 min × 5 oracles = ~96/day, totally manageable to handle per-event. Lean **per-event** for responsive UX.

---

## 15. Next Steps

1. Update `BUSINESS_SPEC.md` and `CAL-MVP-Plan.md` to reflect Path A pivot (replace "Sui DeFi TVL > $X" narrative-market demo flow with BTC-binary-via-narrative-context flow). Critical because Demo Day script must match what we can actually ship.
2. Empirical PLP liquidity test on live BTC oracle (§14 #9).
3. Decide Enoki vs Shinami (§14 #5).
4. Generate `docs/architecture/module-dependency.mmd` and `docs/security/threat-model.md`.
5. Hand off to `sui-developer` in order: `attention_index` → `featured_market` → `profile_nft`. All three are now < 200 LOC and independent of each other.

---

## 16. Design History

**v0.1 → v0.2 (2026-05-28)**: Removed `attention_index` from settle path. Earlier design coupled `narrative_market::settle` to `attention_index.tvl_score` with `index_version_at_lock` snapshot for race protection. Re-reading BUSINESS_SPEC §13 ("Index used for settlement *only when sourced from DefiLlama*") revealed the intended parse was **"DefiLlama feeds settlement directly; index is a separate read-side artefact"**, not "settle reads a filtered subset of the index." The v0.1 design conflated *being a public on-chain primitive* with *being on the write path of our own settle*. Correct: index value is proven by being **read by many** (heatmap UI, institutional API, external dApps), not by being self-referenced. Patch decoupled: market stores own `data_source`/`threshold_value`/`observed_value`; `OracleCap` separated from `KeeperCap`. Also resolved §14 #4 (settle granularity) as a side effect — any data source / threshold per market.

**v0.2 → v0.3 (2026-05-29) — major pivot**: After reading `MystenLabs/deepbookv3@predict-testnet-4-16` source and live `predict-server.testnet` data:

- **No `predict::create_market`, no `predict::resolve`.** Markets are not first-class objects — they are `(OracleSVI, strike, side)` tuples on a strike grid. `create_oracle` / `create_oracle_cap` require `&AdminCap` (Mysten-only). Settlement = `OracleSVICap` holder calling `update_prices` after `expiry`; cap is held by Block Scholes.
- **Live testnet has only BTC oracles** (3059 records sampled, 100% BTC, rolling sub-hour expiry, min strike $50k). No SUI/ETH/narrative underlyings.

v0.2's `narrative_market::settle` assumed either a non-existent `predict::resolve` or a cap CAL can't hold. **Pivoted** to "AttentionIndex as the on-chain primitive, `featured_market` as pure curation layer over existing Predict markets, no CAL-side settlement, no CAL fund custody." Demo bet flow becomes BTC binary surfaced via narrative context (e.g. "DeFi rotation hot → directional BTC vol"). Removed `OracleCap`, `data_source`, `threshold_value`, settle error codes, observation grace window. Trust surface collapsed from 5 caps to 4, none touching payouts.

Pitch reframe: from "Bloomberg Terminal where you bet on narrative TVL" → "Sui's first on-chain attention primitive + gamified consumer surface for Predict; narrative-underlying oracles are a v1.5 roadmap item with Block Scholes." BUSINESS_SPEC.md and CAL-MVP-Plan.md need corresponding edits (see §15 #1) — this spec is now the source of truth where it conflicts.

*End of architecture spec v0.3.*
