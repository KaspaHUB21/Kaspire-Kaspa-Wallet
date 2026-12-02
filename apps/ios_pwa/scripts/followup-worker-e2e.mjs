import assert from 'node:assert/strict';
export async function checkFollowupFixes({profile,password}){
 for(const [network,chain] of [['igra',38833],['kasplex',202555]]){
  const a=await profile(false),b=await profile(false);
  let failedUnits=false,mismatch=false,posts=0,receipt=null;
  const known='0x'+'33'.repeat(20),unknown='0x'+'44'.repeat(20),nft='0x'+'55'.repeat(20),to='0x'+'22'.repeat(20);
  try{
   const route=async local=>{
    await local.context.route(/^https:\/\/(?:rpc\.igralabs\.com:8545|evmrpc\.kasplex\.org)\/?$/,async route=>{
     const q=route.request().postDataJSON();
     if(q.method==='eth_sendRawTransaction'){posts++;return route.fulfill({status:503,contentType:'application/json',body:'{"error":"synthetic lost acknowledgement"}'});}
     if(q.method==='eth_call'&&q.params[0].to===unknown&&failedUnits)return route.fulfill({status:503,body:'fixture units unavailable'});
     const values={eth_chainId:'0x'+chain.toString(16),eth_getTransactionCount:'0x0',eth_estimateGas:'0x5208',eth_gasPrice:'0x1',eth_getBalance:'0x56bc75e2d63100000',eth_call:'0x'+(mismatch?'8':'6').padStart(64,'0'),eth_getTransactionReceipt:receipt,eth_getTransactionByHash:null};
     assert(q.method in values,q.method);return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({jsonrpc:'2.0',id:q.id,result:values[q.method]})});
    });
    await local.context.route('**/read-v1/**/token-balances',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([
     {value:'1234567',token:{address_hash:known,symbol:'KNOWN',type:'ERC-20',decimals:6}},
     {value:'2345678',token:{address_hash:unknown,symbol:'FALLBACK',type:'ERC-20',decimals:null}},
     {value:'1',token:{address_hash:nft,symbol:'NFTONLY',type:'ERC-721',decimals:null}},
     {value:'1',token:{address_hash:nft,symbol:'MULTINFT',type:'ERC-1155',decimals:0}},
    ])}));
   };
   await route(a);await route(b);
   await a.rpc('wallet.importPrivateKey',{privateKey:'42'.repeat(32)});await a.rpc('context.set',{network});
   // A failed optional lookup preserves both the raw holding and valid sibling.
   failedUnits=true;let tokens=await a.rpc('evm.tokens');assert.equal(tokens.length,2);
   assert.equal(tokens[0].balance,'1.234567');assert.equal(tokens[1].balance,'2345678 raw units');assert.equal(tokens[1].canTransfer,false);
   await assert.rejects(a.rpc('evm.prepare',{recipient:to,amount:'1',token:tokens[1]}),/RPC returned HTTP/);assert.equal(posts,0);
   await assert.rejects(a.rpc('evm.prepare',{recipient:to,amount:'1',token:{contract:nft,type:'ERC-721',decimals:0}}),/fungible/);
   failedUnits=false;tokens=await a.rpc('evm.tokens');assert.equal(tokens[1].decimals,6);assert.equal(tokens[1].balance,'2.345678');
   const good=await a.rpc('evm.prepare',{recipient:to,amount:'1',token:tokens[1]});assert.equal(BigInt('0x'+good.review.data.slice(-64)),1000000n);
   mismatch=true;await assert.rejects(a.rpc('evm.prepare',{recipient:to,amount:'1',token:tokens[0]}),/units changed/);
   tokens=await a.rpc('evm.tokens');assert.equal(tokens[0].decimals,8,'Refresh uses the verified contract units, not stale indexer units.');
   mismatch=false;await assert.rejects(a.rpc('evm.prepare',{recipient:to,amount:'1',token:tokens[0]}),/units changed/);
   tokens=await a.rpc('evm.tokens');assert.equal(tokens[0].decimals,6);
   assert.equal(await a.page.evaluate(()=>window.approvals.length),0);assert.equal(posts,0);
   const prepared=await a.rpc('evm.prepare',{recipient:to,amount:'1'}),before=await a.rpc('context');
   await a.page.evaluate(id=>{window.followupResult=undefined;void window.rpc('evm.submit',{id}).then(v=>window.followupResult={value:v},e=>window.followupResult={error:e.message});},prepared.id);
   await a.page.waitForFunction(()=>window.approvals.length);const approval=await a.page.evaluate(()=>window.approvals.shift());
   await a.rpc('approval.answer',{id:approval.id,approved:true,session:true});await a.page.waitForFunction(()=>window.followupResult);
   assert((await a.page.evaluate(()=>window.followupResult)).error);assert.equal(posts,1);
   const saved=await a.rpc('transfer.saved'),token=await a.rpc('wallet.authorizeOperation',{operation:'exportEncryptedBackup',binding:before.wallet.address,password});
   const backup=await a.rpc('wallet.exportEncryptedBackup',{authorizationToken:token,password});
   await b.rpc('wallet.restoreEncryptedBackup',{backup:JSON.stringify(backup),password});await b.rpc('context.set',{network});const after=await b.rpc('context');
   assert.notEqual(before.wallet.id,after.wallet.id);assert.equal(before.address,after.address);
   assert.deepEqual((await b.rpc('transfer.saved')).signed,saved.signed);
   assert.equal((await b.rpc('evm.provider.saved')).length,0,'A normal restored payment must not be misclassified as a dApp orphan.');
   await b.rpc('wallet.lock');await b.rpc('wallet.unlock',{password});assert.deepEqual((await b.rpc('transfer.saved')).signed,saved.signed);
   await assert.rejects(b.rpc('evm.prepare',{recipient:to,amount:'2'}),/pending/);assert.equal(posts,1);
   receipt={transactionHash:saved.signed.transactionHash,blockHash:'0x'+'ab'.repeat(32),blockNumber:'0x1',status:'0x1'};
   assert.equal((await b.rpc('transfer.check')).status,'confirmed');assert.equal(posts,1,'Read-only recovery must not resend.');
   console.log('FOLLOWUP '+network+': null units → bounded contract fallback, failed raw preservation, ERC721/1155 exclusion, exact transfer units + mismatch rejection, old-UUID backup restore in normal Send, lock/reopen and exact receipt without resend passed.');
  }finally{await a.close();await b.close();}
 }
}
