# CAL usePositions + useCalEvents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PortfolioView 從鏈上 events 重建使用者部位（Open/Settled + est payout），LivePulse 顯示全域下注 feed，全 read-only。

**Architecture:** GraphQL（events 枚舉，唯一路徑）→ 純函式 `reconstructPositions` 聚合 mint−redeem → gRPC `getObject` 讀 oracle 結算狀態 + `simulateTransaction` 預估 payout。純轉換與 IO 分層。

**Tech Stack:** React 19 + `@mysten/dapp-kit-react` ^2.0 + `@mysten/sui` ^2.17（gRPC + GraphQL）+ TanStack Query；測試 `node:test` via `tsx`。

## Global Constraints

- 前端是 `@mysten/sui` 2.17 / dapp-kit-react 2.0.3 / enoki 1.0.8。讀取走 gRPC（`useCurrentClient`），events 走 `SuiGraphQLClient`。
- **2.x gRPC：用 `client.simulateTransaction({ transaction, include:{commandResults:true} })`，回 `sim.$kind==='FailedTransaction'` 檢查 + `sim.commandResults.at(-1).returnValues[i].bcs`。絕不用 `devInspectTransactionBlock`（1.x，已移除）。**
- `SuiGraphQLClient` API：`new SuiGraphQLClient({ url, network })` → `.query({ query, variables })` 回 `{ data, errors }`（驗自裝起來的 `client.d.mts`）。
- 不在元件內 `new SuiGrpcClient`（用 `useCurrentClient`）；GraphQL client 是獨立單例（dapp-kit 不提供 GraphQL hook）。
- 純函式無 IO、可單測；hook 只做 orchestration（Rule 5）。
- 完成 gate：`npx tsc --noEmit` EXIT=0 + positions 單測全綠 + live GraphQL 讀路徑實證（零 key）。
- **本專案根目錄非 git repo**（`frontend/` 也是）。各 task 的 commit step：先確認 `git rev-parse` 成功才 commit，否則 skip 並記錄（不要因此卡住）。
- 讀鏈 fixture：dev 帳號已有 bet-driver 落鏈的真實 PositionMinted（見 move-notes / progress）；live probe 用它。

---

### Task 1: GraphQL client + live events probe

建 `SuiGraphQLClient` 單例與 events query，並**對 live testnet 驗證 query 欄位形狀**（lessons：驗 live API，別憑記憶）。

**Files:**
- Create: `frontend/src/lib/graphql.ts`
- Modify: `frontend/src/config/contracts.ts`（加 `GRAPHQL_URL`）
- Create: `frontend/scripts/probe-events.ts`（一次性 probe，落 repo 當證據）

**Interfaces:**
- Produces:
  - `export const gql: SuiGraphQLClient`
  - `export interface RawEvent { digest: string; sender: string; type: string; json: any; timestampMs: number }`
  - `export async function fetchEventsByType(type: string, opts?: { sender?: string; limit?: number }): Promise<RawEvent[]>`（自動分頁拉全；`sender` 給時 filter）

- [ ] **Step 1: 加 GRAPHQL_URL**

`frontend/src/config/contracts.ts` 末尾加：

```ts
// GraphQL endpoint for events (gRPC has no event-query; events go via GraphQL).
export const GRAPHQL_URL = 'https://sui-testnet.mystenlabs.com/graphql';
```

- [ ] **Step 2: 寫 probe 腳本，先確認 live query 形狀**

`frontend/scripts/probe-events.ts`：

```ts
// Probe the live testnet GraphQL events shape BEFORE coding the real client.
// Run: npx tsx scripts/probe-events.ts <senderAddress>
import { SuiGraphQLClient } from '@mysten/sui/graphql';

const URL = 'https://sui-testnet.mystenlabs.com/graphql';
const PREDICT = '0xf5ea2b3749c65d6e56507cc35388719aadb28f9cab873696a2f8687f5c785138';
const sender = process.argv[2];

const gql = new SuiGraphQLClient({ url: URL, network: 'testnet' as any });

const Q = `
query Ev($type: String!, $sender: SuiAddress, $after: String) {
  events(filter: { eventType: $type, sender: $sender }, first: 20, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      transactionBlock { digest }
      sender { address }
      timestamp
      contents { type { repr } json }
    }
  }
}`;

const r = await gql.query({
  query: Q,
  variables: { type: `${PREDICT}::predict::PositionMinted`, sender, after: null },
});
console.log('errors:', JSON.stringify(r.errors, null, 2));
console.log('data:', JSON.stringify(r.data, null, 2));
```

