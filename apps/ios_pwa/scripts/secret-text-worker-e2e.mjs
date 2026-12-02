import assert from 'node:assert/strict';
import {decode,encode} from './four-fixes-worker-e2e.mjs';

// Actual previous-release vaults/enrollment/exports -> current packaged worker.
// Public dummy inputs and synthetic PRF only; no physical biometric claim.
export async function checkSecretTextWorker({profile,password,phrase}){
 for(const [walletPassword,passphrase]of [
  [password,'Public plain passphrase'],
  ['\ufeff'+password,'  Public spaced passphrase  '],
  [password,'\ufeffPublic existing passphrase'],
  ['\ufeff\ufeff '+password+' ','\ufeff\ufeffé e\u0301 メートル  ']
 ]){
  const a=await profile(false,true,walletPassword),b=await profile(false);
  try{
   await a.rpc('wallet.importWallet',{phrase,passphrase});const c=await a.rpc('context');
   await a.rpc('hd.create',{walletId:c.wallet.id,kind:'subwallet',coinType:111111,account:1,index:2,password:walletPassword,name:'Unicode fixture HD child'});
   const before=await a.rpc('wallet.listWallets'),evm=(await a.rpc('wallet.deriveEvmAddress')).address,journal=await a.rpc('wallet.savedSignedOperations');
   await a.rpc('wallet.store.write',{key:'fixture.exact-secret',value:'Public marker: unchanged'});
   const status=await a.rpc('wallet.biometricStatus'),origin=new URL(a.page.url()).origin;
   const proof={credentialId:'PublicFixtureCredential0123456789',prfSalt:Array(32).fill(41),prfKey:Array(32).fill(42),origin};
   await a.rpc('wallet.enableBiometric',{...proof,password:walletPassword,generation:status.generation});
   const token=await a.rpc('wallet.authorizeOperation',{operation:'exportEncryptedBackup',binding:c.wallet.address,password:walletPassword});
   const backup=await a.rpc('wallet.exportEncryptedBackup',{authorizationToken:token,password});
   await a.rpc('wallet.lock');let locked=await a.rpc('wallet.biometricStatus');
   // The previous release is now 0.2.46, which already preserves BOM passwords.
   await a.rpc('wallet.unlockBiometric',{...proof,generation:locked.generation});
   await a.rpc('wallet.unlock',{password:walletPassword});
   await a.upgrade();assert.deepEqual(await a.rpc('wallet.listWallets'),before);
   assert.equal((await a.rpc('context')).address,c.address);assert.equal((await a.rpc('wallet.deriveEvmAddress')).address,evm);
   assert.deepEqual(await a.rpc('wallet.savedSignedOperations'),journal);assert.equal(await a.rpc('wallet.store.read',{key:'fixture.exact-secret'}),'Public marker: unchanged');
   await a.rpc('wallet.lock');locked=await a.rpc('wallet.biometricStatus');assert.equal(locked.enabled,true);assert.equal(locked.credentialId,proof.credentialId);
   await assert.rejects(a.rpc('wallet.unlockBiometric',{...proof,generation:locked.generation,prfKey:Array(32).fill(43)}));assert.equal((await a.rpc('wallet.status')).locked,true);
   await assert.rejects(a.rpc('wallet.unlockBiometric',{...proof,generation:locked.generation-1}),/context changed/);assert.equal((await a.rpc('wallet.status')).locked,true);
   await a.rpc('wallet.unlockBiometric',{...proof,generation:locked.generation});assert.equal((await a.rpc('context')).address,c.address);
   await a.rpc('wallet.lock');await assert.rejects(a.rpc('wallet.unlock',{password:'Wrong public fixture password'}));assert.equal((await a.rpc('wallet.status')).locked,true);
   await a.rpc('wallet.unlock',{password:walletPassword});assert.deepEqual(await a.rpc('wallet.listWallets'),before);
   await assert.rejects(b.rpc('wallet.restoreEncryptedBackup',{backup:JSON.stringify(backup),password:'Wrong public backup password'}));assert.deepEqual(await b.rpc('wallet.listWallets'),[]);
   const damaged=await decode(backup,password);damaged.secret='mnemonic-passphrase:efbbbfff:'+phrase;
   await assert.rejects(b.rpc('wallet.restoreEncryptedBackup',{backup:JSON.stringify(await encode(damaged,password)),password}));assert.deepEqual(await b.rpc('wallet.listWallets'),[]);
   await b.rpc('wallet.restoreEncryptedBackup',{backup:JSON.stringify(backup),password});const restored=await b.rpc('context');assert.equal(restored.address,c.address);assert.deepEqual(restored.wallet.addresses,before[0].addresses);
   assert.equal((await b.rpc('wallet.deriveEvmAddress')).address,evm);assert.deepEqual(await b.rpc('wallet.savedSignedOperations'),journal);
   const grant=await b.rpc('wallet.authorizeOperation',{operation:'exportRecoveryBackup',binding:restored.wallet.address,password});
   const exported=await b.rpc('wallet.exportRecoveryBackup',{authorizationToken:grant});assert.equal(exported.mnemonic,phrase);assert.equal(exported.passphrase,passphrase);
   await assert.rejects(b.rpc('wallet.restoreEncryptedBackup',{backup:JSON.stringify(backup),password}),/already exists/);assert.equal((await b.rpc('context')).address,c.address);
   await b.rpc('wallet.lock');await b.rpc('wallet.unlock',{password});assert.equal((await b.rpc('context')).address,c.address);
  }finally{await a.close();await b.close();}
 }
 console.log('EXACT SECRET actual old-release vault + PRF envelope upgrade and encrypted-backup restore: plain/spaced/BOM/double-BOM/decomposed Unicode preserved; unchanged Kaspa/HD/EVM identities and journals; no passkey re-enrollment; wrong password/PRF, stale generation, malformed UTF-8 and duplicate restore rejected atomically. Synthetic PRF only; no live payment.');
}
