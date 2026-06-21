# Move Notes — CAL

## feature() oracle 分支整合測試 — 完成（2026-06-03，testnet 5/5 PASS）

**結果**：5 分支全在真實 testnet 驗證通過，driver = `integration/driver.ts`（`@mysten/sui` 1.45.2，跑法 `ACTIVE_ADDR=<addr> npx tsx driver.ts`）。
- EInvalidSide(104) / EInvalidCategory(105) / EOracleMismatch(101) / EAlreadyExpired(102)：`devInspectTransactionBlock` dry-run（不簽名、不落鏈、零 gas），讀 `effects.status.error` 解 MoveAbort code 斷言。abort code 觀測值與 source 完全一致。
- happy：簽名落鏈建 `FeaturedMarket`，`waitForTransaction` 後讀回，assert `oracle_id`/`expiry_ms` 鏡像 == oracle 鏈上實值（證 `feature()` 從 oracle 讀、不信 caller）。tx `3eFR3PMiZ2Kzjo1eQLFAdJuuJAgxGg6GRuTveb3P8kCK`，FeaturedMarket `0x3cf5a627…e17d`。

**publish 紀錄（testnet 2026-06-03）**：
- PACKAGE `0x91497fbf72b7c41a1584301d91b172db1dc4f58761a2a0d2f1c668d0cc97cbb8`
- FeaturedRegistry (shared) `0x23c45a0e48f8e194c913ac6e59d2b549fca2413bf5744e157130c92fd257c834`
- AttentionIndex (shared) `0x2ff8bf7c05b93262cdda19a2be4e44c05fa87ede3c37a1760b8386ec42d3e024`
- CuratorCap `0x615fbb027fe2acbd729c3e71f173ef8645186b486346607a2b263d015dc74541`
- KeeperCap `0x37aae979da24301cf8265805f735f699771f498c9215e63a6771e80fddbb2574`
- featured_market::AdminCap `0x7988eb98…b29c`、attention_index::AdminCap `0xfa7d90f4…2e45`、profile_nft AdminCap/LevelUpCap/ProfileRegistry 亦建立。

**publish 踩雷（DeepBook dep 未發布地址）**：cal `sui client publish` 報 `unpublished dependencies: deepbook_predict`。因 deepbookv3 上游 Move.toml 全是 `0x0`、無 `published-at`（走環境部署）。解法：替三個 cached dep toml（`~/.move/git/.../packages/{predict,deepbook,token}/Move.toml`）補 `published-at` + named address：
- deepbook_predict：addr & published-at 皆 `0xf5ea2b3749…138`（無 upgrade）。
- deepbook：addr=`0xfb28c4cb…6982`(original)、published-at=`0x74cd5657…77c8`(ver19)。
- token(DEEP)：addr & published-at `0x36dbef86…58a8`(ver1)。
- 來源：查 predict package 的 linkage table（RPC `sui_getObject` showBcs）拿 original→upgraded 對映；OracleSVI type origin 確認 predict original=published。
- named address 用 original id（type identity），published-at 用最新 upgrade id（linkage）。編輯 cache toml 後 build/publish 需 `--allow-dirty`。

**gotcha**：active oracle ~75min roll，happy 第一次跑時 oracle 已過期 → abort 102。改拉 expiry 最遠的 active（取到一顆 runway ~22 天的）才穩。`read-after-write` 必須 `waitForTransaction`，否則 getObject 讀到未 index 狀態誤判 FAIL。

---

## feature() oracle 分支整合測試 — 決策定案（2026-06-01，已於 06-03 執行完成，見上）

**背景**：`featured_market::feature()` 收 `&OracleSVI`，其 5 個分支（happy / `EOracleMismatch` / `EAlreadyExpired` / `EInvalidSide` / `EInvalidCategory`）單元測不到 —— 因為連 side/category 的 assert 也要先傳進真實 oracle 物件。