- [ ] **Step 3: 跑 probe，鎖定真實欄位**

Run: `cd frontend && npx tsx scripts/probe-events.ts 0x<dev-address-with-positions>`
Expected: `errors: null`，`data.events.nodes[]` 含 `transactionBlock.digest`、`sender.address`、`timestamp`、`contents.json`（json 含 oracle_id/expiry/strike/is_up/quantity/cost）。
**若欄位名不符**（例如 `eventType`→`type`、`contents.json`→`contents.data`、`timestamp`→`timestampMs`）：以 probe 實際回傳為準，修正 Step 4 的 query 與 parser，並在 `move-notes.md` 記錄真實 schema。同一錯誤勿重試 >3 次（dev-rules Safety）。

- [ ] **Step 4: 寫 graphql.ts（用 probe 驗證過的形狀）**

`frontend/src/lib/graphql.ts`：

```ts
// Events read path. gRPC has no event query, so events go via GraphQL.
// SuiGraphQLClient API verified against installed client.d.mts (2.17):
//   new SuiGraphQLClient({ url, network }) → .query({ query, variables }) → { data, errors }
import { SuiGraphQLClient } from '@mysten/sui/graphql';
import { GRAPHQL_URL, NETWORK } from '../config/contracts';

export const gql = new SuiGraphQLClient({ url: GRAPHQL_URL, network: NETWORK as any });

export interface RawEvent {
  digest: string;
  sender: string;
  type: string;
  json: any;
  timestampMs: number;
}

const EVENTS_QUERY = `
query Ev($type: String!, $sender: SuiAddress, $after: String) {
  events(filter: { eventType: $type, sender: $sender }, first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      transactionBlock { digest }
      sender { address }
      timestamp
      contents { type { repr } json }
    }
  }
}`;

// Paginates the full event set for `type` (optionally filtered by sender).
export async function fetchEventsByType(
  type: string,
  opts: { sender?: string; limit?: number } = {},
): Promise<RawEvent[]> {
  const out: RawEvent[] = [];
  let after: string | null = null;
  const hardCap = opts.limit ?? 500; // backstop; surfaced if hit
  for (let page = 0; page < 50; page++) {
    const r: any = await gql.query({
      query: EVENTS_QUERY,
      variables: { type, sender: opts.sender ?? null, after },
    });
    if (r.errors?.length) throw new Error(`GraphQL events query failed: ${r.errors[0].message}`);
    const conn = r.data?.events;
    for (const n of conn?.nodes ?? []) {
      out.push({
        digest: n.transactionBlock?.digest ?? '',
        sender: n.sender?.address ?? '',
        type: n.contents?.type?.repr ?? type,
        json: n.contents?.json ?? {},
        timestampMs: n.timestamp ? Number(new Date(n.timestamp)) : 0,
      });
      if (out.length >= hardCap) return out;
    }
    if (!conn?.pageInfo?.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }
  return out;
}
```

- [ ] **Step 5: tsc**

Run: `cd frontend && npx tsc --noEmit`
Expected: EXIT 0（probe 腳本若 tsc 報 `network as any` 以外的錯，修正）。

- [ ] **Step 6: Commit**

```bash
git rev-parse --git-dir >/dev/null 2>&1 && git add frontend/src/lib/graphql.ts frontend/src/config/contracts.ts frontend/scripts/probe-events.ts && git commit -m "feat(cal): GraphQL events client + live probe" || echo "no git repo — skip commit"
```

---

### Task 2: positions.ts 純重建函式 + 單測（含 monkey）

**Files:**
- Create: `frontend/src/lib/positions.ts`
- Test: `frontend/src/lib/positions.test.ts`

