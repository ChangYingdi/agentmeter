# AgentMeter — HSP Access Request (draft / 申请文案草稿)

> Placeholders to fill before sending / 发送前替换占位符：
> `<TEAM_NAME>` 队伍名（= HSP merchant_name）、`<CONTACT_NAME>` 联系人姓名。
> Already filled / 已填：contact email 022999@gmail.com、egress IP 104.29.196.209.
> Suggested channels / 建议发送渠道：HashKey Chain developer Telegram group,
> HashFans community, or the hackathon organizer contact on DoraHacks.

---

## English version

**Subject: HSP QA access request — IP allowlist + testnet USDC (HSK Chain Horizon Hackathon, Track 2)**

Hello HSP / HashKey Chain team,

We are team **<TEAM_NAME>**, building **AgentMeter** for the HSK Chain
Horizon Hackathon · Seoul, **Track 2: Agent Payments & A2A Settlement**
(DoraHacks). AgentMeter is a metered agent-to-agent payment layer: buyer
agents pay seller agents per API call via HSP Payment Mandates, EIP-712
signatures and Gateway execution, with per-counterparty spending policy
enforced on-chain.

Our HSP client is implemented against the official QA MCP server
(`https://mcp-qa.hashkeymerchant.com/`, tools `get_chain_config`,
`create_order`, `prepare_payment`, `finalize_payment`, `submit_payment`,
`query_payment`) and is fully exercised against a local simulated gateway
with the identical interface. To run the first live QA payment we need three
things:

1. **IP allowlist**: please add our egress IP **104.29.196.209** to the HSP
   QA allowlist. (A probe from this IP currently returns HTTP 403 at the
   Cloudflare layer, before reaching the MCP server.)
2. **HashKey testnet USDC**: please advise the faucet / distribution channel
   for testnet USDC, or send a small amount (e.g. 10 test USDC) to our
   dedicated test payer wallet: `<TEST_PAYER_ADDRESS>`.
3. **HSP guide**: the documentation site
   (`hsp-hackathon.hashkeymerchant.com/docs`) is currently unreachable from
   our network — could you share the HSP user guide / API document directly?

Merchant name for attribution: **<TEAM_NAME>**
Contact: <CONTACT_NAME>, 022999@gmail.com
Hackathon page: https://dorahacks.io/hackathon/hskchainseoul/detail

Thank you very much — we are ready to run a minimum-amount live payment as
soon as access is granted.

Best regards,
<TEAM_NAME>

---

## 中文对照

**主题：HSP QA 接入申请 — IP 加白 + 测试网 USDC（HSK Chain 黑客松 · 首尔，Track 2）**

HSP / HashKey Chain 团队你们好：

我们是 **<TEAM_NAME>** 队，正在参加 HSK Chain Horizon Hackathon · 首尔站
**Track 2：Agent Payments & A2A Settlement**（DoraHacks），作品
**AgentMeter** 是一个 agent 间按调用计量的支付层：买方 agent 每次调用
卖方 agent 的服务，都经 HSP Payment Mandate、EIP-712 签名与 Gateway
执行完成链上付款，并有链上强制执行的对手方支出策略。

我们的 HSP 客户端已按官方 QA MCP 服务器
（`https://mcp-qa.hashkeymerchant.com/`，六个工具：`get_chain_config`、
`create_order`、`prepare_payment`、`finalize_payment`、`submit_payment`、
`query_payment`）完成开发，并已在接口完全一致的本地模拟网关上全量跑通。
要跑通第一笔 live QA 付款，还需要三件事：

1. **IP 加白**：请将我们的出口 IP **104.29.196.209** 加入 HSP QA
   白名单。（从该 IP 探测目前在 Cloudflare 层返回 HTTP 403，未到达 MCP
   服务器。）
2. **HashKey 测试网 USDC**：请告知测试网 USDC 的水龙头/领取渠道，或向
   我们的测试专用付款钱包 `<TEST_PAYER_ADDRESS>` 发放少量（如 10 枚
   测试 USDC）。
3. **HSP 指南原文**：文档站（`hsp-hackathon.hashkeymerchant.com/docs`）
   从我们网络目前不可达，能否直接提供 HSP 用户指南 / API 文档？

归属用 merchant_name：**<TEAM_NAME>**
联系人：<CONTACT_NAME>，022999@gmail.com
比赛页：https://dorahacks.io/hackathon/hskchainseoul/detail

非常感谢——接入一开通，我们立即跑一笔最小金额的 live 付款验证全链路。

此致
<TEAM_NAME>
