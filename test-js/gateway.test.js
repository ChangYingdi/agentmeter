// Integration test: full sim chain — anvil + MockUSDC + sim HSP Gateway +
// real HSP client: call -> mandate -> EIP-712 sign -> finalize -> submit ->
// on-chain settlement -> query receipt. Also asserts the gateway rejects a
// signature from the wrong wallet.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { ethers } = require('ethers');
const { HspClient, HspError } = require('../js/hspClient');
const { SimGateway, startSimGatewayServer } = require('../js/simGateway');
const { buildCartMandate } = require('../js/mandate');
const { signPayload } = require('../js/signing');
const { PolicyEngine } = require('../js/policy');
const { Ledger } = require('../js/ledger');
const { BuyerAgent } = require('../js/buyerAgent');
const { usdToRaw } = require('../js/mandate');

const ROOT = path.join(__dirname, '..');
const ANVIL = path.join(process.env.HOME, '.foundry/bin/anvil');
const RPC = 'http://127.0.0.1:8547';
const GW_PORT = 8417;
const PAYER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // anvil #0
const RELAYER_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'; // anvil #1
const PAYEE = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'; // anvil #2

test('sim gateway settles a metered call end-to-end', { timeout: 60000 }, async (t) => {
  const artPath = path.join(ROOT, 'out', 'MockUSDC.sol', 'MockUSDC.json');
  if (!fs.existsSync(artPath)) execSync('~/.foundry/bin/forge build', { cwd: ROOT, stdio: 'pipe' });
  const art = JSON.parse(fs.readFileSync(artPath, 'utf8'));

  const anvil = spawn(ANVIL, ['--chain-id', '133', '--port', '8547', '--silent'], { stdio: 'ignore' });
  let server = null;
  const provider = new ethers.JsonRpcProvider(RPC);
  try {
    for (let i = 0; i < 50; i++) {
      try {
        await provider.getBlockNumber();
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    // NonceManager: ethers v6 JsonRpcProvider can serve a stale cached nonce
    // right after a deployment on instant-mining anvil chains.
    const payer = new ethers.NonceManager(new ethers.Wallet(PAYER_KEY, provider));
    const relayer = new ethers.NonceManager(new ethers.Wallet(RELAYER_KEY, provider));
    const usdc = await new ethers.ContractFactory(art.abi, art.bytecode.object, payer).deploy();
    await usdc.waitForDeployment();
    const tokenAddr = await usdc.getAddress();
    await (await usdc.mint(await payer.getAddress(), 10_000_000n)).wait();

    const gateway = new SimGateway({ rpcUrl: RPC, tokenAddress: tokenAddr, relayerWallet: relayer });
    t.after(() => {
      try {
        gateway.provider.destroy();
      } catch {}
    });
    server = await startSimGatewayServer(gateway, GW_PORT);
    const hsp = new HspClient(`http://127.0.0.1:${GW_PORT}/`);

    const tools = await hsp.listTools();
    assert.deepEqual(
      tools.map((x) => x.name).sort(),
      ['create_order', 'finalize_payment', 'get_chain_config', 'prepare_payment', 'query_payment', 'submit_payment']
    );
    const cfg = (await hsp.getChainConfig())[0];
    assert.equal(cfg.chainId, 133);
    assert.equal(cfg.address, tokenAddr);
    assert.equal(cfg.protocol, 'eip3009');

    const mandate = buildCartMandate({
      orderId: 'test-order-1',
      paymentRequestId: 'test-order-1',
      merchantName: 'AgentMeter',
      payTo: PAYEE,
      network: cfg.network,
      chainId: cfg.chainId,
      contractAddress: cfg.address,
      items: [{ label: 'market data — call #1', value: '0.50' }],
      expiry: new Date(Date.now() + 600000),
    });
    const order = await hsp.createOrder({ merchantName: 'AgentMeter', payTo: PAYEE, cartMandate: mandate });
    const prep = await hsp.preparePayment({ flowId: order.flowId, payer: await payer.getAddress(), protocol: 'eip3009' });
    assert.equal(prep.token_total_raw, '500000');

    // Wrong-wallet signature must be rejected at finalize.
    const badSig = await signPayload(new ethers.Wallet(RELAYER_KEY), prep.payload);
    await assert.rejects(() => hsp.finalizePayment({ signature: badSig, prep }), /signature recovers/);

    const sig = await signPayload(payer, prep.payload);
    const fin = await hsp.finalizePayment({ signature: sig, prep });
    assert.ok(fin.paymentMandateJson.includes('merchant_authorization'));
    const sub = await hsp.submitPayment({ paymentMandateJson: fin.paymentMandateJson });
    assert.equal(sub.status, 'payment-safe');
    assert.match(sub.txHash, /^0x[0-9a-f]{64}$/);

    const q = await hsp.queryPayment({ flowId: order.flowId, expectedMerchantName: 'AgentMeter' });
    assert.equal(q.status, 'payment-safe');
    assert.equal(q.attributionVerified, true);

    assert.equal(await usdc.balanceOf(PAYEE), 500_000n);
    assert.equal(await usdc.balanceOf(await payer.getAddress()), 9_500_000n);
  } finally {
    if (server) {
      server.close();
      if (server.closeAllConnections) server.closeAllConnections();
    }
    try {
      provider.destroy();
    } catch {}
    anvil.kill('SIGTERM');
  }
});

test('live failure falls back to sim and is marked, never faked as live', { timeout: 60000 }, async (t) => {
  const artPath = path.join(ROOT, 'out', 'MockUSDC.sol', 'MockUSDC.json');
  const art = JSON.parse(fs.readFileSync(artPath, 'utf8'));
  const anvil = spawn(ANVIL, ['--chain-id', '133', '--port', '8548', '--silent'], { stdio: 'ignore' });
  const provider = new ethers.JsonRpcProvider('http://127.0.0.1:8548');
  let server = null;
  try {
    for (let i = 0; i < 50; i++) {
      try {
        await provider.getBlockNumber();
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    const payer = new ethers.NonceManager(new ethers.Wallet(PAYER_KEY, provider));
    const relayer = new ethers.NonceManager(new ethers.Wallet(RELAYER_KEY, provider));
    const usdc = await new ethers.ContractFactory(art.abi, art.bytecode.object, payer).deploy();
    await usdc.waitForDeployment();
    const tokenAddr = await usdc.getAddress();
    await (await usdc.mint(await payer.getAddress(), 10_000_000n)).wait();

    const gateway = new SimGateway({ rpcUrl: 'http://127.0.0.1:8548', tokenAddress: tokenAddr, relayerWallet: relayer });
    t.after(() => {
      try {
        gateway.provider.destroy();
      } catch {}
    });
    server = await startSimGatewayServer(gateway, 8418);
    const simClient = new HspClient('http://127.0.0.1:8418/');
    const simCfg = (await simClient.getChainConfig())[0];

    // Stub "live" client: every call fails the way the real QA endpoint
    // does today (HTTP 403 at connect time).
    const failingLive = {
      async createOrder() {
        throw new HspError('HTTP 403 from HSP endpoint on initialize', { httpStatus: 403 });
      },
    };
    const engine = new PolicyEngine();
    engine.register({ payee: PAYEE, pricePerCallRaw: usdToRaw('0.50'), capTotalRaw: usdToRaw('2.00'), label: 'market-data' });
    const ledger = new Ledger(null);
    const buyer = new BuyerAgent({
      hsp: failingLive,
      payerWallet: payer,
      policyEngine: engine,
      ledger,
      merchantName: 'AgentMeter',
      chainConfig: { ...simCfg, address: '0x0000000000000000000000000000000000000000' },
      fallback: { hsp: simClient, chainConfig: simCfg },
    });
    const entry = await buyer.payForCall('market-data');
    assert.equal(entry.status, 'payment-safe');
    assert.equal(entry.mode, 'sim-fallback');
    assert.match(entry.liveError, /403/);
    assert.equal(await usdc.balanceOf(PAYEE), 500_000n);
  } finally {
    if (server) {
      server.close();
      if (server.closeAllConnections) server.closeAllConnections();
    }
    try {
      provider.destroy();
    } catch {}
    anvil.kill('SIGTERM');
  }
});