**Interfaces:**
- Consumes: `RawEvent`（Task 1）
- Produces:
  - `export interface MarketKey { oracleId: string; expiry: string; strike: string; isUp: boolean }`
  - `export interface RawPosition { key: MarketKey; netQty: bigint; costPaid: bigint; realizedPayout: bigint; lastDigest: string }`
  - `export function reconstructPositions(minted: RawEvent[], redeemed: RawEvent[]): RawPosition[]`（netQty>0；desc by costPaid）

- [ ] **Step 1: 寫 failing 測試**

`frontend/src/lib/positions.test.ts`：

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconstructPositions } from './positions';
import type { RawEvent } from './graphql';

function mint(o: string, strike: string, isUp: boolean, qty: string, cost: string, digest = 'd'): RawEvent {
  return { digest, sender: '0xA', type: 'PositionMinted', timestampMs: 0,
    json: { oracle_id: o, expiry: '100', strike, is_up: isUp, quantity: qty, cost } };
}
function redeem(o: string, strike: string, isUp: boolean, qty: string, payout: string): RawEvent {
  return { digest: 'r', sender: '0xA', type: 'PositionRedeemed', timestampMs: 0,
    json: { oracle_id: o, expiry: '100', strike, is_up: isUp, quantity: qty, payout } };
}

// WHY: 同一張卡多次下注必須合併成單一部位，否則 UI 顯示重複列。
test('mints on same key aggregate qty and cost', () => {
  const p = reconstructPositions([mint('0x1', '70000', true, '100', '50'), mint('0x1', '70000', true, '40', '20')], []);
  assert.equal(p.length, 1);
  assert.equal(p[0].netQty, 140n);
  assert.equal(p[0].costPaid, 70n);
});

// WHY: redeem 必須扣除，否則顯示已平掉的幽靈部位。
test('redeem subtracts from netQty', () => {
  const p = reconstructPositions([mint('0x1', '70000', true, '100', '50')], [redeem('0x1', '70000', true, '40', '60')]);
  assert.equal(p[0].netQty, 60n);
  assert.equal(p[0].realizedPayout, 60n);
});

// WHY: 全 redeem 的部位不該顯示。
test('fully redeemed position is dropped', () => {
  const p = reconstructPositions([mint('0x1', '70000', true, '100', '50')], [redeem('0x1', '70000', true, '100', '90')]);
  assert.equal(p.length, 0);
});

// WHY: 不同 oracle/strike/side 不可串味。
test('distinct keys stay separate', () => {
  const p = reconstructPositions(
    [mint('0x1', '70000', true, '100', '50'), mint('0x2', '70000', true, '100', '50'), mint('0x1', '71000', true, '100', '50'), mint('0x1', '70000', false, '100', '50')],
    [],
  );
  assert.equal(p.length, 4);
});

// MONKEY: redeem > mint 不可變負/不可炸；u64::MAX 不可溢位（用 bigint）。
test('monkey: redeem exceeding mint drops to zero, no negative', () => {
  const p = reconstructPositions([mint('0x1', '70000', true, '100', '50')], [redeem('0x1', '70000', true, '999', '0')]);
  assert.equal(p.length, 0);
});
test('monkey: u64::MAX quantity handled as bigint', () => {
  const max = (2n ** 64n - 1n).toString();
  const p = reconstructPositions([mint('0x1', '70000', true, max, '1')], []);
  assert.equal(p[0].netQty, 2n ** 64n - 1n);
});
test('monkey: empty input → empty output', () => {
  assert.equal(reconstructPositions([], []).length, 0);
});
```

- [ ] **Step 2: 跑測試確認 FAIL**

Run: `cd frontend && npx tsx --test src/lib/positions.test.ts`
Expected: FAIL（`reconstructPositions` 不存在 / module not found）。

- [ ] **Step 3: 寫 positions.ts**

```ts
// Pure reconstruction of live positions from Predict events. No IO → unit-testable.
// netQty = Σ minted.quantity − Σ redeemed.quantity per MarketKey (oracle,expiry,strike,is_up).
import type { RawEvent } from './graphql';

export interface MarketKey {
  oracleId: string;
  expiry: string;
  strike: string;
  isUp: boolean;
}

export interface RawPosition {
  key: MarketKey;
  netQty: bigint;
  costPaid: bigint;
  realizedPayout: bigint;
  lastDigest: string;
}

