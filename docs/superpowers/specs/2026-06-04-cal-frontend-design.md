# CAL Frontend dApp — Design Spec

**Version**: 1.0 (draft)
**Date**: 2026-06-04
**Status**: Approved for implementation handoff
**Audience**: AI developer building the CAL frontend from scratch
**Source of truth for contracts**: `docs/specs/2026-05-28-cal-architecture-spec.md` (v0.3). Where this doc and the architecture spec conflict on on-chain behavior, the architecture spec wins.

---

## 0. Read This First (hard constraints — do not violate)

These are non-negotiable invariants from the contract architecture. A frontend that breaks them is wrong even if it compiles.

1. **CAL never custodies funds and never settles.** Money flows **user ↔ DeepBook Predict directly** via `predict::mint` / `redeem_permissionless`. CAL contracts hold zero user funds. The frontend must NEVER route a bet "through" a CAL contract.
2. **A bet = `predict::mint` on an existing BTC `OracleSVI` at a strike on the grid.** Predict's AMM (PLP vault) sets the price. The frontend **cannot change payout math**. All "betting modes" (§6) are presentation/challenge layers over identical underlying mints.
3. **`record_bet_via` is event-only attribution and OPTIONAL.** Append it as a **sibling call in the same PTB** as `predict::mint`. It takes no Predict objects and cannot abort/brick the bet. If it fails to be included, the bet still works — degrade gracefully, never block a bet on it.
4. **No true parlay / combined payout.** "Bet 5, all must win for 5×" requires self-settlement, which CAL does not have. Multi-bet = N independent mints in one PTB. Any "all-win" reward is a **cosmetic on-chain badge / streak buff** (ProfileNFT), never multiplied money.
5. **`ProfileNFT` class/tier rules live OFF-CHAIN (keeper).** Frontend only (a) reads current class/tier/wins/losses/streak/specialty, (b) listens to `Evolved`/`OutcomeRecorded` events to animate. Frontend must NOT compute level-ups itself.
6. **Demo liquidity constraint**: only surface **ATM ± $2k strike** markets. UX must explicitly show **~2% entry cost** (fixed spread, round-trip ATM ~4%). OTM tails have exploding % cost — do not feature them. (See architecture spec §14 #9.)
7. **Sponsor private key is server-only.** The Enoki sponsor private API key lives in the `/api/sponsor` serverless function env, NEVER in client code/bundle. Client uses only the Enoki **public** key.
8. **`predict::mint` exact signature is NOT assumed here.** Before writing the bet PTB, the developer MUST read the Predict source (`deepbookv3 @ predict-testnet-4-16`, module `deepbook_predict::...`) and confirm the real `mint` argument list (BalanceManager? Coin<DUSDC>? oracle ref? strike/side encoding?). Do not copy a guessed signature. (Lesson 2026-05-29: verify external protocol APIs against source, never trust prose.)

---

## 1. Product Summary

CAL ("Crypto Attention Layer") is a **discovery layer + identity game** on top of DeepBook Predict. Users browse curated BTC binary prediction cards wrapped in narrative context, swipe to build a bet basket, submit one batched sponsored transaction, then collect winnings and evolve a Profile NFT. The hook is a **dopamine loop**: low-friction swipe betting + streaks + NFT evolution + an on-chain "attention" signal nobody else has.

**Scope of this build**: full four capabilities (Discover / Bet / Portfolio / Profile) + 8 UX mechanics (§6), mobile-first with a desktop dashboard variant.

---

## 2. Tech Stack (pinned)

| Layer | Choice | Notes |
|---|---|---|
| Build / framework | **Vite + React + TypeScript** | Sui official `@mysten/create-dapp` baseline. SPA, no SSR. ⚠ If the scaffold still pins the deprecated `@mysten/dapp-kit`, replace it with `@mysten/dapp-kit-react` 2.x (next row) on first setup. |
| Chain interaction | **`@mysten/dapp-kit-react` ^2.0 + `@mysten/sui` ^2.0** | ⚠ NOT the deprecated `@mysten/dapp-kit` (JSON-RPC only). 2.x is a **split package**: hooks + `DAppKitProvider` from `@mysten/dapp-kit-react`; UI (`ConnectButton`/`ConnectModal`) from `@mysten/dapp-kit-react/ui` (importing from root fails). Client = **`SuiGrpcClient`** (`@mysten/sui/grpc`) via `createDAppKit` factory — NOT the old three-provider setup, NOT a JSON-RPC client. |
| Auth + gas | **`@mysten/enoki`** | zkLogin (Google) + sponsored tx, **fully via Enoki** — no self-hosted proving service. ⚠ Enoki↔dapp-kit 2.x + gRPC compatibility is UNVERIFIED — see §11.2 (blocking validation before building auth). |
| Data fetching/cache | **TanStack Query** | Already a dapp-kit peer dep. Cache chain reads, event polling. |
| Styling | **Tailwind CSS** (+ shadcn/ui optional as primitive base) | Most flexible for glassmorphism + narrative typography; easy to re-skin. |
| Animation | **Framer Motion** | Swipe gestures, evolution reveal, streak flame. Declarative = maintainable, not hand-coded. |
| Charts (Radar) | **Plain SVG / Framer Motion** | Radar chart is simple; avoid a chart-lib dependency. |
| Walrus NFT art | **HTTP aggregator (blob URL), NOT `@mysten/walrus` SDK** | Avoid pulling `@mysten/walrus` (sui@1.x) into a sui@2.x client → dual-sui type hell. Load images by aggregator URL from `image_blob_id`. |
| Backend (sponsor) | **Vercel**: static SPA + one `/api/sponsor` serverless function | Holds Enoki private key. NOT Next.js — Vite SPA + a single function. |
| Deploy | **Vercel Hobby** for demo | ⚠ Hobby tier is non-commercial. Re-evaluate before GTM (Vercel Pro or migrate to Cloudflare Workers + Pages). |

**Principle**: stay on the Sui official stack; do UI/CSS customization on top of official tools. Do not swap out dapp-kit or introduce a competing wallet/state abstraction.

---

## 3. Architecture & Data Flow

> ⚠ **Platform baseline (testnet v1.72.2 / Protocol 124)**: JSON-RPC is **deprecated and removed (April 2026)** — Quorum Driver disabled. Do NOT use JSON-RPC for anything. Current-state reads → **gRPC** (`SuiGrpcClient`). Frontend queries + events → **GraphQL (beta)**. This is why the stack uses `@mysten/dapp-kit-react` 2.x (gRPC-native), not the deprecated `@mysten/dapp-kit`.

```
┌─────────────────────────────────────────────────────────────┐
│  Browser (Vite SPA)                                          │
│  ┌──────────────┐   reads (TanStack Query)                   │
│  │ React app    │ ──── gRPC (current state) ──► Sui fullnode │
│  │ dapp-kit 2.x │ ──── GraphQL (queries/events) ► Sui GraphQL│
│  │ enoki client │ ───────────────────────────► predict-server│
│  └──────┬───────┘      (oracles, positions, settled events)  │
│         │ build PTB (predict::mint ×N + record_bet_via ×N)   │
│         │ + Enoki zkLogin ephemeral sig                       │
└─────────┼────────────────────────────────────────────────────┘
          │ POST unsigned/partial tx
          ▼
   ┌─────────────────┐  holds Enoki PRIVATE key
   │ /api/sponsor    │  → Enoki sponsor API signs as gas payer
   │ (Vercel func)   │  → returns sponsored tx
   └────────┬────────┘
            │ sponsored + user-signed tx
            ▼
        Sui network ──► predict::mint (funds: user ↔ Predict)
                    ──► cal::featured_market::record_bet_via (event only)
```

**Reads**: object/current-state reads via **gRPC** (`SuiGrpcClient` from `useCurrentClient`); list/filter queries and **event queries via GraphQL (beta)** — NOT `queryEvents` (JSON-RPC, removed). Plus `predict-server.testnet.mystenlabs.com` (oracles list, user positions, settled outcomes). Wrap all reads in TanStack Query with sane `staleTime`. Balance checks (DUSDC pre-bet) use the **`coinBalance`** API (fungible coins), not legacy mixed balance. Note: `TypeName` fields serialize as a plain string (e.g. `"0x2::sui::SUI"`) since v1.70+ — parse accordingly.

**Writes**: every write is a PTB. Bet writes go through the sponsor function. Reads never do.

---

## 4. On-Chain Reference (testnet)

| Thing | Value |
|---|---|
| CAL package | `0x91497fbf72b7c41a1584301d91b172db1dc4f58761a2a0d2f1c668d0cc97cbb8` |
| Predict package | `0xf5ea2b3749c65d6e56507cc35388719aadb28f9cab873696a2f8687f5c785138` |
| Predict object | `0xc8736204d12f0a7277c86388a68bf8a194b0a14c5538ad13f22cbd8e2a38028a` |
| Predict registry | `0x43af14fed5480c20ff77e2263d5f794c35b9fab7e2212903127062f4fe2a6e64` |
| DUSDC type | `0xe95040085976bfd54a1a07225cd46c8a2b4e8e2b6732f140a0fc49850ba73e1a::dusdc::DUSDC` |
| predict-server | `https://predict-server.testnet.mystenlabs.com/oracles` |
| Active oracles | BTC only, ~75 min rolling expiry, min strike $50k, tick $1k |

> ⚠ These are the values as of the integration test (2026-06-03). The CAL `FeaturedRegistry`, `AttentionIndex`, `ProfileRegistry` shared-object IDs are created at publish/init time — the developer must read them from the publish output / a config file (`src/config/contracts.ts`). Do not hardcode object IDs that don't exist yet; centralize all IDs in one config module.

### 4.1 CAL read accessors (for the UI)

`featured_market::FeaturedMarket` (shared object) fields/getters:
`oracle_id`, `underlying_asset`, `strike`, `side` (0/1), `expiry_ms`, `category`, `narrative_label`, `attention_snapshot`, `attention_version`, `featured_at_ms`, `is_expired`.

`attention_index::AttentionIndex` (shared object) getters:
`version`, `tvl_updated_at_ms`, `methodology_blob_id`, `is_methodology_set`, and `VecMap<String,u64>` for `tvl_scores`, `social_scores`, `market_scores`, `composite_scores`, plus `composite_score_of(category)`.

`profile_nft::ProfileNFT` (owned object) getters:
`class` (u8), `tier` (u8), `wins`, `losses`, `streak`, `category_specialty` (`VecMap<String,u64>`), `image_blob_id` (Walrus), `minted_at_ms`.

### 4.2 CAL writes the frontend calls

| Call | Who | When | Args (confirm against source) |
|---|---|---|---|
| `featured_market::record_bet_via(market, ctx)` | user | sibling call in bet PTB | `&FeaturedMarket` only. Event-only. Optional. |
| `profile_nft::mint(image_blob_id, clock, ctx)` | user | first visit / "create profile" | `image_blob_id: ID` (Walrus default art), `&Clock`. Free, mints Newbie tier 0. |
| `featured_market::mark_expired(market, clock)` | anyone | optional, to clean stale cards | permissionless display flag only. Frontend can skip — filter by `expiry_ms` client-side instead. |

**Keeper-only (NOT called by frontend, but frontend listens to their events)**:
`featured_market::feature` / `unfeature` / `rotate_curator`, `attention_index::update_scores` / `update_methodology` / `rotate_keeper`, `profile_nft::record_outcome` / `evolve` / `rotate_level_up_cap`.

### 4.3 Events the frontend subscribes to

| Event | Module | UI reaction |
|---|---|---|
| `Featured` / `Unfeatured` / `MarkedExpired` | featured_market | refresh deck |
| `BetPlacedVia` | featured_market | Live Pulse feed (§6.7) |
| `IndexUpdated` / `MethodologyUpdated` | attention_index | bump Radar version, animate score changes |
| `OutcomeRecorded` | profile_nft | update streak HUD, win/loss toast |
| `Evolved` | profile_nft | **global full-screen evolution reveal** (§6.3) |

Query events via **GraphQL (beta)** polled through TanStack Query for MVP — NOT `client.queryEvents` (JSON-RPC, removed). GraphQL supports event filtering by type + sender. Optional: GraphQL subscriptions for live updates if time permits — polling is the safe default. Confirm the current GraphQL event schema against `sui-docs-query` before building `useCalEvents`.

---

## 5. Information Architecture

### 5.1 Mobile (default, ~70% of users) — 5-tab immersive

```
┌─────────────────────────────────────┐
│ 🔥3  CAL          v142⟳    ◉0x4f..b8 │  Global HUD: streak · attn version · address
├─────────────────────────────────────┤
│ ▸ TODAY'S MODE: ⚡BLITZ (random)     │  Daily drop + random mode banner (§6.6)
│                                       │
│        ╭───────────────────╮         │
│        │ 🔥 DEFI SUMMER 2.0│         │
│        │ ATTN 94 ▲         │         │  Swipe Deck (§6.1) — main screen
│        │ "narrative copy"  │         │
│        │ BTC>$72k ⏳4h     │         │
│        ╰───────────────────╯         │
│      👈DOWN    skip⬆    UP👉          │
│                                       │
│  ⚡LIVE: 0x91 bet UP DeFi ·2s         │  Live Pulse ticker (§6.7)
├──────┬──────┬──────┬──────┬──────────┤
│ 🃏Deck│📡Radar│🛒Cart│💼Port│ 👤Profile│  5 tabs
└──────┴──────┴──────┴──────┴──────────┘
        2️⃣  ← cart badge: items staged
```

| Tab | Contents | Mechanics |
|---|---|---|
| 🃏 Deck | swipe cards + today's-mode banner + Live Pulse | §6.1, §6.6, §6.7 |
| 📡 Radar | attention radar + category ranking; tap category → filter deck | §6.4 |
| 🛒 Cart | staged markets + per-item conviction slider + "submit batch (1 PTB)" | cart batch + §6.8 |
| 💼 Portfolio | open positions, pending settlement, `redeem` entry, win/loss history | Predict redeem |
| 👤 Profile | NFT art + streak flame + specialty skill bars + evolution history | §6.2, §6.5, §6.3 |

**Global overlays (not tabs)**: Evolution Reveal (§6.3) fires on `Evolved` from any screen; Streak HUD (§6.2) persists in top bar.

### 5.2 Desktop (~30%, traders) — 3-column dashboard, no tab switching

```
┌──────────────────────────────────────────────────────────────────────────┐
│ CAL // ATTENTION LAYER     ⚡TODAY: BLITZ     🔥3 STREAK   v142⟳  ◉0x4f..b8 │
├──────────────┬─────────────────────────────────────┬───────────────────────┤
│ 📡 RADAR      │            🃏 DECK                   │  🛒 CART (2)          │
│  DeFi 94▲    │      ╭───────────────────────╮       │ ▸ DeFi Summer  UP    │
│  AI   88▲    │      │  🔥 DEFI SUMMER 2.0   │       │   ●──── 50 DUSDC     │
│  L2s  71▼    │      │  ATTN 94 ▲            │       │ ▸ AI Mania    DOWN   │
│  Meme 63●    │      │  "narrative copy"     │       │   ──●── 20 DUSDC     │
│              │      │  BTC>$72k ⏳4h12m     │       │ ──────────────────── │
│ tap → filter │      ╰───────────────────────╯       │ TOTAL ~70 + 2%       │
│              │   [◀DOWN 0.38] [skip] [UP 0.62▶]     │ [ Submit (1 PTB) ]   │
│              │    ← → keyboard to swipe              │                      │
├──────────────┴─────────────────────────────────────┴───────────────────────┤
│ ⚡LIVE 0x91 UP DeFi ·2s   🐋0xaa WHALE UP $50k ·15s   0x3c DOWN ·22s         │
├──────────────────────────────────────────────────────────────────────────┤
│ 💼 PORTFOLIO  /  👤 PROFILE  → secondary pages or expandable drawers         │
└──────────────────────────────────────────────────────────────────────────┘
```

- 3 persistent columns: Radar (left, discovery) · Deck (center, bet) · Cart (right, live basket).
- **Keyboard**: ← / → swipe, space = skip, Enter = submit batch. Traders live on the keyboard.
- Portfolio / Profile demote to secondary pages or bottom drawers (out of the way while trading).
- **Same React components + same bet PTB engine** as mobile; only the layout container differs (responsive breakpoint). Build components layout-agnostic.

---

## 6. UX Mechanics (all 8 in scope)

Underlying psychology engine: variable reward + progress + social proof + loss aversion (streak fear). Every mechanic hits at least one.

### 6.1 Swipe Deck (core / main screen)
```
        ╭───────────────────────────╮
        │  🔥 DEFI SUMMER 2.0       │
        │  ATTN 94 ▲12%             │
        │                           │
        │  "TVL up $2.1B in 3 days, │
        │   can it keep climbing?"  │
        │                           │
        │  BTC > $72k · ⏳ 4h12m    │
        │  ───────────────────────  │
        │  ◀ DOWN 0.38   UP 0.62 ▶  │
        ╰───────────────────────────╯
   👈 swipe = stage DOWN   stage UP = swipe 👉
              ⬆ swipe up = skip / next card
```
- Each card = one `FeaturedMarket`. **Swipe left = stage DOWN, right = stage UP, up = skip** to next card.
- Swiping **stages into the Cart** (does NOT bet immediately — see decision below). Next card appears.
- Card shows: narrative_label, category, attention_snapshot (with ▲/▼ vs prior version if known), strike + side framing as a human question ("BTC > $72k?"), countdown to `expiry_ms`, UP/DOWN price from Predict AMM.
- Filter out `is_expired` / past-`expiry_ms` cards client-side.

**Decision (locked): swipe → cart → batch submit, NOT bet-per-swipe.** Rationale: a real bet needs an amount + confirmation; per-swipe on-chain tx (even gasless) has latency and breaks flow. Swipe is a fast triage gesture; commitment happens in Cart.

### 6.2 Streak Engine
```
  🔥🔥🔥  3-WIN STREAK
  ────────────────────────
  2 more wins → evolve to 🐋 WHALE tier
  ⚠ streak updates after the next settlement
```
- Read `ProfileNFT.streak`. Render as a flame meter in the global HUD; breaking a streak plays a "shatter" animation.
- Loss aversion: "2 more wins → evolve to next tier." Streak updates only after settlement (`OutcomeRecorded` event). Data is fully on-chain; this is display + animation only (cheap).

### 6.3 Evolution Reveal (global overlay)
```
  ✦ ･ ｡ﾟ  LEVEL UP  ﾟ｡･ ✦
  Trader  →  DeFi Degen
  TIER ★★☆☆☆ → ★★★☆☆
  [ new NFT art loaded from Walrus ]
```
- Listen for `Evolved` event for the user's profile → full-screen "level up" / unboxing animation, load new Walrus art (`new_image_blob_id`).
- Class/tier are keeper-decided (off-chain). Frontend reacts to the event; never computes the upgrade. Expect settlement latency between win and evolution.

### 6.4 Attention Radar (product differentiator — CAL's soul)
```
  ATTENTION RADAR              ⟳ v142
        DeFi
         94▲
   L2s ◖─────◗ AI
   71▼          88▲
        Memes
         63●
  ─────────────────────────────
  tap a category → filter the deck to its markets
```
- Read AttentionIndex `composite_scores` (and tvl/social/market for a breakdown view). Render as a radar/heat ranking across categories.
- `version` bump → animate score deltas ("market sentiment shifting").
- Tap a category → filter the Deck to that narrative's featured markets. This is the discovery → bet funnel.

### 6.5 Category Specialty Badges
```
  YOUR EDGE
  ━━━━━━━━━━━━━━━━━━━━
  DeFi    ████████░░  Lv.4  "DeFi Sniffer"
  AI      ███░░░░░░░  Lv.1
  Memes   █████░░░░░  Lv.2
  → 3 more DeFi wins to unlock "Yield Whisperer"
```
- Read `ProfileNFT.category_specialty` (`VecMap<category, win_count>`). Render as RPG skill bars / specialty levels.
- Drives completion: "win 3 more in DeFi to unlock the 'Yield Whisperer' title." Titles/thresholds are cosmetic, client-side labels mapped from on-chain counts (keep the mapping in one config file).

### 6.6 Daily Narrative Drop + Random Mode
```
  🔔 TODAY'S DROP · 09:00
  "ETF inflows hit record — can BTC hold?"
  6 featured today · mode: ⚡BLITZ (random/daily-seeded)
```
- Curator uploads a daily batch of featured markets (`feature()`). Frontend frames the top of Deck as "TODAY'S DROP."
- **Random/rotating mode**: on each Deck entry, pick (random or daily-seeded) one of the modes below. Modes are **filters + UI rules over the same swipe→cart→batch engine** — low marginal cost. They do NOT change payout.
  - **Blitz**: 60s timed, hide odds, swipe on narrative only; reveal hit-rate at the end.
  - **Conviction**: §6.8 slider sets each size.
  - **Streak Run**: stage the whole batch; all-win → streak buff / title (on-chain badge, not multiplied money — the "legal parlay").
  - **Contrarian**: only show markets where the crowd leans heavily one way (derived from `BetPlacedVia` aggregation); betting against earns a contrarian badge.
  - **Curator's Pick**: the daily 6 featured.
- ⚠ Push notifications for the daily drop need PWA/web push — **descope to an in-app banner** for the demo.

### 6.7 Live Pulse
```
  ⚡ LIVE
  0x4f..  bet UP   DeFi Summer    ·2s
  0x91..  bet DOWN AI Mania       ·8s
  🐋 0xaa.. WHALE bet UP  $50k    ·15s
```
- Subscribe to `BetPlacedVia` (and `Featured`) events → scrolling live feed. Highlight whales / streak-holders.
- Social proof + FOMO. Polling-based for MVP.

### 6.8 Conviction Slider
```
  You picked UP. How sure?
  😐 ───────●──────── 🔥
  small               max
  size scales with conviction (locked to ATM±$2k strike)
```
- In the Cart, per staged item: a slider sets bet size (😐 small ↔ 🔥 max). Locked to ATM ± $2k strike per the liquidity constraint; show the ~2% entry cost inline.

### Priority (if time pressured, build in this order)
1. **Swipe Deck (6.1) + Cart batch + Conviction (6.8)** — the core bet engine.
2. **Streak (6.2) + Evolution (6.3)** — retention hooks, data already on-chain.
3. **Attention Radar (6.4)** — differentiation.
4. **Live Pulse (6.7), Specialty (6.5), Daily/Random mode (6.6)** — depth.

---

## 7. The Bet Flow (cart → batch PTB → sponsor)

This is the highest-risk path. Implement carefully.

### 7.1 Sequence
1. User swipes N cards into Cart (client state: `[{ market, side, ... }]`).
2. In Cart, user sets each item's size (Conviction slider). Show total + ~2% entry cost.
3. User taps **Submit**. Build ONE `Transaction` (PTB) containing, for each staged item:
   - the real `predict::mint` call (args per Predict source — see §0.8), funding from the user's DUSDC,
   - a sibling `cal::featured_market::record_bet_via(market)` call (optional, never gates the mint).
4. Sign the PTB with the Enoki zkLogin ephemeral key (client).
5. POST the tx to `/api/sponsor`; the function adds the Enoki sponsor signature (gas payer) and returns it (or executes it via Enoki — confirm Enoki's sponsored-tx API shape).
6. Execute; on success, clear Cart, optimistically show pending positions, invalidate position queries.

### 7.2 Failure handling (fail loud)
- If the sponsor function errors (quota, key, Enoki down) → surface a clear error, keep the Cart intact, offer retry. Do NOT silently drop staged bets.
- If a single `mint` in the batch would fail (e.g. oracle expired mid-flow) → the whole PTB aborts atomically. Re-validate `expiry_ms` client-side right before submit; drop expired items with a visible notice.
- `record_bet_via` can never break the bet; if you're unsure about a call, omit it rather than risk the mint.

### 7.3 Adversarial cases to defend (red-team the bet path)
- **Stale oracle**: card looked active but expired before submit → re-check `expiry_ms` pre-submit; atomic abort is the backstop.
- **Insufficient DUSDC / balance manager**: detect before submit, show "need more DUSDC" + faucet link (testnet).
- **Strike off the ATM±$2k band**: never let a card outside the band reach the Cart (filter at deck-build time).
- **Sponsor endpoint abuse**: the `/api/sponsor` function must validate the tx (only allow `predict::mint` + `cal::*` calls, sane gas budget) before sponsoring — do not blind-sign arbitrary txs, or your gas wallet gets drained. Rate-limit per address.
- **Double-submit**: disable Submit while a tx is in flight; dedupe on tx digest.

---

## 8. UI Style (B + C: glass cards + narrative-first)

**Direction**: modern DeFi glassmorphism (depth, translucency, subtle neon accents, rounded cards) carrying **narrative-first content hierarchy** (the story/headline leads; numbers support). Avoid generic AI-template look — lean into editorial typography for narrative labels.

### Design tokens (starting point — tune in Tailwind config)
- **Base**: dark. Background near-black with a faint cool gradient (e.g. `#0A0B0F` → `#11131A`).
- **Glass surface**: semi-transparent panels, `backdrop-blur`, 1px translucent border (`white/8`), soft shadow.
- **Accent**: an electric/neon primary for attention + CTAs (pick one signature hue, e.g. violet→cyan gradient). UP = green-leaning, DOWN = red/magenta-leaning, kept tasteful not casino-garish.
- **Typography**: a strong display face for narrative_label / headlines (editorial feel); clean sans for data; tabular-nums for prices/scores.
- **Motion**: Framer Motion springs for swipe (drag + throw), layout transitions, and the evolution reveal. Keep durations short (150–300ms) so the deck feels snappy. Reduced-motion fallback.
- **Density**: mobile = airy, one hero card; desktop = denser dashboard.

Use the `frontend-design` skill's principles at build time. Components must be layout-agnostic and re-skinnable (tokens in one place), since this will be tuned heavily.

---

## 9. Component Inventory (suggested)

- `AppShell` (responsive: mobile tab nav vs desktop 3-col) · `GlobalHUD` (streak, attn version, address/profile) · `EvolutionOverlay` (global, event-driven)
- `SwipeDeck` + `MarketCard` + `SwipeControls` (gesture + keyboard) · `ModeBanner`
- `CartPanel` + `CartItem` + `ConvictionSlider` + `SubmitBatchButton`
- `AttentionRadar` + `CategoryRow` · `LivePulseTicker`
- `PortfolioView` + `PositionRow` + `RedeemButton`
- `ProfileView` + `NftCard` + `StreakFlame` + `SpecialtyBars`
- Hooks: `useFeaturedMarkets`, `useAttentionIndex`, `useProfile`, `usePositions`, `useCalEvents` (typed event subscriptions), `useBetBatch` (PTB builder + sponsor submit), `useEnokiAuth`.
  - **dapp-kit 2.x API (do not use 1.x names)**: client = `useCurrentClient()` (NOT `useSuiClient`); account = `useCurrentAccount()`; connection = `useWalletConnection()`. There is no `useSignAndExecuteTransaction` / `useSuiClientQuery` hook — execute via `useDAppKit().signAndExecuteTransaction({ transaction })`, and build reads with `useCurrentClient()` + TanStack Query. Result is a discriminated union: check `result.FailedTransaction` (throw with its error) vs `result.Transaction.digest` (success → `client.waitForTransaction` before re-reading). Provider = `createDAppKit({ networks, defaultNetwork, createClient: (n) => new SuiGrpcClient({...}) })` wrapped in `<DAppKitProvider>`, with the `declare module` type augmentation.
- Config: `src/config/contracts.ts` (all package/object IDs + types), `src/config/categories.ts` (valid categories + title mappings), `src/config/modes.ts` (mode definitions).

---

## 10. Out of Scope (do not build)

- Any settlement / payout logic in the frontend (Predict + keeper own it).
- True multiplied parlay payouts.
- OTM / non-ATM±$2k markets.
- Self-hosted zkLogin proving service (Enoki owns it).
- Push notifications (descoped to in-app banner).
- Keeper logic (separate off-chain service; not this repo).
- Marketing site / SEO pages.

---

## 11. Open Items for the Developer to Resolve

1. **Exact `predict::mint` signature** — read Predict source before writing the bet PTB (§0.8). This is the single biggest unknown.
2. **🔴 BLOCKING: Enoki ↔ dapp-kit 2.x + gRPC compatibility** — confirm `@mysten/enoki` works with `@mysten/dapp-kit-react` 2.x and `SuiGrpcClient` BEFORE building auth. Older Enoki integration targeted the deprecated `@mysten/dapp-kit` (`registerEnokiWallets`). Verify: (a) zkLogin wallet registration in the 2.x wallet-standard flow, (b) sponsored-tx API shape (client sends partial tx → server adds sponsor sig, vs server executes), (c) gRPC client compatibility. If Enoki 2.x support is not ready, this changes the auth approach — flag immediately, do not build around an unverified assumption. (Lesson 2026-05-29: verify external APIs against source/live, not prose.)
3. **predict-server endpoints for user positions** — confirm the exact route for fetching a user's open positions + settled outcomes (needed for Portfolio).
4. **Shared-object IDs** (FeaturedRegistry, AttentionIndex, ProfileRegistry) — pull from publish output into `contracts.ts`.
5. **Default NFT Walrus art blob** — need a default `image_blob_id` for `mint`.
6. **Display V2 for `ProfileNFT`** (contract-side gap, affects frontend rendering) — Display V2 is activated (Registry `0xd`) on testnet. For the NFT to render correctly in wallets/explorers, `profile_nft` should register a Display V2 entry resolving `image_blob_id` → Walrus aggregator URL. Frontend renders its own NFT card regardless, but flag this to the contract owner so external surfaces show the art. (Not a frontend blocker.)

---

## 12. Success Criteria

- A user with no wallet can log in with Google (Enoki zkLogin), land on the Deck, swipe 2–3 cards into the Cart, set sizes, and submit **one gasless batched transaction** that lands `predict::mint` on testnet — verified by reading the resulting positions back.
- Radar reflects live AttentionIndex scores and filters the Deck on tap.
- Profile shows a minted NFT with live streak/specialty; a settled win (via keeper) animates streak + (on threshold) triggers an Evolution reveal.
- Works responsively: mobile 5-tab and desktop 3-column from the same components.
- No frontend code path custodies funds, routes bets through CAL contracts, or blocks a bet on `record_bet_via`.
