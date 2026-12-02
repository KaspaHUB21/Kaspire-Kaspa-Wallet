import assert from 'node:assert/strict';
export async function checkSavedDexFixesWorker({profile,phrase}){
 const f=await profile(false),{context,page,rpc}=f;
 try{
  await rpc('wallet.importWallet',{phrase});const {address}=await rpc('context'),id='ab'.repeat(32),cid='cd'.repeat(32);let writes=0,accepted=true;
  const handler=route=>{
   const req=route.request(),url=new URL(req.url());if(req.method()!=='GET'){writes++;return route.abort();}
   if(url.pathname.includes('/transactions/')){const tx=url.pathname.split('/').at(-1),found=accepted&&tx===id;return route.fulfill({status:found?200:404,contentType:'application/json',body:JSON.stringify(found?{transaction_id:tx,is_accepted:true}:{})});}
   return route.fallback();
  };await context.route('**/*',handler);
  const forgeKey='kasforge_mainnet_orders_v1_'+address,draft={buildId:'expired-unsigned-fixture',address,network:'mainnet',state:'prepared',requestExpired:true,stepSubmit:false,signed:[],signedWrpc:[],requests:[{}],reviews:[{}],transactionIds:['11'.repeat(32)]};
  await rpc('wallet.store.write',{key:forgeKey,value:JSON.stringify([draft])});
  const cancelled=await rpc('dex',{venue:'kasforge',action:'recover',args:{id:draft.buildId}});
  assert.equal(cancelled.finalVerified,true);assert.equal(cancelled.state,'cancelled');assert.equal(cancelled.retiredReason,'unsigned-plan-cancelled');assert.deepEqual(cancelled.signed,[]);
  const retained=JSON.parse(await rpc('wallet.store.read',{key:forgeKey}));assert.equal(retained[0].buildId,draft.buildId);assert.equal(retained[0].finalVerified,true);
  const partial={...draft,buildId:'partial-preparation-fixture',requestExpired:false,stepSubmit:true,signed:['saved-public-signature'],signedWrpc:['saved-public-wire'],requests:[{},{}],reviews:[{},{}],transactionIds:['22'.repeat(32),'33'.repeat(32)]};
  await rpc('wallet.store.write',{key:forgeKey,value:JSON.stringify([partial])});
  const waiting=await rpc('dex',{venue:'kasforge',action:'status',args:{id:partial.buildId}});assert.equal(waiting.status.status,'preparation-pending');assert.deepEqual(waiting.signed,partial.signed);assert.notEqual(waiting.finalVerified,true);
  const kronKey='platform.kronSwapRecoveryV1:'+address,receipt={address,transactionId:id,timestamp:1,token:{covenantId:cid,ticker:'KRON',decimals:0},summary:{side:'buy',tokenAmount:'3308',grossKasSompi:'2500000000',netKasSompi:'2540000000'},signedTxJson:'{"inputs":[]}'};
  await rpc('wallet.store.write',{key:kronKey,value:JSON.stringify(receipt)});
  const done=await rpc('kron.status',{id});assert.equal(done.confirmed,true);assert.equal(done.state,'confirmed');assert.equal(done.network,'mainnet');assert.equal(done.token.decimals,0);assert.equal(done.summary.tokenAmount,'3308');assert.equal(await rpc('wallet.store.read',{key:kronKey}),null);
  const history=await rpc('kron.context');assert.equal(history.activity.length,1);assert.equal(history.activity[0].displayAmount,'3,308');assert.equal(history.activity[0].rawJson.summary.grossKasSompi,'2500000000');
  assert.equal((await rpc('kron.status',{id})).confirmed,true);
  const different={...receipt,transactionId:'ef'.repeat(32)};await rpc('wallet.store.write',{key:kronKey,value:JSON.stringify(different)});
  const old=await rpc('kron.status',{id});assert.equal(old.transactionId,id);assert.equal(old.confirmed,true);assert.equal(JSON.parse(await rpc('wallet.store.read',{key:kronKey})).transactionId,different.transactionId);
  accepted=false;assert.equal((await rpc('kron.status',{id})).confirmed,false);assert.equal((await rpc('kron.status',{id})).state,'unknown');
  await assert.rejects(rpc('kron.status',{id:'44'.repeat(32)}),/unavailable/);assert.equal(writes,0);assert.equal(await page.evaluate(()=>window.approvals.length),0);
  console.log('ACTUAL saved DEX worker: expired unsigned Forge draft cancelled without signing/broadcast, partial preparation retained, KRON node-confirmed completion/history/metadata and exact old-vs-pending identity passed.');
 }finally{await f.close();}
}
