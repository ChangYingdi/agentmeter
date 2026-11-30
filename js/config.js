// AgentMeter configuration. Switching sim <-> live is a config-only change:
// the HSP client, mandate builder and signing code are identical in both modes.
//
//   AGENTMETER_MODE=sim   -> local simulated HSP Gateway (js/simGateway.js)
//                            executing on a local anvil chain (chainId 133,
//                            mirroring HashKey testnet parameters).
//   AGENTMETER_MODE=live  -> official HSP QA MCP server. Requires our egress
//                            IP on the HSP QA allowlist and HashKey-testnet
//                            USDC in the payer wallet (see
//                            HSP_ACCESS_REQUEST.md). If the endpoint rejects
//                            the connection, callers must surface the error
//                            and fall back to sim for demos — never fake a
//                            live success.

const MODES = {
  sim: {
    mode: 'sim',
    // Local sim gateway (started by js/run-sim.js or standalone).
    hspMcpUrl: process.env.HSP_MCP_URL || 'http://127.0.0.1:8410/',
    // Local anvil mirror of HashKey testnet (chainId 133).
    rpcUrl: process.env.SIM_RPC_URL || 'http://127.0.0.1:8545',
    network: 'hashkey-testnet',
    chainId: 133,
    coin: 'USDC',
  },
  live: {
    mode: 'live',
    // Official HSP Agentic Payment MCP server, QA environment.
    hspMcpUrl: process.env.HSP_MCP_URL || 'https://mcp-qa.hashkeymerchant.com/',
    // HashKey testnet public RPC (read-only use; execution is by HSP Gateway).
    rpcUrl: process.env.HSK_TESTNET_RPC || 'https://testnet.hsk.xyz',
    network: 'hashkey-testnet',
    chainId: 133,
    coin: 'USDC',
  },
};

function loadConfig() {
  const mode = (process.env.AGENTMETER_MODE || 'sim').toLowerCase();
  if (!MODES[mode]) throw new Error(`Unknown AGENTMETER_MODE: ${mode}`);
  return {
    ...MODES[mode],
    // Team name — used as HSP merchant_name for attribution (per HSP guide).
    merchantName: process.env.HSP_MERCHANT_NAME || 'AgentMeter',
    // Payer wallet for signing EIP-712 authorizations.
    // sim: anvil's well-known public dev account #0 (zero real assets).
    // live: must be provided via env; never commit a real key.
    payerPrivateKey:
      process.env.PAYER_PRIVATE_KEY ||
      (mode === 'sim'
        ? '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
        : null),
    simGatewayPort: Number(process.env.SIM_GATEWAY_PORT || 8410),
    dashboardPort: Number(process.env.DASHBOARD_PORT || 8420),
  };
}

module.exports = { loadConfig, MODES };
