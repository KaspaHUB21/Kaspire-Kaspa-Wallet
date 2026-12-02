import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {transferNeedsContinuation,transferTitle} from '../src/domain/transfer-display';
import {TransactionProgress} from '../src/components/transaction-progress';
test('submitted or unavailable payments are never presented as completed',()=>{
 for(const result of [{status:'pending'},{status:'submitted'},{status:'unknown'},{}])assert.equal(transferTitle(result),'Confirming payment');
 assert.equal(transferTitle({status:'confirmed'}),'Payment confirmed');
 assert.equal(transferTitle({status:'reverted'}),'Payment reverted');
});
test('a missing reveal or unfinished signed plan retains explicit continuation',()=>{
 for(const result of [{status:'pending',requiresReveal:true},{status:'pending',completedSteps:1,totalSteps:2}]){
  assert.equal(transferNeedsContinuation(result),true);assert.equal(transferTitle(result),'Continue saved payment');
 }
 assert.equal(transferNeedsContinuation({status:'pending',completedSteps:2,totalSteps:2}),false);
 assert.equal(transferNeedsContinuation({status:'confirmed',requiresReveal:true}),false);
});
test('pending UI is an accessible indeterminate progress surface, not a success receipt',()=>{
 const html=renderToStaticMarkup(createElement(TransactionProgress,{transactionId:'a'.repeat(64)}));
 assert.match(html,/<progress aria-label="Confirming payment"/);assert.match(html,/role="status"/);
 assert.match(html,/a{64}/);assert.doesNotMatch(html,/awaiting confirmation|Payment confirmed|value=/);
});