function keyOf(j: any): string {
  return `${j.oracle_id}|${j.expiry}|${j.strike}|${!!j.is_up}`;
}

export function reconstructPositions(minted: RawEvent[], redeemed: RawEvent[]): RawPosition[] {
  const acc = new Map<string, RawPosition>();
  const ensure = (j: any): RawPosition => {
    const k = keyOf(j);
    let p = acc.get(k);
    if (!p) {
      p = {
        key: { oracleId: j.oracle_id, expiry: String(j.expiry), strike: String(j.strike), isUp: !!j.is_up },
        netQty: 0n, costPaid: 0n, realizedPayout: 0n, lastDigest: '',
      };
      acc.set(k, p);
    }
    return p;
  };
  for (const e of minted) {
    const p = ensure(e.json);
    p.netQty += BigInt(e.json.quantity ?? 0);
    p.costPaid += BigInt(e.json.cost ?? 0);
    p.lastDigest = e.digest;
  }
  for (const e of redeemed) {
    const p = ensure(e.json);
    p.netQty -= BigInt(e.json.quantity ?? 0);
    p.realizedPayout += BigInt(e.json.payout ?? 0);
  }
  return [...acc.values()]
    .filter((p) => p.netQty > 0n)
    .sort((a, b) => (b.costPaid > a.costPaid ? 1 : b.costPaid < a.costPaid ? -1 : 0));
}
```

- [ ] **Step 4: 跑測試確認 PASS**

Run: `cd frontend && npx tsx --test src/lib/positions.test.ts`
Expected: `# pass 7` / `# fail 0`。

- [ ] **Step 5: Commit**

```bash
git rev-parse --git-dir >/dev/null 2>&1 && git add frontend/src/lib/positions.ts frontend/src/lib/positions.test.ts && git commit -m "feat(cal): pure position reconstruction + unit/monkey tests" || echo "no git repo — skip commit"
```

---

### Task 3: oracle 結算讀取 + payout 預估（oracles.ts patch）

**Files:**
- Modify: `frontend/src/lib/oracles.ts`（加兩個 export，沿用既有 import）

**Interfaces:**
- Consumes: `previewCost` 既有 pattern（simulateTransaction + bcs）
- Produces:
  - `export interface OracleSettlement { settled: boolean; expiryMs: number }`
  - `export async function readOracleSettlement(client: SuiGrpcClient, oracleId: string): Promise<OracleSettlement>`（settled = settlement_price != null）
  - `export async function previewPayout(client, m, quantity): Promise<bigint>`（get_trade_amounts 的 `returnValues[1]` = redeem_payout）

- [ ] **Step 1: 加 readOracleSettlement + previewPayout**

在 `oracles.ts` 既有 `previewCost` 之後加（`getObject`/`bcs`/`Transaction`/`marketKeyCall` 都已 import）：

```ts
export interface OracleSettlement {
  settled: boolean;
  expiryMs: number;
}

// Read whether the oracle has frozen a settlement price (settled) + its expiry.
export async function readOracleSettlement(
  client: SuiGrpcClient,
  oracleId: string,
): Promise<OracleSettlement> {
  const { object } = await client.getObject({ objectId: oracleId, include: { json: true } });
  const j = (object.json ?? {}) as Record<string, any>;
  return { settled: j.settlement_price != null, expiryMs: Number(j.expiry ?? 0) };
}

// Estimated redeem payout for an open position. get_trade_amounts → (mint_cost, redeem_payout);
// we want returnValues[1]. Same simulateTransaction pattern as previewCost.
export async function previewPayout(
  client: SuiGrpcClient,
  m: { oracleId: string; expiry: bigint; strike: bigint; side: Side },
  quantity: bigint,
): Promise<bigint> {
  const tx = new Transaction();
  const key = marketKeyCall(tx, m);
  tx.moveCall({
    target: `${PREDICT_PACKAGE_ID}::predict::get_trade_amounts`,
    arguments: [tx.object(PREDICT_OBJECT_ID), tx.object(m.oracleId), key, tx.pure.u64(quantity), tx.object(CLOCK_ID)],
  });
  const sim = await client.simulateTransaction({ transaction: tx, include: { commandResults: true } });
  if (sim.$kind === 'FailedTransaction') {
    throw new Error(`get_trade_amounts failed: ${JSON.stringify(sim.FailedTransaction.status.error)}`);
  }
  const rv = sim.commandResults?.at(-1)?.returnValues;
  if (!rv || rv.length < 2) throw new Error('get_trade_amounts returned <2 values');
  return BigInt(bcs.u64().parse(Uint8Array.from(rv[1].bcs)));
}
```

