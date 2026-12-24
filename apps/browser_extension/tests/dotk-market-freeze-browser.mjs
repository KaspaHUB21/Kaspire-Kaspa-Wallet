// The shipped package, in Chromium with offline fixture keys and endpoints.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const fixture = JSON.parse(await readFile(process.env.KASPIRE_NATIVE_VAULT_FIXTURE, 'utf8'));
const wallet = fixture.cases.find(c => c.request.action === 'create' &&
  c.request.terms.kind === 'timeLock' && !c.request.terms.openingHash);
const owner = wallet.request.sender, other = 'kaspa:fixture-other';
const offer = (i, seller = owner) => ({
  terms: {name: `listing-${i}`, seller, feeAddress: owner, priceSompi: 1000000000},
  listingTxId: String(i).padStart(64, '0'), saleId: 'b'.repeat(64),
});
const listings = Array.from({length: 9}, (_, i) => offer(i + 1));
const temp = await mkdtemp(join(tmpdir(), 'kaspire-dotk-')), extension = join(temp, 'extension');
execFileSync('unzip', ['-q', resolve(process.argv[2]), '-d', extension]);
const port = 9369, server = `http://127.0.0.1:${port}`, display = ':88', startup = [];
const xvfb = spawn('Xvfb', [display, '-screen', '0', '1366x900x24', '-nolisten', 'tcp'], {stdio:['ignore','ignore','pipe']});
xvfb.stderr.on('data', data => startup.push(String(data)));
await delay(250);
const child = spawn('chromium', ['--no-sandbox', '--disable-gpu', '--disable-background-networking', '--no-first-run',
  `--user-data-dir=${join(temp,'profile')}`, `--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
  `--remote-debugging-port=${port}`, 'about:blank'], {stdio:['ignore','ignore','pipe'], env:{...process.env, DISPLAY:display}});
child.stderr.on('data', data => { if (startup.length < 30) startup.push(String(data)); });
const targets = async () => (await fetch(server + '/json/list')).json();
function cdp(ws, method, params = {}) {
  return new Promise((ok, fail) => {
    const socket = new WebSocket(ws), timer = setTimeout(() => { socket.close(); fail(Error(method+' timed out')); }, 20000);
    socket.onopen = () => socket.send(JSON.stringify({id:1, method, params}));
    socket.onerror = () => { clearTimeout(timer); fail(Error(method+' connection failed')); };
    socket.onmessage = ({data}) => {
      const r = JSON.parse(data); if (r.id !== 1) return;
      clearTimeout(timer); socket.close(); r.error ? fail(Error(JSON.stringify(r.error))) : ok(r.result);
    };
  });
}
async function ev(ws, expression) {
  const response = await cdp(ws,'Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
  if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
  return response.result?.value;
}
async function until(read, label) {
  for (let i=0; i<150; i++) { try { const r = await read(); if (r) return r; } catch {} await delay(100); }
  throw Error('Timed out: '+label);
}
const j = JSON.stringify;
try {
  const worker = await until(async () => (await targets()).find(x => x.type === 'service_worker'), 'worker')
    .catch(error => { console.error(startup.join('')); throw error; });
  const w = worker.webSocketDebuggerUrl, base = new URL('.',worker.url).href;
  await ev(w, `(()=>{
    const original=globalThis.fetch, offers=${j(listings)}, owner=${j(owner)};
    globalThis.dotkTest={mode:'wait',writeCalls:0};
    globalThis.fetch=async (input,opts)=>{
      const url=new URL(String(input)), path=decodeURIComponent(url.pathname);
      if(url.protocol==='chrome-extension:') return original(input,opts);
      const method=String(opts?.method ?? input?.method ?? 'GET').toUpperCase();
      if(path.includes('broadcast') || (path==='/market-test-v1/offers' && method==='POST')){
        dotkTest.writeCalls++; throw Error('Unexpected marketplace write');
      }
      if(method!=='GET')return Response.json({}, {status:404});
      if(path.endsWith('/offers')){
        while(dotkTest.mode==='wait') await new Promise(resolve=>setTimeout(resolve,50));
        if(dotkTest.mode==='down') return Response.json({}, {status:404});
        const second=url.searchParams.get('offset')==='50';
        return Response.json(second ? {offers:[...offers.slice(4),${j(offer(99, other))}],nextOffset:null}
          : {offers:offers.slice(0,4),nextOffset:50});
      }
      if(url.hostname==='api.dotk.name')return Response.json({address:owner,names:['sample-name'],
        registryCovenantId:'ee2128c03dfac7f6d74734bb3c879bd999434c47a55945b8a6daae2a1e4a21de'});
      if(path.endsWith('/utxos')||path.includes('full-transactions'))return Response.json([]);
      if(path.endsWith('/balance'))return Response.json({balance:10000000000});
      if(path.endsWith('/info/blockdag'))return Response.json({networkName:'kaspa-mainnet',virtualDaaScore:2000});
      if(path.endsWith('/info/price'))return Response.json({price:0.03});
      return Response.json({}, {status:404});
    };
  })()`);
  const newTab = await fetch(server+'/json/new?'+encodeURIComponent(base+'wallet.html'),{method:'PUT'});
  const ui = (await newTab.json()).webSocketDebuggerUrl;
  await cdp(ui, 'Emulation.setDeviceMetricsOverride', {width:393,height:700,deviceScaleFactor:1,mobile:false});
  const click = selector => ev(ui,`document.querySelector(${j(selector)}).click();true`);
  const rpc = (command,args = {}) => ev(ui,`chrome.runtime.sendMessage(${j({channel:'wallet',command,...args})})`);
  await until(() => ev(ui,'!!document.querySelector("#first-key")'),'wallet setup');
  const result = await rpc('createPrivateKey',{privateKey:wallet.secret.slice(8),password:'Disposable wallet fixture password',name:'DotK fixture'});
  assert.ifError(result.error);
  await ev(ui,`chrome.storage.local.set({dotkMarketRecoveryV1:${j([...listings.slice(0,3),offer(98,other)])}})`);
  async function openMarket() {
    await cdp(ui,'Page.reload');
    await until(() => ev(ui,'!!document.querySelector("#marketplace")'),'wallet home');
    await click('#marketplace');
    await until(() => ev(ui,'!!document.querySelector("#agora-dotk")'),'market chooser');
    await click('#agora-dotk');
    await until(() => ev(ui,'!!document.querySelector("#dotk-trading-paused")'),'freeze banner');
  }
  await openMarket();
  assert.match(await ev(ui,'document.querySelector("#dotk-trading-paused").innerText'),/At Supertypo’s request/);
  await click('[data-market-tab="listings"]');
  const count = () => ev(ui,'document.querySelectorAll(".market-offer").length');
  await until(async () => (await count()) === 3,'three saved listings while directory is pending');
  assert.match(await ev(ui,'document.querySelector("#market-content").innerText'),/Checking for additional listings/);
  await ev(w,`dotkTest.mode='ready';true`);
  await until(async () => (await count()) === 9,'all nine own listings recovered across two pages');
  await until(async () => (await rpc('dotkMarketSaved')).result?.length === 9,'all nine listings persisted');
  assert.equal(await ev(ui,'!!document.querySelector(".publish-offer, .cancel-offer, .buy-offer")'), false);
  assert.equal(await ev(ui,'document.querySelectorAll(".recovery-code").length'),9);
  await click('[data-market-tab="names"]');
  await until(() => ev(ui,'document.querySelector("#market-content").innerText.includes("sample-name.k")'),'name read');
  assert.equal(await ev(ui,'!!document.querySelector(".list-name")'),false);
  for (const [command, args] of [
    ['prepareDotkMarket',{action:'list'}], ['prepareDotkMarket',{action:'buy'}],
    ['prepareDotkMarket',{action:'cancel'}], ['submitDotkMarket',{}],
    ['dotkMarketPublish',{offer:listings[0]}],
  ]) {
    assert.match((await rpc(command,args)).error?.message,/At Supertypo’s request/);
  }
  await ev(w,`dotkTest.mode='down';true`);
  await openMarket();
  await click('[data-market-tab="listings"]');
  await until(async () => (await count()) === 9,'all listings after reopening with directory down');
  await until(() => ev(ui,'document.querySelector("#market-content").innerText.includes("directory is unavailable")'),'outage notice');
  assert.equal(await ev(w,'dotkTest.writeCalls'),0);
  assert.equal(await ev(ui,`chrome.storage.local.get("dotkMarketRecoveryV1").then(x=>x.dotkMarketRecoveryV1.filter(o=>o.terms.seller===${j(other)}).length)`),1);
  console.log('Packaged Chromium: v1 freeze blocks direct writes; 3 local listings become 9 after both pages and survive reopening during a directory outage.');
} finally {
  child.kill('SIGTERM'); xvfb.kill('SIGTERM');
  await delay(750); await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:120});
}
