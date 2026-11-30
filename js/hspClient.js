// Minimal MCP (Model Context Protocol) client over HTTPS JSON-RPC, plus the
// HSP tool surface used by AgentMeter. The same client drives both modes:
//   sim  -> local simulated gateway (js/simGateway.js)
//   live -> official HSP QA server https://mcp-qa.hashkeymerchant.com/
//
// HSP tools (per HSP_VERIFICATION.md section 3.1):
//   get_chain_config()                                  -> [{network, chainId, coin, address, decimals, protocol}]
//   create_order({merchantName, payTo, cartMandate})    -> {flowId, paymentRequestId, paymentUrl?}
//   prepare_payment({flowId, payer, protocol})          -> {payload:{domain,types,primaryType,message}, cart_hash, token_total_raw, quote_expires_at, payment_request_id}
//   finalize_payment({signature, prep})                 -> {paymentMandateJson}
//   submit_payment({paymentMandateJson})                -> {flowId / paymentRequestId, status}
//   query_payment({flowId|paymentRequestId, expectedMerchantName}) -> {status, txHash?, attributionVerified?}

class HspError extends Error {
  constructor(message, { httpStatus = null, rpcCode = null, raw = null } = {}) {
    super(message);
    this.name = 'HspError';
    this.httpStatus = httpStatus;
    this.rpcCode = rpcCode;
    this.raw = raw;
  }
}

class HspClient {
  constructor(mcpUrl, { timeoutMs = 15000 } = {}) {
    this.mcpUrl = mcpUrl;
    this.timeoutMs = timeoutMs;
    this._id = 0;
    this._sessionId = null;
    this._initialized = false;
  }

  async _rpc(method, params) {
    const id = ++this._id;
    const headers = { 'content-type': 'application/json', accept: 'application/json' };
    if (this._sessionId) headers['mcp-session-id'] = this._sessionId;
    let res;
    try {
      res = await fetch(this.mcpUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new HspError(`Network error calling ${method} at ${this.mcpUrl}: ${e.message}`);
    }
    const sid = res.headers.get('mcp-session-id');
    if (sid) this._sessionId = sid;
    const text = await res.text();
    if (!res.ok) {
      // e.g. live QA endpoint answers 403 (Cloudflare / IP allowlist) before
      // the MCP layer — surface it verbatim, never disguise it as success.
      throw new HspError(`HTTP ${res.status} from HSP endpoint on ${method}`, {
        httpStatus: res.status,
        raw: text.slice(0, 500),
      });
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new HspError(`Non-JSON response on ${method}`, { raw: text.slice(0, 500) });
    }
    if (body.error) {
      throw new HspError(`JSON-RPC error on ${method}: ${body.error.message || 'unknown'}`, {
        rpcCode: body.error.code ?? null,
        raw: body.error,
      });
    }
    return body.result;
  }

  async connect() {
    const result = await this._rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'agentmeter', version: '1.0.0' },
    });
    this._initialized = true;
    return result;
  }

  async listTools() {
    if (!this._initialized) await this.connect();
    const result = await this._rpc('tools/list', {});
    return result.tools || [];
  }

  async callTool(name, args) {
    if (!this._initialized) await this.connect();
    const result = await this._rpc('tools/call', { name, arguments: args });
    if (result && result.isError) {
      const msg =
        (result.content || []).map((c) => c.text || '').join(' ') || `Tool ${name} failed`;
      throw new HspError(msg, { raw: result });
    }
    // MCP tool results carry structuredContent and/or a JSON text block.
    if (result && result.structuredContent) return result.structuredContent;
    const textPart = (result?.content || []).find((c) => c.type === 'text');
    if (textPart) {
      try {
        return JSON.parse(textPart.text);
      } catch {
        return { text: textPart.text };
      }
    }
    return result;
  }

  // ---- HSP tool wrappers -------------------------------------------------
  getChainConfig() {
    return this.callTool('get_chain_config', {});
  }
  createOrder(args) {
    return this.callTool('create_order', args);
  }
  preparePayment(args) {
    return this.callTool('prepare_payment', args);
  }
  finalizePayment(args) {
    return this.callTool('finalize_payment', args);
  }
  submitPayment(args) {
    return this.callTool('submit_payment', args);
  }
  queryPayment(args) {
    return this.callTool('query_payment', args);
  }
}

module.exports = { HspClient, HspError };
