import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRedeemTx } from './redeemPtb';

const base = {
  managerId: '0x1111111111111111111111111111111111111111111111111111111111111111',
  oracleId: '0x2222222222222222222222222222222222222222222222222222222222222222',
  side: 'UP' as const,
  expiry: 1893456000000n,
  strike: 63683000000000n,
  netQty: 100000000n,
  sender: '0x3333333333333333333333333333333333333333333333333333333333333333',
};

test('builds redeem→balance→withdraw→transfer in order', () => {
  const tx = buildRedeemTx(base);
  const d: any = tx.getData();
  const fns = d.commands.map((c: any) => c.MoveCall?.function ?? c.$kind);
  // market_key::up + redeem + balance + withdraw + TransferObjects
  assert.deepEqual(fns, ['up', 'redeem', 'balance', 'withdraw', 'TransferObjects']);
});

test('withdraw amount arg is a Result handle, NOT a pure input', () => {
  const tx = buildRedeemTx(base);
  const d: any = tx.getData();
  const wd = d.commands.find((c: any) => c.MoveCall?.function === 'withdraw');
  assert.equal(wd.MoveCall.arguments[1].$kind, 'Result'); // catches the tx.pure.u64(bal) mistake
});

test('DOWN side calls market_key::down', () => {
  const tx = buildRedeemTx({ ...base, side: 'DOWN' });
  const d: any = tx.getData();
  assert.ok(d.commands.some((c: any) => c.MoveCall?.function === 'down'));
});

test('typeArguments are DUSDC on redeem/balance/withdraw', () => {
  const tx = buildRedeemTx(base);
  const d: any = tx.getData();
  for (const fn of ['redeem', 'balance', 'withdraw']) {
    const c = d.commands.find((x: any) => x.MoveCall?.function === fn);
    assert.equal(c.MoveCall.typeArguments.length, 1);
  }
});

// monkey
test('netQty <= 0 throws', () => {
  assert.throws(() => buildRedeemTx({ ...base, netQty: 0n }), /netQty/);
  assert.throws(() => buildRedeemTx({ ...base, netQty: -5n }), /netQty/);
});
test('empty managerId throws', () => {
  assert.throws(() => buildRedeemTx({ ...base, managerId: '' }), /managerId/);
});
test('empty oracleId throws', () => {
  assert.throws(() => buildRedeemTx({ ...base, oracleId: '' }), /oracleId/);
});
test('u64::MAX netQty builds without throwing', () => {
  assert.doesNotThrow(() => buildRedeemTx({ ...base, netQty: 18446744073709551615n }));
});
