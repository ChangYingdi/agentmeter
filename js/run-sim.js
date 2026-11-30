// AgentMeter sim-mode end-to-end run.
//
//   1. spawn anvil (chainId 133 — local mirror of HashKey testnet)
//   2. deploy MockUSDC + MeterPolicy; fund the payer; register policies
//      both off-chain (PolicyEngine) and on-chain (MeterPolicy)
//   3. start the simulated HSP Gateway (same MCP tool surface as live HSP)
//   4. buyer agent makes metered calls:
//        market-data x5  (cap $2.00 @ $0.50 -> 4 settle, 5th policy-rejected)
//        translate   x2  ($0.25, cap $1.00)
//        inference   x2  ($1.00, cap $2.00 -> cap exhausted, auto-revoke)
//   5. print + persist evidence (deployment, ledger, balances, summary)
//
// Everything runs on local test infrastructure with anvil dev accounts.
// No real assets, no mainnet, no external calls.

const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { ethers } = require('ethers');
const { loadConfig } = require('./config');
const { HspClient } = require('./hspClient');
const { SimGateway, startSimGatewayServer } = require('./simGateway');
const { PolicyEngine } = require('./policy');
const { Ledger } = require('./ledger');
const { BuyerAgent, METER_POLICY_ABI } = require('./buyerAgent');
const { SELLERS } = require('./sellerService');
const { usdToRaw } = require('./mandate');

const ROOT = path.join(__dirname, '..');
const EVIDENCE = path.join(ROOT, 'evidence');
const ANVIL = process.env.ANVIL_BIN || path.join(process.env.HOME, '.foundry/bin/anvil');
// anvil dev account #1 (relayer) — public test key, zero real assets.
const RELAYER_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';

const logLines = [];
function log(...args) {
  const line = args.join(' ');
  console.log(line);
  logLines.push(line);
}

