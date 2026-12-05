# AgentMeter — Submission Pack / 提交材料

## Project name / 项目名

**AgentMeter**

## One-liner / 一句话介绍

- **EN:** AgentMeter meters agent-to-agent commerce: buyer agents pay seller
  agents per API call through HSP Payment Mandates and EIP-712 signatures,
  with per-counterparty spending policy (fixed price, total cap,
  auto-revoke) enforced on-chain and every payment reconcilable from a
  single ledger.
- **中文：** AgentMeter 为 agent 间交易装上「电表」：买方 agent 每次调用
  卖方 agent 的服务，都经 HSP Payment Mandate + EIP-712 签名 + Gateway
  执行完成链上付款；每个对手方的支出策略（固定单价、总额上限、自动
  撤销）在链上强制执行，每一笔付款都能在统一账本里对账。

## Track / 赛道

HSK Chain Horizon Hackathon · Seoul — **Track 2: Agent Payments & A2A
Settlement**（硬性要求使用 HSP，本作品客户端即按 HSP 官方 MCP 接口开发）

## What it does / 功能

1. **Metered pay-per-call**：买方 agent 调用卖方服务（行情、翻译、推理
   三类示例服务，单价 $0.50 / $0.25 / $1.00），按次计费、按次付款，
   不是订阅、不是批量结算。
2. **Full HSP flow per call**：组装 AP2 风格 Cart Mandate（x402 v2
   method_data + USD 明细）→ `create_order` → `prepare_payment` 返回
   EIP-712 载荷 → 本地钱包签名 → `finalize_payment` → `submit_payment`
   由 Gateway 上链执行 → `query_payment` 轮询终态与归属校验。
3. **Spending policy, enforced twice**：链下策略引擎在建 Mandate 前
   预检（超限直接拒绝，不产生任何订单）；链上 `MeterPolicy` 合约对
   每笔已结算付款做锚定记账，上限耗尽自动撤销策略，链上链下状态
   1:1 可对。
4. **Reconciliation dashboard**：逐笔回执（调用 → Mandate 哈希 →
   flowId → 付款 tx → 锚定 tx）可查、可导出 CSV；被策略拦截的调用
   同样入账，审计无死角。

## Architecture / 架构

```
Buyer Agent ──policy pre-flight──▶ PolicyEngine (off-chain mirror)
     │                                    ▲ 1:1 reconcile
     │ Cart Mandate                       │
     ▼                                    │
HSP Client (MCP) ──▶ HSP Gateway ──▶ MeterPolicy.recordSpend (on-chain anchor)
     │              (sim: local MCP      │
     │               server + anvil;     │
     │               live: HSP QA)       │
     ▼                                   │
Seller Agents (market data / translate / inference)   Ledger + Dashboard
```

- `js/mandate.js` Mandate 组装与规范哈希；`js/hspClient.js` MCP 客户端
  （六个 HSP 工具）；`js/signing.js` EIP-712 签名/验签（EIP-3009 /
  Permit2 两族）。
- `js/simGateway.js` 模拟网关：与真实 HSP 同工具名、同 Mandate 结构、
  同 EIP-712 载荷；ecrecover 验签后在本地 anvil（chainId 133，HashKey
  测试网镜像）上真实执行 EIP-3009 `transferWithAuthorization`。
- `src/MeterPolicy.sol` 策略合约；`src/MockUSDC.sol` 带 EIP-3009 的
  sim 代币（仅本地链）。

## Dual mode / 双模式说明

- **sim（默认，演示可用）**：本地模拟 Gateway + anvil，接口与真实 HSP
  完全一致，全链路真实签名、真实链上执行（本地链）、真实回执。
