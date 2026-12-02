import assert from 'node:assert/strict';import fs from 'node:fs';
const fixture=JSON.parse(fs.readFileSync(new URL('../../../crates/kaspa_secure_core/src/fixtures/braid-tn10-kas-buy.json',import.meta.url)));
export async function checkDexRecoveryWorker({profile,phrase,password}){
 const f=await profile(false),{context,rpc}=f;
 try{
  await rpc('wallet.importWallet',{phrase});const c=await rpc('context'),address=c.address;
  const owner=Buffer.from((await rpc('wallet.publicKey',{address})).publicKey,'hex').toString('hex');
  const dep='11'.repeat(32),refund='22'.repeat(32),ctx=structuredClone(fixture.tradeSummary);
  ctx.terms.recipient=owner;ctx.terms.refund=owner;ctx.terms.midMin='0';
  ctx.fromId='0'.repeat(64);ctx.toId='3cb7bd371ea2014af95f3471d2995ede8ffbde454d3a37e3b566880daf011c5a';ctx.minimumOut='100';ctx.amountIn='1000000000';
  let offline=false,accepted=true,posts=0;
  const tx={transaction_id:refund,is_accepted:true,inputs:[{previous_outpoint_hash:dep,previous_outpoint_index:0}],outputs:[{script_public_key:'20'+owner+'ac',amount:'999000000'}]};
  const handler=route=>{const req=route.request(),u=new URL(req.url());if(req.method()!=='GET'){posts++;return route.abort();}let body,status=200;
   if(u.pathname.endsWith('/status')){body=offline?{error:'offline'}:{ref:'fixture-braid-refund',state:'deposited'};if(offline)status=503;}
   else if(u.pathname.endsWith('/full-transactions'))body=accepted?[tx]:[];
   else if(u.pathname.endsWith('/transactions/'+refund))body={...tx,is_accepted:accepted};
   else if(u.pathname.endsWith('/info/blockdag'))body={virtualDaaScore:'700000000'};
   else return route.fallback();
   return route.fulfill({status,headers:{'access-control-allow-origin':'*'},contentType:'application/json',body:JSON.stringify(body)});
  };
  await context.route('**/*',handler);
  const key='braid_mainnet_receipts_v1_'+address;
  const receipt={ref:'fixture-braid-refund',address,network:'mainnet',transactionId:dep,depositCoinIndex:0,depositCoinValue:'1000000000',context:ctx,state:'deposited',signed:{0:'public-fixture-only'}};
  for(const apiOffline of [false,true]){
   offline=apiOffline;await rpc('wallet.store.write',{key,value:JSON.stringify([receipt])});
   const result=await rpc('dex',{venue:'braid',action:'status',args:{id:receipt.ref}});
   assert.equal(result.state,'refunded');assert.equal(result.verifiedFinal,true);assert.equal(result.status.refund.txid,refund);assert.deepEqual(result.signed,receipt.signed);
  }
  accepted=false;await rpc('wallet.store.write',{key,value:JSON.stringify([receipt])});
  const pending=await rpc('dex',{venue:'braid',action:'status',args:{id:receipt.ref}});
  assert.notEqual(pending.verifiedFinal,true);assert.equal(pending.recoveryAvailable,true);assert.deepEqual(pending.signed,receipt.signed);assert.equal(posts,0);
  console.log('ACTUAL packaged Braid planner/worker: stale status and failed API reconcile the exact accepted refund; missing proof stays pending/recoverable. No signing or broadcast.');
 }finally{await f.close();}
}