**Move 單元測試確定無解（已查證 predict source，rev `predict-testnet-4-16`）**：
- `oracle::create_oracle` = `public(package)`，cal 碰不到。
- `oracle.move` 無任何 `#[test_only]` builder。
- `predict::create_test_predict` = `public(package) #[test_only]` → test_only **不繞過** package 可見性，dependent package（cal）的測試仍碰不到。
- 走 public `registry::create_oracle(&mut Registry, &mut Predict, &AdminCap, &OracleSVICap, ...)` → 得先組完整 `Predict`，需 `Currency<Quote>` 物件 + `TreasuryCap<PLP>`；PLP 是 predict 私有 OTW（`plp.move`，`coin_registry::new_currency_with_otw`），cal 造不出。
- → **只能上鏈整合測**。

**決策：走 testnet（不走 localnet）**。理由：
1. **全分支覆蓋無妥協**。predict-server 列 3149 oracle：19 active（happy）+ **3130 settled**（全 past-expiry，物件仍在鏈上 → `feature()` 的 `now < oracle.expiry()` 直接 abort → 真實 `EAlreadyExpired`）。原本擔心 testnet 測不到 expired 分支 = 錯。
2. 測的是 **production 真實 oracle 型別**，非自部署副本。
3. 省掉整個 Predict 部署 ceremony（localnet 多花 ~2hr 換零額外覆蓋）。localnet 唯一適用情境：要完全離線、不依賴 testnet 存活。

**testnet 已驗證事實（2026-06-01 從 predict-server 拉）**：
- `underlying_asset` 實值 = **`"BTC"`**（精確、大寫，`EOracleMismatch` 測試傳 `"ETH"` 即可觸發）。
- predict_id（共用）：`0xc8736204d12f0a7277c86388a68bf8a194b0a14c5538ad13f22cbd8e2a38028a`。
- active oracle 範例：`0xb79bf43eee9b320c72fe5b08e4fcac3071486b84d4cf7c53c27c739b30d95dd5`（expiry 1780232400000，min_strike 50000000000000 raw=$50k，tick 1000000000=$1k）。
- oracle_cap_id（Block Scholes，CAL 不持有）：`0x09c3dfff1abb4cd648753805c18a05bcc03d2a4c8f9f7a04b928568aed59f9e3`。
- settled oracle（past-expiry，給 `EAlreadyExpired`）：predict-server `/oracles` filter `status=="settled"`，任挑一個 oracle_id。注意 active oracle 約 ~75min roll，**實作時重新拉一次 active id**，舊 id 可能已 settle。

**實作計畫（~2-3hr，下個 chat）**：
1. `sui client publish` cal → testnet（已有 Predict dep + `Sui`/`MoveStdlib` override，sui=`~/.local/bin/sui` 1.71.0）。需 faucet gas。init 自動建 `FeaturedRegistry`+`CuratorCap`+`AdminCap`（featured_market）和 `AttentionIndex`+keeper cap（attention_index）。記下 publish 後所有 object id。
2. TS SDK 整合測試 driver（`@mysten/sui` **v1**，pin `^1.30`；v2 移除 SuiClient/getFullnodeUrl）。5 條 PTB：
   - **happy**：`feature(registry, curator, active_oracle, "BTC", strike, 0, "defi", "...", idx, clock)` → **落鏈** → 讀回 `FeaturedMarket` 共享物件，assert `oracle_id`/`expiry_ms` 鏡像自 oracle（驗「不信 caller、從 oracle 讀」這條核心正確性）。
   - **EOracleMismatch(101)**：active oracle 傳 `underlying_asset="ETH"` → `devInspect` dry-run assert abort 101。
   - **EAlreadyExpired(102)**：settled oracle + `underlying_asset="BTC"` → assert abort 102。
   - **EInvalidSide(104)**：side=2 → assert abort 104。
   - **EInvalidCategory(105)**：category="garbage" → assert abort 105。
   - 4 條 failure 用 `devInspectTransactionBlock` dry-run（不落鏈、不耗 gas，回傳 MoveAbort code 即可斷言）。
