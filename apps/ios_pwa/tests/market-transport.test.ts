import {test} from 'node:test';import assert from 'node:assert/strict';
import {kaspacomSignedJson} from '../src/domain/market-transport';
test('KaspaCom transport assigns only the independently computed native ID, preserving all signed fields',()=>{
 const tx={version:0,inputs:[{transactionId:'b'.repeat(64),index:0,signatureScript:'abcdef'}],outputs:[{value:'6348010000',scriptPublicKey:'000020abcac'}],storageMass:'0',payload:''},id='a'.repeat(64);
 const result=JSON.parse(kaspacomSignedJson({transactionId:id,signedTxJson:JSON.stringify(tx)}));assert.equal(result.id,id);delete result.id;assert.deepEqual(result,tx);
 assert.throws(()=>kaspacomSignedJson({transactionId:id,signedTxJson:JSON.stringify({...tx,id:'c'.repeat(64)})}));assert.throws(()=>kaspacomSignedJson({transactionId:'provider-value',signedTxJson:JSON.stringify(tx)}));
});
