// Mock seller agents. Each exposes metered services with fixed per-call
// prices and payment terms (payTo). In a production A2A setting these terms
// would arrive over the wire from the seller; here they are local stand-ins
// with deterministic, demo-friendly responses. Payee addresses are anvil
// dev accounts #2/#3/#4 (public test keys, zero real assets).

const SELLERS = [
  {
    agent: 'OracleFeed Agent',
    payTo: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', // anvil #2
    services: [
      {
        id: 'market-data',
        label: 'HSK/USDC market data snapshot',
        priceUsd: '0.50',
        capUsd: '2.00', // buyer policy cap for this counterparty+service
        respond: (n) => ({ pair: 'HSK/USDC', price: (0.842 + n * 0.001).toFixed(3), depth: '12,400 HSK', ts: Date.now() }),
      },
    ],
  },
  {
    agent: 'Lingua Agent',
    payTo: '0x90F79bf6EB2c4f870365E785982E1f101E93b906', // anvil #3
    services: [
      {
        id: 'translate',
        label: 'EN->KO translation (1 segment)',
        priceUsd: '0.25',
        capUsd: '1.00',
        respond: (n) => ({ segment: n, translation: '안녕하세요, 에이전트 결제 세계에 오신 것을 환영합니다.' }),
      },
    ],
  },
  {
    agent: 'Inference Agent',
    payTo: '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65', // anvil #4
    services: [
      {
        id: 'inference',
        label: 'Risk-scoring inference (1k tokens)',
        priceUsd: '1.00',
        capUsd: '2.00',
        respond: (n) => ({ request: n, riskScore: 0.17, verdict: 'within-limits' }),
      },
    ],
  },
];

function findService(serviceId) {
  for (const seller of SELLERS) {
    for (const svc of seller.services) {
      if (svc.id === serviceId) return { seller, svc };
    }
  }
  throw new Error(`Unknown service: ${serviceId}`);
}

module.exports = { SELLERS, findService };