3. 補測完更新 progress：移除「整合測試補洞」TODO，記錄真實 abort code 觀測值。

**gotchas（從 PLP 流動性測沿用）**：
- `sui client ptb --dev-inspect`（CLI）不渲染 Move return values / 不好斷言 abort code → 用 SDK `devInspectTransactionBlock` 讀 `effects.status` / error。
- feature() 還要傳 `&AttentionIndex`（讀 composite_score）和 `&Clock`（`0x6`）。happy path 前確認 AttentionIndex 已 init 且 keeper 至少寫過一次（composite_score_of 對未知 category 行為要先確認——但 happy 用 "defi" 白名單內，OK）。

## profile_nft (2026-05-31)

**目的**：dynamic SocialFi 聲望 NFT。任何人免費 `mint` Newbie(class 0/tier 0)；勝負/演化只由 keeper 經可旋轉 `LevelUpCap` 寫。keeper 從 Predict `OracleSettled` 推導結果，非用戶宣稱 → 無法偽造勝場。CAL 不持金、不結算。

**檔案**：`move/sources/profile_nft.move`（零新增依賴，只 Sui framework）。`tests/profile_nft_tests.move`(9) + `tests/profile_nft_redteam_tests.move`(6)。

**鎖定設計決策（與使用者確認）**：
1. **拿掉 spec 的 `owner: address` 欄位**：NFT 是 `store`(可交易)，鏈上 owner 副本轉手即 stale。改用 Sui 原生 object ownership 當真相；minter provenance 放 `Minted` event(immutable、永不 stale)。
2. **可旋轉 `LevelUpCap`**：`ProfileRegistry{level_up_cap_id}` shared + `rotate_level_up_cap(&AdminCap)` id 比對撤銷。對齊 attention_index/featured_market，捨棄 spec 的裸 owned cap（外洩無法撤銷）。
3. **`category_specialty` key 驗證固定分類**(defi/meme/nft_gaming)：擋 VecMap 無界成長 + keeper 打錯字汙染。`EInvalidCategory`。
4. **class/tier 規則留 off-chain keeper**：鏈上只存結果 + Walrus blob pointer，等級曲線改動不需 package_upgrade。`evolve` 防禦性 bound：class≤4、tier≤5。

**鏈上限制 / gotchas**：
- 此版 `String` **有 copy**（`vector<u8>`、`u8:copy`）：`insert(category,1)` 後 event 仍能用 `category`，不需 clone。（既有 `clone_str` 是 `&String` 借用情境，不同。）
- `mint` 需 `&Clock` 取 `minted_at_ms`；self-transfer lint 已 `#[allow(lint(self_transfer))]`（mint 刻意給 caller）。
- `record_outcome` category 計數用 `get_mut`(存在)/`insert`(新) 兩路，避免 remove+reinsert。

**測試**：build EXIT=0 零 warning（1 suppressed=self_transfer）。**全套 46/46 PASS**（18 ai + 13 fm + 15 profile）。

**品質**：move-code-quality review 無 Critical/Warning。Low 同既有模組：`#[error]` 未用(numeric abort code，改了破 expected_failure 測試，留 mainnet 前)；測試用 `assert!` 非 `assert_eq!`(對齊風格)。

**已知風險 / 留洞**：
- security-guard 完整掃描留部署前（spec §317：profile_nft cosmetic、低優先；red-team 已 6 測試覆蓋 auth/rotation/bound）。
- `record_outcome` `won` 由 keeper 傳入 → 鏈上不驗證真實性（信任 keeper 從 OracleSettled 推導）。這是設計（cosmetic、無金流），非漏洞。

## attention_index (2026-05-30)

