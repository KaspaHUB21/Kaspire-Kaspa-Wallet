import assert from 'node:assert/strict';import fs from 'node:fs';
import initKaspa,{payToScriptHashScript} from '../node_modules/@kronsdk/kron-sdk/vendor/kaspa/kaspa.js';
await initKaspa({module_or_path:fs.readFileSync(new URL('../node_modules/@kronsdk/kron-sdk/vendor/kaspa/kaspa_bg.wasm',import.meta.url))});
const template=JSON.parse(fs.readFileSync(new URL('../../../crates/kaspa_secure_core/src/kcc20_standard_template.json',import.meta.url)));
const unwrap=JSON.parse(fs.readFileSync(new URL('../../../crates/kaspa_secure_core/src/fixtures/kaspacom-fee-holder-unwrap-regression.json',import.meta.url)));
const spk=redeem=>{const value=payToScriptHashScript(redeem);try{return value.script;}finally{value.free();}};
// Actual production worker, actual pinned WASM and encrypted signature journal.
// Network responses are synthetic and confined to the offline test namespace.
export async function checkKcc20Worker({profile,phrase,password}){
 console.log('Opening the native KCC20 fixture profile…');
 const f=await profile(false),{context,page,rpc}=f;
 console.log('Native KCC20 fixture profile ready.');
 try{
  await rpc('wallet.importWallet',{phrase});const account=await rpc('context'),sender=account.address,owner=(await rpc('wallet.publicKey',{address:sender})).publicKey;
  const recipient='kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
  const alphabet='qpzry9x8gf2tvdw0s3jn54khce6mua7l',values=[...recipient.split(':')[1]].slice(0,-8).map(c=>alphabet.indexOf(c));let bits=0,value=0,bytes=[];for(const n of values){value=(value<<5)|n;bits+=5;while(bits>=8){bits-=8;bytes.push((value>>bits)&255);value&=(1<<bits)-1;}}const recipientOwner=Buffer.from(bytes.slice(1)).toString('hex');
  const cid='cc'.repeat(32),programHash='9703112ee6e3555107cd168858992b77d3b74f655205b2b463b1f9ec2ec73cf7';
  const redeem=(units,o,borrow)=>template.prefix+'08'+Buffer.from(BigUint64Array.of(BigInt(units)).buffer).toString('hex')+'20'+o+'010001'+(borrow?'01':'00')+'20'+'0'.repeat(64)+'20'+'0'.repeat(64)+template.suffix;
  const senderSpk=spk(redeem(1000,owner,false)),borrowedSpk=spk(redeem(5000,recipientOwner,true));
  let count=1,borrowed=false,unavailable=false,offset=0,freeze=false,block=false,release,displayRelease,displayStarted=false;
  const displayBlocked=new Promise(r=>{displayRelease=r;}),accepted=new Set(),broadcasts=[],calls=[];
  const rows=()=>Array.from({length:count},(_,i)=>({txid:(160+i+offset).toString(16).repeat(32),output_index:0,balance_raw:'1000',amount_sompi:'100000000'}));
  const json=(route,body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)}),envelope=data=>({data,meta:{network:'mainnet',reference_commit:'c8a087117735a1f87c5c6d115fcddeaf2562c784'}});
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),p=url.pathname,id=p.split('/').at(-1);calls.push(req.url());
   if(url.hostname==='kasvio.network'&&p.startsWith('/api/kcc20/v4/')){
    if(p.includes('/addresses/')){displayStarted=true;await displayBlocked;return json(route,{},503);}
    if(p.endsWith('/tokens/'+cid)){if(block)await new Promise(r=>{release=r;});return json(route,envelope({covenant_id:cid,profile_id:'KCC20PublicMint@c8a0871',recognition:'hash_proven_reference_actor_family',metadata:{binding_verified:true,covenant_id:cid,ticker:'FIXTURE',decimals:0}}));}
    if(p.endsWith('/balance')){const other=url.searchParams.get('owner')===recipientOwner;return json(route,envelope({covenant_id:cid,owner_value:other?recipientOwner:owner,owner_scheme:0,available:!(other&&unavailable),balance_raw:other?(borrowed?'5000':'0'):String(count*1000),outputs:other?(borrowed?[{txid:'dd'.repeat(32),output_index:0,balance_raw:'5000',amount_sompi:'500000000'}]:[]):rows()}));}
    if(p.includes('/transactions/')){const other=id==='dd'.repeat(32);return json(route,envelope({txid:id,outputs:[{io_index:0,actor:'KCC20',covenant_id:cid,token_amount:other?'5000':'1000',owner_scheme:0,owner_value:other?recipientOwner:owner,state_hash_verified:true,template_hash:programHash,borrow_scheme:other?1:0,borrow_guard:'0'.repeat(64),extension_commitment:'0'.repeat(64)}]}));}
   }
   if(url.hostname==='gothdag.kaslab.space'&&p==='/api/covenant-broadcast'){
    const saved=await rpc('transfer.saved'),tx=saved?.plan?.transactions[saved.next];assert(tx,'durable plan before broadcast');assert.equal(req.postDataJSON().signedTxJson,tx.signedTxJson);broadcasts.push(tx.transactionId);accepted.add(tx.transactionId);return json(route,{txId:tx.transactionId});
   }
   if(url.hostname==='kaspire.kaslab.space'&&p.startsWith('/api/local-node/transactions/')){
    if(accepted.has(id))return json(route,freeze?{}:{transaction_id:id,is_accepted:true},freeze?503:200);
    const row=rows().find(r=>r.txid===id),other=id==='dd'.repeat(32);if(!row&&!other)return json(route,{},404);
    return json(route,{transaction_id:id,is_accepted:true,outputs:[{index:0,covenant_id:cid,amount:other?'500000000':'100000000',script_public_key:other?borrowedSpk:senderSpk,script_public_key_address:other?'kaspa:'+'p'.repeat(61):'kaspa:'+'q'.repeat(61)}]});
   }
   if(url.hostname==='kaspire.kaslab.space'&&p.endsWith('/utxos')){
    const path=decodeURIComponent(p);if(path.includes(sender))return json(route,[{address:sender,outpoint:{transactionId:'bb'.repeat(32),index:0},utxoEntry:{amount:2000000000,scriptPublicKey:{version:0,scriptPublicKey:'20'+owner+'ac'},blockDaaScore:123,isCoinbase:false}}]);
    const other=path.includes('kaspa:'+'p'.repeat(61));return json(route,(other?[{txid:'dd'.repeat(32)}]:rows()).map(r=>({outpoint:{transactionId:r.txid,index:0},utxoEntry:{amount:other?'500000000':'100000000',blockDaaScore:123,isCoinbase:false,scriptPublicKey:{scriptPublicKey:other?borrowedSpk:senderSpk}}})));
   }
   return route.fallback();
  });
  await page.evaluate(()=>{window.preparations=[];window.fixtureWorker.addEventListener('message',({data})=>{if(data.event==='preparation')window.preparations.push(data.value);});});
  const start=async(method,args)=>page.evaluate(({method,args})=>{window.kccOutcome=undefined;window.kccTask=window.rpc(method,args).then(value=>({value}),error=>({error:error.message})).then(result=>window.kccOutcome=result);},{method,args});
  const request=amount=>({chain:'kaspa:mainnet',account:sender.split(':')[1],method:'kaspa_sendKcc20',params:{to:recipient,covenantId:cid,amount},origin:'https://fixture.invalid'});
  const answer=async(approve=true)=>{await page.waitForFunction(()=>window.approvals.length>0||window.kccOutcome);const approval=await page.evaluate(()=>window.approvals.shift());assert(approval,'No review: '+JSON.stringify(await page.evaluate(()=>window.kccOutcome))+'\n'+calls.slice(-10).join('\n'));await rpc('approval.answer',{id:approval.id,approved:approve,password});return approval;};
  // kUSDT: actual worker -> generic dApp PSKT -> real WASM -> approval ->
  // signature journal. No dApp amount/ticker is passed to the review.
  const kusdt='50b3477e7368d0c5bfbd64483b4607350ec411377972f33e40b2d4b6d1513fd3';
  const fundingUtxosJson=JSON.stringify([{address:sender,outpoint:{transactionId:'bb'.repeat(32),index:0},utxoEntry:{amount:2000000000,scriptPublicKey:{version:0,scriptPublicKey:'20'+owner+'ac'},blockDaaScore:123,isCoinbase:false}}]);
  const tokenScript=redeem(2000000,owner,false);
  const native=await rpc('wallet.prepareKronTransfer',{request:JSON.stringify({sender,recipient,covenantId:kusdt,ticker:'KUSDT',amount:1234567,decimals:6,feeRate:100,templateHash:'kusdt-mainnet-owner-v1',cells:[{transactionId:'ab'.repeat(32),index:0,valueSompi:150000000,blockDaaScore:123,scriptPublicKey:spk(tokenScript),tokenAmount:2000000,redeemScript:tokenScript}],fundingUtxosJson})});
  const kusdtRequest=native.psktRequest;
  await start('provider.request',{chain:'kaspa:mainnet',account:sender.split(':')[1],method:'kaspa_signPskt',origin:'https://fixture.invalid',params:{psktTransactionJson:kusdtRequest.txJsonString,signInputs:kusdtRequest.signInputs,scripts:kusdtRequest.scripts,submitTransaction:false}});
  const kusdtApproval=await answer();
  const tokenReview=kusdtApproval.review.tokenReviews[0];
  assert.equal(tokenReview.covenantId,kusdt);assert.equal(tokenReview.decimals,6);assert.equal(tokenReview.walletNetRaw,'-1234567');assert(tokenReview.complete&&tokenReview.outputsBound);
  assert.equal(tokenReview.outputs[0].amountRaw,'1234567');assert.equal(tokenReview.outputs[0].reserveSompi,'150000000');
  assert((await page.evaluate(()=>window.kccTask)).value.psktTransactionJson);
  assert.equal(broadcasts.length,0,'Generic dApp request only signs; never pays silently');
  // Strict schema diagnostics are returned by the real WASM parser.
  await assert.rejects(rpc('wallet.preparePskt',{request:JSON.stringify({sender,txJsonString:'{}',unexpectedField:true})}),/unknown field.*unexpectedField/);
  await assert.rejects(rpc('wallet.preparePskt',{request:JSON.stringify({sender,txJsonString:17})}),/invalid type/);
  const pad=unwrap.redeemScriptBytes-40,script='00634d'+(pad&255).toString(16).padStart(2,'0')+(pad>>8).toString(16).padStart(2,'0')+'00'.repeat(pad)+'6820'+owner+'ac';
  const transaction={version:1,inputs:[{transactionId:'33'.repeat(32),index:0,sequence:'0',sigOpCount:1,computeBudget:unwrap.computeBudget,signatureScript:'',utxo:{amount:unwrap.inputSompi,scriptPublicKey:'0000'+spk(script),covenantId:unwrap.covenantId,blockDaaScore:'100',isCoinbase:false}}],outputs:[{value:unwrap.releasedSompi,scriptPublicKey:'000020'+owner+'ac'}],subnetworkId:'00'.repeat(20),lockTime:'0',gas:'0',storageMass:'0',payload:''};
  const scripts=[{inputIndex:0,scriptHex:script,signType:1,signatureScript:{mode:'wrap-signature',args:[]}}],signInputs=[{index:0,sighashType:1}];
  await assert.rejects(rpc('provider.request',{chain:'kaspa:mainnet',account:sender.split(':')[1],method:'kaspa_signPskt',origin:'https://fixture.invalid',params:{psktTransactionJson:JSON.stringify(transaction),scripts:[{...scripts[0],unknownScriptField:true}],options:{signInputs}}}),/unknown field.*unknownScriptField/);
  assert.equal(await page.evaluate(()=>window.approvals.length),0,'Malformed normalized requests never reach authorization');
  await start('provider.request',{chain:'kaspa:mainnet',account:sender.split(':')[1],method:'kaspa_signPskt',origin:'https://fixture.invalid',params:{psktTransactionJson:JSON.stringify(transaction),scripts,options:{signInputs},submitTransaction:false}});
  await answer();const pskt=await page.evaluate(()=>window.kccTask);assert(!pskt.error,pskt.error);assert(JSON.parse(pskt.value.psktTransactionJson).inputs[0].signatureScript);assert.equal(broadcasts.length,0,'PSKT is strictly sign-only');
  const oversized={sender,txJsonString:JSON.stringify(transaction),scripts:[{...scripts[0],scriptHex:'00'.repeat(65537)}],signInputs};await assert.rejects(rpc('wallet.preparePskt',{request:JSON.stringify(oversized)}),/invalid covenant script size/);
  console.log('ACTUAL iOS worker/native WASM: 56,899-byte normalized unwrap-shaped PSKT signed; >64 KiB rejected; strict unknown-field/type diagnostics preserved. Synthetic fixture, not a KaspaCom production contract.');
  // A stalled unrelated holdings scan cannot stall the selected payment lane.
  await page.evaluate(()=>{window.discovery=window.rpc('api.category',{category:'kcc20',refresh:true}).catch(()=>null);});
  const discoveryDeadline=Date.now()+5000;
  while(!displayStarted&&Date.now()<discoveryDeadline)await new Promise(r=>setTimeout(r,20));
  assert(displayStarted,'The stalled discovery fixture must actually start before testing the independent payment lane');
  block=true;await start('provider.request',request(500));await page.waitForFunction(()=>window.preparations.length>0);const preparation=await page.evaluate(()=>window.preparations.at(-1));
  while(!release)await new Promise(r=>setTimeout(r,20));await rpc('operation.cancel',{id:preparation.id});assert.match((await page.evaluate(()=>window.kccTask)).error,/cancelled/);block=false;release();await new Promise(r=>setTimeout(r,350));assert.equal(await page.evaluate(()=>window.approvals.length),0);assert.equal(broadcasts.length,0);
  unavailable=true;await start('provider.request',request(500));const failed=await page.evaluate(()=>window.kccTask);assert.match(failed.error,/No new cell was funded/);assert.equal(broadcasts.length,0);unavailable=false;borrowed=true;
  await start('provider.request',request(500));const review=await answer();assert.equal(review.review.transactionCount,1);assert.match(review.review.details.join(' '),/existing cell reused/);const paid=await page.evaluate(()=>window.kccTask);assert(!paid.error,paid.error);assert.equal(paid.value,broadcasts.at(-1));assert.match(paid.value,/^[0-9a-f]{64}$/);
  count=7;borrowed=false;offset=16;await start('provider.request',request(6999));const multi=await answer();assert.equal(multi.review.transactionCount,3);const result=await page.evaluate(()=>window.kccTask);assert(!result.error,result.error);assert.equal(result.value,broadcasts.at(-1));assert.equal(broadcasts.length,4);
  count=4;offset=32;freeze=true;await start('provider.request',request(3999));await answer();const pending=await page.evaluate(()=>window.kccTask);assert.match(pending.error,/signed and saved.*do not pay again/);assert.equal(broadcasts.length,5);
  await assert.rejects(rpc('transfer.prepare',{kind:'kcc20',recipient,amount:'1',covenantId:cid}),/saved payment/);const saved=await rpc('transfer.saved');assert.equal(saved.next,0);assert.equal(saved.plan.transactions.length,2);
  delete saved.review;await rpc('wallet.store.write',{key:`payment.mainnet.${account.wallet.id}.${sender}`,value:JSON.stringify(saved)}); // pre-0.2.20 record
  await rpc('wallet.lock');await rpc('wallet.unlock',{password});freeze=false;const resumed=await rpc('transfer.resume');assert.equal(resumed.status,'confirmed');assert.equal(resumed.transactionId,broadcasts.at(-1));assert.equal(broadcasts.length,6,'accepted parent is not sent twice');
  const activity=JSON.parse(await rpc('wallet.store.read',{key:'activity.mainnet.'+sender}));assert.equal(activity.length,6);assert.equal(new Set(activity.map(r=>r.transactionId)).size,6);assert.equal((await rpc('transfer.saved')).completed,true);
  displayRelease();await page.evaluate(()=>window.discovery);
  console.log('ACTUAL iOS worker/native transfers: immediate preparation cancel/late completion, blocked display lane, fail-closed recipient lookup, Borrowed Receive, one-review 7-cell plan, final recipient ID, saved uncertainty/duplicate blocking, lock/reopen recovery and 6 unique activity entries passed. No live payments.');
 }finally{await f.close();}
}