- **live**：同一套客户端只改配置（`AGENTMETER_MODE=live`）切到官方
  HSP QA MCP 服务器。当前我方出口 IP 不在 QA 白名单内，实测
  initialize 返回 **HTTP 403**（Cloudflare 层拦截，未达应用层）——
  已如实记录于 `evidence/live-probe.json`，申请文案见
  `HSP_ACCESS_REQUEST.md`（IP 加白 + 测试网 USDC + 指南原文）。live
  调用失败时客户端明确报错并回落 sim 演示，**绝不伪造 live 成功**。

## Test evidence / 测试证据

- 合约（forge）：**7/7 通过**——策略注册/检查、价格不符拒绝、上限
  强制与自动撤销、超限记账回滚、过期拒绝、手动撤销/恢复、EIP-3009
  域分隔符。
- JS 单测（node:test）：**9/9 通过**——Mandate 结构逐字段对 HSP
  schema、多项总价与 raw 换算精确、哈希稳定性、EIP-712 签名/验签
  往返与篡改检测、策略上限拦截（第 5 笔超限在付款前被拒）、自动
  撤销时点、过期与价格不符拒绝。
- 网关集成回放：**2/2 通过**——anvil + 模拟网关 + 真实客户端跑通
  「调用 → Mandate → 签名 → 执行 → 到账 → 回执」，断言错误钱包
  签名在 finalize 阶段被拒；以及 live 端点 403 失败时自动回落 sim
  结算、回执标记 `sim-fallback` 并附 live 错误（绝不伪装成 live
  成功）。
- sim 全量回放（`npm run sim`）：9 次调用 → **8 笔结算成功（共
  $4.50）+ 1 笔策略拦截**；三家卖方余额与账本逐笔对上（$2.00 /
  $0.50 / $2.00）；链上策略 spent/calls 与链下引擎快照完全一致；
  证据在 `evidence/`（sim-run.log、ledger.jsonl、ledger.csv、
  summary.json、deployment.json）。
- live 探测：仅一次只读探测，HTTP 403，如实记录（见上）。

## Demo video script outline / 演示视频脚本要点（约 2.5 分钟）

1. （0:00–0:25）问题：agent 之间按次买卖服务，付款授权、限额与对账
   怎么做？引出 AgentMeter 与 HSP Mandate 流程图。
2. （0:25–0:50）架构一页：买方 agent、HSP 客户端、Gateway、策略
   合约、对账面板；说明双模式（sim 本地同接口网关 / live 官方 QA，
   IP 白名单申请中，403 截图如实展示）。
3. （0:50–1:40）实跑 sim：面板上逐笔看着 9 次调用进来——签名、
   Gateway 执行、tx 哈希逐笔落账；第 9 次调用触发策略上限，被
   在建单前拦截，面板标黄显示 `policy-rejected (cap exhausted)`。
4. （1:40–2:10）对账：导出 CSV，卖方余额、链上 MeterPolicy 的
   spent/calls 与账本三方对上；点开一笔 tx 看 EIP-3009 授权执行。
5. （2:10–2:30）收尾：live 切换只需一行配置；白名单/USDC 申请已
   备好；AgentMeter = agent 经济的电表 + 保险丝。

## DoraHacks BUIDL form draft / 表单文案草稿

- **Name:** AgentMeter
- **Tagline:** Pay-per-call settlement for agent-to-agent commerce over
  HSP — Payment Mandates, EIP-712 signatures, on-chain spending policy,
  auditable receipts.
- **Description:** （用上文 What it does / 功能 与 Architecture / 架构
  全文）
- **Track:** Agent Payments & A2A Settlement
- **Git repo:** https://github.com/ChangYingdi/agentmeter
- **Demo video:** https://www.youtube.com/watch?v=C6DlaUHI5Aw
- **What HSP parts are used:** official HSP QA MCP server tool surface
  (get_chain_config / create_order / prepare_payment / finalize_payment /
  submit_payment / query_payment), AP2-style Cart Mandate, EIP-712
  (EIP-3009) authorization signing, Gateway execution. Live QA access
  pending IP allowlist (application drafted); the identical client is
  fully exercised against a local HSP-compatible gateway in sim mode.