- [ ] **Step 2: tsc**

Run: `cd frontend && npx tsc --noEmit`
Expected: EXIT 0。

- [ ] **Step 3: Commit**

```bash
git rev-parse --git-dir >/dev/null 2>&1 && git add frontend/src/lib/oracles.ts && git commit -m "feat(cal): oracle settlement read + payout preview" || echo "no git repo — skip commit"
```

---

### Task 4: usePositions hook

**Files:**
- Create: `frontend/src/hooks/usePositions.ts`

**Interfaces:**
- Consumes: `fetchEventsByType`(T1)、`reconstructPositions`/`RawPosition`(T2)、`readOracleSettlement`/`previewPayout`(T3)、`CAL`/`PREDICT` ids
- Produces:
  - `export interface UiPosition { key; netQty; costPaid; bucket: 'open'|'settled'|'unknown'; estPayout: bigint|null; isUp: boolean }`
  - `export function usePositions(): UseQueryResult<UiPosition[]>`

- [ ] **Step 1: 寫 hook**

```ts
// Read-only portfolio: GraphQL events → reconstruct → per-position oracle settle + payout.
// Single-position failures degrade gracefully (allSettled), never blank the list.
import { useQuery } from '@tanstack/react-query';
import { useCurrentClient, useCurrentAccount } from '@mysten/dapp-kit-react';
import { fetchEventsByType } from '../lib/graphql';
import { reconstructPositions, type MarketKey } from '../lib/positions';
import { readOracleSettlement, previewPayout } from '../lib/oracles';
import { PREDICT_PACKAGE_ID } from '../config/contracts';

export interface UiPosition {
  key: MarketKey;
  netQty: bigint;
  costPaid: bigint;
  bucket: 'open' | 'settled' | 'unknown';
  estPayout: bigint | null;
  isUp: boolean;
}

const MINTED = `${PREDICT_PACKAGE_ID}::predict::PositionMinted`;
const REDEEMED = `${PREDICT_PACKAGE_ID}::predict::PositionRedeemed`;

export function usePositions() {
  const client = useCurrentClient();
  const account = useCurrentAccount();
  const addr = account?.address;

  return useQuery({
    queryKey: ['positions', addr],
    enabled: !!addr,
    refetchInterval: 30_000,
    queryFn: async (): Promise<UiPosition[]> => {
      const [minted, redeemed] = await Promise.all([
        fetchEventsByType(MINTED, { sender: addr }),
        fetchEventsByType(REDEEMED, { sender: addr }),
      ]);
      const raw = reconstructPositions(minted, redeemed);

      const enriched = await Promise.allSettled(
        raw.map(async (p): Promise<UiPosition> => {
          const m = {
            oracleId: p.key.oracleId,
            expiry: BigInt(p.key.expiry),
            strike: BigInt(p.key.strike),
            side: p.key.isUp ? ('UP' as const) : ('DOWN' as const),
          };
          const settle = await readOracleSettlement(client, p.key.oracleId);
          let estPayout: bigint | null = null;
          try {
            estPayout = await previewPayout(client, m, p.netQty);
          } catch {
            estPayout = null; // fallback: UI shows costPaid
          }
          return {
            key: p.key,
            netQty: p.netQty,
            costPaid: p.costPaid,
            bucket: settle.settled ? 'settled' : 'open',
            estPayout,
            isUp: p.key.isUp,
          };
        }),
      );

      return enriched.map((r, i) =>
        r.status === 'fulfilled'
          ? r.value
          : {
              key: raw[i].key, netQty: raw[i].netQty, costPaid: raw[i].costPaid,
              bucket: 'unknown' as const, estPayout: null, isUp: raw[i].key.isUp,
            },
      );
    },
  });
}
```

- [ ] **Step 2: tsc**

Run: `cd frontend && npx tsc --noEmit`
Expected: EXIT 0。

