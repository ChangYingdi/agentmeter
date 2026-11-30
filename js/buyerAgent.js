// Buyer agent: pays seller agents per API call through HSP.
//
// Per call:
//   0. (service is "called" — the seller delivers its response; payment is
//      what AgentMeter meters, following the x402/AP2 pay-per-call pattern)
//   1. Policy pre-flight (off-chain engine). Breach -> ledger
//      "policy-rejected", NO mandate is created, NO HSP call is made.
//   2. Build Cart Mandate from the seller's terms.
//   3. HSP: create_order -> prepare_payment -> local EIP-712 sign ->
//      finalize_payment -> submit_payment -> poll query_payment.
//   4. On "payment-safe": record spend in the policy engine AND anchor it
//      on-chain (MeterPolicy.recordSpend with the payment txHash), then
//      append a receipt to the ledger.
//   5. On failure: ledger "payment-failed" with the gateway's error.
//
// In live mode, step 3 can throw HspError (e.g. HTTP 403 while our IP is
// not allowlisted): if a fallback (sim) client is configured, payForCall
// retries the whole call against sim and marks the receipt
// mode="sim-fallback" with the live error attached — a live failure is
// never recorded as a live success.

const { buildCartMandate, cartHash, usdToRaw } = require('./mandate');
const { signPayload } = require('./signing');
const { findService } = require('./sellerService');

const METER_POLICY_ABI = [
  'function recordSpend(uint256 id, uint256 amount, bytes32 paymentTxHash)',
  'function policies(uint256) view returns (address payee, uint256 pricePerCall, uint256 capTotal, uint256 spent, uint256 calls, uint64 expiresAt, bool active)',
];

class BuyerAgent {
  constructor({ hsp, payerWallet, policyEngine, ledger, merchantName, chainConfig, meterPolicy = null, policyIds = {}, fallback = null }) {
    this.hsp = hsp;
    this.payer = payerWallet;
    this.policy = policyEngine;
    this.ledger = ledger;
    this.merchantName = merchantName;
    this.chainConfig = chainConfig; // from get_chain_config
    this.meterPolicy = meterPolicy; // ethers.Contract | null (sim anchoring)
    this.policyIds = policyIds; // payee(lowercase) -> on-chain policy id
    // Optional { hsp, chainConfig } sim fallback used when the primary
    // (live) HSP endpoint rejects the connection.
    this.fallback = fallback;
    this.callSeq = 0;
  }

  async payForCall(serviceId) {
    const { seller, svc } = findService(serviceId);
    const n = ++this.callSeq;
    const amountRaw = usdToRaw(svc.priceUsd);
    const base = {
      service: serviceId,
      sellerAgent: seller.agent,
      payee: seller.payTo,
      amountUsd: svc.priceUsd,
      amountRaw: amountRaw.toString(),
    };

    // 1. Pre-flight policy check.
    const chk = this.policy.check(seller.payTo, amountRaw);
    if (!chk.ok) {
      return this.ledger.append({ ...base, status: 'policy-rejected', reason: chk.reason, flowId: null, paymentRequestId: null, txHash: null });
    }

    // 2+3. Cart Mandate from seller terms, then the HSP flow. On a
    // transport-level failure of the primary endpoint (e.g. live 403), fall
    // back to the sim client with a rebuilt mandate and mark the receipt.
    let mode = 'primary';
    let liveError = null;
    let executed;
    try {
      executed = await this._execute(this.hsp, this.chainConfig, seller, svc, n);
    } catch (e) {
      if (!this.fallback) throw e;
      mode = 'sim-fallback';
      liveError = e.message;
      executed = await this._execute(this.fallback.hsp, this.fallback.chainConfig, seller, svc, n);
    }
    const { order, status, cartMandate } = executed;

    if (!status || status.status === 'payment-failed') {
      return this.ledger.append({
        ...base,
        status: 'payment-failed',
        mode,
        liveError,
        reason: status?.error || 'gateway did not reach a terminal state',
        flowId: order.flowId,
        paymentRequestId: order.paymentRequestId,
        txHash: status?.txHash || null,
        cartHash: cartHash(cartMandate),
      });
    }

    // 4. Record + anchor.
    this.policy.record(seller.payTo, amountRaw);
    let anchorTx = null;
    if (this.meterPolicy && this.policyIds[seller.payTo.toLowerCase()] !== undefined) {
      const tx = await this.meterPolicy.recordSpend(
        this.policyIds[seller.payTo.toLowerCase()],
        amountRaw,
        status.txHash
      );
      anchorTx = (await tx.wait()).hash;
    }
    const serviceResult = svc.respond(n);
    return this.ledger.append({
      ...base,
      status: 'payment-safe',
      mode,
      liveError,
      reason: '',
      flowId: order.flowId,
      paymentRequestId: order.paymentRequestId,
      txHash: status.txHash,
      anchorTx,
      cartHash: cartHash(cartMandate),
      attributionVerified: status.attributionVerified,
      serviceResult,
    });
  }

  /** Build the mandate for `chainConfig` and run the full HSP flow. */
  async _execute(hsp, chainConfig, seller, svc, n) {
    const orderId = `agentmeter-${svc.id}-${n}`;
    const cartMandate = buildCartMandate({
      orderId,
      paymentRequestId: orderId,
      merchantName: this.merchantName,
      payTo: seller.payTo,
      network: chainConfig.network,
      chainId: chainConfig.chainId,
      contractAddress: chainConfig.address,
      coin: chainConfig.coin,
      items: [{ label: `${svc.label} — call #${n}`, value: svc.priceUsd }],
      expiry: new Date(Date.now() + 15 * 60 * 1000),
    });
    const order = await hsp.createOrder({
      merchantName: this.merchantName,
      payTo: seller.payTo,
      cartMandate,
    });
    const prep = await hsp.preparePayment({
      flowId: order.flowId,
      payer: await this.payer.getAddress(),
      protocol: chainConfig.protocol || 'eip3009',
    });
    const signature = await signPayload(this.payer, prep.payload);
    const finalized = await hsp.finalizePayment({ signature, prep });
    await hsp.submitPayment({ paymentMandateJson: finalized.paymentMandateJson });
    // Poll until terminal (sim settles immediately; live QA can take longer).
    let status = null;
    for (let i = 0; i < 30; i++) {
      status = await hsp.queryPayment({
        flowId: order.flowId,
        expectedMerchantName: this.merchantName,
      });
      if (['payment-safe', 'payment-finalized', 'payment-failed'].includes(status.status)) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return { order, status, cartMandate };
  }
}

module.exports = { BuyerAgent, METER_POLICY_ABI };
