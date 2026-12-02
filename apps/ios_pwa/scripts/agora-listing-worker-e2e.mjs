import assert from 'node:assert/strict';
// Entirely offline synthetic ledger. No real NFT, payment or marketplace write.
export async function checkAgoraListingWorker({profile,phrase,password}){
 const fixture=await profile(false),{context,page,rpc}=fixture;
 try{
  await rpc('wallet.importWallet',{phrase});const {address}=await rpc('context');
  const ticker='AGORAFIX',tokenId='1',priceSompi=2000000000,feeAddress='kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
  const operation={kind:'krc721-list',sender:address,recipient:address,ticker,tokenId};
  const plan=await rpc('wallet.prepareInscription',{request:JSON.stringify(operation)}),descriptor=await rpc('wallet.prepareNftMarket',{request:JSON.stringify({action:'describe',sender:address,seller:address,ticker,tokenId})});
  const journalKey='platform.nftMarketRecoveryV1:'+address,ledger=new Map(),broadcasts=[];let published,knsReads=0,explorerReads=0;
  const journal=async()=>JSON.parse(await rpc('wallet.store.read',{key:journalKey})??'[]');
  const json=(route,body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  const cell=(id,output,owner)=>({address:owner,outpoint:{transactionId:id,index:0},utxoEntry:{amount:String(output.amount??output.value),scriptPublicKey:typeof output.scriptPublicKey==='string'?{version:0,scriptPublicKey:output.scriptPublicKey.slice(4)}:output.scriptPublicKey,blockDaaScore:'1',isCoinbase:false}});
  await context.route('**/*',async route=>{const request=route.request(),url=new URL(request.url()),p=url.pathname;
   if(url.hostname==='krc721-indexer.kaspa.com'&&p.endsWith('/nfts/agorafix/1'))return json(route,{result:{owner:address,status:{state:'default'}}});
   if(url.hostname==='api.knsdomains.org'){assert.equal(url.searchParams.get('asset'),'hub21.kas');knsReads++;return json(route,{data:{assets:[{asset:'not-hub21.kas',owner:address},{asset:'hub21.kas',owner:feeAddress}]}});}
   if(url.hostname==='kaspatoken.kaslab.space'&&p.includes('hub21.kas')){explorerReads++;return json(route,{error:'Intentional explorer outage'},503);}
   if(url.hostname!=='kaspire.kaslab.space')return route.fallback();
   if(p.includes('/krc721-read-v1/address/hub21.kas'))throw Error('A domain must never be used as an NFT wallet address');
   if(p==='/nft-market-test-v1/offers'&&request.method()==='POST'){
    const body=request.postDataJSON(),[saved]=await journal();assert.equal(body.ticker,ticker);assert.equal(body.tokenId,tokenId);assert.equal(body.priceSompi,priceSompi);assert.equal(body.feeAddress,feeAddress);assert.equal(body.seller,address);assert.equal(body.listingTransactionId,saved.listingTransactionId);assert(JSON.parse(body.sellerPskt).inputs[0].signatureScript);published=body;return json(route,body,201);
   }
   if(p.endsWith('/transactions')&&request.method()==='POST'){
    const [saved]=await journal(),raw=request.postData();let id;
    if(raw===saved.commitSubmitJson)id=saved.commitTransactionId;else if(raw===saved.revealSubmitJson)id=saved.listingTransactionId;else throw Error('Only exact journalled Agora fixture bytes may be submitted');
    assert(!ledger.has(id));ledger.set(id,request.postDataJSON().transaction??request.postDataJSON());broadcasts.push(id);return json(route,{transactionId:id});
   }
   const tx=/\/transactions\/([a-f0-9]{64})$/.exec(p);if(tx)return json(route,ledger.has(tx[1])?{transaction_id:tx[1],is_accepted:true}:{error:'Not in local Agora ledger'},ledger.has(tx[1])?200:404);
   if(p.endsWith('/utxos')){const owner=decodeURIComponent(p.split('/').at(-2));if(owner===plan.commitAddress||owner===descriptor.listingAddress){const [saved]=await journal(),id=owner===plan.commitAddress?saved?.commitTransactionId:saved?.listingTransactionId,tx=ledger.get(id);return json(route,tx?[cell(id,tx.outputs[0],owner)]:[]);}}
   return route.fallback();
  });
  await page.evaluate(args=>{window.agoraOutcome=undefined;window.agoraResult=window.rpc('market.nft.operation',args).then(value=>({value}),error=>({error:error.message})).then(result=>(window.agoraOutcome=result));},{action:'list',nft:{ticker,tokenId},priceSompi});
  const answer=async(title,operation)=>{await page.waitForFunction(()=>window.approvals.length>0||window.agoraOutcome);const a=await page.evaluate(()=>window.approvals.shift());assert(a,JSON.stringify(await page.evaluate(()=>window.agoraOutcome)));assert.equal(a.title,title);assert.equal(a.operation,operation);await rpc('approval.answer',{id:a.id,approved:true,password:operation==='confirm'?'':password});};
  await answer('List NFT','confirm');await answer('Review NFT market transaction','signTransaction');
  await answer('Confirm NFT listing reveal','confirm');await answer('Review NFT market transaction','signReveal');
  await answer('Authorize seller PSKT','confirm');await answer('Review NFT market transaction','signPskt');
  const outcome=await page.evaluate(()=>window.agoraResult);assert(!outcome.error,outcome.error);assert.equal(outcome.value.action,'list');assert.equal(outcome.value.published,true);assert(published);assert.equal(knsReads,1);assert.equal(explorerReads,0);assert.equal(broadcasts.length,2);
  const [saved]=await journal();assert.equal(saved.stage,'complete');assert.equal(saved.published,true);assert.equal(saved.feeAddress,feeAddress);assert.equal(saved.listingTransactionId,published.listingTransactionId);
  console.log('ACTUAL Agora listing: direct exact-name KNS fee resolution with unavailable explorer; checksum-validated fee owner; native commit/reveal/132 seller signature; exact durable journal and publication complete. No domain-as-NFT-wallet lookup and no live payment.');
 }finally{await fixture.close();}
}
