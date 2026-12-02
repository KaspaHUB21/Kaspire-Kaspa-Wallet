import {test} from 'node:test';import assert from 'node:assert/strict';
import {decodeSecretUtf8} from '../vendor/apps/pwa_runtime/src/secretText';
import {rpcErrorMessage} from '../src/security/protocol';
test('secret UTF-8 preserves all characters and never treats a leading BOM as a document marker',()=>{
 const encoder=new TextEncoder();
 for(const value of ['', '  Keep Spaces  ', '\ufeffKeep BOM', '\ufeff\ufeff Keep two BOMs\ufeff ', 'a\ufeffb', 'é㍍', 'e\u0301メートル', '🔐密码', 'a\0b']){
  const bytes=encoder.encode(value),before=bytes.slice();assert.equal(decodeSecretUtf8(bytes),value);assert.deepEqual(bytes,before);
 }
 assert.notEqual(decodeSecretUtf8(encoder.encode('é')),decodeSecretUtf8(encoder.encode('e\u0301')));
});
test('secret UTF-8 rejects truncated, overlong, surrogate and invalid encodings without mutating bytes',()=>{
 for(const input of [[0xff],[0xe2,0x82],[0xc0,0xaf],[0xed,0xa0,0x80],[0x80],[0xef,0xbb,0xbf,0xff]]){
  const bytes=Uint8Array.from(input),before=bytes.slice();assert.throws(()=>decodeSecretUtf8(bytes));assert.deepEqual(bytes,before);
 }
});
test('empty browser crypto errors remain explicit failed RPCs rather than false success',()=>{
 for(const error of [new Error(''),new DOMException('','OperationError'),null,undefined])assert.equal(rpcErrorMessage(error),'The operation failed safely.');
 assert.equal(rpcErrorMessage(new Error('Incorrect password')),'Incorrect password');
});
