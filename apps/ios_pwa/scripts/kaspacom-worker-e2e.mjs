import assert from 'node:assert/strict';
// All requests below are intercepted in an offline OS namespace. The ledger
// accepts ONLY synthetic fixture transactions produced by this fixture wallet.
export async function checkKaspaComWorker({profile,phrase,password}){
 const fixture=await profile(false),{context,page,rpc}=fixture;
 try{
  await rpc('wallet.importWallet',{phrase});const account=await rpc('context'),address=account.address;
  const terms={kind:'krc20',sender:address,seller:address,ticker:'KASBTC',tokenId:'',assetId:''};
  const operation={kind:'krc20-list',sender:address,recipient:address,ticker:'KASBTC',tokenId:'',assetId:'',amount:'6900000000',kaspacomPriceSompi:6348000000};
  const descriptor=await rpc('wallet.prepareKaspacomMarket',{request:JSON.stringify({...terms,action:'describe'})});
  for(const kind of ['krc721','kns']){const value=await rpc('wallet.prepareKaspacomMarket',{request:JSON.stringify({...terms,action:'describe',kind,tokenId:'1',assetId:'c'.repeat(64)+'i0'})});assert(value.listingAddress.startsWith('kaspa:p'));}
  const plan=await rpc('wallet.prepareInscription',{request:JSON.stringify(operation)}),journalKey='kaspire_kaspacom_recovery_v1:'+address;
  const ledger=new Map(),broadcasts=[],publications=[],verifications=[];let orderStatus='LISTED_FOR_SALE',cancelId='',cancelReads=0,cancelDelay=3,verifyFails=true,observedAccepted=false;
  const journal=async()=>JSON.parse(await rpc('wallet.store.read',{key:journalKey})??'[]');
  const json=(route,body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  const cell=(id,output,owner)=>({address:owner,outpoint:{transactionId:id,index:0},utxoEntry:{amount:String(output.amount??output.value),scriptPublicKey:typeof output.scriptPublicKey==='string'?{version:0,scriptPublicKey:output.scriptPublicKey.slice(4)}:output.scriptPublicKey,blockDaaScore:'1',isCoinbase:false}});
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname;
   if(url.hostname==='api.kasplex.org'&&path.endsWith('/tokenlist'))return json(route,{result:[{tick:'KASBTC',balance:'125000000000',dec:'8',locked:'0'}]});
   if(url.hostname==='kaspatoken.kaslab.space'&&path.startsWith('/api/wallet/krc20/'))return json(route,{data:{tokens:[{symbol:'KASBTC',raw_balance:'125000000000',decimals:8}],domains:[],krc721_tokens:[],transactions:[]}});
   if(url.hostname!=='kaspire.kaslab.space')return route.fallback();
   if(path.startsWith('/kaspacom-market-test-v1/')){
    if(path.endsWith('/challenge'))return json(route,{nonce:'local-only',message:'Local KaspaCom fixture login '+address});
    if(path.endsWith('/authenticate'))return json(route,{token:'local-only-fixture-token',expiresAt:Date.now()+120000});
    if(path.endsWith('/orders/local-synthetic-listing')&&request.method()==='GET'){const created=(await journal()).find(r=>r.action==='create');return json(route,{orderId:'local-synthetic-listing',status:orderStatus,ticker:'KASBTC',quantity:69,totalPrice:63.48,currentFee:1.587,sellerWalletAddress:address,psktTransactionId:created.listingTransactionId,psktSeller:created.sellerPskt});}
    if(path.endsWith('/orders/local-synthetic-listing/proof')){const created=(await journal()).find(r=>r.action==='create');return json(route,{result:[{from:address,tick:'KASBTC',uTxid:created.listingTransactionId,uAddr:descriptor.listingAddress,uScript:descriptor.redeemScript}]});}
    if(path.endsWith('/orders/local-synthetic-listing/verify')){assert(observedAccepted,'Must not verify an unconfirmed cancellation');assert.equal(request.postDataJSON().transactionId,cancelId);verifications.push(cancelId);if(verifyFails)return json(route,{error:'Temporary local provider failure'},503);orderStatus='CANCELLED';return json(route,{status:'CANCELLED'});}
    if(path.endsWith('/krc20/orders')&&request.method()==='POST'){const body=request.postDataJSON(),[saved]=await journal(),tx=JSON.parse(body.psktSeller);assert.equal(body.quantity,69);assert.equal(body.totalPrice,63.48);assert.equal(body.ticker,'KASBTC');assert(tx.inputs[0].signatureScript);assert.match(tx.id,/^[a-f0-9]{64}$/);assert.equal(tx.id,saved.sellerTransactionId);const native=(await rpc('wallet.savedSignedOperations'))[tx.id].result;const {id,...consensus}=tx;assert.deepEqual(consensus,JSON.parse(native.signedTxJson));publications.push(body);return json(route,{status:'LISTED_FOR_SALE',id:'local-synthetic-listing'});}
    throw Error('Unexpected fixture marketplace request '+path);
   }
   if(path.endsWith('/transactions')&&request.method()==='POST'){
    const records=await journal(),saved=records.find(r=>r.action==='create'),cancel=records.find(r=>r.action==='cancel'&&r.signed?.submitJson===request.postData()),raw=request.postData();let id;
    if(raw===saved.commitSubmitJson)id=saved.commitTransactionId;else if(raw===saved.revealSubmitJson)id=saved.listingTransactionId;else if(cancel){id=cancel.signed.transactionId;cancelId=id;}else throw Error('Only exact durably journalled fixture bytes may reach the local ledger.');
    assert(!ledger.has(id),'No duplicate fixture payment.');ledger.set(id,request.postDataJSON().transaction??request.postDataJSON());broadcasts.push(id);return json(route,{transactionId:id});
   }
   const tx=/\/transactions\/([a-f0-9]{64})$/.exec(path);if(tx){const accepted=ledger.has(tx[1])&&(tx[1]!==cancelId||++cancelReads>cancelDelay);if(accepted&&tx[1]===cancelId)observedAccepted=true;return json(route,accepted?{transaction_id:tx[1],is_accepted:true}:{error:'Not in local fixture ledger'},accepted?200:404);}
   if(path.endsWith('/utxos')){
    const owner=decodeURIComponent(path.split('/').at(-2));
    if(owner===plan.commitAddress||owner===descriptor.listingAddress){const [saved]=await journal(),id=owner===plan.commitAddress?saved?.commitTransactionId:saved?.listingTransactionId,tx=ledger.get(id);return json(route,tx?[cell(id,tx.outputs[0],owner)]:[]);}
   }
   return route.fallback();
  });
  const start=async(method,args)=>page.evaluate(({method,args})=>{window.kaspacomOutcome=undefined;window.kaspacomResult=window.rpc(method,args).then(value=>({value}),error=>({error:error.message})).then(result=>(window.kaspacomOutcome=result));},{method,args});
  const answer=async(title,approve=true)=>{await page.waitForFunction(()=>window.approvals.length>0||window.kaspacomOutcome);const approval=await page.evaluate(()=>window.approvals.shift());assert(approval,'KaspaCom ended before '+title+': '+JSON.stringify(await page.evaluate(()=>window.kaspacomOutcome)));assert.equal(approval.title,title);await rpc('approval.answer',{id:approval.id,approved:approve,...(approval.authentication==='session'?{session:true}:{password})});return approval;};
  await start('kaspacom.create',{kind:'krc20',asset:{symbol:'KASBTC',decimals:8},quantity:'69',unitPrice:'0,92',totalPrice:'63,48'});
  await answer('Authenticate KaspaCom');await answer('1 of 3 · Commit KaspaCom listing');await answer('2 of 3 · Reveal KaspaCom listing');await answer('3 of 3 · Confirm KaspaCom listing',false);
  const interrupted=await page.evaluate(()=>window.kaspacomResult);assert.match(interrupted.error,/rejected/i);
  const [saved]=await journal();assert.equal(saved.stage,'offer');assert.equal(saved.priceSompi,6348000000);assert.equal(broadcasts.length,2);assert.equal(publications.length,0);
  await assert.rejects(rpc('kaspacom.create',{kind:'krc20',asset:{symbol:'KASBTC',decimals:8},quantity:'69',unitPrice:'0.92'}),/Check or resume the saved KaspaCom transaction/);assert.equal(broadcasts.length,2);
  // Lock/reopen destroys all transient authorizations. Recovery must use the
  // encrypted record and the existing accepted reveal, not fund another one.
  await rpc('wallet.lock');await rpc('wallet.unlock',{password});
  await start('kaspacom.resume',{kind:'krc20',id:saved.localId});await answer('Authenticate KaspaCom');await answer('3 of 3 · Confirm KaspaCom listing');
  const resumed=await page.evaluate(()=>window.kaspacomResult);assert(!resumed.error,resumed.error);assert.equal(resumed.value.stage,'done');assert.equal(resumed.value.listingTransactionId,saved.listingTransactionId);assert.equal(resumed.value.commitTransactionId,saved.commitTransactionId);assert.equal(broadcasts.length,2);assert.equal(publications.length,1);
  const [completed]=await journal();assert.equal(completed.orderId,'local-synthetic-listing');assert(completed.sellerPskt);
  const before=(await rpc('wallet.savedSignedOperations'));
  await rpc('kaspacom.resume',{kind:'krc20',id:saved.localId});assert.equal(publications.length,1);assert.equal(broadcasts.length,2);assert.deepEqual(await rpc('wallet.savedSignedOperations'),before);
  const listingCell=cell(saved.listingTransactionId,ledger.get(saved.listingTransactionId).outputs[0],descriptor.listingAddress);
  const cancelled=await rpc('wallet.prepareKaspacomMarket',{request:JSON.stringify({...terms,action:'cancel',listingTransactionId:saved.listingTransactionId,listingUtxosJson:JSON.stringify([listingCell]),priceSompi:6348000000,feeRate:1})});assert.equal(cancelled.request.side,'cancel');
  const tampered=structuredClone(cancelled.request),tx=JSON.parse(tampered.txJsonString);tx.outputs[0].value='1';tampered.txJsonString=JSON.stringify(tx);await assert.rejects(rpc('wallet.preparePskt',{request:JSON.stringify(tampered)}));
  await start('kaspacom.create',{kind:'krc20',asset:{symbol:'KASBTC',decimals:8},quantity:'1',unitPrice:'0.9'});await answer('1 of 3 · Commit KaspaCom listing',false);assert.match((await page.evaluate(()=>window.kaspacomResult)).error,/rejected/i);assert.equal((await journal()).length,1);assert.equal(broadcasts.length,2);
  await start('kaspacom.transact',{kind:'krc20',row:{orderId:'local-synthetic-listing'},buy:false});await answer('Cancel KaspaCom listing');await answer('Review KaspaCom cancellation');
  const firstCancel=await page.evaluate(()=>window.kaspacomResult);assert(!firstCancel.error,firstCancel.error);assert.equal(firstCancel.value.status,'confirmed');assert.equal(firstCancel.value.marketSync,'pending');assert(cancelReads>cancelDelay,'Confirmation must be polled automatically');assert.equal(verifications.length,1);assert.equal(broadcasts.length,3);
  const cancelledRecord=(await journal()).find(r=>r.action==='cancel');assert.equal(cancelledRecord.confirmedTransactionId,cancelId);assert(cancelledRecord.signed.signedTxJson);const nativeAfterCancel=await rpc('wallet.savedSignedOperations');
  // Simulate a pre-fix completed record whose provider verification was skipped.
  const legacy=await journal(),old=legacy.find(r=>r.action==='cancel');delete old.marketSync;delete old.marketVerifiedAt;old.lastMarketVerifyAt=0;await rpc('wallet.store.write',{key:journalKey,value:JSON.stringify(legacy)});
  await rpc('wallet.lock');await rpc('wallet.unlock',{password});const migrated=(await rpc('kaspacom.saved',{kind:'krc20'})).find(r=>r.action==='cancel');assert.equal(migrated.marketSync,'pending');
  await rpc('kaspacom.check',{kind:'krc20',id:cancelId,background:true});assert.equal(await page.evaluate(()=>window.approvals.length),0,'Background status checks must not trigger login/signature prompts');assert.equal(verifications.length,1);
  verifyFails=false;await start('kaspacom.resume',{kind:'krc20',id:cancelId});await answer('Authenticate KaspaCom');const synced=await page.evaluate(()=>window.kaspacomResult);assert(!synced.error,synced.error);assert.equal(synced.value.marketSync,'complete');assert.equal(synced.value.stage,'done');assert.equal(orderStatus,'CANCELLED');assert.equal(verifications.length,2);assert.equal(broadcasts.length,3);assert.deepEqual(await rpc('wallet.savedSignedOperations'),nativeAfterCancel,'Recovery must never re-sign or re-broadcast a confirmed cancellation');
  await rpc('kaspacom.check',{kind:'krc20',id:cancelId,background:true});assert.equal(verifications.length,2);
  // Unknown acceptance remains pending; read-only checks cannot submit again.
  const unknown=await journal(),pending=unknown.find(r=>r.action==='cancel');pending.stage='settle';pending.status='pending';delete pending.confirmedTransactionId;delete pending.marketSync;delete pending.marketVerifiedAt;await rpc('wallet.store.write',{key:journalKey,value:JSON.stringify(unknown)});cancelDelay=Infinity;observedAccepted=false;
  const unchanged=await rpc('kaspacom.check',{kind:'krc20',id:cancelId,background:true});assert.equal(unchanged.stage,'settle');assert(!unchanged.confirmedTransactionId);assert.equal(broadcasts.length,3);assert.equal(verifications.length,2);
  cancelDelay=0;const later=await rpc('kaspacom.check',{kind:'krc20',id:cancelId,background:true});assert.equal(later.marketSync,'complete');assert.equal(later.confirmedTransactionId,cancelId);assert.equal(broadcasts.length,3);
  console.log('ACTUAL packaged delisting: delayed confirmation polled automatically; provider failure retains confirmed signed bytes; legacy done-record sync survives lock; background checks never authenticate, sign or broadcast; manual recovery verifies provider; unknown status remains pending; terminal status verified.');
  console.log('ACTUAL packaged KaspaCom: all descriptors, real commit/reveal/132 seller signature, decimal-comma exact 69 × 0.92 = 63.48, rejected offer preserved across lock/reopen, resumed publication without a second payment, completed replay and unsigned cancellation passed. Only offline synthetic ledger; no live payment.');
 }finally{await fixture.close();}
}
