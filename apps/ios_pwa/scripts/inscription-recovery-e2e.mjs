import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import http from 'node:http';
import {chromium,webkit} from '/work/node_modules/playwright/index.mjs';
const root='/dist',meta=JSON.parse(fs.readFileSync(root+'/build.json'));assert.equal(meta.version,'0.2.48');
const baseline='/baseline-dist',oldMeta=JSON.parse(fs.readFileSync(baseline+'/build.json')),oldWorker=Object.keys(oldMeta.assets).find(p=>/wallet\.worker-.*\.js$/.test(p));assert.equal(oldMeta.version,'0.2.47');
const workerFile=Object.keys(meta.assets).find(p=>/wallet\.worker-.*\.js$/.test(p)),password='Public fixture password only 2026!',phrase=Array(11).fill('abandon').concat('about').join(' ');
const recipient='kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost'),p=url.pathname;
 if(p==='/fixture'){res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><title>Offline storage fault fixture</title>');return;}
 if(p==='/fault-worker.js'){
  // Fault only the Nth encrypted IndexedDB write, without changing app logic,
  // requests, native signing, transaction bytes or the actual released bundle.
  res.writeHead(200,{'content-type':'text/javascript'});res.end(`let left=0;const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(value,key){if(key==='encrypted'&&left>0&&--left===0)throw new DOMException('Offline injected disk failure','QuotaExceededError');return put.apply(this,arguments);};self.addEventListener('message',e=>{if(e.data?.faultArm){left=e.data.faultArm;self.postMessage({faultArmed:left});}});await import(${JSON.stringify(url.searchParams.has('legacy')?oldWorker:workerFile)});self.postMessage({fixtureReady:true});`);return;
 }
 let name=path.resolve(root,p.slice(1));if(!fs.existsSync(name)&&oldMeta.assets[p])name=path.resolve(baseline,p.slice(1));if((!name.startsWith(root+'/')&&!name.startsWith(baseline+'/'))||!fs.existsSync(name)){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'content-type':name.endsWith('.wasm')?'application/wasm':name.endsWith('.js')?'text/javascript':'application/json'});res.end(fs.readFileSync(name));
});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://localhost:'+server.address().port,restoredOrigin='http://127.0.0.1:'+server.address().port;
const engine=process.env.PWA_TEST_ENGINE==='webkit'?webkit:chromium,browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM,args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
try{for(const scenario of [1,2,3,4,'legacy-commit','legacy-reveal','lost-acks','unknown','kns','krc721']){
 const legacy=typeof scenario==='string'&&scenario.startsWith('legacy'),fault=legacy?(scenario==='legacy-commit'?2:4):typeof scenario==='number'?scenario:0;
 const args=scenario==='kns'?{kind:'kns',assetId:'a'.repeat(64)+'i0',recipient}:scenario==='krc721'?{kind:'krc721',ticker:'NFTFIX',tokenId:'7',recipient}:{kind:'krc20',ticker:'KASBTC',recipient,amount:'1'};
 const ctx=await browser.newContext({serviceWorkers:'block'}),ledger=new Map(),posted=[];let page=await ctx.newPage(),address='',publicKey='',posts=0,plan,durable,healthy=scenario!=='unknown';
 const json=(route,value,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(value)});
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=decodeURIComponent(u.pathname);if(u.origin===origin||u.origin===restoredOrigin)return route.continue();
  if(req.method()==='POST'){
   assert(p.endsWith('/transactions'));posts++;
   const signed=await rpc('wallet.savedSignedOperations'),row=Object.values(signed).find(r=>r.result.submitJson===req.postData());assert(row,'Only actual durably signed fixture bytes can enter the isolated local ledger');
   assert(!posted.includes(row.result.transactionId),'No accepted step may be resubmitted');posted.push(row.result.transactionId);
   const saved=await rpc('transfer.saved');assert(saved?.operation&&saved?.plan,'Typed workflow must exist before any send');assert(saved.signed?.submitJson===req.postData()||saved.reveal?.submitJson===req.postData(),'Workflow must retain original exact bytes BEFORE submission');
   ledger.set(row.result.transactionId,JSON.parse(req.postData()).transaction??JSON.parse(req.postData()));return json(route,scenario==='lost-acks'||scenario==='unknown'?{error:'Synthetic lost acknowledgement'}:{transactionId:row.result.transactionId},scenario==='lost-acks'||scenario==='unknown'?503:200);
  }
  if(p.includes('/api/wallet/krc20/'))return json(route,{data:{tokens:[{symbol:'KASBTC',raw_balance:'125000000000',decimals:8}],domains:[{asset_id:'a'.repeat(64)+'i0'}],krc721_tokens:[],transactions:[]}});
  if(p.includes('/krc721/mainnet/nfts/'))return json(route,{result:{owner:address,status:{state:'owned'}}});
  if(p.endsWith('/fee-estimate'))return json(route,{priorityBucket:{feerate:100}});
  const tx=/\/transactions\/([a-f0-9]{64})$/.exec(p);if(tx)return json(route,!healthy&&posts?{error:'Temporarily unavailable'}:ledger.has(tx[1])?{transaction_id:tx[1],is_accepted:true}:{},!healthy&&posts?503:ledger.has(tx[1])?200:404);
  if(p.endsWith('/utxos')){
   const owner=p.split('/').at(-2);
   if(owner===address){const [id,tx]=ledger.entries().next().value??[],output=tx?.outputs?.[1];return json(route,[{address,outpoint:{transactionId:id??'a'.repeat(64),index:id?1:0},utxoEntry:{amount:output?String(output.amount??output.value):'200000000000',scriptPublicKey:{version:0,scriptPublicKey:'20'+publicKey+'ac'},blockDaaScore:1,isCoinbase:false}}]);}
   if(owner===plan?.commitAddress){const r=await rpc('transfer.saved'),id=r?.signed?.transactionId,output=ledger.get(id)?.outputs?.[0];return json(route,output?[{address:owner,outpoint:{transactionId:id,index:0},utxoEntry:{amount:String(output.amount??output.value),scriptPublicKey:typeof output.scriptPublicKey==='string'?{version:0,scriptPublicKey:output.scriptPublicKey.slice(4)}:output.scriptPublicKey,blockDaaScore:1,isCoinbase:false}}]:[]);}
  }
  return json(route,{error:'No public network in this fixture'},503);
 });
 const attach=(legacy=false)=>page.evaluate(async({password,legacy})=>{
  const w=new Worker('/fault-worker.js'+(legacy?'?legacy=1':''),{type:'module'}),tasks=new Map();let id=0;window.fixtureWorker=w;window.approvals=[];window.faultArmed=0;let ready,fail;const loaded=new Promise((r,j)=>{ready=r;fail=j;});w.onerror=e=>fail(Error(e.message));
  window.rpc=(method,args={})=>new Promise((resolve,reject)=>{const n=++id,t=setTimeout(()=>reject(Error('Bounded fixture timeout '+method)),20000);tasks.set(n,{resolve,reject,t});w.postMessage({version:1,id:n,method,args});});
  w.onmessage=({data})=>{if(data.fixtureReady){ready();return;}if(data.faultArmed){window.faultArmed=data.faultArmed;return;}if(data.event==='approval'){window.approvals.push(data.value);return;}if(data.event)return;const t=tasks.get(data.id);if(!t)return;tasks.delete(data.id);clearTimeout(t.t);data.error?t.reject(Error(data.error)):t.resolve(data.result);};
  await loaded;await window.rpc('initialize');await window.rpc('wallet.unlock',{password,create:true});
 },{password,legacy});
 const rpc=(method,args={})=>page.evaluate(({method,args})=>window.rpc(method,args),{method,args});
 try{
  await page.goto(origin+'/fixture');await attach(legacy);await rpc('wallet.importWallet',{phrase});
  if(scenario===4){const root=await rpc('context'),child=await rpc('hd.create',{walletId:root.wallet.id,kind:'subwallet',coinType:972,account:1,index:2,password});await rpc('context.set',{network:'mainnet',address:child.address});}
  const c=await rpc('context');address=c.address;publicKey=(await rpc('wallet.publicKey',{address})).publicKey;
  const p=await rpc('transfer.prepare',args);plan=p.plan;
  if(fault){await page.evaluate(fault=>{window.fixtureWorker.postMessage({faultArm:fault});},fault);await page.waitForFunction(()=>window.faultArmed);}
  await page.evaluate(id=>{window.outcome=null;window.rpc('transfer.submit',{id}).then(value=>window.outcome={value},e=>window.outcome={error:e.message});},p.id);
  const answer=async operation=>{await page.waitForFunction(()=>window.approvals.length||window.outcome);const a=await page.evaluate(()=>window.approvals.shift());assert(a,JSON.stringify(await page.evaluate(()=>window.outcome)));assert.equal(a.operation,operation);await rpc('approval.answer',{id:a.id,approved:true,session:true});};
  if(fault!==1)await answer('signTransaction');
  if((legacy&&fault===4)||(!legacy&&(fault===3||fault===4||['lost-acks','kns','krc721'].includes(scenario))))await answer('signReveal');
  await page.waitForFunction(()=>window.outcome);const initial=await page.evaluate(()=>window.outcome);
  if(['lost-acks','kns','krc721'].includes(scenario)){assert.equal(initial.value.status,'confirmed');assert.equal(posts,2);}else assert(initial.error,JSON.stringify(initial));
  const signed=await rpc('wallet.savedSignedOperations');durable=signed;
  if(scenario==='legacy-commit'){const [id,entry]=Object.entries(signed)[0];ledger.set(id,JSON.parse(entry.result.submitJson).transaction);posted.push(id);posts=1;}
  if(!legacy&&fault<=2&&fault){assert.equal(Object.keys(signed).length,0);assert.equal(posts,0);}
  if(!legacy&&fault===4){assert.equal(Object.keys(signed).length,2);assert((await rpc('transfer.saved')).reveal);}
  let backup;if(scenario===4){const grant=await rpc('wallet.authorizeOperation',{operation:'exportEncryptedBackup',binding:c.wallet.address,password});backup=await rpc('wallet.exportEncryptedBackup',{authorizationToken:grant,password});}
  await page.evaluate(()=>window.fixtureWorker.terminate());await page.waitForTimeout(100);
  if(backup){await page.close();page=await ctx.newPage();await page.goto(restoredOrigin+'/fixture');await attach();await rpc('wallet.restoreEncryptedBackup',{backup:JSON.stringify(backup),password});assert.notEqual((await rpc('context')).wallet.id,c.wallet.id);await rpc('context.set',{network:'mainnet',address});assert.deepEqual((await rpc('context')).wallet.addresses,c.wallet.addresses);}
  else await attach();healthy=true;
  assert.equal((await rpc('context')).address,address);assert.deepEqual(await rpc('wallet.savedSignedOperations'),signed);
  let current=await rpc('transfer.saved'),recoveredId;
  if(legacy&&fault===2){assert.equal(current,null);const recovered=await rpc('transfer.prepare',{kind:'krc20',ticker:'KASBTC',recipient,amount:'1'});assert.equal(recovered.recovered,true);recoveredId=recovered.id;current=await rpc('transfer.saved');assert.equal(current.signed.submitJson,Object.values(signed)[0].result.submitJson);}
  if(fault===1||(!legacy&&fault===2)){
   const fresh=await rpc('transfer.prepare',{kind:'krc20',ticker:'KASBTC',recipient,amount:'1'});
   await page.evaluate(id=>{window.outcome=null;window.rpc('transfer.submit',{id}).then(v=>window.outcome={value:v},e=>window.outcome={error:e.message});},fresh.id);await answer('signTransaction');await answer('signReveal');
  }else{
   const countBefore=Object.keys(signed).length;
   await assert.rejects(rpc('wallet.resumeSavedPayment',{transactionId:current.signed.transactionId}),/Send assets/);
   await page.evaluate(id=>{window.outcome=null;window.rpc(id?'transfer.submit':'transfer.resume',id?{id}:{}).then(v=>window.outcome={value:v},e=>window.outcome={error:e.message});},recoveredId);
   if(!current.reveal)await answer('signReveal');
   await page.waitForFunction(()=>window.outcome);const now=await rpc('wallet.savedSignedOperations');assert.equal(Object.keys(now).length,countBefore+(current.reveal?0:1));
  }
  await page.waitForFunction(()=>window.outcome);const outcome=await page.evaluate(()=>window.outcome);assert(!outcome.error,outcome.error);assert.equal(outcome.value.status,'confirmed');assert.equal(posts,2);assert.equal(new Set(posted).size,2);assert.equal((await rpc('transfer.saved')).completed,true);
  const finalJournal=await rpc('wallet.savedSignedOperations');await rpc('wallet.lock');await rpc('wallet.unlock',{password});assert.deepEqual(await rpc('wallet.savedSignedOperations'),finalJournal);
  console.log(`PASS ${engine===webkit?'WebKit':'Chromium'} actual ${meta.version} inscription scenario ${scenario}: typed durable checkpoints, exact signatures/bytes retained after restart, ONE commit + ONE reveal, no false completion or replacement. Offline fixture only.`);
 }finally{await ctx.close();}
}}finally{await browser.close();server.close();server.closeAllConnections();}