function artifact(name) {
  const p = path.join(ROOT, 'out', `${name}.sol`, `${name}.json`);
  if (!fs.existsSync(p)) {
    execSync('~/.foundry/bin/forge build', { cwd: ROOT, stdio: 'inherit' });
  }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

async function waitForRpc(rpcUrl, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try {
      const provider = new ethers.JsonRpcProvider(rpcUrl);
      await provider.getBlockNumber();
      return provider;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error('anvil did not come up');
}

async function main() {
  const cfg = loadConfig();
  if (cfg.mode !== 'sim') throw new Error('run-sim requires AGENTMETER_MODE=sim');
  fs.mkdirSync(EVIDENCE, { recursive: true });

  log('=== AgentMeter sim run ===');
  log(`mode=sim network=${cfg.network} chainId=${cfg.chainId} merchant=${cfg.merchantName}`);

  const anvil = spawn(ANVIL, ['--chain-id', String(cfg.chainId), '--port', '8545', '--silent'], {
    stdio: 'ignore',
  });
  let gatewayServer = null;
  try {
    const provider = await waitForRpc(cfg.rpcUrl);
    // NonceManager: ethers v6 JsonRpcProvider can serve a stale cached nonce
    // right after a deployment on instant-mining anvil chains.
    const payer = new ethers.NonceManager(new ethers.Wallet(cfg.payerPrivateKey, provider));
    const relayer = new ethers.NonceManager(new ethers.Wallet(RELAYER_KEY, provider));
    const payerAddr = await payer.getAddress();
    log(`payer=${payerAddr} relayer=${await relayer.getAddress()}`);

    // Deploy contracts.
    const usdcArt = artifact('MockUSDC');
    const usdc = await new ethers.ContractFactory(usdcArt.abi, usdcArt.bytecode.object, payer).deploy();
    await usdc.waitForDeployment();
    const usdcAddr = await usdc.getAddress();
    await (await usdc.mint(payerAddr, usdToRaw('100.00'))).wait();
    log(`MockUSDC deployed=${usdcAddr} payer funded 100.00 USDC`);

    const polArt = artifact('MeterPolicy');
    const meter = await new ethers.ContractFactory(polArt.abi, polArt.bytecode.object, payer).deploy();
    await meter.waitForDeployment();
    const meterAddr = await meter.getAddress();
    log(`MeterPolicy deployed=${meterAddr}`);

    // Register policies (off-chain engine + on-chain anchor).
    const engine = new PolicyEngine();
    const policyIds = {};
    for (const seller of SELLERS) {
      for (const svc of seller.services) {
        engine.register({
          payee: seller.payTo,
          pricePerCallRaw: usdToRaw(svc.priceUsd),
          capTotalRaw: usdToRaw(svc.capUsd),
          label: svc.id,
        });
        const tx = await meter.registerPolicy(seller.payTo, usdToRaw(svc.priceUsd), usdToRaw(svc.capUsd), 0);
        await tx.wait();
        const id = Number(await meter.policyOfPayee(seller.payTo));
        policyIds[seller.payTo.toLowerCase()] = id;
        log(`policy #${id} registered: ${svc.id} payee=${seller.payTo} price=$${svc.priceUsd} cap=$${svc.capUsd}`);
      }
    }

    // Start sim gateway + connect the real HSP client to it.
    const gateway = new SimGateway({
      rpcUrl: cfg.rpcUrl,
      tokenAddress: usdcAddr,
      relayerWallet: relayer,
      network: cfg.network,
      chainId: cfg.chainId,
    });
    gatewayServer = await startSimGatewayServer(gateway, cfg.simGatewayPort);
    const hsp = new HspClient(`http://127.0.0.1:${cfg.simGatewayPort}/`);
    const tools = await hsp.listTools();
    log(`sim gateway up on :${cfg.simGatewayPort}, tools: ${tools.map((t) => t.name).join(', ')}`);
    const chainConfigs = await hsp.getChainConfig();
    const chainConfig = chainConfigs[0];
    log(`get_chain_config -> ${JSON.stringify(chainConfig)}`);

    // Buyer agent.
    const ledgerFile = path.join(EVIDENCE, 'ledger.jsonl');
    if (fs.existsSync(ledgerFile)) fs.unlinkSync(ledgerFile);
    const ledger = new Ledger(ledgerFile);
    const meterConnected = new ethers.Contract(meterAddr, METER_POLICY_ABI, payer);
    const buyer = new BuyerAgent({
      hsp,
      payerWallet: payer,
      policyEngine: engine,
      ledger,
      merchantName: cfg.merchantName,
      chainConfig,
      meterPolicy: meterConnected,
      policyIds,
    });

    const plan = ['market-data', 'market-data', 'translate', 'inference', 'market-data', 'translate', 'inference', 'market-data', 'market-data'];
    for (const serviceId of plan) {
      const entry = await buyer.payForCall(serviceId);
      log(
        `call ${serviceId}: ${entry.status}` +
          (entry.txHash ? ` tx=${entry.txHash}` : '') +
          (entry.reason ? ` reason=${entry.reason}` : '')
      );
    }

    // Final state.
    const summary = ledger.summary();
    log(`ledger summary: ${JSON.stringify(summary)}`);
    for (const seller of SELLERS) {
      const bal = await usdc.balanceOf(seller.payTo);
      log(`seller ${seller.agent} (${seller.payTo}) balance: ${ethers.formatUnits(bal, 6)} USDC`);
    }
    const payerBal = await usdc.balanceOf(payerAddr);
    log(`payer balance: ${ethers.formatUnits(payerBal, 6)} USDC`);
    log(`policy engine snapshot: ${JSON.stringify(engine.snapshot())}`);
    for (const [payee, id] of Object.entries(policyIds)) {
      const p = await meter.policies(id);
      log(
        `on-chain policy #${id} payee=${payee} spent=${p.spent.toString()} calls=${p.calls.toString()} active=${p.active}`
      );
    }

    fs.writeFileSync(
      path.join(EVIDENCE, 'deployment.json'),
      JSON.stringify(
        { mode: 'sim', network: cfg.network, chainId: cfg.chainId, mockUsdc: usdcAddr, meterPolicy: meterAddr, payer: payerAddr, policyIds },
        null,
        2
      )
    );
    fs.writeFileSync(path.join(EVIDENCE, 'summary.json'), JSON.stringify(summary, null, 2));
    fs.writeFileSync(path.join(EVIDENCE, 'ledger.csv'), ledger.exportCsv());

    const settled = summary.settledCount;
    if (settled !== 8) throw new Error(`Expected 8 settled calls, got ${settled}`);
    log('SIM RUN OK: 8 settled, 1 policy-rejected (cap), all receipts on-chain anchored.');
  } finally {
    if (gatewayServer) {
      gatewayServer.close();
      if (gatewayServer.closeAllConnections) gatewayServer.closeAllConnections();
    }
    anvil.kill('SIGTERM');
    fs.writeFileSync(path.join(EVIDENCE, 'sim-run.log'), logLines.join('\n') + '\n');
  }
}

main().catch((e) => {
  console.error('SIM RUN FAILED:', e);
  process.exit(1);
});
