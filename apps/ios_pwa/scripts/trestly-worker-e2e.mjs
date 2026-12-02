import assert from 'node:assert/strict';import fs from 'node:fs';
const fixture=JSON.parse(fs.readFileSync(new URL('../../../crates/kaspa_secure_core/src/trestly_mainnet_pool_fixture.json',import.meta.url)));
const tokenId='50b3477e7368d0c5bfbd64483b4607350ec411377972f33e40b2d4b6d1513fd3',poolId='28e7758e6fc0e2054cceb7f87f9da44a53accfa0a1795c8075c80fb99c83aaad';
export async function checkTrestlyWorker({profile,phrase,password}){
 const f=await profile(false),{context,page,rpc}=f;
 try{
  await rpc('wallet.importWallet',{phrase});const {address}=await rpc('context'),owner=(await rpc('wallet.publicKey',{address})).publicKey;
  const poolState=fixture.pool.state,payerState={amount:1234567,owner,ownerScheme:0,borrowScheme:0,borrowGuard:'00'.repeat(32),extensionCommitment:'00'.repeat(32)};
  const d=await rpc('wallet.describeTrestly',{request:JSON.stringify({poolState,payerState})});
  const coin=(id,amount,scriptPublicKey,covenantId)=>({transactionId:id.repeat(32),index:0,amount,scriptPublicKey,blockDaaScore:1000,isCoinbase:false,covenantId});
  const pool=coin('11',d.poolAmount,d.poolScript,poolId),reserve=coin('22',150000000,d.reserveScript,tokenId),payer=coin('33',150000000,d.payerScript,tokenId),funding=coin('44',200000000000,'000020'+owner+'ac',null);
  const utxo=u=>({outpoint:{transactionId:u.transactionId,index:u.index},utxoEntry:{...u,scriptPublicKey:{version:0,scriptPublicKey:u.scriptPublicKey.slice(4)}}});
  let partial=false,failBalance=false,unsafe=false,unsafeClock=false,stale=false,mode='unknown',accepted=new Set(),posted=[],delayBalance=0,mempoolChecks=0;
  const json=(route,value,status=200)=>route.fulfill({status,headers:{'access-control-allow-origin':'*'},contentType:'application/json',body:JSON.stringify(value)});
  const handler=async route=>{
   const req=route.request(),u=new URL(req.url()),p=u.pathname;
   if(u.hostname==='api.trestly.io'){
    assert.equal(req.method(),'GET');assert(!req.headers().cookie&&!req.headers().authorization);
    if(p.endsWith('/status'))return json(route,{network:'mainnet',kaspa:{covenantId:tokenId,poolId}});
    if(p.endsWith('/pool'))return json(route,{pool:{utxo:pool,state:poolState},reserve:{utxo:reserve}});
    if(p.endsWith('/tokens')){if(delayBalance)await new Promise(r=>setTimeout(r,delayBalance));return json(route,failBalance?{error:'Unavailable'}:{states:[{utxo:payer,state:payerState}],unread:partial?[{id:'unread'}]:[],stale:false,truncated:false},failBalance?503:200);}
   }
   if(p.startsWith('/native-kusdt/')){
    assert(!req.headers().cookie&&!req.headers().authorization);
    if(req.method()==='POST'){
     assert.equal(p,'/native-kusdt/submit');const body=req.postDataJSON(),signed=await rpc('wallet.savedSignedOperations'),entry=signed[body.transactionId],pending=JSON.parse(await rpc('wallet.store.read',{key:'trestly.pending.v1.'+address}));
     assert.equal(entry.operation,'signTrestly');assert.equal(body.transactionJson,entry.result.wrpcJson);assert.equal(pending.wrpcJson,body.transactionJson);assert.equal(pending.transactionId,body.transactionId);
     assert(JSON.parse(body.transactionJson).inputs.every(i=>i.computeBudget>0));assert(!body.transactionJson.includes('private:'));
     posted.push(body);accepted.add(body.transactionId);return json(route,{status:'submitted',transactionId:body.transactionId});
    }
    const id=p.split('/').at(-1);if(mode==='mempool'&&++mempoolChecks>=3)accepted.add(id);return json(route,{transactionId:id,status:accepted.has(id)?'confirmed':mode});
   }
   if(u.hostname==='kaspire.kaslab.space'&&p.startsWith('/api/local-node/')){
    assert.equal(req.method(),'GET');
    if(p.endsWith('/fee-estimate'))return json(route,{priorityBucket:{feerate:100}});
    if(p.endsWith('/blockdag'))return route.fulfill({status:200,contentType:'application/json',body:'{"difficulty":1.5888454622399722e+16,"virtualDaaScore":'+(unsafeClock?'9007199254740993':'"2010"')+'}'});
    if(p.endsWith('/utxos')){
     if(unsafe)return route.fulfill({status:200,contentType:'application/json',body:'[{"utxoEntry":{"amount":9007199254740993}}]'});
     const a=decodeURIComponent(p.split('/').at(-2)),c=a===address?funding:a===d.poolAddress?pool:a===d.reserveAddress?reserve:a===d.payerAddress?payer:null;
     return json(route,c&&!stale?[utxo(c)]:[]);
    }
    const id=p.split('/').at(-1);if(p.includes('/transactions/'))return json(route,id===funding.transactionId?{transaction_id:id,is_accepted:true,outputs:[{index:0,amount:funding.amount,covenant_id:null}]}:accepted.has(id)?{transaction_id:id,is_accepted:true}:{},id===funding.transactionId||accepted.has(id)?200:404);
   }
   return route.fallback();
  };
  await context.route('**/*',handler);
  const dex=(action,args={})=>rpc('dex',{venue:'trestly',action,args});
  await rpc('context.set',{network:'testnet-10'});await assert.rejects(dex('quote',{side:'buy',amount:'1'}),/Mainnet/);await rpc('context.set',{network:'mainnet'});
  assert.equal((await dex('context')).pending,null);
  const balance=await dex('balance');assert.equal(balance.maximumAmount,'1.234567');assert.equal(balance.verifiedRaw,'1234567');assert.equal(balance.complete,true);
  partial=true;assert.equal((await dex('balance')).complete,false);partial=false;
  failBalance=true;await assert.rejects(dex('balance'),/unavailable/);failBalance=false;
  delayBalance=1200;assert.equal((await dex('balance')).maximumAmount,'1.234567');delayBalance=0;
  unsafe=true;await assert.rejects(dex('quote',{side:'buy',amount:'1'}),/exact browser integer/);unsafe=false;
  unsafeClock=true;await assert.rejects(dex('quote',{side:'buy',amount:'1'}),/Invalid exact native swap node clock/);unsafeClock=false;
  stale=true;await assert.rejects(dex('quote',{side:'buy',amount:'1'}),/changed/);stale=false;
  const start=async action=>page.evaluate(action=>{window.trestlyOutcome=undefined;window.trestlyTask=window.rpc('dex',action).then(value=>({value}),error=>({error:error.message})).then(value=>window.trestlyOutcome=value);},action);
  const answer=async approved=>{await page.waitForFunction(()=>window.approvals.length||window.trestlyOutcome);const approval=await page.evaluate(()=>window.approvals.shift());assert(approval,JSON.stringify(await page.evaluate(()=>window.trestlyOutcome)));assert.equal(approval.operation,'signTrestly');assert.equal(approval.review.profile,'trestly-mainnet-v2');await rpc('approval.answer',{id:approval.id,approved,...(approved?{session:true}:{})});return approval;};
  let q=await dex('quote',{side:'buy',amount:'250'});assert.equal(q.review.amountIn,'25000000000');
  q=await dex('quote',{side:'buy',amount:'1,25'});assert.equal(q.review.amountIn,'125000000');await start({venue:'trestly',action:'submit',args:{id:q.id}});await answer(false);await page.waitForFunction(()=>window.trestlyOutcome);assert.match((await page.evaluate(()=>window.trestlyOutcome)).error,/rejected/);assert.equal(Object.keys(await rpc('wallet.savedSignedOperations')).length,0);
  q=await dex('quote',{side:'sell',amount:balance.maximumAmount});assert.equal(q.review.amountIn,'1234567');await dex('prepare',{id:q.id});await start({venue:'trestly',action:'submit',args:{id:q.id}});const approval=await answer(true);assert.equal(approval.review.side,'sell');await page.waitForFunction(()=>window.trestlyOutcome);assert.match((await page.evaluate(()=>window.trestlyOutcome)).error,/temporarily unavailable/);assert.equal(posted.length,0);
  const saved=(await dex('context')).pending;assert.equal(saved.review.amountIn,'1234567');await assert.rejects(dex('quote',{side:'buy',amount:'1'}),/saved swap/);
  // Simulate the receipt-save interruption; the separate runtime signature is
  // authoritative and recreates the exact receipt before any network write.
  await rpc('wallet.store.delete',{key:'trestly.pending.v1.'+address});assert.equal((await dex('context')).pending.wrpcJson,saved.wrpcJson);
  await rpc('wallet.lock');await rpc('wallet.unlock',{password});assert.equal((await dex('context')).pending.transactionId,saved.transactionId);
  await assert.rejects(dex('resume'),/temporarily unavailable/);assert.equal(posted.length,0);assert.equal(await page.evaluate(()=>window.approvals.length),0);
  mode='not_seen';const sell=await dex('resume');assert.equal(sell.status,'confirmed');assert.equal(posted.length,1);assert.equal(posted[0].transactionJson,saved.wrpcJson);assert.equal((await dex('context')).pending,null);assert.equal((await rpc('wallet.savedSignedOperations'))[saved.transactionId].confirmed,true);
  // A new BUY uses the same native engine, one authorization, exact same relay.
  q=await dex('quote',{side:'buy',amount:'1'});await start({venue:'trestly',action:'submit',args:{id:q.id}});await answer(true);await page.waitForFunction(()=>window.trestlyOutcome);const buy=await page.evaluate(()=>window.trestlyOutcome);assert(!buy.error,buy.error);assert.equal(buy.value.status,'confirmed');assert.equal(posted.length,2);assert.equal(await page.evaluate(()=>window.approvals.length),0);
  mode='mempool';q=await dex('quote',{side:'buy',amount:'1.01'});await start({venue:'trestly',action:'submit',args:{id:q.id}});await answer(true);await page.waitForFunction(()=>window.trestlyOutcome);const known=await page.evaluate(()=>window.trestlyOutcome);assert(!known.error,known.error);assert.equal(known.value.status,'confirmed');assert.equal(posted.length,2,'Known mempool transaction must not be resubmitted.');assert.equal(await page.evaluate(()=>window.approvals.length),0);
  const watch=await profile(false);
  try{await watch.rpc('wallet.createWatch',{address});await watch.context.route('**/*',handler);const quote=await watch.rpc('dex',{venue:'trestly',action:'quote',args:{side:'buy',amount:'1.03'}});await assert.rejects(watch.rpc('dex',{venue:'trestly',action:'submit',args:{id:quote.id}}),/cannot sign/);assert.equal(await watch.page.evaluate(()=>window.approvals.length),0);assert.equal(posted.length,2);}finally{await watch.close();}
  console.log('ACTUAL native kUSDT worker + Android Dart planner + Rust WASM: buy/sell/MAX, partial/failed/slow balance, stale proofs/unsafe integers, denied approval, one approval per swap, watch-only blocked before approval, durable exact-wire relay, interrupted receipt, lock/reopen, mempool no-resend and same-transaction resume passed. No live payments.');
 }finally{await f.close();}
}
