// Exercises the ACTUAL built worker and Service Worker. No production test
// bridge. Test wallets, TLS keys and every network endpoint are disposable and
// local to the offline OS sandbox. All public-provider traffic is rejected.
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import http from 'node:http';import https from 'node:https';import {execFileSync} from 'node:child_process';
import {chromium,webkit} from 'playwright';
import {checkKaspaComWorker} from './kaspacom-worker-e2e.mjs';
import {checkKnsListingWorker} from './kns-listing-worker-e2e.mjs';
import {checkAgoraListingWorker} from './agora-listing-worker-e2e.mjs';
import {checkKcc20Worker} from './kcc20-worker-e2e.mjs';
import {checkEvmWorker} from './evm-worker-e2e.mjs';
import {checkEvmBounds} from './evm-bounds-worker-e2e.mjs';
import {checkExportWorker} from './export-worker-e2e.mjs';
import {checkSecretTextWorker} from './secret-text-worker-e2e.mjs';
import {checkDexRecoveryWorker} from './dex-recovery-worker-e2e.mjs';
import {checkPublicBraidRecovery} from './braid-public-recovery-e2e.mjs';
import {checkTrestlyWorker} from './trestly-worker-e2e.mjs';
import {checkP2shWorker} from './p2sh-worker-e2e.mjs';
import {checkSessionWorker} from './session-worker-e2e.mjs';
import {checkSavedDexFixesWorker} from './dex-saved-fixes-worker-e2e.mjs';
import {checkAuditFixes} from './audit-fixes-worker-e2e.mjs';
import {checkExistingVaultUpgrade} from './upgrade-worker-e2e.mjs';
import {checkFollowupFixes} from './followup-worker-e2e.mjs';
import {checkFourFixes} from './four-fixes-worker-e2e.mjs';
import {checkJournalParity} from './journal-parity-worker-e2e.mjs';
import {checkRecipientWorker} from './recipient-worker-e2e.mjs';
import {checkDotkListingWorker} from './dotk-listing-worker-e2e.mjs';
const root=path.resolve(process.env.KASPIRE_TEST_DIST??'dist'),meta=JSON.parse(fs.readFileSync(path.join(root,'build.json')));
const baseline=process.env.KASPIRE_LEGACY_DIST,baselineMeta=baseline?JSON.parse(fs.readFileSync(path.join(baseline,'build.json'))):null;
const baselineWorker=baselineMeta&&Object.keys(baselineMeta.assets).find(file=>/\/wallet\.worker-[^/]+\.js$/.test(file));
const workerFile=Object.keys(meta.assets).find(file=>/\/wallet\.worker-[^/]+\.js$/.test(file));assert(workerFile);
const csp=fs.readFileSync(process.env.KASPIRE_CSP_FILE,'utf8').match(/add_header Content-Security-Policy "([^"]+)" always;/)[1];
const swCsp="default-src 'none'; script-src 'self'; connect-src 'self' https:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";
const password='Public fixture password only 2026!',backupPassword='Public backup fixture password!',phrase=Array(11).fill('abandon').concat('about').join(' ');
const other='kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
let funding='',posts=0,nodeGets=0,nodeCookies=0,external=0;
function owner(address){const alphabet='qpzry9x8gf2tvdw0s3jn54khce6mua7l',values=[...address.split(':')[1]].slice(0,-8).map(c=>alphabet.indexOf(c));let bits=0,value=0;const bytes=[];for(const n of values){value=(value<<5)|n;bits+=5;while(bits>=8){bits-=8;bytes.push((value>>bits)&255);value&=(1<<bits)-1;}}return Buffer.from(bytes.slice(1)).toString('hex');}
function synthetic(url){
 if(url.pathname.endsWith('/utxos'))return [{address:funding,outpoint:{transactionId:'a'.repeat(64),index:0},utxoEntry:{amount:200000000000,scriptPublicKey:{version:0,scriptPublicKey:'20'+owner(funding)+'ac'},blockDaaScore:1,isCoinbase:false}}];
 if(url.pathname.endsWith('/balance'))return {balance:200000000000};
 if(url.pathname.endsWith('/price'))return {price:0.025};
 if(url.pathname.endsWith('/fee-estimate'))return {priorityBucket:{feerate:100}};
 if(url.pathname.endsWith('/blockdag'))return {virtualDaaScore:1000};
 return null;
}
const tlsDir=fs.mkdtempSync(path.join(os.tmpdir(),'kaspire-node-fixture-'));
execFileSync('/usr/bin/openssl',['req','-config','/dev/null','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(tlsDir,'key.pem'),'-out',path.join(tlsDir,'cert.pem'),'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{stdio:['ignore','ignore','pipe'],timeout:10000});
const node=https.createServer({key:fs.readFileSync(path.join(tlsDir,'key.pem')),cert:fs.readFileSync(path.join(tlsDir,'cert.pem'))},(req,res)=>{
 res.setHeader('access-control-allow-origin','*');res.setHeader('access-control-allow-methods','GET, POST, OPTIONS');res.setHeader('access-control-allow-headers','content-type');res.setHeader('content-type','application/json');
 if(req.headers.cookie||req.headers.authorization)nodeCookies++;
 if(req.method==='OPTIONS'){res.end('{}');return;}
 if(req.method==='POST'){posts++;res.writeHead(503);res.end('{"error":"Fixture rejects all payments"}');return;}
 nodeGets++;if(req.url.startsWith('/offline/')){res.writeHead(503);res.end('{"error":"Offline custom node fixture"}');return;}const value=synthetic(new URL(req.url,'https://localhost'));res.writeHead(value?200:404);res.end(JSON.stringify(value??{error:'No transaction accepted in fixture'}));
});
await new Promise(resolve=>node.listen(0,'127.0.0.1',resolve));
const endpoint='https://127.0.0.1:'+node.address().port+'/api';
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/'){res.writeHead(200,{'content-type':'text/html','content-security-policy':csp});res.end('<!doctype html><title>Local worker fixture</title>');return;}
 const relative=url.pathname==='/'?'index.html':url.pathname.slice('/'.length);
 let file=path.resolve(root,relative);
 if(baseline&&file.startsWith(root+'/')&&!fs.existsSync(file)&&baselineMeta.assets[url.pathname])file=path.resolve(baseline,relative);
 if(req.method!=='GET'||!url.pathname.startsWith('/')||(!file.startsWith(root+'/')&&!(baseline&&file.startsWith(baseline+'/')))||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'content-type':file.endsWith('.wasm')?'application/wasm':file.endsWith('.js')?'text/javascript':file.endsWith('.json')?'application/json':'text/html','content-security-policy':relative==='sw.js'?swCsp:csp,'service-worker-allowed':'/','cache-control':'no-store'});res.end(fs.readFileSync(file));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://localhost:'+server.address().port;
