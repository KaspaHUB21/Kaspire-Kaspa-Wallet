import assert from 'node:assert/strict';
export async function checkExistingVaultUpgrade({profile,password,phrase}){
 const f=await profile(false,true);
 try{
  await f.rpc('wallet.importWallet',{phrase,passphrase:'é㍍'});
  const before=await f.rpc('context'),hidden=await f.rpc('wallet.issueHiddenKas',{branch:0});
  const hiddenState=await f.rpc('wallet.hiddenKasState');
  const pk=(await f.rpc('wallet.publicKey',{address:before.address})).publicKey;
  const vaultRequest={action:'create',sender:before.address,terms:{kind:'timeLock',owner:before.address,beneficiary:'',name:'Existing legacy vault',limitDaa:2000,instance:'11'.repeat(32)},amountSompi:100000000,currentDaa:1000,feeRate:100,fundingUtxosJson:JSON.stringify([{address:before.address,outpoint:{transactionId:'ab'.repeat(32),index:0},utxoEntry:{amount:200000000000,blockDaaScore:1,isCoinbase:false,scriptPublicKey:{version:0,scriptPublicKey:'20'+pk+'ac'}}}]),cell:null};
  const vault=await f.rpc('wallet.prepareCovenantVault',{request:JSON.stringify(vaultRequest)});
  await f.rpc('wallet.store.write',{key:'platform.covenantVaultsV1',value:JSON.stringify([{record:vault.record}])});
  await f.rpc('wallet.store.write',{key:'upgrade.public.keep',value:'Preserve exact existing data'});
  await f.rpc('context.set',{network:'igra'});const from=(await f.rpc('wallet.deriveEvmAddress')).address;let posts=0,nonce=0;
  await f.context.route('https://rpc.igralabs.com:8545/',async route=>{
   const q=route.request().postDataJSON();
   if(q.method==='eth_sendRawTransaction'){posts++;nonce=1;return route.fulfill({status:503,contentType:'application/json',body:'{"error":"synthetic lost acknowledgement"}'});}
   const values={eth_chainId:'0x97b1',eth_getTransactionCount:'0x'+nonce.toString(16),eth_estimateGas:'0x5208',eth_gasPrice:'0x3b9aca00',eth_getBalance:'0x56bc75e2d63100000',eth_getTransactionByHash:null,eth_getTransactionReceipt:null};
   assert(q.method in values,q.method);return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({jsonrpc:'2.0',id:q.id,result:values[q.method]})});
  });
  const args={chain:'eip155:38833',account:from,method:'eth_sendTransaction',params:[{from,to:'0x'+'22'.repeat(20),value:'0x1'}],origin:'https://fixture.invalid'};
  await f.page.evaluate(args=>{window.upgradeOutcome=undefined;void window.rpc('provider.request',args).then(value=>window.upgradeOutcome={value},e=>window.upgradeOutcome={error:e.message});},args);
  await f.page.waitForFunction(()=>window.approvals.length);const approval=await f.page.evaluate(()=>window.approvals.shift());
  await f.rpc('approval.answer',{id:approval.id,approved:true,session:true});await f.page.waitForFunction(()=>window.upgradeOutcome);
  assert((await f.page.evaluate(()=>window.upgradeOutcome)).error);assert.equal(posts,1);
  const oldSigned=await f.rpc('wallet.savedSignedOperations');
  // The exact SAME IndexedDB vault is reopened by the new actual worker.
  await f.upgrade();
  assert.equal((await f.rpc('context')).address,before.address);
  assert.deepEqual(await f.rpc('wallet.hiddenKasState'),hiddenState);
  assert.equal((await f.rpc('wallet.deriveHiddenKas',{branch:0,start:0,count:1}))[0].address,hidden.address);
  assert.equal(await f.rpc('wallet.store.read',{key:'upgrade.public.keep'}),'Preserve exact existing data');
  assert.deepEqual(await f.rpc('wallet.savedSignedOperations'),oldSigned);
  const vaults=await f.rpc('market.vault',{command:'covenantVaultSaved'});assert.equal(vaults.length,1);assert.equal(vaults[0].record.covenantId,vault.record.covenantId);
  await f.rpc('context.set',{network:'igra'});assert.equal((await f.rpc('wallet.deriveEvmAddress')).address,from);
  await assert.rejects(f.rpc('provider.request',{...args,requestId:'upgraded-topic:1'}),/unresolved/);
  assert.equal(await f.page.evaluate(()=>window.approvals.length),0);assert.equal(posts,1);
  const rows=await f.rpc('evm.provider.saved');assert.equal(rows.length,1);assert.equal(rows[0].status,'pending');
  console.log('ACTUAL previous release → new worker SAME-vault upgrade: Unicode root/EVM/P2SH addresses, issued counters, encrypted records and exact old signed transaction survive; legacy uncertainty blocks a replacement without new approval or broadcast.');
 }finally{await f.close();}
}
