import assert from 'node:assert/strict';
import {p2shCoin} from './p2sh-core-vectors.mjs';
export async function checkP2shWorker({profile,phrase,password}){
 console.log('P2SH fixture: opening isolated worker profile.');
 const f=await profile(false),{context,page,rpc}=f;
 try{
  console.log('P2SH fixture: worker ready, importing public test seed.');await rpc('wallet.importWallet',{phrase});const root=await rpc('context'),addresses=await rpc('wallet.deriveHiddenKas',{branch:0,start:0,count:2});
  assert.notEqual(addresses[0].address,root.address);assert.deepEqual((await rpc('wallet.hiddenKasState')).exposed,[]);
  const change=(await rpc('wallet.deriveHiddenKas',{branch:1,start:0,count:1}))[0];
  let coins=[p2shCoin(addresses[0].address)],accepted=false,offline=false,badFee=false,failHistory=false,failActivity=false,paged=false,limited=1,delay=0,gets=0;const posts=[];
  const historyRow=i=>({transaction_id:(1000+i).toString(16).padStart(64,'0'),is_accepted:true,block_time:1000-i,inputs:i===0?[{previous_outpoint_address:addresses[0].address,previous_outpoint_amount:'1000000000'}]:[],outputs:[{script_public_key_address:i===0?change.address:addresses[0].address,amount:i===0?'100000000':'10000'}]});
  const json=(route,value,status=200,headers={})=>route.fulfill({status,contentType:'application/json',headers,body:JSON.stringify(value)});
  await context.route('https://kaspire.kaslab.space/**',async route=>{
   const req=route.request(),url=new URL(req.url()),p=url.pathname;
   if(req.method()==='POST'){
    assert.equal(p,'/api/transactions');const saved=await rpc('wallet.hiddenKasState');assert(saved.pending,'Signature must be durable BEFORE network writes');assert(saved.exposed.includes('1:0'));assert.equal(req.postData(),saved.pending.submitJson);posts.push(req.postData());return json(route,{error:'Disposable fixture refuses every payment'},400);
   }
   gets++;if(offline)return json(route,{error:'Offline fixture'},503);
   if(limited-->0)return json(route,{},429,{'retry-after':'0'});
   if(p.endsWith('/fee-estimate'))return json(route,badFee?{}:{priorityBucket:{feerate:100}});
   if(p.includes('/transactions/')){const id=p.split('/').at(-1);return json(route,accepted?{transaction_id:id,is_accepted:true}:{},accepted?200:404);}
   if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
   if(p.endsWith('/utxos')){const address=decodeURIComponent(p.split('/').at(-2));return json(route,coins.filter(c=>c.address===address));}
   if(p.endsWith('/full-transactions')){if(failHistory||failActivity&&url.searchParams.get('limit')==='50')return json(route,[],503);if(paged&&url.searchParams.get('limit')==='50'){const a=decodeURIComponent(p.split('/').at(-2)),offset=Number(url.searchParams.get('offset'));return json(route,a===addresses[0].address?(offset===0?Array.from({length:50},(_,i)=>historyRow(i)):[historyRow(50)]):a===change.address?[historyRow(0)]:[]);}return json(route,[]);}
   return json(route,{},404);
  });
  const command=(command,args={})=>{console.log('P2SH fixture: '+command);return rpc('p2sh',{command,...args});};
  assert.equal((await command('p2shState')).receiveCount,0);assert.equal(gets,0,'Reading saved state never scans or issues');
  let state=await command('p2shRefresh');assert.equal(state.balanceSompi,'1000000000');assert(state.receiveAddress.startsWith('kaspa:p'));assert.notEqual(state.receiveAddress,addresses[0].address);assert.deepEqual((await rpc('wallet.hiddenKasState')).exposed,['0:0']);assert.equal(posts.length,0);
  offline=true;await assert.rejects(command('p2shRefresh'),/503|unavailable/);assert.equal((await command('p2shState')).balanceSompi,undefined);assert.equal((await command('p2shState')).receiveAddress,undefined);offline=false;
  // A slow scan completes without a UI deadline converting unknown into zero.
  delay=500;state=await command('p2shRefresh');delay=0;assert.equal(state.balanceSompi,'1000000000');assert.equal(state.receiveAddress,addresses[1].address);
  const fresh=await command('p2shReceive',{fresh:true});assert.notEqual(fresh.receiveAddress,state.receiveAddress);assert.equal(fresh.balanceSompi,'1000000000');
  badFee=true;await assert.rejects(command('p2shPrepare',{recipient:root.address,amount:'1'}),/fee estimate is unavailable/);badFee=false;assert.equal(posts.length,0);
  const begin=async id=>page.evaluate(id=>{window.p2shOutcome=undefined;window.p2shTask=window.rpc('p2sh',{command:'p2shSubmit',id}).then(value=>({value}),error=>({error:error.message})).then(result=>window.p2shOutcome=result);},id);
  const answer=async approved=>{await page.waitForFunction(()=>window.approvals.length||window.p2shOutcome);const a=await page.evaluate(()=>window.approvals.shift());assert(a,JSON.stringify(await page.evaluate(()=>window.p2shOutcome)));assert.equal(a.operation,'signHiddenKas');assert.equal(a.title,'Review payment');assert.equal(a.review.descriptor,'kip22-p2sh-v1');await rpc('approval.answer',{id:a.id,approved,...(approved?{session:true}:{})});return a;};
  let prepared=await command('p2shPrepare',{recipient:root.address,amount:'1'}),before=await rpc('wallet.hiddenKasState');await begin(prepared.id);await answer(false);await page.waitForFunction(()=>window.p2shOutcome);assert.match((await page.evaluate(()=>window.p2shOutcome)).error,/rejected/);assert.deepEqual(await rpc('wallet.hiddenKasState'),before);assert.equal(posts.length,0);
  prepared=await command('p2shPrepare',{recipient:root.address,sendAll:true});assert.equal(prepared.review.sendAll,true);assert.equal(prepared.review.changeSompi,0);assert.equal(BigInt(prepared.review.amountSompi)+BigInt(prepared.review.feeSompi),1000000000n);
  await begin(prepared.id);await answer(true);await page.waitForFunction(()=>window.p2shOutcome);assert.match((await page.evaluate(()=>window.p2shOutcome)).error,/Submission rejected/);assert.equal(await page.evaluate(()=>window.approvals.length),0,'Exactly ONE financial approval');assert.equal(posts.length,1);
  const saved=(await command('p2shState')).pending;assert(saved?.transactionId);assert.equal(saved.submitJson,posts[0]);assert((await rpc('wallet.savedSignedOperations'))[saved.transactionId]);
  await assert.rejects(command('p2shPrepare',{recipient:root.address,amount:'1'}),/saved payment/);assert.equal(posts.length,1);
  await assert.rejects(command('p2shResume'),/Submission rejected/);assert.equal(posts.length,2);assert.equal(posts[0],posts[1],'Resume must use EXACT saved bytes');
  const token=await rpc('wallet.authorizeOperation',{operation:'exportEncryptedBackup',binding:root.wallet.address,password}),backup=await rpc('wallet.exportEncryptedBackup',{authorizationToken:token,password:'Disposable P2SH backup password!'});
  await rpc('wallet.lock');await rpc('wallet.unlock',{password});assert.equal((await command('p2shState')).pending.submitJson,saved.submitJson);
  const restored=await profile(false);try{await restored.rpc('wallet.restoreEncryptedBackup',{backup:typeof backup==='string'?backup:JSON.stringify(backup),password:'Disposable P2SH backup password!'});assert.equal((await restored.rpc('wallet.hiddenKasState')).pending.submitJson,saved.submitJson);}finally{await restored.close();}
  accepted=true;const paid=await command('p2shRefresh');assert.equal(paid.payment.confirmed,true);assert.equal(paid.receiveAddress,undefined);assert.equal(paid.balanceSompi,null);assert.equal(posts.length,2,'Already accepted payments are not broadcast again');assert.equal((await command('p2shState')).pending,undefined);assert.equal((await rpc('wallet.savedSignedOperations'))[saved.transactionId].confirmed,true);
  // Late receipts to retired keys stay visible but are never reissued.
  coins=[p2shCoin(addresses[0].address,3)];state=await command('p2shRefresh');assert.equal(state.balanceSompi,'1000000000');assert.notEqual(state.receiveAddress,addresses[0].address);
  failActivity=true;state=await command('p2shRefresh');assert.equal(state.balanceSompi,'1000000000');assert(state.receiveAddress);assert(state.activityError);failActivity=false;
  paged=true;state=await command('p2shRefresh');assert.equal(state.activity.length,50);assert.equal(state.historyHasMore,true);assert.equal(state.activity[0].incoming,false);assert.equal(state.activity[0].amountSompi,'900000000');const older=await command('p2shHistoryMore');assert.equal(older.activity.length,51);assert.equal(older.historyHasMore,false);assert.equal(new Set(older.activity.map(row=>row.transactionId)).size,51);paged=false;
  failHistory=true;await assert.rejects(command('p2shRefresh'),/503|unavailable/);failHistory=false;
  const slow=command('p2shRefresh');await page.waitForTimeout(150);await rpc('context.set',{network:'testnet-10'});await assert.rejects(slow,/changed/);await assert.rejects(command('p2shRefresh'),/HD wallet/);await rpc('context.set',{network:'mainnet'});
  const privateWallet=await profile(false);try{await privateWallet.rpc('wallet.importPrivateKey',{privateKey:'42'.repeat(32)});await assert.rejects(privateWallet.rpc('p2sh',{command:'p2shRefresh'}),/imported private key/);assert.equal(await privateWallet.page.evaluate(()=>window.approvals.length),0);}finally{await privateWallet.close();}
  const watch=await profile(false);try{await watch.rpc('wallet.createWatch',{address:root.address});await assert.rejects(watch.rpc('p2sh',{command:'p2shRefresh'}),/seed-based HD wallet/);assert.equal(await watch.page.evaluate(()=>window.approvals.length),0);}finally{await watch.close();}
  assert.equal(posts.length,2);
  console.log('ACTUAL P2SH worker/Rust WASM: separate KIP-22 discovery, 429/slow/failing sources, retired late receipts, independently failing activity, 50+ history paging and net-change deduplication, MAX, malformed fees, cancelled approval, ONE authorization, durable exact-byte recovery, lock/reopen + encrypted portable backup, own-node confirmation without resend, context-switch guard and private/watch wallet denial passed. No live payments.');
 }finally{await f.close();}
}