const sockets=new Set();for(const source of [server,node])source.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
const engine=process.env.PWA_TEST_ENGINE==='webkit'?webkit:chromium;let browser;
async function profile(withSW=engine!==webkit,legacy=false,initialPassword=password){
 if(legacy&&!baselineWorker)throw Error('Configure KASPIRE_LEGACY_DIST for the same-vault upgrade regression.');
 const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},serviceWorkers:withSW?'allow':'block'});
 await context.route('**/*',route=>{const req=route.request(),url=new URL(req.url());if(url.origin===origin||url.origin===new URL(endpoint).origin)return route.continue();external++;
  const value=req.method()==='GET'&&funding?synthetic(url):null;
  if(req.method()==='POST'&&url.pathname.endsWith('/transactions'))posts++;
  return route.fulfill({status:value?200:req.method()==='GET'&&url.pathname.includes('/transactions/')?404:503,contentType:'application/json',body:JSON.stringify(value??{error:'Local fixture only'})});
 });
 const page=await context.newPage();page.setDefaultTimeout(25000);await page.goto(origin+'/');
 if(withSW)await page.evaluate(async()=>{await Promise.race([(async()=>{await navigator.serviceWorker.register('/sw.js',{scope:'/'});await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));})(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Local worker control timed out.')),15000))]);});
 await page.evaluate(async({file,password})=>{
  window.fixtureAttach=async(file,create=true)=>{
  const worker=new Worker(file,{type:'module'}),tasks=new Map();let id=0;window.fixtureWorker=worker;
  window.rpc=(method,args={})=>new Promise((resolve,reject)=>{const current=++id,timer=setTimeout(()=>{tasks.delete(current);reject(Error('Local worker fixture timed out: '+method));},120000);tasks.set(current,{resolve,reject,timer});worker.postMessage({version:1,id:current,method,args});});
  window.approvals=[];worker.onmessage=({data})=>{if(data.event==='approval'){window.approvals.push(data.value);return;}if(data.event)return;const task=tasks.get(data.id);if(!task)return;clearTimeout(task.timer);tasks.delete(data.id);data.error?task.reject(Error(data.error)):task.resolve(data.result);};
  await window.rpc('initialize');await window.rpc('wallet.unlock',{password,create});
  };
  await window.fixtureAttach(file);
 },{file:legacy?baselineWorker:workerFile,password:initialPassword});
 const rpc=(method,args={})=>page.evaluate(({method,args})=>window.rpc(method,args),{method,args});
 return {context,page,rpc,upgrade:async()=>{await rpc('wallet.lock');await page.evaluate(async file=>{window.fixtureWorker.terminate();await new Promise(r=>setTimeout(r,100));await window.fixtureAttach(file,false);},workerFile);},close:async()=>{if(!page.isClosed())await page.evaluate(()=>window.fixtureWorker?.terminate());await context.close();}};
}
try{
 if(process.env.KASPIRE_SWAP_FIXES_ONLY==='1'){
  browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM??'/usr/lib/chromium/chromium',args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
  await checkTrestlyWorker({profile,phrase,password});await checkSavedDexFixesWorker({profile,phrase});await checkSessionWorker({profile,phrase,password});
  console.log('Built swap-fix worker checks passed: '+(engine===webkit?'WebKit':'Chromium')+'. No live payments.');
 }else if(process.env.KASPIRE_MARKET_ONLY==='1'){
  browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM??'/usr/lib/chromium/chromium',args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
  const seedFixture=await profile(false);await seedFixture.rpc('wallet.importWallet',{phrase});funding=(await seedFixture.rpc('context')).address;await seedFixture.close();
  await checkRecipientWorker({profile});await checkKcc20Worker({profile,phrase,password});await checkKaspaComWorker({profile,phrase,password});await checkKnsListingWorker({profile,phrase,password});await checkKnsListingWorker({profile,phrase,password,kind:'krc721'});await checkAgoraListingWorker({profile,phrase,password});await checkDotkListingWorker({profile,phrase,password});
  console.log('Actual built marketplace/KCC20 workers passed: '+(engine===webkit?'WebKit':'Chromium')+'. No live payments.');
 }else if(process.env.KASPIRE_SESSION_ONLY==='1'){
  browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM??'/usr/lib/chromium/chromium',args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
  await checkSessionWorker({profile,phrase,password});
  console.log('Built session-only checks passed: '+(engine===webkit?'WebKit':'Chromium'));
 }else if(process.env.KASPIRE_P2SH_ONLY==='1'){
  browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM??'/usr/lib/chromium/chromium',args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
  await checkP2shWorker({profile,phrase,password});
  console.log('Built P2SH worker tests passed: '+(engine===webkit?'WebKit':'Chromium')+'. No live payments.');
 }else if(process.env.KASPIRE_FOLLOWUP_ONLY==='1'){
  browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM??'/usr/lib/chromium/chromium',args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
  await checkFollowupFixes({profile,password});
  await checkFourFixes({profile,password});
  await checkJournalParity({profile,password});
  await checkEvmBounds({profile});
  await checkExportWorker({profile,password,phrase});
  await checkSecretTextWorker({profile,password,phrase});
 }else if(process.env.KASPIRE_EVM_ONLY==='1'){
  browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM??'/usr/lib/chromium/chromium',args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
  await checkEvmWorker({profile,password});
  console.log('Built EVM worker tests passed: '+(engine===webkit?'WebKit':'Chromium')+'. No live payments.');
 }else{
 browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM??'/usr/lib/chromium/chromium',args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking','--ignore-certificate-errors']});
 console.log('Packaged worker engine started: '+(engine===webkit?'WebKit':'Chromium'));
 const first=await profile(),{page,rpc}=first;
 await rpc('wallet.importWallet',{phrase});const account=await rpc('context');funding=account.address;
 console.log('Initial isolated wallet ready.');
 const seal='c'.repeat(64);
 await first.context.route('https://api.kaspa.com/api/floor-price',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([{ticker:'KASBTC',floor_price:.906}])}));
 await first.context.route('https://kaspatoken.kaslab.space/api/token/krc20-kasbtc',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data:{id:'krc20-kasbtc',price_kas:.9,price_usd:.02}})}));
 const krcMarket=await rpc('api.tokenMarket',{category:'krc20',tokenId:'',symbol:'KASBTC'});assert.equal(krcMarket.priceKas,.906);assert.equal(krcMarket.priceUsd,.906*.025);
 await first.context.route('https://kaspire.kaslab.space/dex-test-v1/kasseal-mainnet/tokens?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({tokens:[{meta:{covenantId:seal,decimals:0},verification:'verified',marketCapSompi:'2400000000000',supply:{total:'1200000000'}}]})}));
 const sealMarket=await rpc('api.tokenMarket',{category:'kcc20',tokenId:seal,symbol:'SEAL',standard:'kasseal-kcc20'});assert.equal(sealMarket.priceKas,.00002);assert.equal(sealMarket.priceUsd,.00002*.025);
 console.log('Actual packaged market reader: canonical KRC20 identity/floor/fiat and verified Kasseal whole-token spot/fiat passed without signing-cell discovery.');
 // Resolve through the ACTUAL built worker and native dot.k verifier.
 const registry='ee2128c03dfac7f6d74734bb3c879bd999434c47a55945b8a6daae2a1e4a21de',deed=await rpc('wallet.deriveDotkDeed',{request:JSON.stringify({name:'fixture',ownerType:0,owner:owner(funding)})}),proof='b'.repeat(64);
 const dotkRoute='https://api.dotk.name/v1/names/fixture',proofRoute='https://kaspire.kaslab.space/api/local-node/**';let validProof=true;
 await first.context.route(dotkRoute,route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({...deed,name:'fixture',ownerType:0,owner:owner(funding),registryCovenantId:registry})}));
 await first.context.route(proofRoute,route=>{const url=new URL(route.request().url());if(url.pathname.endsWith('/'+proof))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({transaction_id:proof,is_accepted:validProof,outputs:[{index:0,covenant_id:registry,amount:deed.bond,script_public_key:deed.scriptPublicKey,script_public_key_address:deed.deedAddress}]})});if(url.pathname.includes(encodeURIComponent(deed.deedAddress))&&url.pathname.endsWith('/utxos'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([{address:deed.deedAddress,outpoint:{transactionId:proof,index:0},utxoEntry:{amount:deed.bond,isCoinbase:false,scriptPublicKey:{version:0,scriptPublicKey:deed.scriptPublicKey}}}])});return route.fallback();});
 assert.equal(await rpc('api.resolve',{value:' Fixture.K ',contact:true}),funding);validProof=false;await assert.rejects(rpc('api.resolve',{value:'fixture.k',contact:true}),/ownership could not be confirmed/);validProof=true;
 await first.context.route('https://api.knsdomains.org/mainnet/api/v1/assets?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data:{assets:[{asset:'fixture.kas',owner:funding}]}})}));
 assert.equal(await rpc('api.resolve',{value:'Fixture.KAS',contact:true}),funding);await assert.rejects(rpc('api.resolve',{value:funding.slice(0,-1)+(funding.endsWith('q')?'p':'q'),contact:true}),/Invalid Kaspa address/);
 await rpc('context.set',{network:'igra'});assert.equal(await rpc('api.resolve',{value:'fixture.k',contact:true}),funding);assert.equal(await rpc('api.resolve',{value:'fixture.kas',contact:true}),funding);await rpc('context.set',{network:'mainnet'});
 await first.context.unroute(dotkRoute);await first.context.unroute(proofRoute);
 console.log('Built worker contact KNS exact owner, native dot.k deed/live proof, failed proof/checksum and contacts while on L2 passed.');
 const contact=[{id:'local-fixture',name:'Local synthetic wallet',address:funding}];
 await rpc('wallet.store.write',{key:'contacts.v1',value:JSON.stringify(contact)});await rpc('policy.recipients.set',{enabled:true});
 for(const kind of ['kas','krc20','kcc20','krc721','kns'])await assert.rejects(rpc('transfer.prepare',{kind,recipient:other,amount:'1',ticker:'FIXTURE',covenantId:'c'.repeat(64)}),/not in your address book/);
 await assert.rejects(rpc('provider.request',{chain:'kaspa:mainnet',account:funding.split(':')[1],method:'kaspa_sendTransaction',params:{to:other,amountSompi:100000000},origin:'https://fixture.invalid'}),/not in your address book/);
 await assert.rejects(rpc('p2sh',{command:'p2shPrepare',recipient:other,amount:'1'}),/not in your address book/);
 const prepared=await rpc('transfer.prepare',{kind:'kas',recipient:funding,amount:'1'});
 await page.evaluate(id=>{window.submission=window.rpc('transfer.submit',{id}).then(value=>({value}),error=>({error:error.message}));},prepared.id);
 await page.waitForFunction(()=>window.approvals.length>0);const approval=await page.evaluate(()=>window.approvals.shift());
 await rpc('wallet.store.write',{key:'contacts.v1',value:'[]'});await rpc('approval.answer',{id:approval.id,approved:true,password});
 const blocked=await page.evaluate(()=>window.submission);assert.match(blocked.error,/not in your address book/);assert.deepEqual(await rpc('wallet.savedSignedOperations'),{});assert.equal(posts,0);
 await rpc('wallet.store.write',{key:'contacts.v1',value:JSON.stringify(contact)});
 const retry=await rpc('transfer.prepare',{kind:'kas',recipient:funding,amount:'1'});
 await page.evaluate(id=>{window.submission=window.rpc('transfer.submit',{id}).then(value=>({value}),error=>({error:error.message}));},retry.id);
 await page.waitForFunction(()=>window.approvals.length>0);const approved=await page.evaluate(()=>window.approvals.shift());await rpc('approval.answer',{id:approved.id,approved:true,password});await page.evaluate(()=>window.submission);
 const saved=await rpc('transfer.saved'),journal=await rpc('wallet.savedSignedOperations');assert(saved.signed?.transactionId);assert(journal[saved.signed.transactionId]);assert(posts>=1);const before=posts;
 await rpc('wallet.store.write',{key:'contacts.v1',value:'[]'});await assert.rejects(rpc('transfer.resume'),/not in your address book/);await assert.rejects(rpc('wallet.resumeSavedPayment',{transactionId:saved.signed.transactionId}),/not in your address book/);assert.equal(posts,before);assert.deepEqual((await rpc('transfer.saved')).signed,saved.signed);
 assert.equal((await rpc('transfer.check')).status,'pending');
 console.log('Actual packaged wallet worker: direct sends + WalletConnect + P2SH policy, contact removal during approval, no-sign/no-broadcast rejection, exact signed-byte retention and blocked replay passed.');
 const hidden=await rpc('wallet.issueHiddenKas',{branch:0});assert(hidden.address.startsWith('kaspa:p'));const hiddenState=await rpc('wallet.hiddenKasState');
 const derived=await rpc('hd.create',{walletId:account.wallet.id,kind:'account',coinType:111111,account:1,name:'Worker fixture account',password});assert(derived.address.startsWith('kaspa:'));await rpc('hd.create',{walletId:account.wallet.id,kind:'subwallet',coinType:111111,account:1,index:2,name:'Worker fixture child',password});
 const registered=await rpc('wallet.listWallets');await assert.rejects(rpc('hd.remove',{walletId:account.wallet.id,address:derived.address,scope:'account',confirm:'REMOVE',password:'wrong fixture password'}));
 await rpc('context.set',{network:'mainnet',address:derived.address});await rpc('hd.remove',{walletId:account.wallet.id,address:derived.address,scope:'account',confirm:'REMOVE',password});assert.equal((await rpc('context')).address,funding,'Removing the active derived account returns to its parent wallet.');assert.deepEqual(await rpc('wallet.listWallets'),registered,'Local removal must not discard derivation ownership or payment state.');assert.deepEqual(await rpc('wallet.savedSignedOperations'),journal);await rpc('hd.restore',{walletId:account.wallet.id,address:derived.address});
 await assert.rejects(rpc('hd.rename',{walletId:'foreign-wallet',address:derived.address,name:'no'}),/wallet changed/);
 await rpc('wallet.store.write',{key:'walletconnect.sdk.react.v1',value:'DO-NOT-EXPORT-RELAY'});
 // A few covenant trades previously exhausted the global 4 MB plaintext cap.
 // Exercise the ACTUAL encrypted worker, not a codec-only parser fixture.
 const largeJournal='abcdef0123456789'.repeat(50000);
 await rpc('wallet.store.write',{key:'fixture.dex.large1',value:largeJournal});
 await rpc('wallet.store.write',{key:'fixture.dex.large2',value:largeJournal});
 await rpc('wallet.store.write',{key:'fixture.dex.large3',value:largeJournal});
 await rpc('wallet.store.write',{key:'fixture.dex.large4',value:largeJournal});
 for(let i=5;i<=8;i++)await rpc('wallet.store.write',{key:'fixture.dex.large'+i,value:largeJournal});
 await rpc('wallet.lock');await rpc('wallet.unlock',{password});
 assert.equal(await rpc('wallet.store.read',{key:'fixture.dex.large1'}),largeJournal);
 const packedVault=await page.evaluate(()=>new Promise((resolve,reject)=>{const q=indexedDB.open('kaspire-react-v1');q.onsuccess=()=>{const db=q.result,tx=db.transaction('records','readonly'),r=tx.objectStore('records').get('encrypted');tx.oncomplete=()=>{resolve({encoding:r.result.encoding,size:r.result.ciphertext.length});db.close();};tx.onerror=()=>reject(Error('fixture storage read'));};}));
 assert.equal(packedVault.encoding,'journal-gzip-v1');assert(packedVault.size<1000000);
 const token=await rpc('wallet.authorizeOperation',{operation:'exportEncryptedBackup',binding:account.wallet.address,password});
 const backup=await rpc('wallet.exportEncryptedBackup',{authorizationToken:token,password:backupPassword});const backupText=JSON.stringify(backup);
 assert(!backupText.includes(phrase));assert(!backupText.includes(password));assert(!backupText.includes('DO-NOT-EXPORT-RELAY'));
 // Actual Service Worker + HTTPS CORS endpoint. Main page CSP is unchanged.
 console.log('Checking the actual packaged Service Worker against the local HTTPS node fixture…');
 // WebKit's route interception cannot mock public requests from a controlled
 // Service Worker. Its policy tests above therefore use a separate no-SW
 // profile; this profile contacts only the actual loopback HTTPS node.
 if(engine===webkit)await first.close();
 const nodeProfile=engine===webkit?await profile(true):first,nodePage=nodeProfile.page,nodeRpc=nodeProfile.rpc;
 if(engine===webkit)await nodeRpc('wallet.importWallet',{phrase});
 const transportProbe=await nodePage.evaluate(async endpoint=>{const r=await fetch('/node-rpc/'+encodeURIComponent(endpoint)+'/info/blockdag');return {status:r.status,body:await r.text()};},endpoint);assert.equal(transportProbe.status,200,'Local Service Worker probe: '+transportProbe.body);
 await nodeRpc('node.test',{endpoint});await nodeRpc('node.set',{endpoint});const at=nodeGets;assert.equal((await nodeRpc('api.balance')).balanceSompi,200000000000);assert(nodeGets>at);assert.equal(nodeCookies,0);
 const bypass=await nodePage.evaluate(async endpoint=>{try{await fetch(endpoint+'/info/blockdag');return true;}catch{return false;}},endpoint);assert.equal(bypass,false,'Page CSP must not gain arbitrary HTTPS access.');
 await assert.rejects(nodePage.evaluate(async endpoint=>{const url='/node-rpc/'+encodeURIComponent(endpoint)+'/wallet/seed',r=await fetch(url);if(!r.ok)throw Error('blocked');},endpoint),/blocked/);
 await nodeRpc('wallet.lock');await nodeRpc('wallet.unlock',{password});assert.equal((await nodeRpc('node.get')).endpoint,endpoint);assert.equal((await nodeRpc('api.balance')).balanceSompi,200000000000);await nodeRpc('node.set',{endpoint:''});
 await nodeRpc('node.set',{endpoint:endpoint.replace('/api','/offline')});const priorExternal=external;await assert.rejects(nodeRpc('api.history',{source:'KAS history',limit:50}));assert.equal(external,priorExternal,'Custom-node history must not silently disclose the wallet to public fallback nodes.');await nodeRpc('node.set',{endpoint:''});
 console.log('Actual package + Service Worker: configured HTTPS node works from the dedicated wallet worker, cookies/auth omitted, page CSP unchanged, arbitrary paths blocked, encrypted setting survives lock/unlock.');
 console.log('Closing the local HTTPS node fixture profile…');await nodeProfile.close();console.log('Restoring backup into a new isolated vault…');
 if(engine===webkit){await browser.close();browser=await engine.launch({executablePath:process.env.PWA_WEBKIT});}
 const second=await profile();
 await assert.rejects(second.rpc('wallet.restoreEncryptedBackup',{backup:backupText,password:'Wrong fixture password'}));assert.deepEqual(await second.rpc('wallet.listWallets'),[]);
 const damaged=JSON.parse(backupText),bytes=Buffer.from(damaged.ciphertext,'base64');bytes[0]^=1;damaged.ciphertext=bytes.toString('base64');
 await assert.rejects(second.rpc('wallet.restoreEncryptedBackup',{backup:JSON.stringify(damaged),password:backupPassword}));assert.deepEqual(await second.rpc('wallet.listWallets'),[]);
 await second.rpc('wallet.restoreEncryptedBackup',{backup:backupText,password:backupPassword});const restored=await second.rpc('context');assert.equal(restored.address,funding);assert.notEqual(restored.wallet.id,account.wallet.id);assert.deepEqual(await second.rpc('wallet.hiddenKasState'),hiddenState);assert.deepEqual(await second.rpc('wallet.savedSignedOperations'),journal);assert.deepEqual((await second.rpc('transfer.saved')).signed,saved.signed);assert.equal(await second.rpc('wallet.store.read',{key:'walletconnect.sdk.react.v1'}),null);assert.equal((await second.rpc('policy.recipients.get')).enabled,true);
 assert.equal(await second.rpc('wallet.store.read',{key:'fixture.dex.large1'}),largeJournal);
 assert.equal(await second.rpc('wallet.store.read',{key:'fixture.dex.large2'}),largeJournal);
 assert.equal(await second.rpc('wallet.store.read',{key:'fixture.dex.large3'}),largeJournal);
 assert.equal(await second.rpc('wallet.store.read',{key:'fixture.dex.large4'}),largeJournal);
 for(let i=5;i<=8;i++)assert.equal(await second.rpc('wallet.store.read',{key:'fixture.dex.large'+i}),largeJournal);
 console.log('Actual encrypted worker: >6 MB covenant journal, lock/unlock and compressed portable backup restore preserve every byte and all existing signed operations.');
 await assert.rejects(second.rpc('wallet.restoreEncryptedBackup',{backup:backupText,password:backupPassword}),/already exists/);assert.deepEqual((await second.rpc('transfer.saved')).signed,saved.signed);
 const restoredHd=await second.rpc('hd.list',{walletId:restored.wallet.id});assert.equal(restoredHd.names['111111:1:0'],'Worker fixture account');assert.equal(restoredHd.names['111111:1:2'],'Worker fixture child');
 console.log('Actual packaged encrypted backup: wrong password/damage reject atomically; exact signed journals + P2SH state + policy survive restore under a new wallet UUID; old relay data excluded; duplicate restore preserves existing recovery.');
 await second.close();
 if(!page.isClosed())await first.close();
 await checkAuditFixes({profile,phrase,password});
 await checkExistingVaultUpgrade({profile,password,phrase});
 await checkFollowupFixes({profile,password});
 await checkFourFixes({profile,password});
 await checkJournalParity({profile,password});
 await checkEvmBounds({profile});
 await checkExportWorker({profile,password,phrase});
 await checkSecretTextWorker({profile,password,phrase});
 await checkPublicBraidRecovery({profile});
 await checkTrestlyWorker({profile,phrase,password});
 await checkP2shWorker({profile,phrase,password});
 await checkSessionWorker({profile,phrase,password});
 await second.close();await checkDexRecoveryWorker({profile,phrase,password});await checkEvmWorker({profile,password});await checkKcc20Worker({profile,phrase,password});await checkKaspaComWorker({profile,phrase,password});await checkKnsListingWorker({profile,phrase,password});await checkKnsListingWorker({profile,phrase,password,kind:'krc721'});await checkAgoraListingWorker({profile,phrase,password});assert.equal(nodeCookies,0);console.log('No live payment; all endpoints were inside the offline network sandbox. Engine: '+(engine===webkit?'Linux WebKit':'Chromium'));
 }
}catch(error){console.error('Original actual-worker fixture failure:',error);throw error;}
finally{await browser?.close();for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));await new Promise(resolve=>node.close(resolve));}
