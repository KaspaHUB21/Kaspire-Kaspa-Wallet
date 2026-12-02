// Actual packaged PWA, actual GothDAG SignClient, real worker/Rust signer.
// An isolated in-memory IRN relay and synthetic KCC20 coins only. No live traffic.
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';import {build} from 'esbuild';
import {createRequire} from 'node:module';
import initKaspa,{payToScriptHashScript} from '../node_modules/@kronsdk/kron-sdk/vendor/kaspa/kaspa.js';
await initKaspa({module_or_path:fs.readFileSync(new URL('../node_modules/@kronsdk/kron-sdk/vendor/kaspa/kaspa_bg.wasm',import.meta.url))});
const root=process.env.KASPIRE_TEST_DIST??'/dist',meta=JSON.parse(fs.readFileSync(root+'/build.json'));
const workerFile=Object.keys(meta.assets).find(p=>/\/wallet\.worker-[^/]+\.js$/.test(p));assert(workerFile);
const source=process.env.GOTHDAG_TEST_SOURCE??'/gothdag';
const kaspa=createRequire(import.meta.url)(source+'/node_modules/kaspa-wasm');
const bundle=await build({stdin:{contents:`import {connectKaspire,signWithKaspire,payKcc20WithKaspire,restoreKaspireSession} from '${source}/app/lib/kaspireProvider.js';
window.fixture={};window.connectFixture=()=>connectKaspire(v=>window.fixture.uri=v.uri).then(v=>{window.fixture.address=v.address;window.fixture.connected=true;}).catch(e=>window.fixture.error=e.message);
window.signFixture=message=>signWithKaspire(message,window.fixture.address,'Kaspire App').then(v=>window.fixture.signature=v).catch(e=>window.fixture.error=e.message);
window.payFixture=(to,cid)=>payKcc20WithKaspire(to,cid,'21',window.fixture.address,'Kaspire App').then(v=>window.fixture.txid=v).catch(e=>window.fixture.payError=e.message);
window.resumeFixture=()=>restoreKaspireSession();`,resolveDir:source},bundle:true,write:false,format:'iife',platform:'browser',target:'es2022',define:{'process.env.NEXT_PUBLIC_REOWN_PROJECT_ID':'"3dae39e7c46fbc79ee7bc33018184dd1"'}});
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ttf':'font/ttf','.woff2':'font/woff2'};
const csp=fs.readFileSync(process.env.KASPIRE_CSP_FILE??'/headers.conf','utf8').match(/Content-Security-Policy "([^"]+)" always/)[1];
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost');
 if(u.pathname==='/dapp.html'){res.setHeader('content-type','text/html');return res.end('<!doctype html><title>Offline GothDAG</title><script src="/dapp.js" defer></script>');}
 if(u.pathname==='/dapp.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].contents);}
 if(u.pathname==='/fixture.html'){res.setHeader('content-type','text/html');return res.end('<!doctype html><title>Dummy wallet fixture</title>');}
 const file=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':u.pathname));
 if(!file.startsWith(root+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end();}
 res.writeHead(200,{'Content-Type':types[path.extname(file)]??'application/octet-stream','Content-Security-Policy':csp,'Cache-Control':'no-store'});res.end(fs.readFileSync(file));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port,pwaOrigin='http://localhost:'+port,realUi=process.env.GOTHDAG_TEST_BASE,dappOrigin=realUi??('http://127.0.0.1:'+port);
const password='Public WalletConnect fixture password 2026!',privateKey='0b'.repeat(32),cid='cc'.repeat(32),recipient='kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
const template=JSON.parse(fs.readFileSync(new URL('../../../crates/kaspa_secure_core/src/kcc20_standard_template.json',import.meta.url)));
const spk=redeem=>{const v=payToScriptHashScript(redeem);try{return v.script;}finally{v.free();}};
const ownerOf=address=>{const alpha='qpzry9x8gf2tvdw0s3jn54khce6mua7l',values=[...address.split(':')[1]].slice(0,-8).map(c=>alpha.indexOf(c));let bits=0,value=0;const bytes=[];for(const n of values){value=(value<<5)|n;bits+=5;while(bits>=8){bits-=8;bytes.push((value>>bits)&255);value&=(1<<bits)-1;}}return Buffer.from(bytes.slice(1)).toString('hex');};
const engine=process.env.PWA_TEST_ENGINE==='webkit'?webkit:chromium;let browser;
try{
 browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM,headless:true,args:engine===webkit?[]:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 const peers=[],history=new Map(),protocol=[],broadcasts=[],accepted=new Set(),contexts=[],reads=[];let serial=1000,sender='',owner='',senderSpk='',borrowedSpk='',paying=false,authenticated=false,loginMessage='',challenges=0;
 const recipientOwner=ownerOf(recipient),redeem=(units,o,borrow)=>template.prefix+'08'+Buffer.from(new BigUint64Array([BigInt(units)]).buffer).toString('hex')+'20'+o+'010001'+(borrow?'01':'00')+'20'+'0'.repeat(64)+'20'+'0'.repeat(64)+template.suffix;
 const envelope=data=>({data,meta:{network:'mainnet',reference_commit:'c8a087117735a1f87c5c6d115fcddeaf2562c784'}});
 const deliver=(peer,topic,item)=>{const sub=peer.subscriptions.get(topic);if(!sub||peer.closed||peer.stale)return;peer.ws.send(JSON.stringify({jsonrpc:'2.0',id:++serial,method:'irn_subscription',params:{id:sub,data:{topic,...item}}}));};
 const publish=(peer,topic,message,tag)=>{const item={message,tag,publishedAt:Date.now()},items=history.get(topic)??[];items.push(item);history.set(topic,items);for(const other of peers)if(other!==peer)deliver(other,topic,item);};
 async function context(label){
  const c=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block',userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});contexts.push(c);
  await c.addInitScript(()=>{Object.defineProperty(navigator,'standalone',{value:true});Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});});
  await c.addInitScript(()=>window.addEventListener('gothdag:authReady',event=>window.__authDone=event.detail?.address));
  await c.routeWebSocket(/wss:\/\//,ws=>{
   const peer={ws,label,subscriptions:new Map(),closed:false,stale:false};peers.push(peer);ws.onClose(()=>peer.closed=true);
   ws.onMessage(raw=>{const q=JSON.parse(String(raw));if(!q.method)return;protocol.push(label+':'+q.method);const p=q.params??{};let result=true;
    const subscribe=topic=>{const sub='s'+(++serial);peer.subscriptions.set(topic,sub);setTimeout(()=>{for(const item of history.get(topic)??[])deliver(peer,topic,item);},60);return sub;};
    if(q.method==='irn_subscribe')result=subscribe(p.topic);
    else if(q.method==='irn_batchSubscribe')result=p.topics.map(subscribe);
    else if(q.method==='irn_unsubscribe')peer.subscriptions.delete(p.topic);
    else if(q.method==='irn_publish')publish(peer,p.topic,p.message,p.tag);
    else if(q.method==='wc_proposeSession'){peer.subscriptions.set(p.pairingTopic,'optimized'+(++serial));publish(peer,p.pairingTopic,p.sessionProposal,1100);}
    else if(q.method==='wc_approveSession'){peer.subscriptions.set(p.sessionTopic,'optimized'+(++serial));publish(peer,p.pairingTopic,p.sessionProposalResponse,1101);publish(peer,p.sessionTopic,p.sessionSettlementRequest,1102);}
    else throw Error('Unexpected local IRN method '+q.method);
    if(q.id)ws.send(JSON.stringify({jsonrpc:'2.0',id:q.id,result}));
   });
  });
  await c.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()),p=u.pathname,id=p.split('/').at(-1),json=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
   if(label==='wallet'&&!p.startsWith('/assets/'))reads.push(req.method()+' '+u.href);
   if(realUi&&label==='dapp'&&u.origin===dappOrigin){
    if(p==='/dapp.html')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Offline GothDAG provider</title><script src="/dapp.js" defer></script>'});
    if(p==='/dapp.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].contents});
    if(p==='/dapp.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].contents});
    if(p==='/api/auth'){
     if(req.method()==='GET')return json({authenticated,address:authenticated?sender:''});
     const body=req.postDataJSON();assert.equal(body.address,sender);
     if(body.action==='challenge'){challenges++;loginMessage='GothDAG login\nAddress: '+sender+'\nNonce: offline-built-login\nNo transaction or payment.';return json({address:sender,message:loginMessage,nonce:'offline-built-login',expiresAt:Date.now()+300000});}
     assert.equal(body.action,'verify');assert.equal(body.nonce,'offline-built-login');assert(kaspa.verifyMessage({message:loginMessage,signature:body.signature,publicKey:owner}));authenticated=true;return json({authenticated:true,address:sender,expiresAt:Date.now()+300000});
    }
    if(p.startsWith('/api/'))return json({error:'Unrelated local game source unavailable'},503);
   }
   if([pwaOrigin,dappOrigin].includes(u.origin))return route.continue();
   if(label==='wallet'&&sender){
    if(u.hostname==='kasvio.network'&&p.startsWith('/api/kcc20/v4/')){
     if(p.endsWith('/tokens/'+cid))return json(envelope({covenant_id:cid,profile_id:'KCC20PublicMint@c8a0871',recognition:'hash_proven_reference_actor_family',metadata:{binding_verified:true,covenant_id:cid,ticker:'FIXTURE',decimals:0}}));
     if(p.endsWith('/balance')){const other=u.searchParams.get('owner')===recipientOwner;return json(envelope({covenant_id:cid,owner_value:other?recipientOwner:owner,owner_scheme:0,available:true,balance_raw:other?'0':'1000',outputs:other?[]:[{txid:'aa'.repeat(32),output_index:0,balance_raw:'1000',amount_sompi:'100000000'}]}));}
     if(p.includes('/transactions/')){const other=id==='dd'.repeat(32);return json(envelope({txid:id,outputs:[{io_index:0,actor:'KCC20',covenant_id:cid,token_amount:other?'5000':'1000',owner_scheme:0,owner_value:other?recipientOwner:owner,state_hash_verified:true,template_hash:'9703112ee6e3555107cd168858992b77d3b74f655205b2b463b1f9ec2ec73cf7',borrow_scheme:other?1:0,borrow_guard:'0'.repeat(64),extension_commitment:'0'.repeat(64)}]}));}
    }
    if(u.hostname==='kaspire.kaslab.space'&&p.startsWith('/api/local-node/transactions/')){
     if(accepted.has(id))return json({transaction_id:id,is_accepted:true});const other=id==='dd'.repeat(32);
     if(id==='aa'.repeat(32)||other)return json({transaction_id:id,is_accepted:true,outputs:[{index:0,covenant_id:cid,amount:other?'500000000':'100000000',script_public_key:other?borrowedSpk:senderSpk,script_public_key_address:other?'kaspa:'+'p'.repeat(61):'kaspa:'+'q'.repeat(61)}]});return json({},404);
    }
    if(p.endsWith('/utxos')){const address=decodeURIComponent(p).split('/').at(-2);if(address===sender)return json([{address:sender,outpoint:{transactionId:'bb'.repeat(32),index:0},utxoEntry:{amount:2000000000,scriptPublicKey:{version:0,scriptPublicKey:'20'+owner+'ac'},blockDaaScore:123,isCoinbase:false}}]);const other=address==='kaspa:'+'p'.repeat(61);return json([{outpoint:{transactionId:other?'dd'.repeat(32):'aa'.repeat(32),index:0},utxoEntry:{amount:other?'500000000':'100000000',blockDaaScore:123,isCoinbase:false,scriptPublicKey:{scriptPublicKey:other?borrowedSpk:senderSpk}}}]);}
    if(p.endsWith('/fee-estimate'))return json({priorityBucket:{feerate:100}});
    if(u.hostname==='gothdag.kaslab.space'&&p==='/api/covenant-broadcast'){
     broadcasts.push(req.postDataJSON());assert.fail('A rejected WalletConnect payment must never broadcast.');
    }
   }
   return json({error:'Unrelated source deliberately unavailable in isolated fixture'},503);
  });
  const page=await c.newPage();page.setDefaultTimeout(30000);return page;
 }
 const dapp=await context('dapp'),walletPage=await context('wallet');console.log(engine.name()+': starting actual encrypted WalletConnect fixture');
 await walletPage.goto(pwaOrigin+'/fixture.html');
 const initial=await walletPage.evaluate(async({workerFile,password,privateKey})=>{
  const worker=new Worker(workerFile,{type:'module'}),pending=new Map();let id=0;
  worker.onmessage=({data})=>{if(data.event)return;const task=pending.get(data.id);if(!task)return;pending.delete(data.id);data.error?task.reject(Error(data.error)):task.resolve(data.result);};
  const rpc=(method,args={})=>new Promise((resolve,reject)=>{pending.set(++id,{resolve,reject});worker.postMessage({version:1,id,method,args});});
  await rpc('initialize');await rpc('wallet.unlock',{password,create:true});await rpc('wallet.importPrivateKey',{privateKey});const c=await rpc('context'),publicKey=(await rpc('wallet.publicKey',{address:c.address})).publicKey;
  const binding={walletId:c.wallet.id,epoch:c.epoch,address:c.address,network:c.network};await rpc('wc.store',{context:binding,key:'wc.response.'+'aa'.repeat(32)+'.1',operation:'write',value:'{"dummy":true}'});
  await rpc('context.set',{network:'testnet-10'});let staleRejected=false;try{await rpc('wc.store',{context:binding,key:'walletconnect.sdk.react.v1',operation:'write',value:'[]'});}catch{staleRejected=true;}if(!staleRejected)throw Error('Stale session storage was accepted');
  await rpc('wallet.lock');worker.terminate();return {address:c.address,publicKey};
 },{workerFile,password,privateKey});
 sender=initial.address;owner=initial.publicKey;assert.equal(owner,ownerOf(sender));senderSpk=spk(redeem(1000,owner,false));borrowedSpk=spk(redeem(5000,recipientOwner,true));console.log(engine.name()+': fixture key/owner matched; P2SH script '+senderSpk);
 await walletPage.goto(pwaOrigin+'/#/pair');await walletPage.getByRole('textbox',{name:'Enter wallet password'}).fill(password);await walletPage.getByRole('button',{name:'Unlock',exact:true}).click();
 await walletPage.getByRole('textbox',{name:'WalletConnect pairing URI'}).waitFor();
 let uri;
 if(realUi){await dapp.goto(dappOrigin+'/neptune');await dapp.locator('.connectButton').click();await dapp.getByRole('menuitem',{name:'Kaspire App',exact:true}).click();await dapp.locator('#kaspire-pairing-uri').waitFor();uri=await dapp.locator('#kaspire-pairing-uri').inputValue();await dapp.evaluate(()=>{navigator.clipboard.writeText=async()=>{};});await dapp.getByRole('button',{name:'COPY CONNECTION URI',exact:true}).click();await dapp.getByRole('progressbar',{name:'Waiting for Kaspire connection',exact:true}).waitFor();assert.equal(await dapp.locator('#kaspire-pairing-uri').count(),0);}
 else{await dapp.goto(dappOrigin+'/dapp.html');await dapp.waitForFunction(()=>window.connectFixture);await dapp.evaluate(()=>{void window.connectFixture();});await dapp.waitForFunction(()=>window.fixture.uri);uri=await dapp.evaluate(()=>window.fixture.uri);}
 // Delay the dApp's delivery while keeping its socket apparently connected.
 for(const p of peers)if(p.label==='dapp')p.stale=true;
 await walletPage.getByRole('textbox',{name:'WalletConnect pairing URI'}).fill(uri);await walletPage.getByRole('button',{name:'Pair dApp',exact:true}).click();await walletPage.getByRole('button',{name:'Approve connection',exact:true}).click();
 await walletPage.getByRole('dialog',{name:'Confirming dApp connection',exact:true}).waitFor();
 await dapp.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});
 if(realUi){await dapp.locator('.connectButton').filter({hasText:'Kaspire App:'}).waitFor();assert.equal(await dapp.locator('#kaspire-pairing-uri').count(),0);}
 else{await dapp.waitForFunction(()=>window.fixture.connected||window.fixture.error);assert.equal(await dapp.evaluate(()=>window.fixture.error),undefined);assert.equal(await dapp.evaluate(()=>window.fixture.address),sender);await walletPage.getByRole('dialog',{name:'dApp connected',exact:true}).waitFor();await walletPage.getByRole('button',{name:'Continue',exact:true}).click();assert.equal([...history.values()].flat().filter(m=>m.tag===1108).length,0,'Pair completion must not require an extra account request');}
 const message='GothDAG login\nAddress: '+sender+'\nNonce: public-offline-fixture\nNo transaction or payment.';
 if(!realUi)await dapp.evaluate(message=>{void window.signFixture(message);},message);
 await walletPage.getByRole('textbox',{name:'Wallet password',exact:true}).fill(password);await walletPage.getByRole('button',{name:'Authorize signature',exact:true}).click();
 if(realUi){await dapp.waitForFunction(sender=>window.__authDone===sender,sender);assert(authenticated);assert.equal(challenges,1);await dapp.locator('.kaspireActionPrompt').waitFor({state:'detached'});}
 else{await dapp.waitForFunction(()=>window.fixture.signature||window.fixture.error);assert.equal(await dapp.evaluate(()=>window.fixture.error),undefined);assert(kaspa.verifyMessage({message,signature:await dapp.evaluate(()=>window.fixture.signature),publicKey:owner}));}
 await walletPage.getByRole('dialog',{name:'Response sent to dApp',exact:true}).waitFor();await walletPage.getByRole('button',{name:'Continue',exact:true}).click();
 if(realUi)console.log(engine.name()+': actual built GothDAG + packaged PWA: copy URI switches to processing, delayed settlement finishes without an account getter, URI disappears, exactly ONE free KIP5 login is independently verified and the login prompt closes.');
 else{
 // Both stale sockets: a new request must reopen GothDAG's transport, and
 // foregrounding the PWA must retrieve its pending encrypted request exactly once.
 for(const p of peers)if(!p.closed)p.stale=true;
 await dapp.evaluate(({recipient,cid})=>{void window.payFixture(recipient,cid);},{recipient,cid});await new Promise(r=>setTimeout(r,500));
 await walletPage.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});
 try{await walletPage.getByRole('button',{name:'Confirm transaction',exact:true}).waitFor({timeout:45000});}catch(error){console.log('KCC20 fixture diagnostic',await dapp.evaluate(()=>window.fixture.payError),await walletPage.locator('body').innerText(),protocol.slice(-25),reads.slice(-25));throw error;}
 const dialog=walletPage.getByRole('dialog');assert.match(await dialog.innerText(),/21/);assert.match(await dialog.innerText(),/cc{20}/);
 const themes=[...fs.readFileSync(new URL('../src/themes/tokens.ts',import.meta.url),'utf8').matchAll(/^ (\w+):(\[[^\n]+\])/gm)].map(([,name,values])=>[name,JSON.parse(values.replaceAll("'",'"'))]);assert.equal(themes.length,12);
 for(const [theme,values]of themes){await walletPage.evaluate(({theme,values})=>{document.documentElement.dataset.theme=theme;['accent','secondary','background','panel','line','muted'].forEach((key,i)=>document.documentElement.style.setProperty('--'+key,values[i]));},{theme,values});for(const width of [320,390,768]){await walletPage.setViewportSize({width,height:844});assert(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth),'No covenant review overflow: '+theme+' '+width);}}
 if(process.env.KASPIRE_SCREENSHOT_DIR){fs.mkdirSync(process.env.KASPIRE_SCREENSHOT_DIR,{recursive:true});await walletPage.setViewportSize({width:390,height:844});await walletPage.screenshot({path:path.join(process.env.KASPIRE_SCREENSHOT_DIR,engine.name()+'-walletconnect-kcc20-review.png')});}
 await dialog.getByRole('button',{name:'Reject',exact:true}).click();await dapp.waitForFunction(()=>window.fixture.payError);assert.match(await dapp.evaluate(()=>window.fixture.payError),/reject/i);
 // A payment requested while the PWA is suspended must survive a complete
 // close/reopen. It still needs a new explicit review; never auto-authorize it.
 for(const peer of peers)if(peer.label==='wallet'&&!peer.closed)peer.stale=true;
 await dapp.evaluate(({recipient,cid})=>{delete window.fixture.payError;void window.payFixture(recipient,cid);},{recipient,cid});await new Promise(r=>setTimeout(r,250));
 await walletPage.reload();await walletPage.getByRole('textbox',{name:'Enter wallet password'}).fill(password);await walletPage.getByRole('button',{name:'Unlock',exact:true}).click();await walletPage.getByRole('button',{name:'Confirm transaction',exact:true}).waitFor({timeout:45000});
 assert.equal(await walletPage.getByRole('dialog').count(),1);await walletPage.getByRole('dialog').getByRole('button',{name:'Reject',exact:true}).click();await dapp.waitForFunction(()=>window.fixture.payError);assert.match(await dapp.evaluate(()=>window.fixture.payError),/reject/i);
 assert.equal(broadcasts.length,0);assert.equal(paying,false);
 for(const width of [320,390,768]){await walletPage.setViewportSize({width,height:844});assert(await walletPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No progress/approval overflow at '+width);}
 console.log(engine.name()+': actual GothDAG SDK + packaged PWA: delayed settlement loading, no post-pair getter, verified native KIP5 approval, BOTH stale transports recovered, real 21-unit KCC20 covenant review delivered, close/unlock/pending recovery, explicit rejection returned, stale wallet storage rejected, 12 themes at 320–768px. No live or synthetic payment broadcast.'+(realUi?' Actual built GothDAG pairing/progress/URI clearing and server-verified login also passed.':''));
 }
 assert(protocol.some(p=>p==='wallet:wc_approveSession'));for(const c of contexts)await c.close();
}finally{await browser?.close();await new Promise(r=>server.close(r));}