**目的**：on-chain 公開讀取的 attention primitive。keeper 寫 3 類別（defi/meme/nft_gaming）4 lane 分數，任何人免費讀。CAL 不持金、不結算。

**檔案**：`move/Move.toml`、`move/sources/attention_index.move`。零外部依賴（只 Sui framework，testnet rev）。

**鎖定設計決策**：
1. **keeper 授權存 ID 比對**：`AttentionIndex.keeper_cap_id: ID`，`update_scores` assert `object::id(cap) == keeper_cap_id`。`rotate_keeper` 換新 cap id → 舊 cap 即時失效（真撤銷，非純型別「持有即授權」）。
2. **樂觀鎖**：`update_scores(..., expected_version)`，assert `== idx.version` 再 `+1`，落後並發寫 abort（`EStaleUpdate`）。
3. **methodology_blob_id init 留 `@0x0` sentinel**：deploy 後 `update_methodology` 補真 Walrus blob。

**鏈上限制 / gotchas**：
- `String` 無 `copy`；category 要塞 4 map + event，用 `clone_str = string::utf8(*s.bytes())` 複製。
- Move 2024 prelude 已 auto-alias `string`/`object`/`transfer`/`tx_context`，別顯式 `use Self`（會 unused warning）。
- category 白名單硬編 `defi/meme/nft_gaming`，map 大小恆 ≤3（gas 可控；spec §12 註明 >20 才轉 Table）。

**偏離 spec §4.1**：
- 加 `KeeperRotated` event（spec §7 漏列，但符合「state change emit event」原則）。
- `init` 不收 OTW（無 Publisher/Display 需求；OTW 留給 profile_nft 的 Display V2）。
- review 後加 `EZeroKeeperAddress`(=4) + `rotate_keeper` 擋 `@0x0`、`is_methodology_set()` reader、`unset_blob()` helper。

**測試結果**：`sui move build` EXIT=0 零 warning。`sui move test` **18/18 PASS** 零 warning。
- `tests/attention_index_tests.move`（13）：init/caps、happy path、event 數、3 類別、rotate 作廢舊 cap + 新 cap 可用、EStaleUpdate（stale + replay）、EInvalidCategory（unknown + empty）、update_methodology、read accessor、monkey（u64::MAX、200 連寫 overwrite-not-grow + version 累進）。
- `tests/attention_index_redteam_tests.move`（5）：rotate→@0x0 abort、雙 rotation 中間 cap 也失效、category 大小寫/尾空白 near-miss 拒絕、methodology flag round-trip。

**Code review（三段，2026-05-30）**：
- move-code-quality：無 High/Critical。Low 待辦：Q1 `#[error]` annotation（會破 numeric abort_code 測試，mainnet 前再轉）、Q2 `tvl_updated_at_ms` 命名其實是 all-lane last-write、Q3 getter API 不對稱。
- sui-security-guard：無 High/Critical。S1（rotate→@0x0 freeze）**已修**。S2 舊 cap dust（無害）、S3 version 溢位 abort 不可達、S4 bps 無界（設計）。樂觀鎖正確擋 lost-update race。
- sui-red-team：5 攻擊向量全被防住，新增 5 測試證明。

**已知風險 / 待辦**：
- Q1/Q2/Q3 為 Low/Nit，未改（surgical；mainnet 前再處理）。
- keeper hot wallet 私鑰外洩 → 只能改 heatmap，無 payout 影響（trust surface 設計如此）。

---

## 2026-05-30 — PLP 流動性實測（arch spec §14 #9 結案，go/no-go = GO）

**目的**：驗證用戶在活的 BTC oracle 下注的真實成交價/滑點。**測法**：先 git clone deepbookv3@`predict-testnet-4-16` 讀 predict module source（lessons：假設 API 前先讀 source），確認 Predict 是 **vault-quoted AMM（PLP），不是 CLOB**——oracle 物件帶 SVI 波動率參數（a/b/m/rho/sigma），報價靠 SVI model，沒有 order book。再用 `sui client ptb --dev-inspect` + @mysten/sui SDK `devInspectTransactionBlock` 唯讀呼叫 `predict::get_trade_amounts`，零成本、不落鏈。

