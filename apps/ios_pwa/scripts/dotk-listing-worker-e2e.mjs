import assert from 'node:assert/strict';
export async function checkDotkListingWorker({profile,phrase,password}){
 const fixture=await profile(false),{context,page,rpc}=fixture;
 try{
  await rpc('wallet.importWallet',{phrase});const {address}=await rpc('context');
  const terms={name:'listingfixture',seller:address,feeAddress:address,priceSompi:1500000000},registry='ee2128c03dfac7f6d74734bb3c879bd999434c47a55945b8a6daae2a1e4a21de';
  const descriptor=await rpc('wallet.describeDotkMarket',{request:JSON.stringify({terms,saleId:null})});
  const alphabet='qpzry9x8gf2tvdw0s3jn54khce6mua7l';let bits=0,value=0;const bytes=[];for(const char of address.split(':')[1].slice(0,-8)){value=(value<<5)|alphabet.indexOf(char);bits+=5;while(bits>=8){bits-=8;bytes.push((value>>bits)&255);value&=(1<<bits)-1;}}
  const publicKey=Buffer.from(bytes.slice(1)).toString('hex'),fundingId='a'.repeat(64),deedId='b'.repeat(64),ledger=new Map(),broadcasts=[],publications=[];
  const output=(index,amount,script,owner,covenant=null)=>({index,amount,script_public_key:script,script_public_key_address:owner,covenant_id:covenant});
  ledger.set(fundingId,{transaction_id:fundingId,is_accepted:true,outputs:[output(0,200000000000,'20'+publicKey+'ac',address)]});ledger.set(deedId,{transaction_id:deedId,is_accepted:true,outputs:[output(0,100000000,descriptor.deed.scriptPublicKey,descriptor.deed.deedAddress,registry)]});
  let refuse=true,offer,listingDescriptor,accepted=true,delayed=false;
  const json=(route,body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  const pending=async()=>JSON.parse(await rpc('wallet.store.read',{key:'dotk.pending.'+address})??'null');
  await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url()),p=u.pathname;
   if(u.hostname==='api.knsdomains.org')return json(route,{data:{assets:[{asset:'hub21.kas',owner:address}]}});
   if(u.hostname==='gothdag.kaslab.space'&&p==='/api/covenant-broadcast'){
    const record=await pending();assert(record?.offer);assert.equal(req.postDataJSON().signedTxJson,record.signed.wrpcJson);assert.equal(broadcasts.length,0);offer=record.offer;listingDescriptor=await rpc('wallet.describeDotkMarket',{request:JSON.stringify({terms:offer.terms,saleId:offer.saleId})});
    broadcasts.push(record.signed.transactionId);ledger.set(offer.listingTxId,{transaction_id:offer.listingTxId,is_accepted:true,outputs:[output(0,100000000,listingDescriptor.deed.scriptPublicKey,listingDescriptor.deed.deedAddress,registry),output(1,100000000,listingDescriptor.saleScriptPublicKey,listingDescriptor.saleAddress,offer.saleId)]});return json(route,{transactionId:offer.listingTxId});
   }
   if(u.hostname!=='kaspire.kaslab.space')return route.fallback();
   if(p==='/market-test-v1/offers'&&req.method()==='POST'){assert(accepted,'No unconfirmed publication');assert.deepEqual(req.postDataJSON(),offer);publications.push(req.postDataJSON());return json(route,refuse?{error:'Fixture directory busy'}:offer,refuse?429:201);}
   if(p==='/market-test-v1/offers')return json(route,{offers:refuse?[]:[offer],nextOffset:null});
   if(p.endsWith('/utxos')){const owner=decodeURIComponent(p.split('/').at(-2));const rows=[];for(const [id,tx]of ledger){if(broadcasts.length&&[fundingId,deedId].includes(id))continue;for(const o of tx.outputs)if(o.script_public_key_address===owner)rows.push({address:owner,outpoint:{transactionId:id,index:o.index},utxoEntry:{amount:o.amount,scriptPublicKey:{version:0,scriptPublicKey:o.script_public_key},blockDaaScore:1,isCoinbase:false}});}if(delayed&&owner===listingDescriptor?.saleAddress)await new Promise(r=>setTimeout(r,1000));return json(route,rows);}
   const tx=/\/transactions\/([a-f0-9]{64})$/.exec(p);if(tx){const row=ledger.get(tx[1]);return json(route,row?{...row,is_accepted:tx[1]===offer?.listingTxId?accepted:true}:{error:'Fixture only'},row?200:404);}
   return route.fallback();
  });
  await page.evaluate(()=>{window.dotkOutcome=undefined;window.dotkResult=window.rpc('market.dotk.operation',{action:'list',asset:{name:'listingfixture.k'},priceSompi:'1500000000'}).then(value=>({value}),error=>({error:error.message})).then(row=>(window.dotkOutcome=row));});
  for(const [title,operation]of [['Review dot.k list','confirm'],['Authorize dot.k list','signDotkMarket'],['Save listing recovery code','confirm']]){await page.waitForFunction(()=>window.approvals.length||window.dotkOutcome);const approval=await page.evaluate(()=>window.approvals.shift());assert(approval,JSON.stringify(await page.evaluate(()=>window.dotkOutcome)));assert.equal(approval.title,title);assert.equal(approval.operation,operation);await rpc('approval.answer',{id:approval.id,approved:true,password:operation==='confirm'?'':password});}
  const result=await page.evaluate(()=>window.dotkResult);assert(!result.error,result.error);assert.equal(result.value.published,false);assert.equal(result.value.status,'confirmed');assert.equal(result.value.action,'list');assert.equal(broadcasts.length,1);assert.equal(publications.length,3);
  const signed=await rpc('wallet.savedSignedOperations');assert.equal(Object.keys(signed).length,1);
  // Lose only the adapter record to exercise reconstruction from the actual
  // durable native signature journal after relaunch/unlock.
  await rpc('wallet.store.write',{key:'platform.dotkMarketRecoveryV1',value:'[]'});await rpc('wallet.lock');await rpc('wallet.unlock',{password});const restored=await rpc('market.dotk.saved');assert.equal(restored.length,1);assert.deepEqual(restored[0],offer);
  accepted=false;await assert.rejects(rpc('market.dotk.publish',{offer}),/publication is pending/);assert.equal(publications.length,3);accepted=true;refuse=false;
  const recovered=await Promise.all([rpc('market.dotk.publish',{offer}),rpc('market.dotk.publish',{offer})]);assert(recovered.every(row=>row.published&&row.transactionId===broadcasts[0]));assert.equal(publications.length,4);assert.equal(broadcasts.length,1);assert.deepEqual(await rpc('wallet.savedSignedOperations'),signed);assert.equal(await page.evaluate(()=>window.approvals.length),0);
  const wrong={...offer,terms:{...offer.terms,seller:'kaspa:foreign'}};await assert.rejects(rpc('market.dotk.restore',{code:JSON.stringify(wrong)}),/selling Mainnet wallet/);
  await assert.rejects(rpc('market.dotk.publish',{offer:{...offer,terms:{...offer.terms,priceSompi:2000000000}}}),/publication is pending/);assert.equal(publications.length,4);
  delayed=true;await page.evaluate(offer=>{window.stale=window.rpc('market.dotk.publish',{offer}).then(value=>({value}),error=>({error:error.message}));},offer);await rpc('context.set',{network:'testnet-10'});const stale=await page.evaluate(()=>window.stale);assert(stale.error);assert.equal(publications.length,4);await rpc('context.set',{network:'mainnet'});
  assert.equal(broadcasts.length,1);assert.deepEqual(await rpc('wallet.savedSignedOperations'),signed);
  console.log('ACTUAL dot.k native worker: real reviewed signature + durable recovery before broadcast; 3 failed directory attempts -> seller attention; lock/reopen crash-window reconstruction; unconfirmed/wrong terms/foreign wallet/stale network fail closed; rapid metadata-only Publish retries reuse the identical offer/ID with no new signature or broadcast.');
 }finally{await fixture.close();}
}
