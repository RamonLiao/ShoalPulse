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

function mintMgr(o: string, strike: string, isUp: boolean, qty: string, cost: string, managerId: string): RawEvent {
  return { digest: 'd', sender: '0xA', type: 'PositionMinted', timestampMs: 0,
    json: { oracle_id: o, expiry: '100', strike, is_up: isUp, quantity: qty, cost, manager_id: managerId } };
}

// WHY: redeem 是 owner-bound 到「鑄造該部位的那個 manager」。同一市場若由兩個不同 manager 下注，
// 必須拆成兩列各自對應自己的 manager，否則 netQty 跨 manager 加總會用錯 manager redeem 而 abort。
test('same market across different managers stays as separate positions', () => {
  const p = reconstructPositions(
    [mintMgr('0x1', '70000', true, '100', '50', '0xMGR_A'), mintMgr('0x1', '70000', true, '40', '20', '0xMGR_B')],
    [],
  );
  assert.equal(p.length, 2);
  const a = p.find((x) => x.managerId === '0xMGR_A');
  const b = p.find((x) => x.managerId === '0xMGR_B');
  assert.equal(a?.netQty, 100n);
  assert.equal(b?.netQty, 40n);
});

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
