// Simulated HSP Gateway — a local MCP server exposing EXACTLY the HSP tool
// surface (same tool names, same argument/response shapes, same Cart Mandate
// structure, same EIP-712 payload format) as the official HSP QA server.
//
// Differences vs live, by design and clearly labelled:
//   * settlement executes on a local anvil chain (chainId 133, mirroring
//     HashKey testnet) against MockUSDC instead of real testnet USDC;
//   * `merchant_authorization` is a sim attestation string, not HSP's.
// Everything else — mandate validation, EIP-712 signature verification via
// ecrecover, EIP-3009 execution, status polling — is real.

const http = require('http');
const { ethers } = require('ethers');
const { cartHash, mandateTotalRaw } = require('./mandate');
const { verifyPayload } = require('./signing');

const TOOL_SCHEMAS = {
  get_chain_config: { type: 'object', properties: {} },
  create_order: {
    type: 'object',
    properties: {
      merchantName: { type: 'string' },
      payTo: { type: 'string' },
      cartMandate: { type: 'object' },
    },
    required: ['merchantName', 'payTo', 'cartMandate'],
  },
  prepare_payment: {
    type: 'object',
    properties: {
      flowId: { type: 'string' },
      payer: { type: 'string' },
      protocol: { type: 'string' },
    },
    required: ['flowId', 'payer'],
  },
  finalize_payment: {
    type: 'object',
    properties: { signature: { type: 'string' }, prep: { type: 'object' } },
    required: ['signature', 'prep'],
  },
  submit_payment: {
    type: 'object',
    properties: { paymentMandateJson: { type: 'string' } },
    required: ['paymentMandateJson'],
  },
  query_payment: {
    type: 'object',
    properties: {
      flowId: { type: 'string' },
      paymentRequestId: { type: 'string' },
      expectedMerchantName: { type: 'string' },
    },
  },
};

const TOKEN_ABI = [
  'function transferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,uint8 v,bytes32 r,bytes32 s)',
  'function balanceOf(address) view returns (uint256)',
];

class SimGateway {
  constructor({ rpcUrl, tokenAddress, relayerWallet, network = 'hashkey-testnet', chainId = 133 }) {
    this.provider = new ethers.JsonRpcProvider(rpcUrl);
    this.tokenAddress = tokenAddress;
    this.token = new ethers.Contract(tokenAddress, TOKEN_ABI, relayerWallet.connect(this.provider));
    this.relayer = relayerWallet;
    this.network = network;
    this.chainId = chainId;
    this.orders = new Map(); // flowId -> order
    this.byRequestId = new Map(); // paymentRequestId -> flowId
    this.seq = 0;
  }

  chainConfig() {
    return [
      {
        network: this.network,
        chainId: this.chainId,
        coin: 'USDC',
        address: this.tokenAddress,
        decimals: 6,
        protocol: 'eip3009',
      },
    ];
  }

  createOrder({ merchantName, payTo, cartMandate }) {
    const c = cartMandate?.contents;
    if (!c || !c.payment_request || !c.payment_request.method_data?.[0]?.data) {
      throw new Error('create_order: malformed cartMandate');
    }
    const md = c.payment_request.method_data[0].data;
    if (md.pay_to.toLowerCase() !== payTo.toLowerCase()) throw new Error('create_order: payTo mismatch');
    if (c.merchant_name !== merchantName) throw new Error('create_order: merchant_name mismatch');
    if (new Date(c.cart_expiry).getTime() <= Date.now()) throw new Error('create_order: cart expired');
    const flowId = `sim-flow-${++this.seq}-${ethers.hexlify(ethers.randomBytes(4)).slice(2)}`;
    const paymentRequestId = c.payment_request.details.id;
    const order = {
      flowId,
      paymentRequestId,
      merchantName,
      payTo,
      cartMandate,
      cartHash: cartHash(cartMandate),
      totalRaw: mandateTotalRaw(cartMandate).toString(),
      status: 'order-created',
      prep: null,
      paymentMandateJson: null,
      txHash: null,
      error: null,
    };
    this.orders.set(flowId, order);
    this.byRequestId.set(paymentRequestId, flowId);
    return { flowId, paymentRequestId };
  }

  preparePayment({ flowId, payer, protocol = 'eip3009' }) {
    const order = this.orders.get(flowId);
    if (!order) throw new Error(`prepare_payment: unknown flowId ${flowId}`);
    if (protocol !== 'eip3009') throw new Error(`prepare_payment: sim supports eip3009 only, got ${protocol}`);
    const now = Math.floor(Date.now() / 1000);
    const validBefore = now + 600;
    const message = {
      from: payer,
      to: order.payTo,
      value: order.totalRaw,
      validAfter: '0',
      validBefore: String(validBefore),
      nonce: ethers.hexlify(ethers.randomBytes(32)),
    };
    const payload = {
      domain: {
        name: 'Mock USDC',
        version: '1',
        chainId: this.chainId,
        verifyingContract: this.tokenAddress,
      },
      types: {
        TransferWithAuthorization: [
          { name: 'from', type: 'address' },
          { name: 'to', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'validAfter', type: 'uint256' },
          { name: 'validBefore', type: 'uint256' },
          { name: 'nonce', type: 'bytes32' },
        ],
      },
      primaryType: 'TransferWithAuthorization',
      message,
    };
    const prep = {
      flowId,
      payload,
      cart_hash: order.cartHash,
      token_total_raw: order.totalRaw,
      quote_expires_at: new Date(validBefore * 1000).toISOString(),
      payment_request_id: order.paymentRequestId,
    };
    order.prep = prep;
    order.status = 'payment-prepared';
    return prep;
  }

