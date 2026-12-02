import assert from 'node:assert/strict';
import {decode,encode} from './four-fixes-worker-e2e.mjs';
async function start(a,method,args){await a.page.evaluate(({method,args})=>{window.journalResult=undefined;void window.rpc(method,args).then(value=>window.journalResult={value},e=>window.journalResult={error:e.message});},{method,args});}
async function approved(a,method,args){
 await start(a,method,args);await a.page.waitForFunction(()=>window.approvals.length||window.journalResult);
 const approval=await a.page.evaluate(()=>window.approvals.shift());assert(approval,JSON.stringify(await a.page.evaluate(()=>window.journalResult)));
 await a.rpc('approval.answer',{id:approval.id,approved:true,session:true});await a.page.waitForFunction(()=>window.journalResult);return a.page.evaluate(()=>window.journalResult);
}
async function rejected(a,method,args){
 await start(a,method,args);await a.page.waitForFunction(()=>window.approvals.length||window.journalResult);
 assert.equal(await a.page.evaluate(()=>window.approvals.length),0,'Stale/pending requests must not create another approval.');
 assert((await a.page.evaluate(()=>window.journalResult)).error);
}
async function routes(a,chain){
 const state={nonce:0,posts:0,hold:false,entered:false,release:null,receipt:null};
 await a.context.route(/^https:\/\/(?:rpc\.igralabs\.com:8545|evmrpc\.kasplex\.org)\/?$/,async route=>{
  const q=route.request().postDataJSON();
  if(q.method==='eth_estimateGas'&&state.hold){state.hold=false;state.entered=true;await new Promise(r=>state.release=r);}
  if(q.method==='eth_sendRawTransaction'){state.posts++;state.nonce++;return route.fulfill({status:503,body:'synthetic lost acknowledgement'});}
  const values={eth_chainId:'0x'+chain.toString(16),eth_getTransactionCount:'0x'+state.nonce.toString(16),eth_gasPrice:'0x1',eth_estimateGas:'0x5208',eth_getBalance:'0x56bc75e2d63100000',eth_getTransactionReceipt:state.receipt,eth_getTransactionByHash:null};
  assert(q.method in values,q.method);return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({jsonrpc:'2.0',id:q.id,result:values[q.method]})});
 });return state;
}
export async function checkJournalParity({profile,password}){
 for(const [network,chain,other] of [['igra',38833,'kasplex'],['kasplex',202555,'igra']]){
  const a=await profile(false),b=await profile(false);
  try{
   const state=await routes(a,chain);await routes(b,chain);
   await a.rpc('wallet.importPrivateKey',{privateKey:'42'.repeat(32)});await a.rpc('context.set',{network});
   const c=await a.rpc('context'),from=(await a.rpc('wallet.deriveEvmAddress')).address,to='0x'+'22'.repeat(20);
   const p=await a.rpc('evm.prepare',{recipient:to,amount:'1'}),otherPrepared=await a.rpc('evm.prepare',{recipient:to,amount:'2'});
   assert((await approved(a,'evm.submit',{id:p.id})).error);assert.equal(state.posts,1);
   const saved=await a.rpc('transfer.saved'),hash=saved.signed.transactionHash;
   const args={chain:'eip155:'+chain,account:from,method:'eth_sendTransaction',params:[{from,to,value:'0x1',data:'0x'}],origin:'https://fixture.invalid',requestId:'guard:1'};
   await rejected(a,'provider.request',args);
   assert((await approved(a,'evm.submit',{id:otherPrepared.id})).error,'An already prepared form must still hit the shared signer guard.');
   assert.equal(state.posts,1);let entries=Object.values(await a.rpc('wallet.savedSignedOperations')).filter(e=>e.operation==='signEvmTransaction');assert.equal(entries.length,1);
   const request={...JSON.parse(entries[0].request),nonce:1},review=await a.rpc('wallet.prepareEvmTransaction',{request:JSON.stringify(request)});
   const authorizationToken=await a.rpc('wallet.authorizeOperation',{operation:'signEvmTransaction',binding:review.reviewHash,password});
   await assert.rejects(a.rpc('wallet.signEvmTransaction',{request:JSON.stringify(request),reviewHash:review.reviewHash,authorizationToken}),/unresolved L2/);
   const key=`payment.${network}.${c.wallet.id}.${c.address}`;
   await a.rpc('wallet.store.delete',{key});await rejected(a,'provider.request',args);
   await a.rpc('wallet.store.write',{key,value:JSON.stringify(saved)});
   const token=await a.rpc('wallet.authorizeOperation',{operation:'exportEncryptedBackup',binding:c.wallet.address,password});
   const backup=await a.rpc('wallet.exportEncryptedBackup',{authorizationToken:token,password}),payload=await decode(backup,password);
   assert.equal(payload.evmProvider.length,1);assert.equal(payload.evmProvider[0].completed,false);assert.deepEqual(payload.evmProvider[0].signed,saved.signed);
   // New export -> native export schema -> PWA: ordinary payments are explicit,
   // and the original opaque data stays available for PWA-only recovery.
   const projection=structuredClone(payload);delete projection.pwaRecovery;
   await b.rpc('wallet.restoreEncryptedBackup',{backup:JSON.stringify(await encode(projection,password)),password});await b.rpc('context.set',{network});
   assert.equal((await b.rpc('context')).address,c.address);assert.deepEqual((await b.rpc('transfer.saved')).signed,saved.signed);
   await rejected(b,'provider.request',args);await b.rpc('wallet.lock');await b.rpc('wallet.unlock',{password});await rejected(b,'provider.request',args);
   state.receipt={transactionHash:hash,blockHash:'0x'+'ab'.repeat(32),blockNumber:'0x1',status:'0x1'};
   // A real exact receipt, not submission, permits the next dApp signature.
   assert((await approved(a,'provider.request',args)).error);assert.equal(state.posts,2);
   entries=Object.values(await a.rpc('wallet.savedSignedOperations')).filter(e=>e.operation==='signEvmTransaction');assert.equal(entries.length,2);
   console.log('JOURNAL '+network+': ordinary/dApp/prepared-form/direct-core/crash-gap guards, unchanged signed bytes, explicit interoperable backup, normal-Send restore + lock/reopen, exact receipt then next dApp passed.');
  }finally{await a.close();await b.close();}
  for(const mutation of ['network','lock','wallet']){
   const local=await profile(false);const state=await routes(local,chain);
   try{
    await local.rpc('wallet.importPrivateKey',{privateKey:'42'.repeat(32)});await local.rpc('context.set',{network});
    const from=(await local.rpc('wallet.deriveEvmAddress')).address,to='0x'+'22'.repeat(20);state.hold=true;
    await start(local,'provider.request',{chain:'eip155:'+chain,account:from,method:'eth_sendTransaction',params:[{from,to,value:'0x1'}],origin:'https://fixture.invalid',requestId:'stale:'+mutation});
    for(let n=0;n<200&&!state.entered;n++)await new Promise(r=>setTimeout(r,10));assert(state.entered);
    if(mutation==='network')await local.rpc('context.set',{network:other});
    if(mutation==='lock'){await local.rpc('wallet.lock');await local.rpc('wallet.unlock',{password});}
    if(mutation==='wallet')await local.rpc('wallet.importPrivateKey',{privateKey:'43'.repeat(32)});
    state.release();await local.page.waitForFunction(()=>window.journalResult||window.approvals.length);
    assert.equal(await local.page.evaluate(()=>window.approvals.length),0);assert((await local.page.evaluate(()=>window.journalResult)).error);
    assert.equal(state.posts,0);assert.equal(Object.values(await local.rpc('wallet.savedSignedOperations')).filter(e=>e.operation==='signEvmTransaction').length,0);
    console.log('CONTEXT '+network+' / '+mutation+': delayed gas reply cannot revive approval, signature, journal write or broadcast.');
   }finally{state.release?.();await local.close();}
  }
 }
 // An actual previous-release worker, not a fabricated old parser fixture.
 const legacy=await profile(false,true);
 try{
  await routes(legacy,38833);await legacy.rpc('wallet.importPrivateKey',{privateKey:'42'.repeat(32)});await legacy.rpc('context.set',{network:'igra'});
  const before=await legacy.rpc('context'),p=await legacy.rpc('evm.prepare',{recipient:'0x'+'22'.repeat(20),amount:'1'});
  assert((await approved(legacy,'evm.submit',{id:p.id})).error);const saved=await legacy.rpc('transfer.saved');
  let token=await legacy.rpc('wallet.authorizeOperation',{operation:'exportEncryptedBackup',binding:before.wallet.address,password});
  const old=await decode(await legacy.rpc('wallet.exportEncryptedBackup',{authorizationToken:token,password}),password);assert.equal(old.evmProvider.length,1);
  await legacy.upgrade();await legacy.rpc('context.set',{network:'igra'});
  assert.equal((await legacy.rpc('context')).address,before.address);assert.deepEqual((await legacy.rpc('transfer.saved')).signed,saved.signed);
  token=await legacy.rpc('wallet.authorizeOperation',{operation:'exportEncryptedBackup',binding:before.wallet.address,password});
  const now=await decode(await legacy.rpc('wallet.exportEncryptedBackup',{authorizationToken:token,password}),password);assert.equal(now.evmProvider.length,1);assert.deepEqual(now.evmProvider[0].signed,saved.signed);
  console.log('LEGACY actual previous-release same-vault upgrade: explicit normal L2 recovery and opaque journal retained, without changed wallet/address/transaction bytes.');
 }finally{await legacy.close();}
}
