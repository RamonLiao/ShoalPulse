# CAL 讀鏈 hooks 第二批：usePositions + useCalEvents

Date: 2026-06-18
Status: Design (approved, pending spec review)
Scope: 前端 read-only 讀鏈 — PortfolioView 部位重建 + LivePulse 事件 feed。延續 2026-06-15 第一批（useAttentionIndex/useProfile）。

## 1. 目標與範圍

- **usePositions**：PortfolioView 從鏈上事件重建使用者部位，分 Open / Settled（可 redeem）兩桶，含 est payout 與結算狀態。
- **useCalEvents**：LivePulse 全域 `BetPlacedVia` feed（poll）。
- **本 session 邊界**：純 read-only。redeem 寫入路徑、真瀏覽器 e2e **不做**（下個 session）。redeem 按鈕顯示但 `disabled` + 標註。敘事 enrich（卡片名/category）列為 optional nice-to-have。

非目標：redeem PTB / sponsor round-trip、`useFeaturedMarkets`（SwipeDeck 已直讀 live oracles）。

## 2. 鏈上模型（probe 驗證 2026-06-18）

predict source: `move/build/cal/sources/dependencies/deepbook_predict/predict.move`、`oracle.move`。

- `predict::PositionMinted has copy,drop,store`：`predict_id, manager_id, trader, quote_asset, oracle_id, expiry, strike, is_up, quantity, cost, ask_price`。重建部位**所需欄位全在**。
- `predict::PositionRedeemed`：`...owner, executor, oracle_id, expiry, strike, is_up, quantity, payout, bid_price, is_settled`。
- 注意：`quote_asset: TypeName` 在 2.x（v1.70+）序列化為純 string（非 `{name}`）；本設計 key 在 oracle_id/strike 不解 quote_asset，無影響。
- predict **無**公開 position getter；PredictManager 內部 `Table<MarketKey,u64>` 不可枚舉 → **events 是唯一枚舉路徑**（無替代方案）。
- `oracle::is_settled(&OracleSVI): bool`、`status(&OracleSVI,&Clock): u8`、`expiry`、`settlement_price: Option<u64>`。
- `predict::get_trade_amounts(predict, oracle, key, qty, clock) -> (mint_cost, redeem_payout)`：唯讀預估 payout，零 key。**前端 2.x 用 `client.simulateTransaction({ transaction, ... })` 讀 `commandResults` 解 bcs**（同 `lib/oracles.ts` `previewCost`、memory `sui-2x-grpc-client-api`）。**不是** `devInspectTransactionBlock`（那是 bet-driver.ts 的 1.x API，2.x gRPC 已移除，別照抄）。
- redeem：`redeem<Quote>` 要 `sender == manager.owner()`（owner-bound，故需 sponsored）；`redeem_permissionless` 要 `oracle.is_settled()`。→ 寫入路徑下個 session。

## 3. 重建演算法

```
positions = {}  // key = `${oracle_id}|${expiry}|${strike}|${is_up}`
for e in PositionMinted(sender=addr):   positions[key(e)].qty += e.quantity; .cost += e.cost
for e in PositionRedeemed(owner=addr):  positions[key(e)].qty -= e.quantity; .realized += e.payout
live = positions where netQty > 0
for p in live:
  oracle = getObject(p.oracle_id).json   // is_settled / expiry / status
  p.bucket = oracle.is_settled ? 'settled' : 'open'
  p.estPayout = simulateTransaction(get_trade_amounts(predict, oracle, key, p.netQty, clock)).redeem_payout  // 2.x gRPC, NOT devInspect；失敗 → fallback costPaid
```

- 敘事 enrich（optional）：同 digest 的 `BetPlacedVia.featured_market_id` → 讀 FeaturedMarket 取 category/narrative。MVP 先顯示原始 BTC strike/方向。

## 4. 檔案結構

**新檔**
- `lib/graphql.ts` — `SuiGraphQLClient`(testnet) 單例 + `fetchPositionEvents(addr)`（Minted+Redeemed 分頁）、`fetchRecentBetsVia(limit)`。**實作第一步先 probe 裝起來的 `@mysten/sui/graphql` 真實 API 與 query 欄位形狀**（lessons 2026-06-13：驗 installed SDK，別憑記憶）。
- `lib/positions.ts` — 純函式 `reconstructPositions(minted[], redeemed[]) -> Position[]`（聚合/分桶/淨額，無 IO，可單測）。型別 `Position`/`MarketKey`/`PositionEvent` colocate 此檔（同 calReads.ts 慣例）。
- `hooks/usePositions.ts` — TanStack `useQuery`，串 graphql → oracle 讀 → devInspect payout，enabled by address。
- `hooks/useCalEvents.ts` — TanStack `useQuery` + `refetchInterval` poll。

**patch**
- `components/PortfolioView.tsx` — 接 usePositions；Open/Settled 兩區；connect/loading/error/empty state；redeem 按鈕 `disabled` + tooltip「需瀏覽器 e2e（下個 session）」。
- LivePulse 元件（GlobalHUD 或現有 pulse 區）接 useCalEvents。
- `config/contracts.ts` — 加 `GRAPHQL_URL`。

分層：`positions.ts` 純決定性轉換（Rule 5），hook 只做 IO orchestration。

## 5. 錯誤處理

- GraphQL endpoint 掛 / 分頁中斷 → hook error state，PortfolioView 顯 retry，不白屏。
- 單一 oracle 讀失敗 → 該部位標 `unknown` 結算狀態、payout `—`，用 `Promise.allSettled` 不讓單點炸整列。
- devInspect payout 失敗 → fallback 顯 costPaid，不擋顯示。
- netQty ≤ 0（全 redeem / redeem>mint 防禦）→ 過濾，不顯示幽靈部位。

## 6. 測試（Rule 9：測 why；test.md：強制 monkey）

`lib/positions.ts` 純函式單測：
- 同 key 多次 mint → qty/cost 累加（why：同卡多次下注合併成一部位）。
- mint 100 + redeem 40 → netQty 60（why：redeem 必扣，否則顯示已平掉的幽靈部位）。
- 全 redeem → key 消失（why：不顯示 0 部位）。
- 多 oracle/strike 混雜 → 正確分組不串味。

Monkey：u64::MAX quantity、redeem>mint（負淨額）、重複 digest、空 events、單 address 上百筆分頁。

IO 層：對真 testnet 用 GraphQL 讀 + devInspect（零 key）驗讀路徑；dev 帳號已有 bet-driver 落鏈的真實部位當 fixture。

**完成 gate**：`npx tsc --noEmit` EXIT=0 + positions 單測全綠 + live GraphQL 讀路徑實證。

## 7. 已知 gap（Rule 12 fail loud）

- redeem 寫入路徑（sponsored round-trip）→ 下個 session。
- 真瀏覽器 e2e + in-browser monkey → 下個 session（同部署前置 handoff）。
- 敘事 enrich 若未做 → 明講，PortfolioView 顯原始 BTC strike/方向。
