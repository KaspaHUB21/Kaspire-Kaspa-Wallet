import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
// Run in a new network namespace with only loopback, against assets extracted
// from the actual APK. This harness never exposes a wallet or signer.
const [bundle, launchPath, countersPath, revealPath, testProfile] = process.argv.slice(2);
const single = testProfile === 'altbaddies';
const fixtureName = single ? 'Altbaddies' : 'MGB-01';
const laneCount = single ? 1 : 64;
const full = JSON.parse(await readFile(launchPath, 'utf8'));
const pick = (row, keys) => Object.fromEntries(keys.filter(k => row[k] !== undefined).map(k => [k, row[k]]));
function appTx(row) {
  return {
    ...pick(row, ['transaction_id','version','lock_time','subnetwork_id','gas','payload','accepting_block_daa_score']),
    inputs: row.inputs.map(input => pick(input,['transaction_id','index','previous_outpoint_hash','previous_outpoint_index','sequence'])),
    outputs: row.outputs.map(out => pick(out,['transaction_id','index','amount','script_public_key','script_public_key_version','covenant_id','covenant_authorizing_input'])),
  };
}
const slim = {...full, initTx: appTx(full.initTx), bindTx: appTx(full.bindTx)};
const cases = [['Inspector / full REST',full],['Mint / Android body projection',slim]];
if (countersPath) {
  const live = JSON.parse(await readFile(countersPath, 'utf8'));
  assert.equal(live.length, laneCount);
  const actorKey = '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
  const payer = {txid: '71'.repeat(32), index: 0, script: '20'+actorKey+'ac',
    scriptVersion: 0, amount: '10000000000', covenantId: null, isCoinbase: false,
    blockDaaScore: live[0].blockDaaScore};
  cases.push(['Mint review / TN10 counters', {operation:'market-action-review',
    launch:slim, action:'mint', actorKey, live, payer, ratePerKg:'100000'}]);
  if (single) {
    const request = cases.at(-1)[1];
    const mutate = change => ({...request, live:[{...live[0], ...change}]});
    cases.push(['Wrong single-counter covenant', mutate({covenantId:'42'.repeat(32)})],
      ['Wrong single-counter script', mutate({script:'aa20'+'42'.repeat(32)+'87'})],
      ['Off-grid single-counter amount', mutate({amount:'209999999'})],
      ['Exhausted single counter', mutate({amount:'110000000'})],
      ['Last single-counter slot / synthetic', mutate({amount:'111000000'})]);
  }
}
if (revealPath && !single) {
  const mint = JSON.parse(await readFile(revealPath, 'utf8'));
  const accepted = row => ({...appTx(row),is_accepted:row.is_accepted});
  const rows = [accepted(full.bindTx),accepted(mint)];
  cases.push(['Per-Mint-Reveal / exact public bodies',{operation:'reveal-bodies',rows}]);
  cases.push(['Per-Mint-Reveal / altered mint body',{operation:'reveal-bodies',
    rows:[rows[0],{...rows[1],payload:rows[1].payload+'00'}]}]);
}
const csp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'";
const files = new Map(await Promise.all(
  ['index.html','host.mjs','programs.mjs','kaspa.mjs','kaspa_bg.wasm','market-port.mjs','reference.mjs','build.mjs','marketplace.mjs']
    .map(async name => ['/genesis/' + name,
      [name.endsWith('.html') ? 'text/html' : name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', await readFile(resolve(bundle, name))]])));

const server = createServer((req, res) => {
  const item = req.method === 'GET' ? files.get(req.url) : null;
  if (!item) { res.writeHead(403); res.end(); return; }
  res.writeHead(200, {'Content-Type': item[0], 'Content-Security-Policy': csp,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
  res.end(item[1]);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const root = await mkdtemp('/tmp/kaspire-gz-browser-');
const browser = spawn('/usr/lib/chromium/chromium', [
  '--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',
  '--disable-background-networking','--no-first-run','--no-default-browser-check',
  '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+root,'about:blank',
], {stdio: ['ignore','ignore','pipe']});
const sleep = n => new Promise(r => setTimeout(r,n));
let ws;
try {
  let port;
  for (let i=0; i<80 && !port; ++i) {
    try {port = parseInt(await readFile(root+'/DevToolsActivePort','utf8'), 10);} catch { await sleep(100); }
  }
  assert(port);
  const [page] = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok,fail) => {ws.onopen=ok;ws.onerror=fail;});
  let id = 0;
  const pending = new Map();
  ws.onmessage = ({data}) => {
    const r=JSON.parse(data);
    if (r.id) {
      const callbacks = pending.get(r.id);
      if (!callbacks) return;
      pending.delete(r.id);
      if (r.error) callbacks[1](Error(JSON.stringify(r.error))); else callbacks[0](r.result);
    } else if (['Log.entryAdded','Runtime.exceptionThrown'].includes(r.method)) {
      console.error(JSON.stringify(r.params).slice(0,1000));
    }
  };
  const send = (method,params={}) => new Promise((ok,fail) => {
    pending.set(++id,[ok,fail]);
    ws.send(JSON.stringify({id,method,params}));
  });
  const evalJs = async expression => {
    const response = await send('Runtime.evaluate',{expression,returnByValue:true});
    if (response.exceptionDetails) throw Error(response.exceptionDetails.text);
    return response.result.value;
  };
  await send('Runtime.enable');
  await send('Log.enable');
  for (const [label,payload] of cases) {
    await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/genesis/index.html'});
    let loaded = false;
    for (let i=0;i<80 && !loaded;i++) {
      await sleep(100);
      try {loaded = await evalJs("document.readyState === 'complete' && typeof globalThis.kzCompilerVerify === 'function'");} catch {}
    }
    assert(loaded, 'Bridge failed to load');
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64');
    assert.equal(await evalJs('globalThis.kzCompilerVerify('+JSON.stringify(encoded)+')'),true);
    let response = null;
    for (let i=0;i<160 && response===null;i++) {
      response = await evalJs('globalThis.kzCompilerReply()'); if (response===null) await sleep(100);
    }
    assert(response);
    const reply = JSON.parse(response);
    if(payload.operation==='reveal-bodies'){
      const altered=label.endsWith('altered mint body');
      assert.equal(reply.ok,!altered,label);
      if(!altered) assert.deepEqual(reply.ids,payload.rows.map(row=>row.transaction_id));
      console.log('Chromium packaged MGB-01 reveal: '+(altered?'altered mint refused.':'exact public body IDs verified.'));
      continue;
    }
    if (single && /^(Wrong|Off-grid|Exhausted)/.test(label)) {
      assert.equal(reply.ok, false, label);
      console.log('Chromium packaged Altbaddies: ' + label + ' refused.');
      continue;
    }
    assert.equal(reply.ok, true, label);
    if (payload.operation === 'market-action-review') {
      assert.equal(reply.review.action, 'mint');
      assert(Number.isSafeInteger(reply.review.slot) && reply.review.slot >= 0 && reply.review.slot < (single ? 100 : 7000));
      assert.equal(reply.review.tx.inputs.length, 2);
      if (label.startsWith('Last single-counter')) {
        assert.equal(reply.review.slot, 99);
        assert.equal(reply.review.tx.outputs[0].value, '110000000');
        assert.equal(reply.review.tx.outputs[0].scriptPublicKey, '0000' + payload.live[0].script);
        console.log('Chromium packaged Altbaddies: synthetic last mint keeps the counter at its verified floor.');
        continue;
      }
      console.log('Chromium packaged ' + fixtureName + ' mint review: ' + laneCount + ' live counters; slot ' + reply.review.slot);
      console.log((single ? 'ALT_BROWSER_REVIEW ' : 'MGB_BROWSER_REVIEW ') + JSON.stringify(reply.review));
    } else {
      assert.equal(reply.recordIndex, single ? 3 : 8);
      assert.equal(reply.collectionId, full.collectionId);
      assert.equal(reply.bindId, full.bindId);
      assert.equal(reply.mintLanes.length, laneCount);
      assert.deepEqual(reply.mintTerms, {
        creatorSompi: single ? '2100000000' : '131000000',
        protocolSompi: '250000000', nftFundingSompi: '110000000',
      });
      if (single || revealPath) assert.equal(reply.revealVersion, single ? 'genesis0-reveal' : 'genesis0-lanes-reveal');
      console.log('Chromium ' + label + ': ' + fixtureName + ' record + ' + laneCount + ' counters verified.');
    }
  }
} finally {
  ws?.close();
  browser.kill();
  server.closeAllConnections();
  server.close();
}
