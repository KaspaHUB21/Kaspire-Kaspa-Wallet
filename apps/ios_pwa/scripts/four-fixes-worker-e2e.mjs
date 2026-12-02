import assert from 'node:assert/strict';
import fs from 'node:fs';
import {webcrypto} from 'node:crypto';
import init,* as core from '../generated/core/kaspa_secure_core.js';
let wasm;
async function backupKey(password,salt){
 wasm??=await init({module_or_path:fs.readFileSync(new URL('../generated/core/kaspa_secure_core_bg.wasm',import.meta.url))});
 const pass=new TextEncoder().encode(password),key=core.deriveBackupKeyV3(pass,Buffer.from(salt).toString('hex'));
 try{return await webcrypto.subtle.importKey('raw',new Uint8Array(wasm.memory.buffer,key.pointer(),32).slice(),'AES-GCM',false,['encrypt','decrypt']);}
 finally{key.wipe();key.free();pass.fill(0);}
}
export async function decode(backup,password){
 const plain=new Uint8Array(await webcrypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(backup.iv,'base64')},await backupKey(password,Buffer.from(backup.salt,'base64')),Buffer.from(backup.ciphertext,'base64')));
 try{return JSON.parse(new TextDecoder().decode(plain));}finally{plain.fill(0);}
}
export async function encode(payload,password){
 const salt=webcrypto.getRandomValues(new Uint8Array(32)),iv=webcrypto.getRandomValues(new Uint8Array(12)),plain=new TextEncoder().encode(JSON.stringify(payload));
 try{return {format:'kaspire-backup-v3',kdf:'argon2id-v19',memoryKiB:65536,iterations:4,parallelism:1,address:payload.address,salt:Buffer.from(salt).toString('base64'),iv:Buffer.from(iv).toString('base64'),ciphertext:Buffer.from(await webcrypto.subtle.encrypt({name:'AES-GCM',iv},await backupKey(password,salt),plain)).toString('base64')};}
 finally{plain.fill(0);}
}
export async function checkFourFixes({profile,password}){
 for(const [network,chain] of [['igra',38833],['kasplex',202555]]){
  const a=await profile(false),b=await profile(false),c=await profile(false),d=await profile(false);
  let quotes=[],posts=0,unstable=false;
  try{
   await a.context.route(/^https:\/\/(?:rpc\.igralabs\.com:8545|evmrpc\.kasplex\.org)\/?$/,async route=>{
    const q=route.request().postDataJSON();
    if(q.method==='eth_sendRawTransaction'){posts++;return route.fulfill({status:503,body:'synthetic lost acknowledgement'});}
    if(q.method==='eth_estimateGas')quotes.push(q.params[0]);
    const gas=unstable?21000+quotes.length:80000;
    const values={eth_chainId:'0x'+chain.toString(16),eth_getTransactionCount:'0x0',eth_estimateGas:'0x'+gas.toString(16),eth_gasPrice:'0x2',eth_getBalance:'0x56bc75e2d63100000',eth_getTransactionByHash:null,eth_getTransactionReceipt:null};
    assert(q.method in values,q.method);return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({jsonrpc:'2.0',id:q.id,result:values[q.method]})});
   });
   await a.rpc('wallet.importPrivateKey',{privateKey:'42'.repeat(32)});await a.rpc('context.set',{network});
   const to='0x'+'22'.repeat(20),maximum=await a.rpc('evm.prepare',{recipient:to,amount:'0.000000000000000001',sendAll:true});
   assert.equal(maximum.review.gasLimit,80000);assert.equal(maximum.review.valueWei,(100n*10n**18n-160000n).toString());
   assert.equal(BigInt(quotes.at(-1).value),BigInt(maximum.review.valueWei));assert.equal(quotes.at(-1).gasPrice,'0x2');assert.equal(quotes.length,3);assert.equal(quotes[0].gasPrice,'0x0');assert(!quotes.some(q=>q.value==='0x1'));
   unstable=true;quotes=[];await assert.rejects(a.rpc('evm.prepare',{recipient:to,amount:'0.000000000000000001',sendAll:true}),/stabilize/);assert.equal(quotes.length,8);assert.equal(posts,0);unstable=false;
   const prepared=await a.rpc('evm.prepare',{recipient:to,amount:'1'});
   await a.page.evaluate(id=>{window.fourResult=undefined;void window.rpc('evm.submit',{id}).then(value=>window.fourResult={value},e=>window.fourResult={error:e.message});},prepared.id);
   await a.page.waitForFunction(()=>window.approvals.length);const approval=await a.page.evaluate(()=>window.approvals.shift());
   await a.rpc('approval.answer',{id:approval.id,approved:true,session:true});await a.page.waitForFunction(()=>window.fourResult);assert((await a.page.evaluate(()=>window.fourResult)).error);assert.equal(posts,1);
   const saved=await a.rpc('transfer.saved'),context=await a.rpc('context');
   await a.rpc('wallet.store.write',{key:'fixture.opaque',value:'public compressed journal fixture '.repeat(15000)});
   const token=await a.rpc('wallet.authorizeOperation',{operation:'exportEncryptedBackup',binding:context.wallet.address,password});
   const backup=await a.rpc('wallet.exportEncryptedBackup',{authorizationToken:token,password}),payload=await decode(backup,password);
   assert.equal(payload.pwaRecovery.encoding,'gzip-v1');
   // Exact NEW Android export schema: the opaque envelope is preserved, not
   // interpreted. This is a portable-format test, not an Android device test.
   const projection=Object.fromEntries(['secret','address','addresses','covenantVaults','passphraseEncoding','evmProvider','hiddenKas','pwaRecovery','createdAt'].filter(k=>payload[k]!==undefined).map(k=>[k,payload[k]]));
   assert.deepEqual(projection.pwaRecovery,payload.pwaRecovery);
   await b.rpc('wallet.restoreEncryptedBackup',{backup:JSON.stringify(await encode(projection,password)),password});await b.rpc('context.set',{network});
   assert.equal((await b.rpc('context')).address,context.address);assert.deepEqual((await b.rpc('transfer.saved')).signed,saved.signed);
   assert.equal(await b.rpc('wallet.store.read',{key:'fixture.opaque'}),'public compressed journal fixture '.repeat(15000));
   const entry=Object.values(await a.rpc('wallet.savedSignedOperations')).find(e=>e.operation==='signEvmTransaction');
   const direct={...projection,evmProvider:[{request:JSON.parse(entry.request),signed:entry.result,completed:false}]};delete direct.pwaRecovery;
   await c.rpc('wallet.restoreEncryptedBackup',{backup:JSON.stringify(await encode(direct,password)),password});await c.rpc('context.set',{network});
   assert.deepEqual((await c.rpc('transfer.saved')).signed,saved.signed);assert.equal((await c.rpc('evm.provider.saved')).length,0);
   await c.rpc('wallet.lock');await c.rpc('wallet.unlock',{password});assert.deepEqual((await c.rpc('transfer.saved')).signed,saved.signed);
   const bad=structuredClone(direct);bad.evmProvider[0].completed=true;bad.evmProvider[0].receipt={transactionHash:'0x'+'00'.repeat(32),blockHash:'0x'+'ab'.repeat(32),blockNumber:'0x1',status:'0x1'};
   await assert.rejects(d.rpc('wallet.restoreEncryptedBackup',{backup:JSON.stringify(await encode(bad,password)),password}),/receipt/);assert.deepEqual(await d.rpc('wallet.listWallets'),[]);
   console.log('FOUR FIXES '+network+': final-value MAX + gas-price binding, bounded unstable failure without sign/send, real Argon2id/AES-GCM opaque compressed backup projection, unchanged address/bytes, Android direct-payment import in normal Send + lock/reopen, malformed receipt atomic rejection passed.');
  }finally{await a.close();await b.close();await c.close();await d.close();}
 }
}