**交易機制（讀 source 確認）**：
- 買 = `predict::mint<Quote>`，賣 = `predict::redeem<Quote>`，標的用 `MarketKey`(oracle_id, expiry, strike, is_up)。
- 需先 `predict::create_manager` 建 `PredictManager` + `deposit<DUSDC>` 入金，mint 從 manager 餘額扣款。
- `mint` 先 `vault.insert_position` 再 `trade_prices` 報價（post-trade 報價）→ 大單的 size 效應理論上來自此，但見下方數據實際 ≈0。
- `get_trade_amounts`(UI preview) 報 **pre-trade** 價×qty，線性、不含 size skew；本場景因 size 效應≈0 故與真實價一致。

**滑點公式（sources/config/pricing_config.move，全 scaled 1e9）**：
```
spread = max(base_spread·√(fair·(1-fair)), min_spread) + base_spread·util_mult·util²
util   = min(total_mtm / vault_balance, 1.0)        # 整個 vault 的負債/資本
ask    = clamp(fair + spread, [min_ask, max_ask])   # bid = fair - spread
```
live config（鏈上 0xc8736204 讀出，全為 default）：base_spread=0.02, min_spread=0.005, util_mult=2.0, min_ask=0.01, max_ask=0.99, max_total_exposure_pct=0.80。

**Live vault 狀態**（0xc8736204 vault 欄位）：balance=1,003,776,333,821 raw → DUSDC 6 decimals → **$1,003,776（~$1M）**；total_mtm=875,624,199 → **$875.6**；**util=0.087%**。

**Ground-truth 報價（oracle 0x1368db, BTC, expiry 6/19, spot $73,597, qty=1 contract）**：
| strike$k | side | ask | bid | 全spread | half% |
|---|---|---|---|---|---|
| 73 ATM | up | 0.5465 | 0.5266 | 0.0199 | 1.86% |
| 74 ATM | up | 0.4758 | 0.4558 | 0.0200 | 2.14% |
| 80 OTM | up | 0.1285 | 0.1154 | 0.0131 | 5.37% |
| 90 深OTM | up | 0.0099 | 0.0000 | 0.0099 | ~100% |

公式驗證：ATM half-spread 0.0100 = base_spread·√0.25 = 0.02·0.5 ✓ 精準。

**三大結論**：
1. **5/20/100 DUSDC 滑點 ≈ 0（size-independent）**。100 DUSDC≈183 contracts≈+$183 負債 → util 0.087%→~0.11%，util² 變化~1e-6 → ask 變化 <1e-7。三個尺寸同一個 ask。連 $400k whale 單（近 80% exposure cap）util→0.4 也只 +0.6¢。**綁定約束是 80% exposure cap，不是滑點**。
2. **真實成本=固定 spread 非滑點**。ATM round-trip ≈ **4%**（每邊~2%），size→0 也跑不掉，是 PLP maker edge。買 ATM UP 瞬間帳面 -2%。
3. **OTM 尾部 % 成本爆炸**。80k UP half 5.4%；90k UP 因 min_ask=0.01 地板 → 買 0.0099/賣~0 幾乎無法 redeem。

**對其他決策影響**：
- §14 #5 Sponsored TX：固定 2% 進場成本 ≫ gas(~0.002 SUI/筆)，省 gas 邊際效益小 → 降優先級（onboarding 敘事仍有價值）。
- §14 #10 BetPlacedVia：不受影響，獨立決策。

**Demo 硬約束（go/no-go = GO 但有條件）**：
- (a) 敘事市場只映射 **ATM ±$2k** strike，禁用 OTM 尾部。
- (b) UX **明示 ~2% 進場成本**，別宣傳「零滑點」（技術上滑點確實≈0，但固定 spread 會被誤解）。

