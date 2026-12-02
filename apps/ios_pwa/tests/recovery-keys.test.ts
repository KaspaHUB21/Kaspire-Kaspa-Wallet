import test from 'node:test';import assert from 'node:assert/strict';
import {restoredPaymentKey} from '../vendor/apps/pwa_runtime/src/recoveryKeys';
test('payment restore rebinds all four networks, never foreign addresses or sessions',()=>{
 const old='a'.repeat(32),next='b'.repeat(32),owner='kaspa:publicfixture',tn='kaspatest:publicfixture';
 for(const network of ['mainnet','testnet-10','igra','kasplex']){
  const address=network==='testnet-10'?tn:owner,key=`payment.${network}.${old}.${address}`;
  assert.equal(restoredPaymentKey(key,next,(a,testnet)=>a===(testnet?tn:owner)),`payment.${network}.${next}.${address}`);
  assert.equal(restoredPaymentKey(key,next,()=>false),key);
 }
 for(const key of ['wc.response.topic.1','payment.unknown.'+old+'.'+owner,'other.'+old])assert.equal(restoredPaymentKey(key,next,()=>true),key);
});
