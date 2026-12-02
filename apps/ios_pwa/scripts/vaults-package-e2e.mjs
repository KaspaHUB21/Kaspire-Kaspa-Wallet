// Built PWA + real encrypted IndexedDB / WASM / review UI. Test keys and
// synthetic own-node responses only. All outgoing connections intercepted.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {chromium,webkit} from 'playwright';

const root=process.env.KASPIRE_TEST_DIST,fixtures=JSON.parse(fs.readFileSync(process.env.KASPIRE_VAULT_FIXTURES));
const csp=fs.readFileSync(process.env.KASPIRE_CSP_FILE,'utf8').match(/add_header Content-Security-Policy "([^"]+)" always;/)[1];
const meta=JSON.parse(fs.readFileSync(path.join(root,'build.json')));
const worker=Object.keys(meta.assets).find(k=>/wallet\.worker-[^/]+\.js$/.test(k));assert(worker);
const types={'.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.ttf':'font/ttf','.html':'text/html'};
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost'),p=u.pathname==='/'?'/index.html':u.pathname,filename=path.join(root,p);
 if(p==='/fixture'){res.writeHead(200,{'content-type':'text/html','content-security-policy':csp});return res.end('<title>Disposable vault fixture</title>');}
 if(req.method!=='GET'||!meta.assets[p]&&!['/sw.js','/build.json'].includes(p)){res.writeHead(404);return res.end();}
 res.writeHead(200,{'content-security-policy':csp,'content-type':types[path.extname(p)]??'application/octet-stream','cache-control':'no-store'});
 res.end(fs.readFileSync(filename));
});
const sockets=new Set();server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://localhost:'+server.address().port;
const w=process.env.PWA_TEST_ENGINE==='webkit',engine=w?webkit:chromium;
const browser=await engine.launch({executablePath:w?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM,args:w?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
const walletPassword='Disposable local vault UI password 2026!',recoveryPassword=fixtures.password;
const c=fixtures.cases[0],dead=fixtures.cases.find(v=>v.request.terms.kind==='deadManSwitch'&&v.request.action==='create'),protectedNative=fixtures.cases.find(v=>v.request.terms.openingHash&&v.request.action==='create');
const owner=c.request.terms.owner,beneficiary=dead.request.terms.beneficiary;
const funding=JSON.parse(c.request.fundingUtxosJson);
const txs=new Map(),coins=new Map(),addresses=new Map([[owner,[]],[beneficiary,[]]]),submitted=[];
let daa=2000,offline=false,failFirst=false;
const scaffold=(r,txid,action)=>({is_accepted:true,transaction_id:txid,payload:Buffer.from(JSON.stringify({p:r.protocol,action,terms:r.terms,vaultAddress:r.vaultAddress,amountSompi:r.amountSompi})).toString('hex'),
  inputs:[],outputs:[{index:'0',covenant_id:r.covenantId,script_public_key:r.scriptPublicKey,amount:r.amountSompi}]});
function installGenesis(r,score=2001){
 const t=scaffold(r,r.transactionId,'create');txs.set(r.transactionId,t);
 coins.set(r.vaultAddress,{outpoint:{transactionId:r.transactionId,index:'0'},utxoEntry:{amount:r.amountSompi,blockDaaScore:score,isCoinbase:false,scriptPublicKey:{version:0,scriptPublicKey:r.scriptPublicKey}}});
 for(const address of new Set([r.terms.owner,r.terms.beneficiary,r.vaultAddress].filter(Boolean)))addresses.set(address,[...(addresses.get(address)??[]),t]);
}
function ingest(tx){
 const p=JSON.parse(Buffer.from(tx.payload,'hex').toString());
 const original=coins.get(p.vaultAddress),bind=tx.outputs[0].covenant;
 const prefix={protocol:p.p,terms:p.terms,vaultAddress:p.vaultAddress,amountSompi:p.amountSompi};
 if(p.action==='create'||p.action==='heartbeat'){
  const r={...prefix,covenantId:bind.covenantId,scriptPublicKey:tx.outputs[0].scriptPublicKey.slice(4),transactionId:tx.id};
  installGenesis(r,daa+1);
 }else{
  assert(original);coins.delete(p.vaultAddress);
  const t={is_accepted:true,transaction_id:tx.id,inputs:[{previous_outpoint_hash:original.outpoint.transactionId,previous_outpoint_index:'0'}],outputs:[{index:'0',amount:tx.outputs[0].value,script_public_key_address:p.terms.kind==='timeLock'?p.terms.owner:p.terms.beneficiary,covenant_id:null}]};
  txs.set(tx.id,t);addresses.set(p.vaultAddress,[t,...(addresses.get(p.vaultAddress)??[])]);
 }
}
const context=await browser.newContext({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true,serviceWorkers:'block'});
await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
await context.route('**/*',route=>{
 const req=route.request(),url=new URL(req.url()),ok=(value,status=200)=>route.fulfill({status,headers:{'access-control-allow-origin':'*'},contentType:'application/json',body:JSON.stringify(value)});
 if(url.origin===origin)return route.continue();
 if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-methods':'POST, GET, OPTIONS','access-control-allow-headers':'content-type'}});
 if(url.hostname==='gothdag.kaslab.space'&&url.pathname==='/api/covenant-broadcast'&&req.method()==='POST'){
  const raw=req.postDataJSON().signedTxJson,tx=JSON.parse(raw);submitted.push(raw);
  if(failFirst){failFirst=false;return ok({error:'Local fixture deliberately offline'},503);}
  ingest(tx);return ok({transactionId:tx.id});
 }
 if(url.hostname==='kaspire.kaslab.space'&&url.pathname.startsWith('/api/local-node/')&&req.method()==='GET'){
  if(offline)return ok({error:'Offline fixture'},503);
  const p=url.pathname.slice('/api/local-node'.length);
  if(p==='/info/blockdag')return ok({networkName:'kaspa-mainnet',virtualDaaScore:daa});
  const tx=p.match(/^\/transactions\/([a-f0-9]{64})$/);if(tx)return txs.has(tx[1])?ok(txs.get(tx[1])):ok({},404);
  const a=p.match(/^\/addresses\/([^/]+)\/(utxos|full-transactions)$/);
  if(a){const address=decodeURIComponent(a[1]);return ok(a[2]==='utxos'?(address===owner?funding:coins.has(address)?[coins.get(address)]:[]):(addresses.get(address)??[]));}
 }
 return ok({error:'Offline fixture only'},503);
});
const page=await context.newPage();page.setDefaultTimeout(35000);
async function attach(create){
 await page.evaluate(async({worker,walletPassword,create,key})=>{
  const workerInstance=new Worker(worker,{type:'module'});window.fixtureWorker=workerInstance;
  const pending=new Map();let id=0;window.approvals=[];
  window.rpc=(method,args={})=>new Promise((resolve,reject)=>{const n=++id,t=setTimeout(()=>reject(Error('Vault fixture RPC timeout')),35000);pending.set(n,{resolve,reject,t});workerInstance.postMessage({version:1,id:n,method,args});});
  workerInstance.onmessage=({data})=>{if(data.event==='approval'){window.approvals.push(data.value);return;}if(data.event)return;const p=pending.get(data.id);if(!p)return;pending.delete(data.id);clearTimeout(p.t);data.error?p.reject(Error(data.error)):p.resolve(data.result);};
  await window.rpc('initialize');await window.rpc('wallet.unlock',{password:walletPassword,create});
  if(create)await window.rpc('wallet.importPrivateKey',{privateKey:key});
 },{worker,walletPassword,create,key:c.secret.split(':')[1]});
}
const rpc=(method,args={})=>page.evaluate(({method,args})=>window.rpc(method,args),{method,args});
const vault=(suffix,args={})=>rpc('market.vault',{command:'covenantVault'+suffix,...args});
const bytes=(s=recoveryPassword)=>Array.from(Buffer.from(s));
const shot=async name=>{const dir=process.env.KASPIRE_SCREENSHOT_DIR;if(dir){fs.mkdirSync(dir,{recursive:true});await page.screenshot({path:path.join(dir,`${w?'webkit':'chromium'}-vault-${name}.png`),fullPage:true});}};
async function attempt(d,args={},allow=true){
 const before=submitted.length;
 await page.evaluate(args=>{window.vaultSubmit=window.rpc('market.vault',args).then(result=>({result}),error=>({error:error.message}));},{command:'covenantVaultSubmit',id:d.id,...args});
 await page.waitForFunction(()=>window.approvals.length>0);
 const a=await page.evaluate(()=>window.approvals.shift());assert.equal(a.hash,d.review.reviewHash);assert.equal(submitted.length,before);
 await rpc('approval.answer',allow?{id:a.id,approved:true,session:true}:{id:a.id,approved:false});
 return page.evaluate(()=>window.vaultSubmit);
}
try{
 await page.goto(origin+'/fixture');await attach(true);
 assert.equal((await rpc('context')).address,owner);
 const raw=JSON.stringify(c.request),legacyReview=await rpc('wallet.prepareCovenantVault',{request:raw});
 const legacyToken=await rpc('wallet.authorizeOperation',{operation:'signCovenantVault',binding:legacyReview.reviewHash,password:walletPassword});
 await assert.rejects(rpc('wallet.signCovenantVault',{request:raw,reviewHash:legacyReview.reviewHash,authorizationToken:legacyToken,stageVault:true}),/only from Kaspire Covenant Vaults/);
 assert.equal(submitted.length,0);
 const creation=await vault('Prepare',{action:'create',kind:'deadManSwitch',name:'Beneficiary fixture',amount:'10',beneficiary,deadline:'3200'});
 const publicFile=(await vault('Export',{id:creation.id})).envelope;
 assert.equal(JSON.parse(publicFile).terms.kind,'deadManSwitch');assert.equal(JSON.parse(publicFile).terms.openingHash,undefined);
 await assert.rejects(vault('Submit',{id:creation.id,recoverySaved:true}),/Verify the external/);
 await assert.rejects(vault('VerifyBackup',{id:creation.id,envelope:'{}'}),/exact recovery/);
 await vault('VerifyBackup',{id:creation.id,envelope:publicFile});
 assert((await attempt(creation,{recoverySaved:true},false)).error);assert.equal(submitted.length,0);
 failFirst=true;const rejected=await attempt(creation,{recoverySaved:true});assert.match(rejected.error,/exact signed transaction is saved/);assert.equal(submitted.length,1);
 await rpc('wallet.lock');await rpc('wallet.unlock',{password:walletPassword});
 let checked=await vault('Saved');assert.equal(checked[0].pending.submitted,false);assert.equal(checked[0].pending.wrpcJson,undefined);
 assert.equal((await vault('Resume',{covenantId:creation.review.covenantId})).confirmed,true);assert.equal(submitted[0],submitted[1]);
 const pulse=await vault('Prepare',{action:'heartbeat',covenantId:creation.review.covenantId});
 assert.equal((await attempt(pulse)).result.confirmed,true);
 let hold=(await vault('Saved'))[0];assert.equal(hold.record.covenantId,creation.review.covenantId);assert.equal(hold.record.amountSompi,creation.review.amountSompi);assert.equal(hold.record.transactionId,pulse.review.transactionId);
 await rpc('wallet.importPrivateKey',{privateKey:'02'.repeat(32)});assert.equal((await rpc('context')).address,beneficiary);
 assert.equal((await vault('Saved')).length,0);
 assert.equal(await vault('Discover'),1);
 checked=await vault('Refresh');assert.equal(checked.items[0].role,'beneficiary');assert.equal(checked.items[0].record.status,'locked');
 await assert.rejects(vault('Prepare',{action:'claim',covenantId:creation.review.covenantId}),/mature|inactive|DAA/i);
 daa=3800;
 const claim=await vault('Prepare',{action:'claim',covenantId:creation.review.covenantId});assert.equal(claim.needsPassword,false);assert.equal((await attempt(claim)).result.confirmed,true);
 assert.equal((await vault('Saved'))[0].record.status,'opened');
 await rpc('wallet.selectWallet',{walletId:(await rpc('wallet.listWallets')).find(r=>r.address===owner).id});
 assert.equal((await vault('Import',{envelope:publicFile})).item.record.status,'opened');
 installGenesis(protectedNative.review.record);
 assert.equal(await vault('Discover'),1);
 await vault('Refresh');
 daa=5002;
 const open=await vault('Prepare',{action:'release',covenantId:protectedNative.review.covenantId});
 assert.equal(open.needsPassword,true);assert.equal(open.hasOpeningFile,false);
 await assert.rejects(vault('Submit',{id:open.id,password:bytes()}),/Import this vault/);
 offline=true;
 const unknown=await vault('Import',{envelope:fixtures.protectedFile,password:bytes()});
 assert.equal(unknown.checked,false);offline=false;
 const open2=await vault('Prepare',{action:'release',covenantId:protectedNative.review.covenantId});
 assert.equal(open2.hasOpeningFile,true);
 await assert.rejects(vault('Submit',{id:open2.id,password:bytes('Not the fixture password')}),/Wrong recovery password/);
 assert.equal((await attempt(open2,{password:bytes()})).result.confirmed,true);
 assert.equal((await vault('Saved')).find(x=>x.record.covenantId===protectedNative.review.covenantId).record.status,'opened');
 await rpc('wallet.lock');await page.evaluate(()=>window.fixtureWorker.terminate());

 // Begin protected creation in actual built UI. A real Blob download and
 // Files input use the exact worker-sealed file, not a mocked RPC result.
 await page.goto(origin+'/#/vaults');await page.getByLabel('Enter wallet password',{exact:true}).fill(walletPassword);await page.getByRole('button',{name:'Unlock',exact:true}).click();
 await page.getByRole('heading',{name:'Kaspire Covenant Vaults'}).waitFor();
 await page.getByRole('heading',{name:'My Vaults',exact:true}).waitFor();
 assert.equal(await page.getByRole('navigation',{name:'Wallet navigation'}).count(),0);
 const themes=['paperwhite','cosmic','hub21','neptune','glacier','emerald','amethyst','sakura','crimson','phoenix','cypherpunk','midnight'];
 const special=new Set(['paperwhite','cosmic','hub21','neptune','glacier']);
 for(const t of themes){
  await page.evaluate(t=>{document.documentElement.dataset.theme=t;},t);
  for(const width of [320,390,768]){
   await page.setViewportSize({width,height:844});
   assert(await page.locator('.vault-screen').evaluate(n=>n.scrollWidth<=n.clientWidth+1),'Viewport overflow '+t+' at '+width);
   const title=page.locator('.vault-intro h2');
   assert.match(await title.innerText(),/^Your money\.\s+Your rules\.$/);
   const paint=await title.evaluate(node=>{
    const style=getComputedStyle(node);
    return {color:style.color,fill:style.webkitTextFillColor,gradient:style.backgroundImage.startsWith('linear-gradient('),clip:style.backgroundClip};
   });
   if(special.has(t)){assert(paint.gradient,t+' keeps its gradient');assert.equal(paint.clip,'text');}
   else{
    assert(!paint.gradient,t+' must not depend on gradient clipping');
    assert.equal(paint.fill,paint.color);
    assert.match(paint.color,/^rgb\(\d+, \d+, \d+\)$/,t+' must use opaque text');
   }
  }
 }
 await page.setViewportSize({width:390,height:844});await page.evaluate(()=>document.documentElement.dataset.theme='cosmic');
 await shot('overview');
 const summary=page.getByText('Post-quantum recovery protection',{exact:true});await summary.click();
 const recovery=page.getByText(/ML-KEM-1024 and ML-DSA-87/);
 await recovery.waitFor();
 const copy=await recovery.innerText();
 assert.match(copy,/Wallet signatures remain Schnorr, not post-quantum signatures\./);
 assert.doesNotMatch(copy,/experimental/i);
 await shot('recovery');
 const durations=[
  ['5 minutes (for tests)',3000],['1 hour',36000],['1 day',864000],
  ['7 days',6048000],['30 days',25920000],['60 days',51840000],
  ['90 days',77760000],['180 days',155520000],['365 days',315360000],
 ];
 for(const type of ['Dead Man’s Switch','Time-Locked Vault']){
  await page.getByRole('button',{name:'Start '+type,exact:true}).click();
  const duration=page.locator('.vault-screen select');
  const deadline=page.getByLabel('Initial unlock DAA score',{exact:true});
  await duration.waitFor({state:'visible'});
  assert.deepEqual(await duration.evaluate(select=>Array.from(select.options,o=>[o.textContent,Number(o.value)])),durations);
  assert.equal(await duration.inputValue(),'864000');
  for(const [,offset] of durations){
   await duration.selectOption(String(offset));
   const base=Number(await deadline.inputValue())-offset;
   assert(base>=daa-10&&base<daa+100,type+' adds the preset to the current DAA');
  }
  await page.getByRole('button',{name:'Back to vault selection',exact:true}).click();
 }
 await page.getByRole('button',{name:'Start Time-Locked Vault'}).click();
 await page.getByLabel('Vault name',{exact:true}).fill('Local file handoff fixture');
 await page.getByLabel('Initial unlock DAA score',{exact:true}).fill('8000');
 await page.getByRole('button',{name:'Prepare vault',exact:true}).click();
 await page.getByRole('button',{name:'Save recovery · Sign & broadcast',exact:true}).click();
 let dialog=page.getByRole('dialog');
 await dialog.getByLabel('Recovery file password',{exact:true}).fill(recoveryPassword);
 await dialog.getByLabel('Repeat recovery file password',{exact:true}).fill(recoveryPassword);
 await dialog.getByRole('button',{name:'Export recovery file',exact:true}).click();
 await dialog.getByRole('heading',{name:'Opening file is mandatory'}).waitFor();
 assert(await dialog.getByRole('button',{name:'Backup secured · Continue'}).isDisabled());await shot('backup');
 const [download]=await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:'Save recovery file',exact:true}).click()]);
 const stream=await download.createReadStream(),chunks=[];for await(const chunk of stream)chunks.push(chunk);
 const file=Buffer.concat(chunks);assert.equal(JSON.parse(file.toString()).format,'kaspire-vault-recovery-pq-v1');
 const before=submitted.length;
 await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
 await page.getByLabel('Enter wallet password',{exact:true}).waitFor();
 await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
 await page.reload();
 await page.getByLabel('Enter wallet password',{exact:true}).fill(walletPassword);
 await page.getByRole('button',{name:'Unlock',exact:true}).click();
 await dialog.getByRole('heading',{name:'Opening file is mandatory'}).waitFor();
 assert.equal(submitted.length,before);assert.equal(new URL(page.url()).hash,'#/vaults');
 assert(await dialog.getByRole('button',{name:'Backup secured · Continue'}).isDisabled());
 await dialog.getByLabel('Verify the saved file in Files').setInputFiles({name:download.suggestedFilename(),mimeType:'application/json',buffer:file});
 await dialog.getByRole('button',{name:'Verify backup',exact:true}).click();
 await dialog.getByText('Saved file verified.',{exact:true}).waitFor();
 await dialog.getByRole('button',{name:'Backup secured · Continue'}).click();
 await dialog.getByRole('heading',{name:'Create covenant vault',exact:true}).waitFor();assert.equal(submitted.length,before);
 await dialog.getByRole('button',{name:'Confirm transaction',exact:true}).click();
 await dialog.getByRole('heading',{name:'Vault transaction confirmed',exact:true}).waitFor();
 assert.equal(submitted.length,before+1);await shot('confirmed');
 await dialog.getByRole('button',{name:'Return to vaults',exact:true}).click();
 await page.getByRole('button',{name:/Local file handoff fixture/}).click();
 await page.getByText('File-bound v2 · encrypted file + password + owner wallet',{exact:true}).waitFor();
 await page.getByText('Technical details',{exact:true}).click();await page.getByText('Genesis transaction',{exact:true}).waitFor();
 assert(await page.getByRole('button',{name:'Open Vault',exact:true}).isDisabled());await shot('technical');
 console.log('PASS '+(w?'WebKit':'Chromium')+' signed PWA package: scoped exact-byte journal/retry, DMS create → owner pulse → beneficiary discovery/claim, spent import, native encrypted import/offline/wrong password/release, Android UI ordering and 12 themes at 320–768px, actual download → pagehide/lock → unlock → exact Files read-back → approval → verified creation.');
}finally{
 await context.close();await browser.close();server.close();for(const s of sockets)s.destroy();
}