**Gotchas**：
- `sui client ptb --dev-inspect`（CLI text/json）**不渲染 Move return values**，只顯示 effects/gas/balance changes。要拿 return values 必須用 SDK `devInspectTransactionBlock` 讀 `results[i].returnValues`（BCS little-endian 解碼）。
- @mysten/sui v2 移除 SuiClient/getFullnodeUrl（skill 警告），但 v1 line（pin `@mysten/sui@^1.30`）仍可用 JSON-RPC，testnet 現存活。本測用 v1。
- predict source 之前以為 clone 過，實際本地找不到；重新 `git clone --depth 1 --branch predict-testnet-4-16 --sparse` 抓 packages/predict。

---

## featured_market (2026-05-31)

**目的**：curation-only registry。每個 `FeaturedMarket` 是 CAL 對既有 Predict `(OracleSVI, strike, side)` 的編輯卡片 + 敘事 context。不持金、不結算、不在 bet hot path。

**檔案**：`move/sources/featured_market.move`（261 行）。**新增 Predict 編譯依賴**（Strict variant 決策）。

**鎖定設計決策（Strict variant，使用者選）**：
1. **CuratorCap 授權 = id 比對**：`FeaturedRegistry { curator_cap_id: ID }` shared singleton，`assert_curator` 比對 `object::id(cap)`。`rotate_curator(&AdminCap, new_addr)` 換 id → 舊 cap 即時失效（真撤銷，鏡像 attention_index keeper model）。
2. **feature() 讀真 OracleSVI 驗證**：`oracle.underlying_asset()==underlying_asset` 否則 `EOracleMismatch`；`oracle_id`/`expiry_ms` 從 oracle getter 讀（權威來源，不信 caller）；`now<expiry` 否則 `EAlreadyExpired`。只碰 3 個穩定 getter（`id`/`underlying_asset`/`expiry`），最小化「Predict 型別會變」風險面。
3. **record_bet_via = event-only**（§14 #10）：`(&FeaturedMarket, &TxContext)`，零 Predict 物件、只 emit `BetPlacedVia`。**不是** pass-through wrapper。`amount` 故意不收（前端值可偽造，鏈下用 mint event + tx digest 關聯）。
4. **mark_expired permissionless**：過 expiry 後任何人可翻 `expired` flag（只動 display，無 fund 影響）。
5. **error code 偏離 spec §8**：spec 列 4 個，實作加 `EInvalidSide(104)`/`EInvalidCategory(105)`/`EZeroCuratorAddress(106)` 防禦性 const。

**Move.toml 依賴地雷（踩過）**：
- dep key **必須** = package name `deepbook_predict`（不是 `Predict`），否則 named address 綁不上。
- Predict→deepbook→token 各 pin 不同 sui commit → 必須 `Sui` + `MoveStdlib` 都加 `override = true`（rev `framework/testnet` 當單一權威源）。
- 真正在 PATH 的 sui 是 `~/.local/bin/sui` = **1.71.0**（不是 homebrew 1.55）；predict 在此版本可編譯，**不需升級 CLI**。

**測試結果**：`sui move build` EXIT=0 零 warning。`sui move test` **31/31 PASS**（18 attention_index + 13 featured_market）零 warning。
- `tests/featured_market_tests.move`（8）：init/caps、card accessors、mark_expired happy、record_bet_via event、unfeature delete、rotate_curator 新 cap 可用 + event。
- `tests/featured_market_redteam_tests.move`（5）：rotated 舊 cap unfeature 失敗、rotate→@0x0 abort、雙 rotation 中間 cap 失效、mark_expired 過早 abort、雙 mark abort。