- [ ] **Step 3: Commit**

```bash
git rev-parse --git-dir >/dev/null 2>&1 && git add frontend/src/hooks/usePositions.ts && git commit -m "feat(cal): usePositions hook (events → reconstruct → settle + payout)" || echo "no git repo — skip commit"
```

---

### Task 5: PortfolioView wire-up

接 usePositions，Open/Settled 兩桶，connect/loading/error/empty state，redeem 按鈕 disabled+標註。

**Files:**
- Modify: `frontend/src/components/PortfolioView.tsx`（整檔替換 mock）

**Interfaces:**
- Consumes: `usePositions`/`UiPosition`(T4)、`useCurrentAccount`、`DUSDC_DECIMALS`

- [ ] **Step 1: 替換 PortfolioView**

```tsx
import React from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit-react';
import { usePositions, type UiPosition } from '../hooks/usePositions';
import { DUSDC_DECIMALS } from '../config/contracts';

function dusdc(v: bigint | null): string {
  if (v == null) return '—';
  return (Number(v) / 10 ** DUSDC_DECIMALS).toFixed(2);
}
function strikeUsd(s: string): string {
  return `$${(Number(s) / 1e9).toFixed(0)}`;
}

function PositionRow({ p }: { p: UiPosition }) {
  return (
    <div className="p-4 bg-white/[0.02] border border-white/5 rounded-xl flex items-center justify-between">
      <div className="flex flex-col">
        <span className="text-white font-medium mb-1">BTC {p.isUp ? 'UP' : 'DOWN'} {strikeUsd(p.key.strike)}</span>
        <span className="text-xs text-slate-400">qty {p.netQty.toString()} · paid {dusdc(p.costPaid)} DUSDC</span>
      </div>
      <div className="flex flex-col items-end">
        <span className={`font-bold mb-1 ${p.isUp ? 'text-emerald-400' : 'text-rose-400'}`}>{p.isUp ? 'UP' : 'DOWN'}</span>
        <span className="text-xs font-mono text-slate-300">Est. Payout: {dusdc(p.estPayout)} DUSDC</span>
      </div>
    </div>
  );
}

export function PortfolioView() {
  const account = useCurrentAccount();
  const { data, isLoading, isError, refetch } = usePositions();

  const open = (data ?? []).filter((p) => p.bucket !== 'settled');
  const settled = (data ?? []).filter((p) => p.bucket === 'settled');

  return (
    <div className="p-6 h-full flex flex-col pt-10 w-full overflow-y-auto">
      <h2 className="font-display font-medium text-xl text-white mb-8">PORTFOLIO</h2>

      {!account && <p className="text-slate-400">Connect your wallet to see positions.</p>}
      {account && isLoading && <p className="text-slate-400">Loading positions…</p>}
      {account && isError && (
        <button onClick={() => refetch()} className="text-rose-400 underline self-start">Failed to load — retry</button>
      )}

      {account && !isLoading && !isError && (
        <div className="space-y-6">
          <div>
            <h3 className="text-xs uppercase font-bold tracking-widest text-slate-500 mb-4">Open Positions</h3>
            {open.length === 0 ? (
              <p className="text-slate-500 text-sm">No open positions yet.</p>
            ) : (
              <div className="space-y-3">{open.map((p, i) => <PositionRow key={i} p={p} />)}</div>
            )}
          </div>

          <div className="pt-6 border-t border-white/5">
            <h3 className="text-xs uppercase font-bold tracking-widest text-slate-500 mb-4">Settled (Ready to Redeem)</h3>
            {settled.length === 0 ? (
              <p className="text-slate-500 text-sm">Nothing to redeem.</p>
            ) : (
              <div className="space-y-3">
                {settled.map((p, i) => (
                  <div key={i} className="p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-center justify-between gap-4">
                    <div className="flex flex-col">
                      <span className="text-emerald-400 font-bold">BTC {p.isUp ? 'UP' : 'DOWN'} {strikeUsd(p.key.strike)}</span>
                      <span className="text-xs text-slate-400">payout {dusdc(p.estPayout)} DUSDC</span>
                    </div>
                    <button
                      disabled
                      title="Redeem needs sponsored zkLogin in-browser (next session)"
                      className="px-6 py-2 bg-emerald-600/40 text-white/60 text-sm font-bold rounded-lg cursor-not-allowed"
                    >
                      Redeem (soon)
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: tsc**

Run: `cd frontend && npx tsc --noEmit`
Expected: EXIT 0。

- [ ] **Step 3: Commit**

```bash
git rev-parse --git-dir >/dev/null 2>&1 && git add frontend/src/components/PortfolioView.tsx && git commit -m "feat(cal): PortfolioView reads live positions, redeem disabled" || echo "no git repo — skip commit"
```

---

### Task 6: useCalEvents + LivePulse wire-up

全域 `BetPlacedVia` feed（poll）。

**Files:**
- Create: `frontend/src/hooks/useCalEvents.ts`
- Modify: LivePulse 元件（先 `grep -rn "LivePulse\|Live Pulse\|pulse" frontend/src/components` 定位；若在 `GlobalHUD.tsx` 內就改該檔的對應區塊；找不到則在 `GlobalHUD.tsx` 加一個 `<LivePulse/>` 小區）

**Interfaces:**
- Consumes: `fetchEventsByType`(T1)、`CAL_PACKAGE_ID`
- Produces:
  - `export interface PulseEvent { user: string; oracleId: string; attentionSnapshot: number; digest: string; timestampMs: number }`
  - `export function useCalEvents(): UseQueryResult<PulseEvent[]>`

- [ ] **Step 1: 寫 hook**

```ts
// Global LivePulse feed of recent BetPlacedVia events (all users), polled.
import { useQuery } from '@tanstack/react-query';
import { fetchEventsByType } from '../lib/graphql';
import { CAL_PACKAGE_ID } from '../config/contracts';

