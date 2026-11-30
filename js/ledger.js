// Append-only receipt ledger. Every metered call produces exactly one entry:
//   status "payment-safe"  -> settled, carries the on-chain txHash
//   status "payment-failed"-> gateway reported failure
//   status "policy-rejected"-> buyer-side policy engine refused the call
//                              before any mandate was created (no flowId)
// The dashboard (js/server.js) reads this file; exportCsv supports audits.

const fs = require('fs');
const path = require('path');

class Ledger {
  constructor(file) {
    this.file = file;
    this.entries = [];
    if (file && fs.existsSync(file)) {
      for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        if (line.trim()) this.entries.push(JSON.parse(line));
      }
    }
  }

  append(entry) {
    const full = { seq: this.entries.length + 1, ts: new Date().toISOString(), ...entry };
    this.entries.push(full);
    if (this.file) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.appendFileSync(this.file, JSON.stringify(full) + '\n');
    }
    return full;
  }

  summary() {
    const byService = {};
    let settledCount = 0;
    let settledRaw = 0n;
    for (const e of this.entries) {
      byService[e.service] = byService[e.service] || { settled: 0, rejected: 0, failed: 0, settledRaw: 0n };
      if (e.status === 'payment-safe') {
        settledCount++;
        settledRaw += BigInt(e.amountRaw);
        byService[e.service].settled++;
        byService[e.service].settledRaw += BigInt(e.amountRaw);
      } else if (e.status === 'policy-rejected') byService[e.service].rejected++;
      else byService[e.service].failed++;
    }
    for (const k of Object.keys(byService)) byService[k].settledRaw = byService[k].settledRaw.toString();
    return {
      totalEntries: this.entries.length,
      settledCount,
      settledRaw: settledRaw.toString(),
      settledUsd: (Number(settledRaw) / 1e6).toFixed(2),
      byService,
    };
  }

  exportCsv() {
    const cols = ['seq', 'ts', 'service', 'payee', 'amountUsd', 'amountRaw', 'status', 'mode', 'flowId', 'paymentRequestId', 'txHash', 'reason'];
    const esc = (v) => (v === null || v === undefined ? '' : `"${String(v).replace(/"/g, '""')}"`);
    return [cols.join(','), ...this.entries.map((e) => cols.map((c) => esc(e[c])).join(','))].join('\n');
  }
}

module.exports = { Ledger };
