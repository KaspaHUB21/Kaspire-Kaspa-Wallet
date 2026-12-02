import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import http from 'node:http';
import {chromium,webkit} from '/work/node_modules/playwright/index.mjs';
const root='/dist',meta=JSON.parse(fs.readFileSync(root+'/build.json'));assert.equal(meta.version,'0.2.47');
const workerFile=Object.keys(meta.assets).find(p=>/wallet\.worker-.*\.js$/.test(p));
const password='Public fixture password only 2026!',phrase=Array(11).fill('abandon').concat('about').join(' ');
const recipient='kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
function owner(address){const alphabet='qpzry9x8gf2tvdw0s3jn54khce6mua7l',values=[...address.split(':')[1]].slice(0,-8).map(c=>alphabet.indexOf(c));let bits=0,value=0;const bytes=[];for(const n of values){value=(value<<5)|n;bits+=5;while(bits>=8){bits-=8;bytes.push((value>>bits)&255);value&=(1<<bits)-1;}}return Buffer.from(bytes.slice(1)).toString('hex');}
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost');if(u.pathname==='/fixture'){res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><title>Offline audit fixture</title>');return;}
 const name=path.resolve(root,u.pathname==='/'?'index.html':u.pathname.slice(1));if(!name.startsWith(root+'/')||!fs.existsSync(name)||!fs.statSync(name).isFile()){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'content-type':({'.html':'text/html','.css':'text/css','.ttf':'font/ttf','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.js':'text/javascript','.wasm':'application/wasm','.json':'application/json'})[path.extname(name)]??'application/octet-stream'});res.end(fs.readFileSync(name));
});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://localhost:'+server.address().port;
const engine=process.env.PWA_TEST_ENGINE==='webkit'?webkit:chromium,browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM,args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),funds=new Map();let posts=0,malformed=false,gets=[];
await ctx.route('**/*',route=>{
 const req=route.request(),url=new URL(req.url());if(url.origin===origin)return route.continue();
 if(req.method()!=='GET'){posts++;return route.fulfill({status:503,body:'No transactions allowed'});}
 gets.push(decodeURIComponent(url.pathname));let value;
 const m=decodeURIComponent(url.pathname).match(/\/addresses\/((?:kaspa|kaspatest):[a-z0-9]+)\/(utxos|balance)$/);
 if(m){const f=funds.get(m[1]);if(!f)return route.fulfill({status:503,body:'No fixture balance'});value=m[2]==='balance'?(malformed?{}:{balance:f.amount}):f.amount?[0,1].map(index=>({address:m[1],outpoint:{transactionId:f.id.repeat(64),index},utxoEntry:{amount:f.amount/2,scriptPublicKey:{version:0,scriptPublicKey:'20'+owner(m[1])+'ac'},blockDaaScore:1,isCoinbase:false}})):[];}
 else if(url.pathname.endsWith('/fee-estimate'))value={priorityBucket:{feerate:100}};
 else if(url.pathname.endsWith('/full-transactions'))value=[];
 return route.fulfill({status:value===undefined?503:200,contentType:'application/json',body:JSON.stringify(value??{error:'Offline audit fixture'})});
});const page=await ctx.newPage();
try{
 await page.goto(origin+'/fixture');await page.evaluate(async({workerFile,password})=>{
  const worker=new Worker(workerFile,{type:'module'}),pending=new Map();let id=0;window.fixtureWorker=worker;window.approvals=[];
  window.rpc=(method,args={})=>new Promise((resolve,reject)=>{const n=++id,t=setTimeout(()=>reject(Error('Timeout '+method)),30000);pending.set(n,{resolve,reject,t});worker.postMessage({version:1,id:n,method,args});});
  worker.onmessage=({data})=>{if(data.event==='approval'){window.approvals.push(data.value);return;}if(data.event)return;const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.t);Object.hasOwn(data,'error')?p.reject(Error(data.error||'Failed wallet operation')):p.resolve(data.result);};
  await window.rpc('initialize');await window.rpc('wallet.unlock',{password,create:true});
 },{workerFile,password});
 const rpc=(method,args={})=>page.evaluate(({method,args})=>window.rpc(method,args),{method,args});
 await rpc('wallet.importWallet',{phrase});const initial=await rpc('context');
 for(const coinType of [111111,972]){
  if(coinType===972)await rpc('hd.create',{walletId:initial.wallet.id,kind:'account',coinType,account:0,password});
  const child=await rpc('hd.create',{walletId:initial.wallet.id,kind:'subwallet',coinType,account:0,index:2,password});
  const rows=await rpc('wallet.deriveAddresses',{coinType,account:0,change:0,start:0,count:3});
  await rpc('wallet.registerHdAddresses',{addresses:JSON.stringify([{...rows[1],receiveRotation:true,explicit:true}])});
  for(const network of ['mainnet','testnet-10']){
   await rpc('context.set',{network,address:child.address});
   const addresses=await Promise.all(rows.map(r=>rpc('api.addressForNetwork',{address:r.address})));
   for(let i=0;i<3;i++)funds.set(addresses[i],{amount:[200e8,50e8,7e8][i],id:String(i+1)});
   gets=[];const balance=await rpc('api.balance');assert.equal(balance.balanceSompi,7e8);assert(gets.some(x=>x.includes(addresses[2])));assert(!gets.some(x=>x.includes(addresses[0])||x.includes(addresses[1])));
   const snapshot=await rpc('api.snapshot');assert.equal(snapshot.balanceSompi,7e8);assert.equal(snapshot.utxoCount,2);assert(snapshot.utxos.every(u=>u.address===addresses[2]));
   const before=await rpc('wallet.listWallets');await assert.rejects(rpc('hd.rotate',{walletId:initial.wallet.id}),/primary address/);assert.deepEqual(await rpc('wallet.listWallets'),before);
   gets=[];await rpc('api.history',{source:'KAS history',limit:20});assert(gets.some(x=>x.includes(addresses[2])&&x.endsWith('/full-transactions')));assert(!gets.some(x=>x.includes(addresses[0])||x.includes(addresses[1])));
   const to=await rpc('api.addressForNetwork',{address:recipient});
   for(const options of [{amount:'1'},{sendAll:true},{compound:true}]){
    gets=[];const prepared=await rpc('transfer.prepare',{kind:'kas',recipient:to,...options});
    assert.equal(prepared.operation.sender,addresses[2]);assert.equal(prepared.review.sender,addresses[2]);assert(prepared.review.totalInputSompi<=7e8);if(options.sendAll||options.compound)assert.equal(prepared.review.totalInputSompi,7e8);
    assert(!gets.some(x=>x.includes(addresses[0])||x.includes(addresses[1])));
   }
   const prepared=await rpc('transfer.prepare',{kind:'kas',recipient:to,amount:'1'});
   await page.evaluate(id=>{window.outcome=null;window.rpc('transfer.submit',{id}).then(value=>window.outcome={value},error=>window.outcome={error:error.message});},prepared.id);
   await page.waitForFunction(()=>window.approvals.length||window.outcome);const approval=await page.evaluate(()=>window.approvals.shift());assert(approval,JSON.stringify(await page.evaluate(()=>window.outcome)));assert.equal(approval.authentication,'session');
   await rpc('approval.answer',{id:approval.id,approved:true,session:true});await page.waitForFunction(()=>window.outcome);assert((await page.evaluate(()=>window.outcome)).error);
   const saved=await rpc('wallet.savedSignedOperations');assert(Object.keys(saved).length>0,'Exact signed child payment must remain recoverable after synthetic submission rejection');
   console.log(`PASS HD ${coinType}/${network}: child 7 KAS, primary/rotation 250 KAS; normal/MAX/compound/historical queries stay in exact selected scope; rotation rejects explicit child without mutation.`);
   await rpc('context.set',{network,address:rows[0].address});assert.equal((await rpc('api.balance')).balanceSompi,250e8);assert.equal((await rpc('api.snapshot')).balanceSompi,250e8);
   await rpc('context.set',{network,address:rows[1].address});assert.equal((await rpc('api.balance')).balanceSompi,250e8);
  }
 }
 await rpc('context.set',{network:'mainnet',address:initial.address});malformed=true;
 await assert.rejects(rpc('api.snapshot'),/invalid balance/);console.log('CONTROL malformed native balance is rejected by the actual packaged adapter; source-only false-zero hypothesis rejected.');
 assert.equal(posts,4);const catalog=await rpc('wallet.listWallets'),journal=await rpc('wallet.savedSignedOperations');await rpc('wallet.lock');await rpc('wallet.unlock',{password});assert.deepEqual(await rpc('wallet.listWallets'),catalog);assert.deepEqual(await rpc('wallet.savedSignedOperations'),journal);
 malformed=false;const rotation=(await rpc('wallet.deriveAddresses',{coinType:111111,account:0,change:0,start:3,count:1}))[0];funds.set(rotation.address,{amount:0,id:'4'});
 await page.evaluate(()=>window.fixtureWorker.terminate());
 await page.goto(origin+'/#/wallets');await page.getByLabel('Enter wallet password',{exact:true}).fill(password);await page.getByRole('button',{name:'Unlock',exact:true}).click();
 await page.locator('.wallet-subwallet-row .asset-row').filter({hasText:"m/44'/111111'/0'/0/2"}).click();
 await page.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).click();
 const selector=page.getByRole('button',{name:/Receive address/});await selector.waitFor();assert.match(await selector.innerText(),/\/0\/2$/);
 assert(await selector.isDisabled());assert(await page.getByRole('button',{name:'Generate new receive address',exact:true}).isDisabled());
 await page.getByText('Select the account primary address to rotate KAS receive addresses.',{exact:true}).waitFor();
 await page.goto(origin+'/#/wallets');await page.locator('.wallet-select').first().click();
 await page.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).click();
 await page.getByRole('button',{name:'Generate new receive address',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.receive-selector')?.textContent?.endsWith('/0/3'));
 await page.getByRole('button',{name:/Receive address/}).click();assert.equal(await page.getByText("m/44'/111111'/0'/0/2",{exact:true}).count(),0);
 console.log('PASS actual mobile Receive UI: explicit child retains its address with disabled rotation; primary issues /0/3 without reclassifying child /0/2; receive picker excludes explicit sibling. No signature or payment.');
 assert.equal(posts,4);
 console.log(JSON.stringify({engine:engine===webkit?'WebKit':'Chromium',buildId:meta.buildId,signedDummyTransactions:4,rejectedFixturePosts:posts,livePayments:false}));
}finally{await ctx.close();await browser.close();server.close();server.closeAllConnections();}
