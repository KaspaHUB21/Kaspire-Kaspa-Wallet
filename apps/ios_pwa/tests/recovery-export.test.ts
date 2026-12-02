import {test} from 'node:test';import assert from 'node:assert/strict';
import {recoveryExport} from '../vendor/apps/pwa_runtime/src/recoveryExport';
const words=Array(11).fill('abandon').concat('about').join(' ');
test('recovery export preserves exact legacy UTF8 including leading/trailing whitespace',()=>{
 for(const passphrase of ['  Keep Spaces  ','é㍍','e\u0301メートル','übergrößé🔐密码123','\ufeffKeep BOM','']){
  const secret='mnemonic-passphrase:'+Buffer.from(passphrase).toString('hex')+':'+words;
  const value=recoveryExport(secret,'owned',(w,p)=>{assert.equal(w,words);assert.equal(p,passphrase);return 'owned';});
  assert.equal(value.passphrase,passphrase);assert.equal(value.mnemonic,words);
 }
 assert.equal(recoveryExport('mnemonic:'+words,'owned',()=> 'owned').passphrase,null);
});
test('recovery export rejects invalid encoding and a mismatched derivation',()=>{
 for(const secret of ['private:'+'11'.repeat(32),'mnemonic-passphrase:0:'+words,'mnemonic-passphrase:ff:'+words])assert.throws(()=>recoveryExport(secret,'owned',()=> 'owned'));
 assert.throws(()=>recoveryExport('mnemonic:'+words,'owned',()=> 'different'),/reproduce/);
});
