// AgentMeter reconciliation dashboard server.
// Serves ui/index.html plus JSON APIs over the receipt ledger produced by
// js/run-sim.js (evidence/ledger.jsonl). Read-only.
//
//   npm run serve            -> http://127.0.0.1:8420
//   LEDGER_FILE=/path/file   -> override ledger location

const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('./config');
const { Ledger } = require('./ledger');

const ROOT = path.join(__dirname, '..');
const ledgerFile =
  process.env.LEDGER_FILE || path.join(ROOT, 'evidence', 'ledger.jsonl');
const deploymentFile = path.join(ROOT, 'evidence', 'deployment.json');

function readLedger() {
  return new Ledger(fs.existsSync(ledgerFile) ? ledgerFile : null);
}

function main() {
  const cfg = loadConfig();
  const port = cfg.dashboardPort;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/ledger') {
      const ledger = readLedger();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ entries: ledger.entries, summary: ledger.summary() }));
    } else if (url.pathname === '/api/deployment') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        fs.existsSync(deploymentFile)
          ? fs.readFileSync(deploymentFile, 'utf8')
          : JSON.stringify({ mode: cfg.mode, note: 'no sim deployment recorded yet' })
      );
    } else if (url.pathname === '/api/export.csv') {
      const ledger = readLedger();
      res.writeHead(200, {
        'content-type': 'text/csv',
        'content-disposition': 'attachment; filename="agentmeter-ledger.csv"',
      });
      res.end(ledger.exportCsv());
    } else if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(ROOT, 'ui', 'index.html'), 'utf8'));
    } else {
      res.writeHead(404).end('not found');
    }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`AgentMeter dashboard: http://127.0.0.1:${port} (ledger: ${ledgerFile})`);
  });
}

if (require.main === module) main();
module.exports = { main };
