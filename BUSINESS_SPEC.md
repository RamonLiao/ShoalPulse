# CAL — Crypto Attention Layer

**Track**: Sui Overflow 2026 — DeepBook Predict ($35k / $15k / $7.5k / $5k)
**Status**: Flagship idea (Project #0 in `../REPORT.md`)
**Canonical scope**: [`../CAL-MVP-Plan.md`](../CAL-MVP-Plan.md) — this spec extends, does not contradict.
**Architecture truth (overrides where conflict)**: [`docs/specs/2026-05-28-cal-architecture-spec.md`](docs/specs/2026-05-28-cal-architecture-spec.md) v0.3+.
**Research method**: `gemini --skip-trust` for market data (Polymarket, Kaito, Cookie3, Drift BET, Friend.tech); training-data fallback flagged with **[推測]**.

> **2026-05-29 PIVOT NOTE**: After confirming Predict testnet only exposes BTC oracles and CAL cannot create/settle markets (only Mysten's `AdminCap` + Block Scholes's `OracleSVICap` can), the product design was pivoted. **CAL no longer creates "narrative markets" with custom underlyings (e.g. "Sui DeFi TVL > $X").** Instead: AttentionIndex stays as the on-chain primitive; users bet on existing Predict BTC binary markets surfaced with narrative context; ProfileNFT/League ride real Predict outcomes. Sections below still describe the original vision — read with this pivot in mind. Concrete "TVL > $X" flow examples (§4, §8 Flow A) are now **roadmap (v1.5+, contingent on Block Scholes oracle expansion)**, not MVP. Demo Day flows in §12 are superseded by architecture spec §1 / §4.2 / §15.

---

## 1. Executive Summary

CAL (Crypto Attention Layer) is the Sui-native consumer frontend for crypto narrative trading — a **heatmap of on-chain narratives**, a **dynamic-NFT identity system**, and a **PredictLeague free-to-play season**, all settling on **DeepBook Predict**.

We solve three orthogonal problems at once:
1. Polymarket is too noisy for crypto-natives (sports + politics + crypto mixed in one feed) and has no native concept of "narrative."
2. DeepBook Predict is a powerful but low-level primitive (rolling sub-hour binaries, SVI surface) — it needs a flagship C-end product to drive volume and onboarding.
3. Sui still lacks a defining consumer dApp; existing wallet-front experiences feel like ports, not crypto-native originals.

CAL's wedge is the **Attention Index**: a Sui-resident `shared object` that aggregates DefiLlama TVL + Twitter signal + market-derived implied probability into a per-category (DeFi / Meme / NFT-Gaming) score. **MVP**: the index drives editorial curation of existing Predict BTC binary markets surfaced with narrative context (e.g. "DeFi rotation hot → directional BTC vol play"). **v1.5+**: as Block Scholes / Mysten expand Predict's oracle catalogue beyond BTC, CAL surfaces narrative-underlying markets natively. Win/lose history evolves a **dynamic ProfileNFT** stored on Walrus. zkLogin + Sponsored TX collapses onboarding to under 5 minutes.

Two business surfaces sit on the same engine: a **retail SocialFi loop** (1% protocol fee + viral share cards + league leaderboard) and an **institutional read-API + white-label channel** ($5k–$50k/mo). We are not a Polymarket clone — Polymarket is upstream *data*, not a competitor.

---

## 2. Problem Statement

**Retail crypto-natives have no curated venue for narrative trading.** They want to bet on "is DeFi season back?", "will the Meme rotation last another 7 days?", "will Sui TVL flip Solana?" — questions that don't fit Polymarket's binary-event taxonomy and aren't priced by any DEX. They currently express these views with spot bags or perp leverage, which is capital-inefficient and high-variance.

**The DeepBook Predict protocol is invisible to retail.** It exposes `predict::mint / redeem`, `PredictManager`, `OracleSVI`, sub-hour rolling expiries — phenomenal primitives, terrible surface area. Without a consumer wrapper, the SVI surface stays an analytics curiosity instead of becoming the pricing engine for an actual product category.

**Institutional funds cannot allocate to "narrative" as a factor.** There is no indexable, on-chain, cryptographically referenceable Crypto Attention Index — only off-chain scrapers (Kaito, Cookie3, LunarCrush) whose methodology is private and whose data is not chain-native. A fund that wants to short "AI agent narrative" against a basket has no clean instrument.

**Sui has no flagship consumer dApp.** Foundation-level priority. The Track Handbook explicitly lists "consumer apps" and "streaks/leaderboards" in the Idea Bank.

---

## 3. Target Users & Personas

### P1 — Retail Crypto Trader ("Alex, 26, Taipei")
Holds SUI, has used Polymarket once for the US election, follows Crypto Twitter. Pain: "I want to bet on narratives but Polymarket is 80% sports." Behavior (MVP): signs in via Google (zkLogin), faucets 100 dUSDC, opens the heatmap, sees "DeFi rotation +18% 🔥 → suggested play: BTC 1H above $73k," bets 20 dUSDC on the featured BTC binary, shares a win-card to X. Behavior (v1.5+): once narrative-underlying oracles exist, the bet target itself becomes "Sui DeFi TVL > $X in 7d." KPI: D7 retention, share-card CTR.

### P2 — KOL / Strategist ("Maya, 31, on-chain alpha account, 80k followers")
Runs paid Telegram alpha groups today. Pain: no way to *prove* track record other than screenshots. Behavior: builds public "strategy cards" combining Spot + Margin + Predict legs, viewers can one-click copy (v1.5). Her dynamic NFT visibly evolves (DeFi_Sage → Mythic tier). KPI: NFT-attached follower count, copy-trade GMV.

### P3 — Crypto Hedge Fund / Market-Maker ("Continuum Capital, $80M AUM")
Already runs vol-arb on Deribit / Polymarket. Pain: no clean instrument for "narrative beta" — has to synthesize via baskets. Behavior: subscribes to the Attention Index REST/GraphQL API ($25k/mo tier), pulls 30-min historical snapshots, runs delta-1 strategy that goes long DeFi-index / short Meme-index via Predict binaries. KPI: API ARR, institutional Predict volume share.

### P4 — Sui Ecosystem Project ("a launchpad on Sui")
Wants to drive attention to its token launch. Pain: no targeted distribution. Behavior (v2): sponsors a "Will $TOKEN trade above launch price in 24h?" market, white-labels the CAL widget into its own site. KPI: white-label ARR.

---

## 4. Use Cases

1. **Narrative-contextualized bet (retail, MVP)** — Alex sees DeFi index +18% this week, opens the DeFi card, sees a curated BTC binary suggestion ("DeFi hot → BTC 1H above $73k"), bets 20 dUSDC Yes. Single PTB, zkLogin signed, gasless. Portfolio shows position with live mark from Predict. After Block Scholes settles the oracle his NFT levels up to "DeFi Sage L1." In v1.5+ the bet target itself becomes "Sui DeFi TVL > $X" once Block Scholes adds the underlying.
2. **Attention index hedge (institutional, v1.5+)** — requires narrative-underlying Predict oracles, not available in MVP. Continuum subscribes to the on-chain AttentionIndex via API and runs the hedge through whichever Predict markets best proxy narrative beta (BTC vol today; per-narrative when oracles expand).
3. **Strategy card composition (v1.5, power user)** — Maya constructs a 3-leg card: (a) long SUI on DeepBook Spot, (b) borrow dUSDC on `deepbook_margin`, (c) buy Yes on Meme-index Predict binary. Card is a serializable PTB blueprint. Followers tap "copy," sponsor signs once, position opens atomically. All three legs visible in Portfolio under one card.
4. **PredictLeague / team mode (viral retail)** — Free-to-play season: 100 simulated dUSDC weekly, points = realized PnL, leaderboard by user and by team (5-person crew). Top 100 split a real prize pool. Team captains broadcast picks in-app (v1.5 Rooms). Drives the cold-start social graph that real-money trading needs.
5. **Index-referenced structured note (v2)** — Note Studio (sibling project) uses CAL's Attention Index as the underlier for a 30-day range-accrual note. CAL becomes "pricing oracle for crypto narratives," not just a frontend.

---

## 5. Market Analysis

### TAM / SAM / SOM

- **TAM** — Global prediction-market + crypto-attention trading. Polymarket posted **~$3.02B monthly volume in Oct 2025** [source: The Block Data Dashboard, 2025] with peak **~$4.2B in Dec 2025** after MetaMask integration [source: The Block / Artemis, 2025]. Analyst consensus puts 2026 prediction-market full-year volume at **~$240–250B** with >840k monthly active wallets in Q1 2026 [source: Surgence Labs / Bitget Wallet / Polymarket — Global InfoFi Report 2026]. Combined with adjacent attention/SocialFi markets (Web3 ad spend ~$991M in 2026, SocialFi revenue ~$2.5–3B) the broader InfoFi service+data revenue pool is **~$4B/yr** on top of ~$250B notional [source: Coinbase Institutional — Crypto Market Outlook 2026: The Rise of InfoFi; Research and Markets — Web3 Advertising & SocialFi Forecast 2026-2030].
- **SAM** — Crypto-narrative-specific volume on EVM + Solana + Sui. Kaito Studio realized **~$33M ARR at ~$500M valuation in 2025** [source: Blockworks 0xResearch — Kaito/Cookie3 Pivot, Jan 2026]; institutional client count **600+ as of early 2025** [source: PANews / Kaito founder Yu Hu, 2025] confirms B2B demand. Drift BET briefly hit **$20M daily volume** on Aug 29 2024 (Harris election market) [source: SolanaFloor / Altcoin Buzz, 2024]. Internal projection (no external benchmark exists for crypto-narrative-only sub-vertical): **~$8–15B/year** by extrapolating ~5–6% of 2026 prediction-market TAM to crypto-thesis markets.
- **SOM (24 months)** — Internal projection (no external benchmark): Sui-resident crypto attention slice of $200–500M annual notional + $2–5M API ARR, based on capturing ~1% of Polymarket's estimated crypto sub-vertical (~15% of total volume) plus 3–5 institutional design partners at $25k/mo blended ACV.

### Competitive Landscape

| Competitor | Strength | Weakness vs CAL |
|---|---|---|
| **Polymarket** | Liquidity king, ~$4.2B/mo peak (Dec 2025), 612k MAU peak [source: The Block / Token Terminal, 2025] | Sports/politics noise, USDC-only, no narrative concept, no dynamic identity, EVM-bound |
| **Drift BET (Solana)** | Memecoin/LST collateral, $20M/d peak (Aug 29 2024) [source: SolanaFloor, 2024] | Single-chain, no on-chain index, Apr 2026 social-engineering exploit (~$285M loss); recovering via Tether-led $150M plan ($127.5M Tether + USDT-only settlement) [source: SolanaFloor / DL News, 2026] |
| **Azuro** | B2B liquidity layer | Sports-heavy, no consumer surface, no crypto-native UX |
| **Kaito AI** | InfoFi pioneer, $5.5M Series A at $87.5M valuation (led by Superscrypt + Spartan) [source: CoinDesk / Superscrypt, 2024], 600+ institutional clients [source: PANews, 2025] | Off-chain mindshare scoring, methodology opaque, no on-chain settlement, partners with Polymarket but doesn't *own* the venue |
| **Cookie3 / Cookie.fun** | Narrative index w/ 7TB data, "Yaps→Swaps" funnel | Read-only analytics, no trading layer, no Sui presence |
| **Friend.tech** | Proved SocialFi virality (~$52M TVL peak Oct 2 2023, ~30k ETH) [source: DeFiLlama, 2023] | Collapsed: 10% trading fees (5% creator + 5% protocol) + bonding-curve liquidity death; team transferred contract ownership to 0x000…000 on 2024-09-08 (widely framed as "soft rug" after ~$44M team profit) [source: DL News / The Block, 2024]. **Lesson for CAL**: avoid extractive fees, keep team commitment public. |
| **DeepBook Predict (official)** | The settlement layer we sit on | Intentionally protocol-only, no consumer frontend — CAL fills this gap |

**Positioning sentence**: *"Polymarket is the venue, Kaito is the signal — CAL is the first product that fuses both, on-chain, and routes the trade to Sui's native vol surface."*

---

## 6. Differentiation

Four defensible layers, each weaker alone but compounding together:

1. **Crypto-narrative-only curation**. We refuse sports/politics inventory. Every market is a crypto thesis. This single editorial decision shifts the product from "Polymarket clone" to "Bloomberg Terminal for crypto narratives."
2. **On-chain Attention Index as a referenceable primitive**. `AttentionIndex` is a Sui `shared object` updated by a keeper. Anyone — including competing dApps, Note Studio, future structured products — can `borrow_global` the latest value. Kaito's score is a SaaS API; ours is a public good with on-chain provenance.
3. **3-protocol strategy cards (Spot + Margin + Predict, single PTB)**. Most consumer prediction apps stop at "bet Yes." We compose DeepBook Spot + `deepbook_margin` + Predict in one atomic PTB. This is the "composability flagship demo" judges want to see and a moat against EVM clones that can't atomically compose three protocols at sub-second finality.
4. **Dynamic ProfileNFT identity**. 5 starter classes (Newbie, L1 Hunter, Meme Hunter, RWA Guardian, DeFi Sage), evolved by on-chain win-rate / streak / category specialization. Walrus-stored SVG so visuals don't bloat on-chain state. NFTs are tradeable on Sui's NFT layer — your reputation becomes a real asset. Lesson from Friend.tech: identity must be portable and non-extractive.

---

## 7. Product Scope

Aligned with [`../CAL-MVP-Plan.md`](../CAL-MVP-Plan.md). No conflicts.

### MVP (v1, 6 weeks → 2026-06-21 submission)
- `featured_market` Move module — curation-only registry linking CAL narrative labels to existing Predict `(oracle_id, strike, side)` triples. **No settlement, no funds custody.** (Replaces the originally-planned `narrative_market` wrapper — see architecture spec §16 v0.3.)
- `attention_index` shared object — Sui chain only, 3 categories (DeFi / Meme / NFT-Gaming), 30-min keeper refresh.
- `profile_nft` dynamic NFT — 5 styles, Walrus-stored SVG; outcomes recorded by keeper consuming Predict `OracleSettled` events.
- 4 frontend pages: Home (heatmap), Market Detail, Portfolio, Profile. Plus Free-to-play League page.
- zkLogin (Google + Apple) + Sponsored TX for first-time onboard.
- Settled-Redeem keeper calling `predict::redeem_permissionless` (event-driven).
- One-click share card (html2canvas → PNG → X/Telegram).
- Testnet only; uses official `predict-server.testnet.mystenlabs.com` indexer.
- **Underlying for actual bets in MVP: BTC binaries** (only oracle live on testnet). Narrative labels surface the curated BTC plays.

### v1.5 (post-hackathon, ~3 months, post-mainnet)
- **Narrative-underlying oracles**: business-development with Block Scholes (and Mysten) to add Predict oracles for "sui-defi-tvl", "sui-meme-mindshare", "sui-nft-volume". Without these, the "true narrative bet" thesis stays roadmap.
- Strategy cards (Spot + Margin + Predict, single PTB blueprint, copy-trade).
- Range markets (not just binary) using SVI surface.
- Rooms (KOL channels) + team mode.
- Institutional read-API beta (1 endpoint → 5 endpoints).
- Mainnet deployment + first 3 design partners (institutional).

### v2 (12 months)
- Cross-chain narrative coverage (Ethereum, Solana, Bitcoin L2s) via Wormhole / IBC bridges to read external TVL + social.
- Multi-outcome markets.
- VaR reports + white-label SDK for CEX/brokers.
- Attention Index licensing to structured-product issuers (Note Studio, third parties).
- Token / governance — explicitly out of scope until product-market fit proven.

---

## 8. User Flow

### A. Retail onboarding (≤5 min — the demo-day flow, MVP)
`cal.xyz` → "Sign in with Google" (zkLogin, auto Sui address) → faucet 100 dUSDC (sponsored) → Home shows Sui narrative heatmap (DeFi +18% / Meme −5% / NFT-Gaming +3%) + curated Predict plays → tap DeFi card → Market Detail surfaces **featured BTC binary** ("DeFi rotation hot → BTC 1H above $73k, Yes 62 / No 38") → slide 20 dUSDC Yes → confirm → zkLogin sig → success animation → Portfolio shows live position from Predict → Profile shows Newbie NFT with "2 more wins → DeFi Sage" → share card to X. *(v1.5+: the same flow but the bet target is "Sui DeFi TVL > $X" once narrative oracles exist.)*

### B. Power user (KOL strategy)
Connect Slush wallet → Strategy Builder → add legs (Spot long SUI / Margin borrow dUSDC / Predict Yes on Meme index) → preview risk + max loss → publish card → followers tap Copy → single PTB executes all three legs → leaderboard updates → KOL earns 0.3% of copier volume (v1.5).

### C. Institutional API
Sales-led onboarding → API key issued → GET `/v1/attention/sui/defi?from=...&to=...` → returns indexed time-series with provenance hash → optional signed-payload webhook on threshold cross → fund bot opens Predict position via own `PredictManager`.

---

## 9. Technical Architecture (Summary)

Full diagram in `../CAL-MVP-Plan.md §3`. No code here — pointers only.

- **Move contracts**: `featured_market` (curation-only registry, points at existing Predict `OracleSVI` + strike + side; no settle, no funds). `profile_nft` (dynamic, Walrus image). `attention_index` (shared object, keeper-written). Users call `predict::mint` directly; CAL is not in the bet hot path.
- **Indexer**: official `predict-server.testnet.mystenlabs.com` for MVP (zero custom infra). Custom indexer added v1.5 only for attention-signal aggregation that the official server doesn't cover.
- **Data sources**: DefiLlama (TVL), Twitter API v2 (social), Predict-derived implied probability (market). Internal projection (no external benchmark): weighted **40 / 30 / 30** as a starting heuristic — TVL dominant because it is the only objectively oracle-able input; backtest vs Kaito mindshare + Cookie3 indices required to confirm before Demo Day. Final methodology published as a public spec on Walrus for adversarial review. [推測 — coefficients pending backtest]
- **Identity / onboarding**: zkLogin (Google + Apple) + Mysten Sponsored TX gateway.
- **Storage**: Walrus for NFT SVG + Attention Index methodology document (cryptographic provenance for institutional buyers).
- **Composition layer (v1.5)**: Single-PTB strategy card builder calls DeepBook Spot + `deepbook_margin` + Predict in one atomic transaction.

---

## 10. Business Model

Three revenue rails, sequenced by maturity:

| Stage | Stream | Pricing | Customer |
|---|---|---|---|
| Now (MVP) | Protocol fee on real-money bets | 1% of notional (post-mainnet) | Retail |
| 3–6 mo | Free-to-play league sponsorship | Slot fee per sponsored market | Ecosystem projects |
| 6–12 mo | Institutional API subscription | $5k / $25k / $50k per mo (read / read+webhook / co-design) | Funds, market-makers |
| 12–18 mo | White-label SDK | $50k setup + 0.2% volume share | CEX, broker, regional super-apps |
| 18+ mo | Index licensing | bps on referenced AUM | Structured product issuers (incl. our own Note Studio sibling) |

**Cost structure**: Mysten Sponsored TX absorbs onboarding gas (negotiated quota); Walrus cheap; Twitter API ~$200/mo; DefiLlama free; ~3 FTE post-hackathon. Unit economics positive at ~$2M monthly notional.

**Why dual-rail wins**: retail funds growth + product feedback; institutional funds margin + defensibility. Friend.tech died because it had only the retail rail.

---

## 11. Go-to-Market

### Retail viral loop (week 0 → week 12)
1. **Hackathon Demo Day** (2026-07-20/21): live the 5-minute zkLogin → bet → share flow. Press: Sui Foundation channels, Twitter Spaces with Tony @ Mysten Labs.
2. **Closed beta** (post-mainnet): 500 invites from Sui Telegram + Discord. Free-to-play League season 0 with a $10k real prize pool (sponsored by us out of award + foundation grant).
3. **Share-card flywheel**: every winning bet has a one-tap share card with our handle + invite code. Target: K-factor ≥ 1.2 by week 8.
4. **KOL partnerships**: 10 Crypto Twitter accounts (5k–50k followers) get early Mythic-class NFTs in exchange for posting strategy cards.

### Institutional design partners (parallel track, slower)
1. **3 anchor funds** in private alpha during v1.5. Free API access in exchange for case study + roadmap input.
2. **Conference presence**: Internal plan (not yet committed): Token2049 Singapore (Oct 2026) presence via a Pod inside the Sui Foundation main booth — Sui typically sponsors at Platinum tier and allocates Pods to ecosystem partners (Walrus, DeepBook, Cetus, NAVI etc.) rather than funding standalone booths [source: Token2049 Singapore 2026 Exhibitor Guide; Sui ecosystem events 2026]. Standalone startup booth fallback budget ~$12–15k USD if Pod allocation declined. [推測 — pending Sui Foundation grant + Pod allocation decision]
3. **Index methodology paper** published on Walrus by month 4 — credibility primitive that earns institutional citation.

---

## 12. Hackathon Demo Plan + Judging Mapping

5-minute Demo Day video structure (mapped to official rubric):

| Time | Beat | Judging axis hit |
|---|---|---|
| 0:00–0:30 | Problem (Polymarket noisy / DeepBook low-level / Sui needs flagship) | Real-World context |
| 0:30–2:00 | **Flow A live**: zkLogin → faucet → narrative heatmap → tap featured BTC binary → bet → portfolio → share | **UX 20%** (heatmap + dynamic NFT + 5-min onboard) |
| 2:00–3:00 | **Flow B live**: Block Scholes settles oracle → CAL keeper consumes `OracleSettled` event → calls `predict::redeem_permissionless` for our user → NFT level-up animation | **Tech 20%** (real Predict integration end-to-end, BTC underlying) |
| 3:00–4:00 | Differentiation (3-protocol composition teaser, Attention Index methodology, institutional API curl) | **Real-World 50%** (covers consumer + analytics + composition idea-bank items) |
| 4:00–4:30 | Dual-rail business model + design partner pipeline | **Real-World 50%** |
| 4:30–5:00 | Mainnet roadmap + post-hackathon team | **Presentation 10%** |

**Target score** (per `../REPORT.md`): Real-World 48 / UX 17 / Tech 17 / Presentation 9 = **91/100**, first-prize probability ~75%.

**Hits in the official Idea Bank**: #5 (Telegram/quick predict — our share-card + sponsored-TX onboarding is the upgrade), #6 (Streaks & Leaderboard PWA — our League is exactly this), #8 (Settled-redeem keeper — we ship one), partial #2 (PLP composition — v1.5).

---

## 13. Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| **Gambling-regulation framing** (a prediction frontend = unlicensed sportsbook in some jurisdictions) | High | Testnet-only MVP; mainnet launches with dUSDC + geo-blocking US/UK; structured-product wrapping path via Note Studio sibling reframes "betting" as "narrative-index-linked notes"; legal opinion before mainnet |
| **Cold-start liquidity** (markets thin → spreads wide → users churn) | High | DeepBook Predict's shared PLP vault takes the other side by design — we don't need market makers in MVP. League's F2P pool seeds demand without LP risk. |
| **Attention Index manipulation** (Twitter botting / wash-TVL) | High | Tri-source weighted average (TVL 40 / social 30 / market 30). Outlier dampening on social. Methodology on Walrus. **MVP**: index is heatmap/discovery only — bet payouts come from Predict's BTC oracles which CAL doesn't control, so index manipulation has zero payout impact. **v1.5+ (if narrative oracles ship)**: same single-source rule applies — settle reads DefiLlama directly, not the blended index. |
| **Polymarket "consumer app not infra" critique from judges** | Medium | Lean hard on (a) Attention Index = on-chain primitive other dApps can reference, (b) 3-protocol PTB composition = infra-grade demo, (c) institutional API as parallel rail. We are a *product on top of infra we extend*, not a frontend skin. |
| **DeepBook Predict testnet instability** | Medium | Tony @ Mysten Labs office hours booked; fallback mock predict module ready by week 2 |
| **zkLogin prover quota** | Medium | Enterprise quota request submitted; self-hosted prover as backup |
| **6-week scope overrun** | High | Hard cut rule (per MVP plan): if Flow B not working by end of week 4 → drop League and dynamic NFT animations before dropping settlement |
| **Friend.tech-style identity collapse** | Medium | Non-extractive fee (1% vs FT's 10%); NFTs tradeable on Sui NFT market (no bonding curve trap); team commitment public via on-chain multisig timelock on protocol fees |

---

## 14. Open Questions

1. **Index methodology weights**: 40/30/30 is a starting guess. Need backtest against Kaito mindshare and Cookie3 to choose defensible coefficients before Demo Day.
2. **Settlement oracle authority**: who has the right to call `narrative_market::settle` in production? MVP uses our own keeper, but for institutional credibility we likely need a permissioned oracle committee by v1.5.
3. **NFT tradeability vs sybil**: if ProfileNFTs are tradeable, do we allow buying reputation? Lean **yes, with provenance trail** — sold NFTs visually marked. Needs user research.
4. **League prize pool funding**: hackathon award + grant covers season 0. Sustainable funding model from season 1 onward — protocol fee rebate? Sponsored markets? TBD.
5. **Cross-chain in v2 — bridge vs read-only**: pulling Solana/Ethereum TVL is trivial (read-only). Settling on those chains is hard. Likely answer: indices are cross-chain, settlement stays Sui-native.
6. **Token / no-token**: explicit non-decision until 12 months post-launch. Friend.tech's points-then-token playbook is a cautionary tale.
7. **Mainnet dUSDC → real USDC migration**: timing depends on Mysten Labs schedule; risks pricing dislocations during cutover.
8. **Strategy card legal status**: is a copy-traded multi-leg PTB an "investment advice" act? Likely yes in some jurisdictions — needs disclaimer + maybe KYC for KOL publishers.

---

*Sources*: `../REPORT.md` §0 (canonical scoring & differentiation); `../CAL-MVP-Plan.md` (MVP scope, contracts, milestones — this spec defers to it on any conflict); `../HANDBOOK.md` (track requirements, idea-bank alignment); gemini research 2026-05-26 (Polymarket / Kaito / Drift BET / Cookie3 / Friend.tech market data). Numbers flagged **[推測]** require verification before pitch deck finalization.