export interface PulseEvent {
  user: string;
  oracleId: string;
  attentionSnapshot: number;
  digest: string;
  timestampMs: number;
}

const BET_VIA = `${CAL_PACKAGE_ID}::featured_market::BetPlacedVia`;

export function useCalEvents() {
  return useQuery({
    queryKey: ['calEvents'],
    refetchInterval: 15_000,
    queryFn: async (): Promise<PulseEvent[]> => {
      const evs = await fetchEventsByType(BET_VIA, { limit: 30 });
      return evs
        .map((e) => ({
          user: e.json.user ?? e.sender,
          oracleId: e.json.oracle_id ?? '',
          attentionSnapshot: Number(e.json.attention_snapshot ?? 0),
          digest: e.digest,
          timestampMs: e.timestampMs,
        }))
        .sort((a, b) => b.timestampMs - a.timestampMs);
    },
  });
}
```

- [ ] **Step 2: 接進 LivePulse 元件**

定位後，在 feed 區 map `useCalEvents().data`：每筆顯示 ``${short(user)} bet · attn ${(snapshot/100).toFixed(0)}``（`short` = `addr.slice(0,6)+'…'`）。empty/loading 顯「Waiting for live bets…」。**只動 feed 列表渲染，不碰 HUD 其他區塊**（Rule 3 surgical）。

- [ ] **Step 3: tsc**

Run: `cd frontend && npx tsc --noEmit`
Expected: EXIT 0。

- [ ] **Step 4: Commit**

```bash
git rev-parse --git-dir >/dev/null 2>&1 && git add frontend/src/hooks/useCalEvents.ts frontend/src/components && git commit -m "feat(cal): useCalEvents LivePulse feed" || echo "no git repo — skip commit"
```

---

### Task 7: Live 讀路徑實證 + 完成 gate

**Files:**
- Create: `frontend/scripts/probe-positions.ts`（end-to-end 讀路徑證據，落 repo）
- Modify: `tasks/progress.md`、`move-notes.md`（記錄真實 GraphQL schema + 實證結果）

- [ ] **Step 1: 寫 e2e 讀路徑 probe（零 key）**

`frontend/scripts/probe-positions.ts`：對 dev 帳號跑完整鏈路 `fetchEventsByType(PositionMinted)` → `reconstructPositions` → `readOracleSettlement` + `previewPayout`，印出重建的部位。

```ts
// End-to-end read-path proof (no key). Run: npx tsx scripts/probe-positions.ts 0x<dev-addr>
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { fetchEventsByType } from '../src/lib/graphql';
import { reconstructPositions } from '../src/lib/positions';
import { readOracleSettlement, previewPayout } from '../src/lib/oracles';
import { GRPC_URL, NETWORK, PREDICT_PACKAGE_ID } from '../src/config/contracts';

