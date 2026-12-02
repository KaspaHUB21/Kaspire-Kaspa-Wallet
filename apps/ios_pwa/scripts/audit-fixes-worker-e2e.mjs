import assert from 'node:assert/strict';
export async function checkAuditFixes({profile,phrase,password}){
 const a=await profile(false),b=await profile(false),u=await profile(false);
 try{
  await a.rpc('wallet.importPrivateKey',{privateKey:'42'.repeat(32)});
  const c=await a.rpc('context'),pk=(await a.rpc('wallet.publicKey',{address:c.address})).publicKey;
  const request={action:'create',sender:c.address,terms:{kind:'timeLock',owner:c.address,beneficiary:'',name:'Public recovery fixture',limitDaa:2000,instance:'11'.repeat(32)},amountSompi:100000000,currentDaa:1000,feeRate:100,fundingUtxosJson:JSON.stringify([{address:c.address,outpoint:{transactionId:'ab'.repeat(32),index:0},utxoEntry:{amount:200000000000,blockDaaScore:1,isCoinbase:false,scriptPublicKey:{version:0,scriptPublicKey:'20'+pk+'ac'}}}]),cell:null};
  const vault=await a.rpc('wallet.prepareCovenantVault',{request:JSON.stringify(request)}),catalog=[{record:vault.record}];
  await a.rpc('wallet.saveCovenantVaults',{catalog:JSON.stringify(catalog)});
  assert.equal((await a.rpc('market.vault',{command:'covenantVaultSaved'})).length,1);
  // A legacy copy is merged losslessly; a conflicting copy must not overwrite.
  await a.rpc('wallet.store.write',{key:'platform.covenantVaultsV1',value:JSON.stringify(catalog)});
  assert.deepEqual(await a.rpc('wallet.loadCovenantVaults'),catalog);
  for(let i=0;i<3;i++){
   const value=await a.page.evaluate(()=>{const bytes=new Uint8Array(450000);for(let n=0;n<bytes.length;n+=65536)crypto.getRandomValues(bytes.subarray(n,Math.min(bytes.length,n+65536)));let text='';for(let n=0;n<bytes.length;n+=8192)text+=String.fromCharCode(...bytes.subarray(n,n+8192));return btoa(text);});
   await a.rpc('wallet.store.write',{key:'audit.public.'+i,value});
  }
  const token=await a.rpc('wallet.authorizeOperation',{operation:'exportEncryptedBackup',binding:c.address,password});
  const backup=await a.rpc('wallet.exportEncryptedBackup',{authorizationToken:token,password}),text=JSON.stringify(backup);
  assert(new TextEncoder().encode(text).length>2*1024*1024);
  await assert.rejects(b.rpc('wallet.restoreEncryptedBackup',{backup:text,password:'wrong password'}));
  assert.deepEqual(await b.rpc('wallet.listWallets'),[]);
  await b.rpc('wallet.restoreEncryptedBackup',{backup:text,password});
  assert.equal((await b.rpc('context')).address,c.address);assert.deepEqual(await b.rpc('wallet.loadCovenantVaults'),catalog);
  assert.equal((await b.rpc('market.vault',{command:'covenantVaultSaved'})).length,1);
  for(let i=0;i<3;i++)assert.equal(await b.rpc('wallet.store.read',{key:'audit.public.'+i}),await a.rpc('wallet.store.read',{key:'audit.public.'+i}));
  await b.rpc('wallet.lock');await b.rpc('wallet.unlock',{password});
  assert.equal((await b.rpc('market.vault',{command:'covenantVaultSaved'})).length,1);
  const creation=await u.rpc('wallet.beginCreate');
  await assert.rejects(u.rpc('wallet.finishCreate',{answers:creation.positions.map(p=>creation.mnemonic.split(' ')[p-1]),passphrase:'é㍍'}),/ASCII/);
  assert.deepEqual(await u.rpc('wallet.listWallets'),[]);
  await u.rpc('wallet.cancelCreate');await u.rpc('wallet.importWallet',{phrase,passphrase:'é㍍'});
  const unicodeAddress=(await u.rpc('context')).address;await u.rpc('wallet.lock');await u.rpc('wallet.unlock',{password});assert.equal((await u.rpc('context')).address,unicodeAddress);
  console.log('AUDIT actual worker: >2 MiB incompressible backup roundtrip, wrong-password atomicity, canonical + legacy vault visibility after restore/lock, and ASCII creation guard with unchanged Unicode import passed.');

  await b.rpc('context.set',{network:'igra'});const from=(await b.rpc('wallet.deriveEvmAddress')).address;
  let nonce=0,posts=0,mined=false;const bytes=[];
  await b.context.route('https://rpc.igralabs.com:8545/',async route=>{
   const q=route.request().postDataJSON();let result;
   const entries=Object.values(await b.rpc('wallet.savedSignedOperations')),signed=entries.find(e=>e.operation==='signEvmTransaction')?.result;
   if(q.method==='eth_sendRawTransaction'){posts++;bytes.push(q.params[0]);nonce=1;return route.fulfill({status:503,contentType:'application/json',body:'{"error":"synthetic lost acknowledgement"}'});}
   const values={eth_chainId:'0x97b1',eth_getTransactionCount:'0x'+nonce.toString(16),eth_estimateGas:'0x5208',eth_gasPrice:'0x3b9aca00',eth_getBalance:'0x56bc75e2d63100000',eth_getTransactionByHash:null,eth_getTransactionReceipt:mined&&signed?{transactionHash:signed.transactionHash,blockHash:'0x'+'ab'.repeat(32),blockNumber:'0x1',status:'0x1'}:null};
   assert(q.method in values,q.method);result=values[q.method];
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({jsonrpc:'2.0',id:q.id,result})});
  });
  const args={chain:'eip155:38833',account:from,method:'eth_sendTransaction',params:[{from,to:'0x'+'22'.repeat(20),value:'0x1',data:'0x'}],origin:'https://fixture.invalid',requestId:'test-topic:1'};
  async function approved(method,args){
   await b.page.evaluate(({method,args})=>{window.auditResult=undefined;void window.rpc(method,args).then(value=>window.auditResult={value},e=>window.auditResult={error:e.message});},{method,args});
   await b.page.waitForFunction(()=>window.approvals.length||window.auditResult);
   const approval=await b.page.evaluate(()=>window.approvals.shift());assert(approval,JSON.stringify(await b.page.evaluate(()=>window.auditResult)));
   await b.rpc('approval.answer',{id:approval.id,approved:true,session:true});await b.page.waitForFunction(()=>window.auditResult);
   return b.page.evaluate(()=>window.auditResult);
  }
  assert((await approved('provider.request',args)).error);assert.equal(posts,1);
  const saved=Object.values(await b.rpc('wallet.savedSignedOperations')).filter(e=>e.operation==='signEvmTransaction');assert.equal(saved.length,1);
  await b.rpc('wallet.lock');await b.rpc('wallet.unlock',{password});
  await assert.rejects(b.rpc('provider.request',args),/same signed dApp payment/);
  await assert.rejects(b.rpc('provider.request',{...args,params:[{...args.params[0],value:'0x2'}]}),/different parameters/);
  await assert.rejects(b.rpc('provider.request',{...args,requestId:'test-topic:2'}),/unresolved/);
  await assert.rejects(b.rpc('evm.prepare',{recipient:args.params[0].to,amount:'1'}),/unresolved/);
  assert.equal(await b.page.evaluate(()=>window.approvals.length),0);assert.equal(posts,1);
  const hash=saved[0].result.transactionHash;
  assert((await approved('evm.provider.recover',{hash,resend:true})).error);assert.equal(posts,2);assert.equal(bytes[0],bytes[1]);
  assert.equal(Object.values(await b.rpc('wallet.savedSignedOperations')).filter(e=>e.operation==='signEvmTransaction').length,1);
  mined=true;assert.equal(await b.rpc('provider.request',args),hash);assert.equal(posts,2);
  console.log('AUDIT actual worker: uncertain EVM dApp result + restart preserves ONE signature/nonce, rejects changed ID payload and new payment, explicit recovery resends identical bytes, exact mined receipt resolves replay without signing.');
 }finally{await a.close();await b.close();await u.close();}
}
