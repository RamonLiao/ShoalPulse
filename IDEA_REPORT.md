# CAL — Crypto Attention Layer

**One-line pitch**: A Sui-native narrative prediction frontend — heatmap of crypto narratives, dynamic-NFT identity, PredictLeague F2P season, all settled on DeepBook Predict.

> Existing detailed plan: [../CAL-MVP-Plan.md](../CAL-MVP-Plan.md)

## Problem it solves
Polymarket is too noisy (sports/politics/crypto mixed); DeepBook Predict is too low-level; Sui lacks a flagship C-end product. Crypto-native traders need a curated narrative venue.

## Core mechanism
- `narrative_market` Move module wraps each narrative as a DeepBook Predict binary market.
- Attention Index shared object aggregates DefiLlama TVL + Twitter + market price into per-category index (DeFi / Meme / NFT-Gaming).
- Dynamic ProfileNFT evolves with win-rate / streak / category specialization.
- zkLogin + Sponsored TX → 5-minute onboarding.
- PredictLeague season points layered on real Predict positions.

## Why this track
Hits Product & UX 20% hard (heatmap + dynamic NFT = strongest visual). Composes Predict + future Margin/Spot stacks. Onboarding story is strong. Real-World 50% is weaker because it doesn't directly stress-test SVI for serious quant flows.

## Win probability: 75/100
Strongest narrative & most polished MVP plan; but Polymarket-frontend framing risks "consumer app, not infra" reading from judges who weight "serious trading" heavily. Excellent presentation upside.

## Risks / weaknesses
- "Polymarket clone for crypto" critique.
- Attention Index methodology must be defensible, not arbitrary weights.
- Regulatory framing for prediction frontend.
- Doesn't directly hit the vol-surface / institutional theme judges keep repeating.

## Required Sui primitives
- DeepBook Predict: `predict::mint/redeem`, `PredictManager`, binary markets.
- zkLogin, Sponsored TX.
- Walrus (dynamic NFT SVG storage).
- Off-chain: DefiLlama, Twitter scraper, predict-server indexer.

## MVP scope
See full plan in [CAL-MVP-Plan.md](../CAL-MVP-Plan.md). Core: Flow A (zkLogin → faucet → bet → portfolio → NFT) + Flow B (keeper settle → payout → NFT level-up) + Attention Index live on Home.
