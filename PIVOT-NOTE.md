# 2026-05-29 Pivot Note — Path A

> **TL;DR**: BUSINESS_SPEC.md was patched in place. CAL-MVP-Plan.md (one level up, outside this directory) needs manual edits — see §3 below. Architecture spec v0.3 is now the source of truth.

## 1. Why the pivot

Empirical findings on 2026-05-29:

| Discovery | Source | Implication |
|---|---|---|
| `predict::create_market` / `predict::resolve` do not exist | `MystenLabs/deepbookv3@predict-testnet-4-16` source, `packages/predict/sources/*.move` | Original `narrative_market` wrapper design is unbuildable |
| `create_oracle`, `create_oracle_cap` require `&AdminCap` | `registry.move:99-104` | Only Mysten can mint oracles; CAL cannot |
| Settlement = `OracleSVICap` holder calling `update_prices` after expiry | `oracle.move:147-171` | Only Block Scholes (current cap holder) can settle |
| 3059 oracles live on testnet, 100% BTC | `https://predict-server.testnet.mystenlabs.com/oracles` sampled 2026-05-29 | No Sui/ETH/narrative underlyings exist |

## 2. What the pivot is (Path A)

- **AttentionIndex stays as the on-chain primitive** (3-category, 30-min keeper, public read).
- **`narrative_market` → `featured_market`**: curation-only registry of `(OracleSVI, strike, side)` triples with narrative labels. No settle code. No funds custody.
- **CAL is not in the bet hot path**. Users call `predict::mint` directly via PTB. CAL just labels + indexes + identity-game.
- **ProfileNFT outcomes** are recorded by keeper consuming Predict `OracleSettled` events from `predict-server`.
- **MVP bet target = BTC** (only underlying live). Narrative-underlying oracles → v1.5 roadmap with Block Scholes.

Trust surface collapsed: 5 caps → 4 caps, none touching payouts. CAL holds no user funds.

## 3. Document state

| Document | State |
|---|---|
| `docs/specs/2026-05-28-cal-architecture-spec.md` | ✅ Updated to **v0.3** (source of truth) |
| `BUSINESS_SPEC.md` (this directory) | ✅ Patched in place with pivot note at top + per-section overrides |
| `../CAL-MVP-Plan.md` | ⚠️ **NOT patched** — outside writable sandbox. Manual edits required, see §4. |

## 4. CAL-MVP-Plan.md edits required (manual)

Add this preamble after line 7:

```markdown
> **架構真相（衝突時以此為準）**：`04-cal-crypto-attention-layer/docs/specs/2026-05-28-cal-architecture-spec.md` v0.3+

> **2026-05-29 PIVOT NOTE**：實測 Predict testnet 後確認：
> (1) Predict 沒有 `create_market` / `resolve` 公開介面；
> (2) 所有 oracle 創建/結算鎖在 `&AdminCap`（Mysten）+ `OracleSVICap`（Block Scholes）；
> (3) testnet 上 3059 個 oracle 全部是 BTC。
> **CAL 無法自建「Sui DeFi TVL > $X」這類 narrative market**。
> 以下 MVP scope 的「敘事市場合約」改為 `featured_market` 策展層；用戶實際下注標的是現有的 BTC binary。
> Narrative-underlying oracles 列入 v1.5 與 Block Scholes 商業合作 roadmap。
```

Then patch these sections:

| § | Original | Replacement |
|---|---|---|
| §1 MUST HAVE「敘事市場合約」 | Move module: 建立 / 鎖盤 / 結算 / 派彩 | `featured_market` Move module: curation-only registry. No settle, no funds custody. |
| §1「Predict 整合」 | 每個敘事市場對應一個 Predict binary market | 用戶 PTB 直接呼叫 `predict::mint`; CAL 不在 bet hot path. MVP 下注標的: BTC binary (唯一活的 oracle). |
| §2 Flow A 下注卡片 | 「未來 7 天 Sui DeFi TVL 是否突破 $X？」 | 「DeFi rotation hot → BTC 1H above $73k」(featured BTC binary 加敘事 context) |
| §2 Flow B 結算 | keeper 從 DefiLlama 拉 TVL → narrative_market::settle | Block Scholes update_prices 結算 oracle → CAL keeper 消化 `OracleSettled` event → `predict::redeem_permissionless` |
| §3 `NarrativeMarket` struct code block | 整段 | 替成 `FeaturedMarket { oracle_id, underlying_asset, strike, side, expiry_ms, category, narrative_label, attention_snapshot, attention_version, featured_at_ms, expired }` (see arch spec §4.2 for full def) |
| §4 Week 2「`narrative_market::create / lock / settle`」 | | `featured_market::feature / unfeature / mark_expired`; remove settle work |
| §4 Week 4「`narrative_market::settle` + 派彩」 | | Keeper subscribes `predict-server` for `OracleSettled` events → `LevelUpCap` records → `predict::redeem_permissionless` batched |
| §5 賽道對照表 | `narrative_market` 每個市場映射到一個 Predict binary | `featured_market` 策展層; 用戶直接 `predict::mint`; CAL 在 BTC oracle 上加敘事 context |
| §9 收斂表 5.1.1 | ✅ Sui + binary | ⚠️ BTC binary + 敘事策展; narrative-underlying → v1.5 |

## 5. Open architectural questions still pending

See `docs/specs/2026-05-28-cal-architecture-spec.md` §14 — items 5–11 still open. Most urgent before coding:

- §14 #9: PLP liquidity ceiling on live BTC oracle (empirical test required)
- §14 #5: Enoki vs Shinami choice for sponsored TX
- §14 #10: `BetPlacedVia` event placement (on-chain attribution vs frontend-only)