**測試限制（誠實標註，Rule 12）**：
- `feature()` 的 oracle 驗證分支（`EOracleMismatch`/oracle 過期/side/category）**無法單元測試**：Predict 的 `create_oracle` 是 `public(package)` 給 `deepbook_predict`，cal 測試造不出 `OracleSVI`，也無 `#[test_only]` builder。→ 這些路徑留 **localnet/devnet 整合測試**。
- 為測 lifecycle 加了 `#[test_only] new_for_testing(...)` 直接造卡片繞過 oracle。

**Code review（三段，2026-05-31）**：
- move-code-quality：無 Critical/Warning。Low：Q1 `#[error]` annotation（同 attention_index deferral）、`side<2` magic number、`clone_str` 兩 module 重複（Rule 2 不抽）。
- security-guard（inline）：無 High。攻擊面小（不持金/不結算）；access control 全入口過 cap、permissionless 入口只動 display/emit、unfeature destructure+delete 正確、無算術 overflow、結構上無 reentrancy/economic/DoS。
- red-team：5 攻擊向量全防住 + 測試證明。

**已知風險 / 待辦**：
- Q1 + magic number 為 Low，mainnet 前處理。
- feature() oracle 驗證需整合測試補（見上）。

---

## 2026-06-08 — 真實端到端下注 PTB 落鏈驗證（spec §11 🔴 BLOCKING 消除）

**目標**：證明 `predict::mint` 真實簽名落鏈 + `featured_market::record_bet_via` 同 PTB atomic（前端最大風險）。
**交付**：`integration/bet-driver.ts`（@mysten/sui 1.45.2，Node 24 type-stripping 直跑）。

**結果：1/1 PASS（testnet）**
- setup tx `3ujqQ6pxAVHbSR2FzuufUJEWcGEZNqM9yDi7CxnRuKqe`：`predict::create_manager` + `featured_market::feature()` 同 PTB → 建 shared PredictManager + FeaturedMarket。
- bet tx `8hYUu9H5S2ETHoeSdzqjPxm4aTai7GwqsYC869E3DeBu`：`predict_manager::deposit<DUSDC>` + `market_key::up` + `predict::mint<DUSDC>` + `featured_market::record_bet_via` 四 call 同 PTB atomic。
- `PositionMinted`（cost=48906898 raw DUSDC、ask=489068983=0.489、qty=1e8）+ `BetPlacedVia`（featured_market_id 吻合）同 digest emit。

**關鍵鏈上事實（寫死前重查）**
- `predict::mint` 資金模型：錢從 `PredictManager` 內部餘額扣（`manager.withdraw`），不從錢包 coin 直扣 → 下注前必先 `create_manager`(share) + `deposit<Quote>`。
- `MarketKey` 是純值（`market_key::up/down(oracle_id, expiry, strike)`），非物件。`assert_key_matches`：oracle_id 吻合 + expiry==oracle.expiry() + strike 在 grid（`(strike-min)%tick==0` 且 min≤strike≤max）。
- **`staleness_threshold_ms = 30_000`（30 秒）**：`assert_live_oracle` 要求 `now ≤ oracle.timestamp()+30s`。Block Scholes keeper 實測每 ~1–16s 更新 BTC oracle → 可下注，但 fetch→sign→execute 必須 <30s。前端 UX 硬約束：報價不能讓使用者拿著發呆 >30s。
- `create_manager` / `mint` 都 `assert ctx.sender()==manager.owner()` → manager owner-bound，sponsored tx 時 sender 仍須是 owner（Enoki 驗證時注意）。
- DUSDC 6 decimals；price/strike scale 1e9；quantity 1e9 scale（1e8 = 0.1 合約）。實測 active addr 已有 550 DUSDC，無須 faucet。

**前端 spec 待補**：§11 把「mint 真實簽名」標 ✅ verified；新增 30s staleness UX 約束；conviction slider 顯示 cost=ask×qty。

## 2026-06-18 — 第二批讀鏈 hooks（usePositions + useCalEvents）live GraphQL schema 實證