  finalizePayment({ signature, prep }) {
    const order = this.orders.get(prep?.flowId);
    if (!order) throw new Error('finalize_payment: unknown flowId in prep');
    const recovered = verifyPayload(prep.payload, signature);
    if (recovered.toLowerCase() !== prep.payload.message.from.toLowerCase()) {
      throw new Error(`finalize_payment: signature recovers ${recovered}, expected payer ${prep.payload.message.from}`);
    }
    const mandate = {
      cart_mandate: order.cartMandate,
      cart_hash: order.cartHash,
      authorization: { ...prep.payload.message, signature },
      merchant_authorization: `sim-gateway-attestation:${ethers.keccak256(
        ethers.toUtf8Bytes(order.flowId + order.cartHash)
      )}`,
      flow_id: order.flowId,
      payment_request_id: order.paymentRequestId,
    };
    order.paymentMandateJson = JSON.stringify(mandate);
    order.status = 'payment-finalized';
    return { paymentMandateJson: order.paymentMandateJson };
  }

  async submitPayment({ paymentMandateJson }) {
    let mandate;
    try {
      mandate = JSON.parse(paymentMandateJson);
    } catch {
      throw new Error('submit_payment: paymentMandateJson is not valid JSON');
    }
    const order = this.orders.get(mandate.flow_id);
    if (!order) throw new Error('submit_payment: unknown flow_id');
    if (order.status === 'payment-safe' || order.status === 'payment-finalized-onchain') {
      return { flowId: order.flowId, paymentRequestId: order.paymentRequestId, status: order.status, txHash: order.txHash };
    }
    const a = mandate.authorization;
    const sig = ethers.Signature.from(a.signature);
    try {
      const tx = await this.token.transferWithAuthorization(
        a.from,
        a.to,
        BigInt(a.value),
        BigInt(a.validAfter),
        BigInt(a.validBefore),
        a.nonce,
        sig.v,
        sig.r,
        sig.s
      );
      const receipt = await tx.wait();
      order.txHash = receipt.hash;
      order.status = 'payment-safe';
    } catch (e) {
      order.status = 'payment-failed';
      order.error = e.shortMessage || e.message;
    }
    return { flowId: order.flowId, paymentRequestId: order.paymentRequestId, status: order.status, txHash: order.txHash };
  }

  queryPayment({ flowId, paymentRequestId, expectedMerchantName }) {
    const id = flowId || this.byRequestId.get(paymentRequestId);
    const order = this.orders.get(id);
    if (!order) throw new Error('query_payment: unknown flow/paymentRequestId');
    return {
      flowId: order.flowId,
      paymentRequestId: order.paymentRequestId,
      status: order.status,
      txHash: order.txHash,
      error: order.error,
      attributionVerified: expectedMerchantName ? expectedMerchantName === order.merchantName : null,
    };
  }

  async dispatch(tool, args) {
    switch (tool) {
      case 'get_chain_config':
        return this.chainConfig();
      case 'create_order':
        return this.createOrder(args);
      case 'prepare_payment':
        return this.preparePayment(args);
      case 'finalize_payment':
        return this.finalizePayment(args);
      case 'submit_payment':
        return this.submitPayment(args);
      case 'query_payment':
        return this.queryPayment(args);
      default:
        throw new Error(`Unknown tool: ${tool}`);
    }
  }
}

/** HTTP JSON-RPC (MCP-shaped) server wrapping a SimGateway. */
function startSimGatewayServer(gateway, port) {
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      let msg;
      try {
        msg = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
        return;
      }
      const reply = (obj) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      try {
        if (msg.method === 'initialize') {
          return reply({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              protocolVersion: '2024-11-05',
              capabilities: { tools: {} },
              serverInfo: { name: 'agentmeter-sim-hsp-gateway', version: '1.0.0' },
            },
          });
        }
        if (msg.method === 'tools/list') {
          return reply({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              tools: Object.entries(TOOL_SCHEMAS).map(([name, inputSchema]) => ({
                name,
                description: `Simulated HSP tool: ${name}`,
                inputSchema,
              })),
            },
          });
        }
        if (msg.method === 'tools/call') {
          const result = await gateway.dispatch(msg.params.name, msg.params.arguments || {});
          return reply({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(result) }],
              structuredContent: result,
            },
          });
        }
        if (msg.method === 'ping') return reply({ jsonrpc: '2.0', id: msg.id, result: {} });
        return reply({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32601, message: `Method not found: ${msg.method}` },
        });
      } catch (e) {
        return reply({
          jsonrpc: '2.0',
          id: msg.id,
          result: { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true },
        });
      }
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

module.exports = { SimGateway, startSimGatewayServer, TOOL_SCHEMAS };