const addr = process.argv[2];
const client = new SuiGrpcClient({ network: NETWORK as any, baseUrl: GRPC_URL });

const minted = await fetchEventsByType(`${PREDICT_PACKAGE_ID}::predict::PositionMinted`, { sender: addr });
const redeemed = await fetchEventsByType(`${PREDICT_PACKAGE_ID}::predict::PositionRedeemed`, { sender: addr });
console.log(`minted=${minted.length} redeemed=${redeemed.length}`);
const pos = reconstructPositions(minted, redeemed);
for (const p of pos) {
  const s = await readOracleSettlement(client, p.key.oracleId);
  let payout = 'n/a';
  try { payout = (await previewPayout(client, { oracleId: p.key.oracleId, expiry: BigInt(p.key.expiry), strike: BigInt(p.key.strike), side: p.key.isUp ? 'UP' : 'DOWN' }, p.netQty)).toString(); } catch (e) { payout = 'FAIL'; }
  console.log(`  ${p.key.oracleId.slice(0,8)} ${p.key.isUp?'UP':'DOWN'} strike=${p.key.strike} qty=${p.netQty} cost=${p.costPaid} settled=${s.settled} payout=${payout}`);
}
```

- [ ] **Step 2: 跑 e2e probe**

Run: `cd frontend && npx tsx scripts/probe-positions.ts 0x<dev-addr-with-bet-driver-positions>`
Expected: `minted>=1`，至少一筆部位印出 settled 旗標 + payout（payout 失敗 → 顯 FAIL 但不 crash，符合 fallback 設計）。把真實輸出貼進 `move-notes.md`。
若 GraphQL 回 0 minted 但已知有部位 → schema 欄位名不符，回 Task 1 Step 3 對齊。

- [ ] **Step 3: 全套 gate**

Run: `cd frontend && npx tsc --noEmit && npx tsx --test src/lib/positions.test.ts`
Expected: tsc EXIT 0 + `# fail 0`。

- [ ] **Step 4: 更新 progress + notes**

`tasks/progress.md`：新 Current Task 摘要（交付檔 + 實證 digest/輸出 + 未做：redeem 寫入/瀏覽器 e2e）。`move-notes.md`：真實 GraphQL events schema（欄位名）+ probe 輸出。

- [ ] **Step 5: Commit**

```bash
git rev-parse --git-dir >/dev/null 2>&1 && git add frontend/scripts/probe-positions.ts tasks/progress.md move-notes.md && git commit -m "test(cal): live read-path proof + notes" || echo "no git repo — skip commit"
```

---

## Self-Review

**Spec coverage:**
- §1 usePositions → T4；useCalEvents → T6；read-only/redeem disabled → T5 Step1。✅
- §2 鏈上模型（simulateTransaction not devInspect）→ Global Constraints + T3。✅
- §3 重建演算法 → T2（純函式）+ T4（oracle/payout orchestration）。✅
- §4 檔案結構（graphql/positions/usePositions/useCalEvents/PortfolioView/contracts）→ T1–T6 全覆蓋。✅
- §5 錯誤處理（allSettled/fallback/error state/netQty≤0）→ T2 monkey + T4 + T5。✅
- §6 測試（why + monkey + live read-path 零 key）→ T2 + T7。✅
- §7 gap（redeem/瀏覽器 e2e/敘事 enrich）→ T5 disabled + progress notes。敘事 enrich 列為 optional 未排 task（spec 明示 MVP 顯原始 BTC，符合）。✅

**Placeholder scan:** 無 TBD；LivePulse 元件定位用 grep 指令具體化（非「找個地方」）；GraphQL schema 用 live probe 鎖定（非假設）。

**Type consistency:** `RawEvent`(T1) → `reconstructPositions`(T2) → `RawPosition`→`UiPosition`(T4)→PortfolioView(T5) 串接；`MarketKey` 共用；`previewPayout`/`readOracleSettlement`(T3) 簽名與 T4 呼叫一致。✅
