import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';

// Run in the isolated loopback namespace, never against a wallet/browser profile.
const [bundle, sample] = process.argv.slice(2);
const policy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'",
  "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'",
].join('; ');
const bindTx = JSON.parse(await readFile(resolve(sample, 'bind.json'), 'utf8'));
const initTx = JSON.parse(await readFile(resolve(sample, 'init.json'), 'utf8'));
const collectionId = '8ab6bffffbf621ba07b85c6183c120717cf424f76cdff4bb376503476001c47b';
const input = Buffer.from(JSON.stringify({
  bindTx, initTx, bindId: bindTx.transaction_id, initId: initTx.transaction_id, collectionId,
})).toString('base64');
const driver = `
  globalThis.kzCompilerVerify(${JSON.stringify(input)});
  const timer = setInterval(() => {
    const raw = globalThis.kzCompilerReply();
    if (raw === null) return;
    clearInterval(timer);
    const result = JSON.parse(raw);
    document.body.textContent = result.ok && result.recordIndex === 3 &&
      result.collectionId === ${JSON.stringify(collectionId)} ? 'GENESIS-BROWSER-PASS' : 'GENESIS-BROWSER-FAIL';
  }, 50);
`;
const page = '<!doctype html><meta charset="utf-8"><body>' +
  '<script type="module" src="./host.mjs"></script><script type="module" src="./driver.mjs"></script></body>';
const files = new Map([
  ['/', ['text/html', page]], ['/driver.mjs', ['text/javascript', driver]],
  ['/host.mjs', ['text/javascript', await readFile('/program-tools/genesis_zero_program_host.mjs')]],
  ...await Promise.all(['programs.mjs', 'kaspa.mjs', 'kaspa_bg.wasm'].map(async name =>
    ['/' + name, [name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
      await readFile(resolve(bundle, name))]])),
]);
const server = createServer((req, res) => {
  const data = req.method === 'GET' ? files.get(req.url) : null;
  if (!data) { res.writeHead(403); res.end(); return; }
  res.writeHead(200, {
    'Content-Type': data[0], 'Content-Security-Policy': policy,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  });
  res.end(data[1]);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
try {
  const browser = spawn('/usr/lib/chromium/chromium', [
    '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--disable-crash-reporter', '--disable-breakpad', '--no-zygote', '--single-process',
    '--disable-background-networking', '--user-data-dir=/workspace/browser-profile',
    '--no-first-run', '--no-default-browser-check', '--dump-dom', '--virtual-time-budget=12000',
    `http://127.0.0.1:${server.address().port}/`,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let html = '';
  let errors = '';
  browser.stdout.on('data', chunk => { if (html.length < 65536) html += chunk; });
  browser.stderr.on('data', chunk => { if (errors.length < 8192) errors += chunk; });
  const [code, signal] = await new Promise((ok, fail) => {
    browser.once('error', fail);
    browser.once('close', (status, sig) => ok([status, sig]));
  });
  assert.equal(code, 0, `Browser exit ${code}/${signal}: ${errors}`);
  assert.match(html, /GENESIS-BROWSER-PASS/, errors);
  console.log('Offline Chromium: packaged-style JavaScript host verified the captured public BIND under the restrictive CSP.');
} finally {
  server.closeAllConnections();
  await new Promise(r => server.close(r));
}
