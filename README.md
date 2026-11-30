# AgentMeter

**Metered agent-to-agent payments over HSP (HashKey Settlement Platform).**
Buyer agents pay seller agents *per API call*: every call produces a Payment
Mandate, an EIP-712 wallet signature, an HSP Gateway-executed on-chain
payment, and an auditable receipt — with per-counterparty spending policy
(price, cap, auto-revoke) enforced both off-chain (pre-flight) and on-chain
(anchored).

Built for the **HSK Chain Horizon Hackathon · Seoul, Track 2: Agent Payments
& A2A Settlement**.

## Dual mode (one config switch)

| | sim (default) | live |
|---|---|---|
| HSP endpoint | Local simulated gateway (`js/simGateway.js`) — same MCP tools, same mandate schema, same EIP-712 flow | Official HSP QA MCP server `https://mcp-qa.hashkeymerchant.com/` |
| Settlement | Local anvil chain, chainId 133 (HashKey testnet mirror), MockUSDC with real EIP-3009 execution | HashKey testnet USDC via the real HSP Gateway |
| Requirements | Nothing external | Egress IP on the HSP QA allowlist + testnet USDC (see `HSP_ACCESS_REQUEST.md`) |

Switching is config-only: `AGENTMETER_MODE=live`. If the live endpoint
rejects the connection (currently HTTP 403 — our IP is not allowlisted yet),
the client surfaces the error and demos fall back to sim. A live failure is
never recorded as a success; see `evidence/live-probe.json`.

## Quick start (sim)

```bash
npm install
export PATH="$HOME/.foundry/bin:$PATH"
forge build && forge test        # MeterPolicy + MockUSDC: 7 tests
npm test                         # JS: mandate/signing, policy, gateway e2e
npm run sim                      # full replay: 9 calls -> 8 settled, 1 policy-rejected
npm run serve                    # reconciliation dashboard on :8420
npm run probe-live               # one-shot read-only probe of the live HSP QA endpoint
```

## Layout

- `js/mandate.js` — AP2-style Cart Mandate assembly (HSP schema), canonical hashing
- `js/hspClient.js` — MCP client + the six HSP tools (`get_chain_config`, `create_order`, `prepare_payment`, `finalize_payment`, `submit_payment`, `query_payment`)
- `js/signing.js` — EIP-712 signing/verification (EIP-3009 `TransferWithAuthorization`, Permit2)
- `js/simGateway.js` — simulated HSP Gateway: verifies signatures by ecrecover, executes EIP-3009 transfers on anvil
- `js/policy.js` — off-chain spending-policy engine (mirrors the contract)
- `src/MeterPolicy.sol` — on-chain policy anchor: per-payee price + cap + auto-revoke; every settled payment recorded with its tx hash
- `src/MockUSDC.sol` — sim token with EIP-3009 (test-only, local chain only)
- `js/buyerAgent.js` — buyer agent: policy pre-flight → mandate → HSP flow → anchor → receipt
- `js/sellerService.js` — three mock seller agents (market data, translation, inference)
- `js/ledger.js`, `js/server.js`, `ui/index.html` — receipt ledger + reconciliation dashboard (CSV export)
- `evidence/` — sim run log, ledger (JSONL/CSV), deployment, live-probe result

## Safety

Sim mode uses only anvil's public dev accounts on a local chain — zero real
assets. No real private keys are generated, stored, or used anywhere in this
project; the live payer key is injected via `PAYER_PRIVATE_KEY` env at
runtime only. Nothing here touches mainnet or any collection/receiving
wallet.
