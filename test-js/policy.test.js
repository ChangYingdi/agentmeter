// Unit tests: off-chain policy engine (mirrors MeterPolicy.sol).
const test = require('node:test');
const assert = require('node:assert/strict');
const { PolicyEngine } = require('../js/policy');

const PAYEE = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const PRICE = 500_000n;
const CAP = 2_000_000n;

function engine() {
  const e = new PolicyEngine();
  e.register({ payee: PAYEE, pricePerCallRaw: PRICE, capTotalRaw: CAP, label: 'market-data' });
  return e;
}

test('cap interception: 5th call over a 4-call cap is rejected before payment', () => {
  const e = engine();
  for (let i = 0; i < 4; i++) {
    assert.equal(e.check(PAYEE, PRICE).ok, true, `call ${i + 1} allowed`);
    e.record(PAYEE, PRICE);
  }
  const chk = e.check(PAYEE, PRICE);
  assert.equal(chk.ok, false);
  assert.match(chk.reason, /revoked|cap/);
  assert.throws(() => e.record(PAYEE, PRICE), /revoked|cap/);
});

test('auto-revoke fires exactly when cap is exhausted', () => {
  const e = engine();
  e.record(PAYEE, PRICE);
  e.record(PAYEE, PRICE);
  e.record(PAYEE, PRICE);
  assert.equal(e.get(PAYEE).active, true);
  e.record(PAYEE, PRICE);
  const p = e.get(PAYEE);
  assert.equal(p.active, false);
  assert.equal(p.revokedReason, 'cap exhausted');
  assert.equal(p.spentRaw, CAP);
  assert.equal(p.calls, 4);
});

test('price mismatch and unknown payee are rejected', () => {
  const e = engine();
  assert.equal(e.check(PAYEE, PRICE + 1n).reason, 'price mismatch');
  assert.equal(e.check('0x0000000000000000000000000000000000000001', PRICE).ok, false);
});

test('expiry is enforced', () => {
  const e = new PolicyEngine();
  e.register({ payee: PAYEE, pricePerCallRaw: PRICE, capTotalRaw: CAP, expiresAt: 1000 });
  assert.equal(e.check(PAYEE, PRICE, 999).ok, true);
  assert.equal(e.check(PAYEE, PRICE, 1001).reason, 'expired');
});

test('cap below price is refused at registration', () => {
  const e = new PolicyEngine();
  assert.throws(() => e.register({ payee: PAYEE, pricePerCallRaw: PRICE, capTotalRaw: PRICE - 1n }), /cap < price/);
});
