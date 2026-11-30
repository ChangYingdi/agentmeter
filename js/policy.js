// Off-chain spending-policy engine — mirrors MeterPolicy.sol rule-for-rule
// (fixed per-call price, total cap, expiry, auto-revoke at cap). The buyer
// agent consults this engine BEFORE creating any mandate (pre-flight), so a
// call that would breach policy is rejected locally without touching HSP.
// After a payment finalizes, the same spend is also anchored on-chain via
// MeterPolicy.recordSpend, keeping the two views reconcilable 1:1.

class PolicyEngine {
  constructor() {
    this.policies = new Map(); // payee(lowercase) -> policy
  }

  register({ payee, pricePerCallRaw, capTotalRaw, expiresAt = 0, label = '' }) {
    const key = payee.toLowerCase();
    if (BigInt(capTotalRaw) < BigInt(pricePerCallRaw)) throw new Error('cap < price');
    const policy = {
      payee,
      label,
      pricePerCallRaw: BigInt(pricePerCallRaw),
      capTotalRaw: BigInt(capTotalRaw),
      spentRaw: 0n,
      calls: 0,
      expiresAt, // unix seconds, 0 = none
      active: true,
      revokedReason: null,
    };
    this.policies.set(key, policy);
    return policy;
  }

  get(payee) {
    return this.policies.get(payee.toLowerCase());
  }

  /** @returns {{ok:boolean, reason:string}} */
  check(payee, amountRaw, nowSec = Math.floor(Date.now() / 1000)) {
    const p = this.get(payee);
    if (!p) return { ok: false, reason: 'no policy for payee' };
    if (!p.active) return { ok: false, reason: `revoked (${p.revokedReason || 'manual'})` };
    if (p.expiresAt !== 0 && nowSec > p.expiresAt) return { ok: false, reason: 'expired' };
    if (BigInt(amountRaw) !== p.pricePerCallRaw) return { ok: false, reason: 'price mismatch' };
    if (p.spentRaw + BigInt(amountRaw) > p.capTotalRaw) return { ok: false, reason: 'cap exceeded' };
    return { ok: true, reason: '' };
  }

  /** Record a settled spend. Auto-revokes when the cap is fully consumed. */
  record(payee, amountRaw) {
    const p = this.get(payee);
    if (!p) throw new Error('record: no policy');
    const chk = this.check(payee, amountRaw);
    if (!chk.ok) throw new Error(`record: ${chk.reason}`);
    p.spentRaw += BigInt(amountRaw);
    p.calls += 1;
    if (p.spentRaw >= p.capTotalRaw) {
      p.active = false;
      p.revokedReason = 'cap exhausted';
    }
    return p;
  }

  revoke(payee, reason = 'manual') {
    const p = this.get(payee);
    if (!p) throw new Error('revoke: no policy');
    p.active = false;
    p.revokedReason = reason;
    return p;
  }

  snapshot() {
    return [...this.policies.values()].map((p) => ({
      payee: p.payee,
      label: p.label,
      pricePerCallRaw: p.pricePerCallRaw.toString(),
      capTotalRaw: p.capTotalRaw.toString(),
      spentRaw: p.spentRaw.toString(),
      calls: p.calls,
      expiresAt: p.expiresAt,
      active: p.active,
      revokedReason: p.revokedReason,
    }));
  }
}

module.exports = { PolicyEngine };
