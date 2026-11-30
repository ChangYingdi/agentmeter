// AP2-style Cart Mandate assembly, following the HSP schema exactly as
// evidenced by the public HSP integration code (see ../HSP_VERIFICATION.md
// section 3.2 in the parent research folder):
//
//   contents: {
//     id, user_cart_confirmation_required,
//     payment_request: {
//       method_data: [{ supported_methods: "https://www.x402.org/",
//                       data: { x402Version: 2, network, chain_id,
//                               contract_address, pay_to, coin } }],
//       details: { id, display_items: [{label, amount:{currency,value}}],
//                  total: { label: "Total", amount: {currency, value} } }
//     },
//     cart_expiry: "<RFC 3339>",
//     merchant_name
//   }
//
// Amounts are decimal strings in USD with exactly 2 fraction digits at the
// mandate layer; raw token units (6-decimal USDC) are derived from the total.

const { ethers } = require('ethers');

function fmtUsd(value) {
  const n = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid USD amount: ${value}`);
  return n.toFixed(2);
}

function usdToRaw(value, decimals = 6) {
  // Exact decimal-string -> raw units conversion (no float drift).
  const s = fmtUsd(value);
  const [int, frac] = s.split('.');
  const fracPadded = (frac + '0'.repeat(decimals)).slice(0, decimals);
  return BigInt(int) * 10n ** BigInt(decimals) + BigInt(fracPadded);
}

/**
 * Build a Cart Mandate.
 * @param {object} p
 * @param {string} p.orderId          local order id (contents.id)
 * @param {string} p.paymentRequestId details.id
 * @param {string} p.merchantName     team name (HSP attribution)
 * @param {string} p.payTo            seller agent address
 * @param {string} p.network          e.g. "hashkey-testnet"
 * @param {number} p.chainId          e.g. 133
 * @param {string} p.contractAddress  payment token contract (from get_chain_config)
 * @param {string} [p.coin]           e.g. "USDC"
 * @param {Array<{label:string, value:string|number}>} p.items  metered line items
 * @param {Date|string} p.expiry      cart expiry (RFC 3339)
 * @param {boolean} [p.userCartConfirmationRequired]
 */
function buildCartMandate(p) {
  if (!p.items || p.items.length === 0) throw new Error('Mandate needs at least one display item');
  const displayItems = p.items.map((it) => ({
    label: it.label,
    amount: { currency: 'USD', value: fmtUsd(it.value) },
  }));
  const total = p.items.reduce((acc, it) => acc + Number(fmtUsd(it.value)), 0);
  const expiryIso =
    p.expiry instanceof Date ? p.expiry.toISOString().replace(/\.\d{3}Z$/, 'Z') : p.expiry;
  return {
    contents: {
      id: p.orderId,
      user_cart_confirmation_required: p.userCartConfirmationRequired !== false,
      payment_request: {
        method_data: [
          {
            supported_methods: 'https://www.x402.org/',
            data: {
              x402Version: 2,
              network: p.network,
              chain_id: p.chainId,
              contract_address: p.contractAddress,
              pay_to: p.payTo,
              coin: p.coin || 'USDC',
            },
          },
        ],
        details: {
          id: p.paymentRequestId,
          display_items: displayItems,
          total: { label: 'Total', amount: { currency: 'USD', value: fmtUsd(total) } },
        },
      },
      cart_expiry: expiryIso,
      merchant_name: p.merchantName,
    },
  };
}

/** Deterministic JSON (sorted keys) so hashes are stable across processes. */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

function cartHash(cartMandate) {
  return ethers.keccak256(ethers.toUtf8Bytes(canonicalJson(cartMandate)));
}

function mandateTotalRaw(cartMandate, decimals = 6) {
  return usdToRaw(cartMandate.contents.payment_request.details.total.amount.value, decimals);
}

module.exports = { buildCartMandate, canonicalJson, cartHash, fmtUsd, usdToRaw, mandateTotalRaw };
