# 🐟 ShoalPulse

**The Crypto Attention Layer & Consumer Gateway for DeepBook Predict on Sui**

---

### ⚠️ The Pain Points

1. **📢 Noisy Prediction Markets**: Platforms like Polymarket are cluttered with politics, sports, and pop culture. Retail crypto-natives lack a specialised venue focused purely on crypto-narrative trading.
2. **🔌 Low-Level DeFi Primitives**: DeepBook Predict is an incredibly powerful protocol (rolling sub-hour binaries, SVI surfaces), but it lacks a sleek, consumer-facing product to drive mass retail adoption and volume.
3. **🔒 Opaque, Off-Chain Attention Data**: Existing crypto attention scrapers keep their scoring methodologies private and off-chain. There is no verifiable, on-chain benchmark for narrative momentum.
4. **🐌 High Onboarding Barriers**: Traditional Web3 onboarding is slow and complex, turning away casual retail participants before they can place their first trade.

---

### 💡 The Solution: ShoalPulse

ShoalPulse fuses real-time narrative sentiment with Sui’s native volatility surface, routing retail interest directly into DeepBook Predict:

*   **🌊 Crypto Narrative Heatmap**: A dynamic visualisation of crypto-sector momentum (DeFi, Meme, NFT-Gaming) powered by our on-chain `AttentionIndex` shared object.
*   **🔮 Curation-to-Trade Routing**: Automatically translates narrative trends into curated binary betting suggestions, routing trades seamlessly to DeepBook Predict's rolling BTC markets.
*   **🧬 Dynamic ProfileNFTs on Walrus**: Gamifies trading with evolving identity NFTs stored on Walrus that level up based on win-rate, streaks, and category specialisation.
*   **⚡ Sub-5-Second Onboarding**: Leverages zkLogin (Google & Apple) and Sponsored Transactions to eliminate seed phrase friction and gas management for new users.

---

### ⚙️ Core Architecture

```mermaid
graph TD
    User([User]) -->|zkLogin / Sponsored Tx| FE[ShoalPulse React Frontend]
    FE -->|Read Heatmap| AI[AttentionIndex Shared Object]
    FE -->|Direct Trade Routing| DBP[DeepBook Predict Protocol]
    DBP -->|OracleSettled Events| Keeper[CAL Settle Keeper]
    Keeper -->|Evolve NFT Metadata| NFT[Dynamic ProfileNFT on Walrus]
```

*   **Move Smart Contracts**:
    *   `attention_index`: A public shared object updated by a data keeper, aggregating TVL, social metrics, and market probability.
    *   `featured_market`: A curation registry linking narrative categories to official Predict oracle targets.
    *   `profile_nft`: An on-chain dynamic NFT referencing high-fidelity SVG assets stored on Walrus.
*   **Data Aggregation (Attention Index)**: Weighted blend of **DeFiLlama TVL** (40%), **Twitter signal** (30%), and **Predict market implied probability** (30%) to ensure verifiable and manipulability-resistant scoring.

---

### 🚀 Roadmap

*   **v1 (MVP - Current)**: Live Sui Testnet deployment featuring zkLogin onboarding, the Attention Heatmap, featured BTC binary markets, and dynamic ProfileNFT evolution.
*   **v1.5 (Mainnet)**: Partnering with Block Scholes to launch narrative-underlying oracles (e.g. Sui DeFi TVL > $X), enabling native narrative-settled contracts, strategy card composition (Spot + Margin + Predict in a single PTB), and institutional API access.
*   **v2 (Multi-chain)**: Cross-chain attention indexing (Solana, Ethereum) and licensing the Attention Index to external structured-product issuers.
