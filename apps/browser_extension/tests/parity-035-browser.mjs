// Actual released-shape Chromium package. Disposable fixture keys, no external
// network; the synthetic node accepts only an already saved exact transaction.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {secureCore} from './generated/secretInputs.mjs';

const fixture=JSON.parse(await readFile(process.env.KASPIRE_NATIVE_VAULT_FIXTURE,'utf8'));
const legacy=fixture.cases.find(c=>c.request.action==='create'&&c.request.terms.kind==='timeLock'&&!c.request.terms.openingHash);
const owner=legacy.request.sender,password=Array.from(new TextEncoder().encode(fixture.password));
const scratch=await mkdtemp(join(tmpdir(),'kaspire035-')),extension=join(scratch,'extension');
execFileSync('unzip',['-q',resolve(process.argv[2]),'-d',extension]);
const port=9363,server=`http://127.0.0.1:${port}`;
const startup=[];
const display=':84',xvfb=spawn('Xvfb',[display,'-screen','0','1366x900x24','-nolisten','tcp'],{stdio:['ignore','ignore','pipe']});
xvfb.stderr.on('data',data=>{if(startup.length<30)startup.push(String(data));});
await delay(250);
const child=spawn('chromium',['--no-sandbox','--disable-gpu','--disable-background-networking','--no-first-run',
  `--user-data-dir=${join(scratch,'profile')}`,`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,
  `--remote-debugging-port=${port}`,'about:blank'],{stdio:['ignore','ignore','pipe'],env:{...process.env,DISPLAY:display}});
child.stderr.on('data',data=>{if(startup.length<30)startup.push(String(data));});
const targets=async()=>await (await fetch(server+'/json/list')).json();
function cdp(ws,method,params={}){
  return new Promise((ok,fail)=>{
    const socket=new WebSocket(ws),timer=setTimeout(()=>{socket.close();fail(Error(method+' timed out'));},20000);
    socket.onopen=()=>socket.send(JSON.stringify({id:1,method,params}));
    socket.onerror=()=>{clearTimeout(timer);fail(Error(method+' connection failed'));};
    socket.onmessage=({data})=>{const r=JSON.parse(data);if(r.id!==1)return;clearTimeout(timer);socket.close();r.error?fail(Error(JSON.stringify(r.error))):ok(r.result);};
  });
}
async function ev(ws,expression){
  const r=await cdp(ws,'Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);
  return r.result?.value;
}
async function until(read,label){
  for(let i=0;i<140;i++){try{const v=await read();if(v)return v;}catch{}await delay(100);}
  throw Error('Timed out: '+label);
}
const j=JSON.stringify;
try{
  const worker=await until(async()=>(await targets()).find(x=>x.type==='service_worker'),'worker').catch(async error=>{
    console.error(startup.join(''),await targets().catch(()=>[]));throw error;
  });
  const w=worker.webSocketDebuggerUrl,base=new URL('.',worker.url).href;
  await ev(w,`(()=>{
    const original=globalThis.fetch, owner=${j(owner)}, funding=${legacy.request.fundingUtxosJson};
    const pre=${j(legacy.review.record)};
    const txs=new Map(),outputs=new Map();
    globalThis.parity={daa:2000,broadcasts:[],txs,outputs};
    function live(record,id){
      outputs.set(record.vaultAddress,[{outpoint:{transactionId:id,index:0},utxoEntry:{amount:String(record.amountSompi),blockDaaScore:2001,isCoinbase:false,scriptPublicKey:{version:0,scriptPublicKey:record.scriptPublicKey}}}]);
      txs.set(id,{transaction_id:id,is_accepted:true,outputs:[{index:0,covenant_id:record.covenantId,script_public_key:record.scriptPublicKey,amount:String(record.amountSompi)}]});
    }
    live(pre,pre.transactionId);
    globalThis.fetch=async (input,opts)=>{
      const url=String(input);if(url.startsWith('chrome-extension:'))return original(input,opts);
      if(url.endsWith('/covenant-broadcast')){
        const signed=JSON.parse(opts.body).signedTxJson,id=JSON.parse(signed).id;
        const {covenantVaultsV1:journals}=await chrome.storage.local.get('covenantVaultsV1');
        const item=journals?.find(x=>x.pending?.transactionId===id);
        if(!item||item.pending.wrpcJson!==signed)throw Error('Missing matching saved transaction');
        parity.broadcasts.push({id,action:item.pending.action});
        if(item.pending.action==='create')live(item.record,id);
        else {outputs.delete(item.record.vaultAddress);txs.set(id,{transaction_id:id,is_accepted:true,outputs:[]});}
        return Response.json({txId:id});
      }
      const p=decodeURIComponent(new URL(url).pathname);
      if(p.endsWith('/info/blockdag'))return Response.json({networkName:'kaspa-mainnet',virtualDaaScore:parity.daa});
      if(p.endsWith('/utxos'))return Response.json(p.includes(owner)?funding:outputs.get(p.split('/').at(-2))??[]);
      if(p.includes('/transactions/')){const t=txs.get(p.split('/').at(-1));return t?Response.json(t):Response.json({}, {status:404});}
      if(p.includes('/full-transactions'))return Response.json([]);
      if(p.endsWith('/balance'))return Response.json({balance:10000000000});
      if(p.endsWith('/info/price'))return Response.json({price:0.03});
      return Response.json({}, {status:503});
    };return true;
  })()`);
  const open=async(file)=>{const r=await fetch(server+'/json/new?'+encodeURIComponent(base+file),{method:'PUT'});return (await r.json()).webSocketDebuggerUrl;};
  const ui=await open('wallet.html');
  const value=(cmd,args={})=>`chrome.runtime.sendMessage(${j({channel:'wallet',command:cmd,...args})})`;
  const rpc=async(cmd,args={},page=ui)=>{
    const result=await ev(page,value(cmd,args));if(result.error)throw Error(result.error.message);return result.result;
  };
  const click=(selector,page=ui)=>ev(page,`document.querySelector(${j(selector)}).click();true`);
  await until(()=>ev(ui,'!!document.querySelector("#first-key")'),'wallet setup');
  await rpc('createPrivateKey',{privateKey:legacy.secret.slice(8),password:'Disposable wallet fixture password',name:'Test fixture'});
  const plan={sender:owner,operation:{covenantId:'e'.repeat(64),recipient:owner,amount:'4'},reviewHash:'a'.repeat(64),createdAt:Date.now(),nextStep:0,
    transactions:[{transactionId:'b'.repeat(64),signedTxJson:'not-a-network-transaction'}]};
  await ev(ui,`chrome.storage.local.set({pendingKcc20Plans:{[${j(owner)}]:${j(plan)},other:{sender:"other"}}})`);
  for(const [index,theme] of ['midnight','emerald','amethyst','sakura','crimson','phoenix','cypherpunk','hub21','glacier','neptune','cosmic'].entries()){
    const file=index%2?'sidepanel.html':'wallet.html';
    await rpc('setSettings',{settings:{theme}});
    const page=await open(file);
    await cdp(page,'Emulation.setDeviceMetricsOverride',{width:file==='wallet.html'?420:320,height:680,deviceScaleFactor:1,mobile:false});
    await until(()=>ev(page,'!!document.querySelector(".pending-kcc20-card .outline")'),'saved plan with abort button');
    await click('.pending-kcc20-card .outline',page);
    await until(()=>ev(page,'!!document.querySelector("dialog[open]")'),'hard abort confirmation');
    assert.match(await ev(page,'document.querySelector("dialog").innerText'),/paying again can charge you twice/);
    assert.equal(await ev(page,'document.documentElement.dataset.theme'),theme);
    assert(await ev(page,'(()=>{const d=document.querySelector("dialog");const r=d.getBoundingClientRect();return r.left>=0 && r.right<=innerWidth+1 && d.scrollWidth<=d.clientWidth+1;})()'),theme+' abort fits its surface');
    await click('dialog button:first-child',page);
    assert((await rpc('status')).pendingKcc20Plan);
    const tab=(await targets()).find(x=>x.webSocketDebuggerUrl===page);
    if(tab)await fetch(server+'/json/close/'+tab.id);
  }
  await cdp(ui,'Page.reload');
  await until(()=>ev(ui,'!!document.querySelector(".pending-kcc20-card .outline")'),'reopened saved transfer');
  await click('.pending-kcc20-card .outline');
  await click('dialog .vault-actions button:nth-child(2)');
  await until(async()=>!(await rpc('status')).pendingKcc20Plan,'journal deleted');
  assert.equal(await ev(ui,`chrome.storage.local.get('pendingKcc20Plans').then(x=>x.pendingKcc20Plans.other.sender)`),'other');
  assert.equal(await ev(w,'parity.broadcasts.length'),0,'Abort cannot broadcast');
  await assert.rejects(rpc('resumeKcc20Plan'),/No saved/);
  await cdp(ui,'Page.reload');
  await until(()=>ev(ui,'!!document.querySelector("#vaults")&&!document.querySelector(".pending-kcc20-card")'),'no stale plan after reopening');

  const savePassword=()=>password.slice();
  const submit=async(args,allow)=>{
    await ev(ui,`window.parityResult=null;${value('covenantVaultSubmit',args)}.then(r=>window.parityResult=r);true`);
    const approval=await until(()=>rpc('pendingApproval'),'native vault review');
    await rpc('resolveWalletApproval',{id:approval.id,approved:allow});
    const result=await until(()=>ev(ui,'window.parityResult'),'vault result');
    if(result.error)throw Error(result.error.message);
    return result.result;
  };
  const draft=await rpc('covenantVaultPrepare',{action:'create',kind:'timeLock',name:'Vaults 2.0 fixture',amount:'1',deadline:5000});
  assert.equal(draft.review.record.protocol,'kaspire-covenant-vault-v2');
  assert.match(draft.review.record.terms.openingHash,/^[a-f0-9]{64}$/);
  await assert.rejects(rpc('covenantVaultSubmit',{id:draft.id,recoverySaved:true}),/Verify the exact/);
  const {envelope}=await rpc('covenantVaultExport',{id:draft.id,password:savePassword()});
  assert.equal(JSON.parse(envelope).format,'kaspire-vault-recovery-pq-v1');
  assert(!envelope.includes('openingSecret'));
  if(process.env.KASPIRE_IOS_CORE){
    const ios=await import(pathToFileURL(join(process.env.KASPIRE_IOS_CORE,'kaspa_secure_core.mjs')));
    const loaded=await ios.default({module_or_path:await readFile(join(process.env.KASPIRE_IOS_CORE,'kaspa_secure_core_bg.wasm'))});
    const imported=JSON.parse(secureCore(ios,loaded.memory).openVaultRecovery(Uint8Array.from(savePassword()),envelope));
    assert.equal(imported.covenantId,draft.review.covenantId);
    assert.equal(imported.terms.openingHash,draft.review.record.terms.openingHash);
    console.log('The shipped iOS WASM core opens the extension-exported Vaults 2.0 file.');
  }
  await assert.rejects(rpc('covenantVaultVerifyBackup',{id:draft.id,envelope:envelope+'x'}),/exact recovery file/);
  await rpc('covenantVaultVerifyBackup',{id:draft.id,envelope});
  const funded=await submit({id:draft.id,recoverySaved:true},true);
  if(!funded.confirmed){
    const refreshed=await rpc('covenantVaultRefresh');
    console.error('Vault confirmation diagnostic:',refreshed.error,refreshed.items.map(x=>[x.record.status,x.pending?.submitted]));
  }
  assert.equal(funded.confirmed,true);
  await ev(w,'parity.daa=6000;true');
  const release=await rpc('covenantVaultPrepare',{action:'release',covenantId:draft.review.covenantId});
  await assert.rejects(rpc('covenantVaultSubmit',{id:release.id,password:savePassword().map(()=>111)}));
  assert.equal((await submit({id:release.id,password:savePassword()},true)).confirmed,true);
  const imported=await rpc('covenantVaultImport',{envelope:j(legacy.review.record)});
  assert.equal(imported.protocol,'kaspire-covenant-vault-v1');
  await rpc('covenantVaultRefresh');
  const old=await rpc('covenantVaultPrepare',{action:'release',covenantId:imported.covenantId});
  assert.equal((await submit({id:old.id},true)).confirmed,true);
  assert.deepEqual(await ev(w,'parity.broadcasts.map(x=>x.action)'),['create','release','release']);
  console.log('Packaged Chromium: narrow theme abort/cancel/reopen; zero abort broadcasts; protected create/readback/release and password-free legacy spend.');
}finally{
  child.kill('SIGTERM');xvfb.kill('SIGTERM');await delay(750);await rm(scratch,{recursive:true,force:true,maxRetries:5,retryDelay:120});
}