**GraphQL endpoint**：`https://graphql.testnet.sui.io/graphql`（`sui-testnet.mystenlabs.com` 不在 Bash sandbox allowlist；node undici DNS 對它直接 ENOTFOUND，但 `graphql.testnet.sui.io` 通且回正常 schema）。

**真實 events schema（與 plan 假設不同，已對齊）**：
- `EventFilter` 過濾欄位＝`type`（**非** `eventType`），另有 `sender`/`module`/`afterCheckpoint` 等。
- `Event` 物件：`transaction { digest }`（**非** `transactionBlock`）、`sender { address }`、`timestamp`（ISO DateTime string）、`contents { type { repr } json }`。
- 查詢用 `events(filter:{type,sender}, first, after){ pageInfo{hasNextPage endCursor} nodes{...} }`。

**event json 欄位（實測）**：
- `predict::PositionMinted`：`oracle_id, expiry, strike, is_up, quantity, cost`(+predict_id/manager_id/trader/quote_asset/ask_price)。
- `predict::PositionRedeemed`：`oracle_id, expiry, strike, is_up, quantity, payout, is_settled`(+owner/executor/bid_price)。重建用 `quantity`(扣)+`payout`(realized)。
- `featured_market::BetPlacedVia`：`user, oracle_id, attention_snapshot, attention_version, featured_market_id`。

**e2e 讀路徑（零 key，dev `0x1509b5fd…`）**：`minted=1 redeemed=0` → 重建 1 部位（oracle `0x5b5f28` UP strike=63683e9 qty=1e8 cost=48906898 settled=false）。
- **payout=FAIL 是設計內 fallback**：`get_trade_amounts` 對此舊 oracle abort `oracle_config::assert_quoteable_oracle`（code 6）——oracle keeper 已停更（json `timestamp`=1781099704461 遠舊於 expiry）。previewCost 同步 fail，證明 previewPayout 正確、非 bug。usePositions 用 `Promise.allSettled`+try/catch → estPayout=null → UI 退顯 costPaid。**estPayout 只對 live oracle 可得**。

**gotcha**：`config/contracts.ts` 用 `import.meta.env.VITE_*`（Vite-only），node `tsx` 腳本會 `Cannot read properties of undefined` → 改 `import.meta.env?.`（optional chaining，Vite 行為不變）。

---

## 2026-06-20 — server reserve 錢包建立（e2e 部署前置）

**獨立拋棄式 reserve 錢包**（dev 主帳 `0x1509b5fd…` 只負責開發，私鑰不進 env）：
- alias `cal-server`，address **`0x7785174806051693b5918c23decca259cad9b2c04683164bb7013853991c28c2`**
- 持有：1 SUI gas + 60 DUSDC reserve + CuratorCap `0x615fbb02…`（從 dev transfer 過來）
- 用途：server.ts 的 faucet（轉 DUSDC 給新 zkLogin user）+ feature()（CuratorCap 上架）。私鑰填 `frontend/.env.local` 的 `SERVER_PRIVATE_KEY`，`sui keytool export --key-identity cal-server` 匯出。
- transfer digests：gas `GETwWmsvb7f…`、CuratorCap `6LfRDQXvxhD…`、60 DUSDC `4S9X3Ajbd6f…`。

**faucet vs stake（已解 2026-06-20）**：真正的下注花費 = `cart.tsx` 的 stake（`item.size`，使用者意圖金額），**不是** `DEFAULT_QUANTITY`——後者只是 previewCost 探針，在 `quantity = DEFAULT_QUANTITY*sizeRaw/unitCost` 公式裡會約掉。move-notes 的 ~49 DUSDC 是 bet-driver 固定 0.1 合約測試值，非前端 stake 流程。解法：cart 預設 stake **20→5 DUSDC**（`store/cart.tsx`），單次 10-DUSDC faucet 夠下注且有餘裕，conviction slider 仍可調高。`DEFAULT_QUANTITY` 維持 1e8。
