// Unit tests: Cart Mandate assembly + EIP-712 sign/verify.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ethers } = require('ethers');
const { buildCartMandate, cartHash, canonicalJson, usdToRaw, mandateTotalRaw } = require('../js/mandate');
const { signPayload, verifyPayload } = require('../js/signing');

const PAYEE = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

function sampleMandate() {
  return buildCartMandate({
    orderId: 'agentmeter-market-data-1',
    paymentRequestId: 'agentmeter-market-data-1',
    merchantName: 'AgentMeter',
    payTo: PAYEE,
    network: 'hashkey-testnet',
    chainId: 133,
    contractAddress: TOKEN,
    items: [{ label: 'HSK/USDC market data snapshot — call #1', value: '0.50' }],
    expiry: new Date('2026-12-03T00:00:00Z'),
  });
}

test('mandate matches the HSP cart schema', () => {
  const m = sampleMandate();
  const c = m.contents;
  assert.equal(c.id, 'agentmeter-market-data-1');
  assert.equal(c.user_cart_confirmation_required, true);
  assert.equal(c.merchant_name, 'AgentMeter');
  assert.equal(c.cart_expiry, '2026-12-03T00:00:00Z');
  const md = c.payment_request.method_data[0];
  assert.equal(md.supported_methods, 'https://www.x402.org/');
  assert.equal(md.data.x402Version, 2);
  assert.equal(md.data.network, 'hashkey-testnet');
  assert.equal(md.data.chain_id, 133);
  assert.equal(md.data.contract_address, TOKEN);
  assert.equal(md.data.pay_to, PAYEE);
  assert.equal(md.data.coin, 'USDC');
  assert.equal(c.payment_request.details.total.amount.value, '0.50');
  assert.equal(c.payment_request.details.total.amount.currency, 'USD');
});

test('multi-item totals and raw conversion are exact', () => {
  const m = buildCartMandate({
    orderId: 'x',
    paymentRequestId: 'x',
    merchantName: 'AgentMeter',
    payTo: PAYEE,
    network: 'hashkey-testnet',
    chainId: 133,
    contractAddress: TOKEN,
    items: [
      { label: 'a', value: '0.10' },
      { label: 'b', value: '0.20' },
      { label: 'c', value: 1 },
    ],
    expiry: new Date(Date.now() + 60000),
  });
  assert.equal(m.contents.payment_request.details.total.amount.value, '1.30');
  assert.equal(mandateTotalRaw(m), 1_300_000n);
  assert.equal(usdToRaw('0.50'), 500_000n);
  assert.equal(usdToRaw('2.00'), 2_000_000n);
});

test('cart hash is stable under key reordering', () => {
  const m = sampleMandate();
  const shuffled = JSON.parse(canonicalJson(m)); // canonical round-trip
  assert.equal(cartHash(m), cartHash(shuffled));
  assert.match(cartHash(m), /^0x[0-9a-f]{64}$/);
});

test('EIP-712 eip3009 payload sign/verify roundtrip + tamper detection', async () => {
  const wallet = new ethers.Wallet(
    '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' // anvil #0 public dev key
  );
  const payload = {
    domain: { name: 'Mock USDC', version: '1', chainId: 133, verifyingContract: TOKEN },
    primaryType: 'TransferWithAuthorization',
    message: {
      from: wallet.address,
      to: PAYEE,
      value: '500000',
      validAfter: '0',
      validBefore: '1893456000',
      nonce: ethers.hexlify(ethers.randomBytes(32)),
    },
  };
  const sig = await signPayload(wallet, payload);
  assert.equal(verifyPayload(payload, sig), wallet.address);
  // Tampering with the amount must change the recovered signer.
  const tampered = { ...payload, message: { ...payload.message, value: '999999999' } };
  assert.notEqual(verifyPayload(tampered, sig), wallet.address);
  // A different wallet's signature must not verify for this payer.
  const other = new ethers.Wallet('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
  const sig2 = await signPayload(other, payload);
  assert.notEqual(verifyPayload(payload, sig2), wallet.address);
});
