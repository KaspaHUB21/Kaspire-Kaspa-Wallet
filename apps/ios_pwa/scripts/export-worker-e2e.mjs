import assert from 'node:assert/strict';import fs from 'node:fs';
import init,* as core from '../generated/core/kaspa_secure_core.js';
const enc=value=>new TextEncoder().encode(value);
export async function checkExportWorker({profile,password,phrase}){
 await init({module_or_path:fs.readFileSync(new URL('../generated/core/kaspa_secure_core_bg.wasm',import.meta.url))});
 for(const passphrase of ['', '  Keep Spaces  ', 'é㍍', 'e\u0301メートル', '\ufeffKeep BOM']){
  const a=await profile(false);
  try{
   await a.rpc('wallet.importWallet',{phrase,passphrase});const before=await a.rpc('context'),saved=await a.rpc('wallet.savedSignedOperations');
   const secret=passphrase?'mnemonic-passphrase:'+Buffer.from(passphrase).toString('hex')+':'+phrase:'mnemonic:'+phrase;
   const expected=core.deriveEvmAddress(enc(secret));
   const auth=(operation,binding)=>a.rpc('wallet.authorizeOperation',{operation,binding,password});
   await assert.rejects(a.rpc('wallet.exportRecoveryBackup',{}),/Authorization/);
   await assert.rejects(a.rpc('wallet.authorizeOperation',{operation:'exportRecoveryBackup',binding:before.wallet.address,password:'wrong fixture'}),/Incorrect/);
   const old=await auth('exportRecoveryPhrase',before.wallet.address);
   await assert.rejects(a.rpc('wallet.exportRecoveryBackup',{authorizationToken:old}),/Authorization/);
   const backup=await a.rpc('wallet.exportRecoveryBackup',{authorizationToken:await auth('exportRecoveryBackup',before.wallet.address)});
   assert.equal(backup.mnemonic,phrase);assert.equal(backup.passphrase,passphrase||null);assert.equal(backup.walletAddress,before.wallet.address);
   assert.equal(JSON.parse(core.importWallet(enc(backup.mnemonic),enc(backup.passphrase??''))).address,before.wallet.address);
   for(const operation of ['exportRecoveryBackup','exportPrivateKeys'])await assert.rejects(a.rpc('wallet.authorizeSessionTransaction',{operation,binding:before.wallet.address}),/Unregistered/);
   for(const coinType of [111111,972]){
    const child=await a.rpc('hd.create',{walletId:before.wallet.id,kind:'subwallet',coinType,account:1,index:2,password,name:'Public export fixture'});
    for(const network of ['mainnet','igra','kasplex']){
     await a.rpc('context.set',{network,address:child.address});
     const keys=await a.rpc('wallet.exportPrivateKeys',{address:child.address,authorizationToken:await auth('exportPrivateKeys',child.address)});
     assert.equal(keys.kaspaAddress,child.address);assert.equal(keys.evmAddress,expected);
     assert.equal(JSON.parse(core.importPrivateKey(enc(keys.privateKey))).address,child.address);
     assert.equal(core.deriveEvmAddress(enc('private:'+keys.evmPrivateKey)),expected);
     assert.equal((await a.rpc('wallet.deriveEvmAddress')).address,expected);
    }
   }
   const legacy=await auth('exportPrivateKey',before.row.address);
   await assert.rejects(a.rpc('wallet.exportPrivateKeys',{address:before.row.address,authorizationToken:legacy}),/Authorization/);
   const token=await auth('exportPrivateKeys',before.row.address);
   const keys=await a.rpc('wallet.exportPrivateKeys',{address:before.row.address,authorizationToken:token});
   await assert.rejects(a.rpc('wallet.exportPrivateKeys',{address:before.row.address,authorizationToken:token}),/Authorization/);
   const stale=await auth('exportPrivateKeys',before.row.address);await a.rpc('wallet.lock');await a.rpc('wallet.unlock',{password});await assert.rejects(a.rpc('wallet.exportPrivateKeys',{address:before.row.address,authorizationToken:stale}),/Authorization/);
   assert.equal((await a.rpc('context')).wallet.address,before.wallet.address);assert.deepEqual(await a.rpc('wallet.savedSignedOperations'),saved);
   assert.equal(core.deriveEvmAddress(enc('private:'+keys.evmPrivateKey)),expected);
  }finally{await a.close();}
 }
 for(const kind of ['private','watch']){
  const a=await profile(false);try{
   if(kind==='private')await a.rpc('wallet.importPrivateKey',{privateKey:'42'.repeat(32)});
   else await a.rpc('wallet.createWatch',{address:JSON.parse(core.importWallet(enc(phrase),enc(''))).address});
   const c=await a.rpc('context'),authorize=operation=>a.rpc('wallet.authorizeOperation',{operation,binding:c.address,password});
   if(kind==='private'){
    const keys=await a.rpc('wallet.exportPrivateKeys',{address:c.address,authorizationToken:await authorize('exportPrivateKeys')});assert.equal(keys.privateKey,'42'.repeat(32));assert.equal(keys.evmPrivateKey,keys.privateKey);
    await assert.rejects(a.rpc('wallet.exportRecoveryBackup',{authorizationToken:await authorize('exportRecoveryBackup')}),/private key/);
   }else for(const operation of ['exportPrivateKeys','exportRecoveryBackup'])await assert.rejects(a.rpc('wallet.'+operation,{address:c.address,authorizationToken:await authorize(operation)}),/Watch-only/);
  }finally{await a.close();}
 }
 console.log('EXPORT actual worker: exact plain/spaced/Unicode recovery; main/legacy HD children and both L2 networks reproduce displayed keys; private/watch modes; fresh-only, wrong password, legacy-token, session, replay and lock rejection; unchanged addresses and journals passed.');
}
