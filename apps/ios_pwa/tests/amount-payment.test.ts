import {test} from 'node:test';import assert from 'node:assert/strict';
import {parseAmount,formatAmount,percent,exactJson} from '../src/domain/amount';
import {paymentQr,paymentRequest} from '../src/domain/payment';
test('receive requests preserve exact decimal amounts and never silently omit invalid values',()=>{
 const address='kaspa:'+'q'.repeat(61);assert.equal(paymentRequest(address),address);assert.equal(paymentRequest(address,' 1,25 '),address+'?amount=1.25');
 assert.deepEqual(paymentQr(paymentRequest(address,'0.00000001'),'mainnet'),{address,amount:'0.00000001'});
 for(const value of ['-1','1.000000001','1e3','1,000,000'])assert.throws(()=>paymentRequest(address,value));
});
test('token units remain exact at 0, 3 and 8 decimals, including large balances',()=>{
 assert.equal(parseAmount('250',3),250000n);assert.equal(parseAmount('250',8),25000000000n);assert.equal(parseAmount('250',0),250n);
 assert.equal(formatAmount('999999932013959',8),'9,999,999.32013959');
 assert.equal(percent('999999932013959',25),'249999983003489');
 assert.throws(()=>parseAmount('1.001',0));assert.throws(()=>parseAmount('1,000',3));
});
test('unsafe numeric JSON is rejected rather than silently rounded',()=>{
 assert.throws(()=>exactJson('{"amount":9999999999999999999}'));
 assert.deepEqual(exactJson('{"amount":"9999999999999999999"}'),{amount:'9999999999999999999'});
});
test('L2 QR codes accept Ethereum-style addresses and enforce their chain',()=>{
 const address='0x'+'12'.repeat(20);assert.equal(paymentQr(address,'igra').address,address);
 assert.equal(paymentQr('ethereum:'+address+'@38833','igra').address,address);
 assert.equal(paymentQr('ethereum:'+address+'@202555','kasplex').address,address);
 assert.throws(()=>paymentQr('ethereum:'+address+'@38833','kasplex'));
 assert.throws(()=>paymentQr(address,'mainnet'));
});
