// ONE-SHOT live probe of the official HSP QA MCP server.
// Read-only: MCP initialize, then a single get_chain_config call if the
// initialize succeeds. No retries, no payments, no signing. The result is
// written to evidence/live-probe.json either way — a 403 (IP not on the QA
// allowlist) is an expected, honestly-recorded outcome at this stage.

const fs = require('fs');
const path = require('path');
const { HspClient } = require('./hspClient');

async function main() {
  const url = 'https://mcp-qa.hashkeymerchant.com/';
  const record = { probedAt: new Date().toISOString(), endpoint: url, initialize: null, getChainConfig: null };
  const client = new HspClient(url, { timeoutMs: 15000 });
  try {
    const init = await client.connect();
    record.initialize = { ok: true, serverInfo: init?.serverInfo || null };
    try {
      const chainConfig = await client.getChainConfig();
      record.getChainConfig = { ok: true, result: chainConfig };
    } catch (e) {
      record.getChainConfig = { ok: false, error: e.message, httpStatus: e.httpStatus };
    }
  } catch (e) {
    record.initialize = { ok: false, error: e.message, httpStatus: e.httpStatus, raw: e.raw };
  }
  const out = path.join(__dirname, '..', 'evidence', 'live-probe.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(record, null, 2));
  console.log(JSON.stringify(record, null, 2));
  console.log(`written: ${out}`);
}

main().catch((e) => {
  console.error('probe crashed:', e);
  process.exit(1);
});
