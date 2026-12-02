import assert from 'node:assert/strict';
// Synthetic public fixture only; the OS namespace has no external network.
// Exercise the actual packaged worker/core, including native KNS inscription
// and SIGHASH_SINGLE|ANYONECANPAY seller signatures, not a mocked signer.
export async function checkKnsListingWorker({profile,phrase,password,kind='kns'}){
 const fixture=await profile(false),{context,page,rpc}=fixture;
 try{
  await rpc('wallet.importWallet',{phrase});const {address}=await rpc('context');
  const assetId=kind==='kns'?'c'.repeat(64)+'i0':'',asset=kind==='kns'?{name:'bigbootybuttstuff.kas',asset_id:assetId}:{ticker:'FIXNFT',tokenId:'7'},priceSompi=1234000000;
  const operation={kind:kind+'-list',sender:address,recipient:address,ticker:kind==='kns'?'':'FIXNFT',tokenId:kind==='kns'?'':'7',assetId,amount:'',kaspacomPriceSompi:priceSompi};
  const descriptor=await rpc('wallet.prepareKaspacomMarket',{request:JSON.stringify({kind,action:'describe',sender:address,seller:address,assetId,ticker:operation.ticker,tokenId:operation.tokenId})});
  const plan=await rpc('wallet.prepareInscription',{request:JSON.stringify(operation)}),journalKey='kaspire_kaspacom_recovery_v1:'+address;
  const journal=async()=>JSON.parse(await rpc('wallet.store.read',{key:journalKey})??'[]');
  const ledger=new Map(),broadcasts=[],publications=[],historyReads=[];let refusePublication=true;
  const json=(route,body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  const cell=(id,output,owner)=>({address:owner,outpoint:{transactionId:id,index:0},utxoEntry:{amount:String(output.amount??output.value),scriptPublicKey:typeof output.scriptPublicKey==='string'?{version:0,scriptPublicKey:output.scriptPublicKey.slice(4)}:output.scriptPublicKey,blockDaaScore:'1',isCoinbase:false}});
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname;
   if(url.hostname==='krc721-indexer.kaspa.com'&&path.endsWith('/nfts/fixnft/7'))return json(route,{result:{owner:address,status:{state:'default'}}});
   if(url.hostname!=='kaspire.kaslab.space')return route.fallback();
   if(path.startsWith('/kaspacom-market-test-v1/')){
    if(path.endsWith('/challenge'))return json(route,{nonce:'local-kns-only',message:'Local KNS fixture login '+address});
    if(path.endsWith('/authenticate'))return json(route,{token:'local-kns-fixture-token',expiresAt:Date.now()+120000});
    const order=()=>({orderId:'local-kns-listing',assetId,name:asset.name,status:'LISTED_FOR_SALE',sellerWalletAddress:address,totalPrice:12.34,currentFee:0.1});
    if(path.endsWith('/kns/orders/local-kns-listing')&&request.method()==='GET')return json(route,order());
    if(path.endsWith('/kns/history')){const offset=Number(url.searchParams.get('offset'));historyReads.push(offset);return json(route,{orders:offset===0?[{...order(),assetId:'d'.repeat(64)+'i0'}, {...order(),sellerWalletAddress:'another-wallet'}]:[order()],totalCount:3});}
    if(path.endsWith('/'+kind+'/orders')&&request.method()==='POST'){
     const body=request.postDataJSON(),[saved]=await journal(),tx=JSON.parse(body.psktSeller);
     if(kind==='kns'){assert.equal(body.assetId,assetId);assert(!('ticker'in body));}else{assert.equal(body.ticker,'FIXNFT');assert.equal(body.tokenId,'7');}assert.equal(body.totalPrice,12.34);
     assert.equal(saved.operation.assetId,assetId);assert(tx.inputs[0].signatureScript);assert.equal(tx.id,saved.sellerTransactionId);
     const native=(await rpc('wallet.savedSignedOperations'))[tx.id].result,{id,...consensus}=tx;
     assert.deepEqual(consensus,JSON.parse(native.signedTxJson));publications.push(body);
     if(refusePublication)return json(route,{error:'Local simulated publication failure'},503);
     return json(route,{status:'LISTED_FOR_SALE',id:'local-kns-listing'});
    }
    throw Error('Unexpected KNS marketplace fixture request '+path);
   }
   if(path.endsWith('/transactions')&&request.method()==='POST'){
    const [saved]=await journal(),raw=request.postData();let id;
    if(raw===saved.commitSubmitJson)id=saved.commitTransactionId;
    else if(raw===saved.revealSubmitJson)id=saved.listingTransactionId;
    else throw Error('Only exactly journalled KNS fixture bytes may be submitted.');
    assert(!ledger.has(id),'No second KNS funding transaction');ledger.set(id,request.postDataJSON().transaction??request.postDataJSON());broadcasts.push(id);return json(route,{transactionId:id});
   }
   const tx=/\/transactions\/([a-f0-9]{64})$/.exec(path);
   if(tx)return json(route,ledger.has(tx[1])?{transaction_id:tx[1],is_accepted:true}:{error:'Not in local KNS ledger'},ledger.has(tx[1])?200:404);
   if(path.endsWith('/utxos')){
    const owner=decodeURIComponent(path.split('/').at(-2));
    if(owner===plan.commitAddress||owner===descriptor.listingAddress){const [saved]=await journal(),id=owner===plan.commitAddress?saved?.commitTransactionId:saved?.listingTransactionId,tx=ledger.get(id);return json(route,tx?[cell(id,tx.outputs[0],owner)]:[]);}
   }
   return route.fallback();
  });
  const start=async(method,args)=>page.evaluate(({method,args})=>{
   window.knsOutcome=undefined;window.knsResult=window.rpc(method,args).then(value=>({value}),error=>({error:error.message})).then(result=>(window.knsOutcome=result));
  },{method,args});
  const answer=async(title,expectedOperation)=>{
   await page.waitForFunction(()=>window.approvals.length>0||window.knsOutcome);
   const approval=await page.evaluate(()=>window.approvals.shift());
   assert(approval,'KNS ended before '+title+': '+JSON.stringify(await page.evaluate(()=>window.knsOutcome)));
   assert.equal(approval.title,title);assert.equal(approval.operation,expectedOperation);
   await rpc('approval.answer',{id:approval.id,approved:true,password:expectedOperation==='confirm'?'':password});return approval;
  };
  await start('kaspacom.create',{kind,asset,unitPrice:'12,34'});
  await answer('Authenticate KaspaCom','signPersonalMessage');
  await answer('1 of 3 · Commit KaspaCom listing','signTransaction');
  // These reviews must work WITHOUT a password or passkey. The actual signing
  // token can only come from the exact, in-memory listing continuation scope.
  await answer('2 of 3 · Reveal KaspaCom listing','confirm');
  await answer('3 of 3 · Confirm KaspaCom listing','confirm');
  const interrupted=await page.evaluate(()=>window.knsResult);assert.match(interrupted.error,/Local simulated publication failure/);
  const [saved]=await journal();assert.equal(saved.assetId,assetId);if(kind==='kns')assert.equal(saved.asset_id,assetId);assert.equal(saved.stage,'publish');assert.equal(broadcasts.length,2);assert.equal(publications.length,1);
  const signedBefore=await rpc('wallet.savedSignedOperations');
  // Reproduce the exact old alias-only journal. After lock, publication must
  // recover the SAME signature with no repeat reveal, commit or seller signing.
  const legacy={...saved};delete legacy.assetId;await rpc('wallet.store.write',{key:journalKey,value:JSON.stringify([legacy])});
  await rpc('wallet.lock');await rpc('wallet.unlock',{password});refusePublication=false;
  await start('kaspacom.resume',{kind,id:saved.localId});await answer('Authenticate KaspaCom','signPersonalMessage');
  const resumed=await page.evaluate(()=>window.knsResult);assert(!resumed.error,resumed.error);assert.equal(resumed.value.stage,'done');assert.equal(resumed.value.orderId,'local-kns-listing');
  assert.equal(resumed.value.commitTransactionId,saved.commitTransactionId);assert.equal(resumed.value.listingTransactionId,saved.listingTransactionId);
  assert.equal(broadcasts.length,2);assert.equal(publications.length,2);assert.deepEqual(publications[1],publications[0]);assert.equal(await page.evaluate(()=>window.approvals.length),0);
  assert.deepEqual(await rpc('wallet.savedSignedOperations'),signedBefore,'Publishing an existing KNS signature must not create any new signed operation');
  await rpc('kaspacom.resume',{kind,id:saved.localId});assert.equal(publications.length,2);assert.equal(broadcasts.length,2);
  // An owned listed name resolves its exact live order, first from the durable
  // journal and on another device through bounded, paged seller history.
  if(kind==='kns'){
  const found=await rpc('kaspacom.listedOrder',{kind:'kns',asset:{...asset,status:'listed'}});assert.equal(found.orderId,'local-kns-listing');assert.equal(historyReads.length,0);
  await rpc('wallet.store.write',{key:journalKey,value:'[]'});
  const discovered=await rpc('kaspacom.listedOrder',{kind:'kns',asset:{...asset,status:'listed'}});assert.equal(discovered.assetId,assetId);assert.deepEqual(historyReads,[0,2]);
  await assert.rejects(rpc('kaspacom.create',{kind:'kns',asset:{...asset,status:'listed'},unitPrice:'12.34'}),/already listed/);
  assert.equal(broadcasts.length,2);assert.equal(publications.length,2);assert.equal(await page.evaluate(()=>window.approvals.length),0);assert.deepEqual(await rpc('wallet.savedSignedOperations'),signedBefore);
  await rpc('wallet.store.write',{key:journalKey,value:JSON.stringify([legacy])});
  console.log('ACTUAL packaged KNS order lookup: exact current seller + inscription ID; journal shortcut and paged history; same-name/wrong-ID and foreign-seller orders ignored; opening an order cannot sign or publish; relisting a known listed name rejected.');
  }
  console.log('ACTUAL packaged '+kind+': real commit/reveal/132 seller signature → exact asset publication; ONE financial authentication across three reviews; old publish journal survives lock and publishes identical signed bytes without new financial approvals or transactions.');
 }finally{await fixture.close();}
}
