import test from 'node:test';
import assert from 'node:assert/strict';
import { abortKcc20Journal, kcc20AbortKey } from './generated/kcc20Abort.mjs';

const sender='kaspa:fixture', other='kaspa:other';
const operation={ covenantId:'a'.repeat(64),recipient:'kaspa:recipient',amount:'7' };
const plan={ sender, operation, reviewHash:'b'.repeat(64), createdAt:2, nextStep:0,
  transactions:[{transactionId:'c'.repeat(64),signedTxJson:'not returned to abort UI'}] };
const old={compoundSender:sender,covenantId:operation.covenantId,to:operation.recipient,
  amount:'7',afterCompound:{transactionId:'d'.repeat(64)}};

test('hard abort removes just this payment and its matching migrated continuation',()=>{
  const journals={pendingKcc20Plans:{[sender]:plan,[other]:{...plan,sender:other}},pendingKcc20Compound:old};
  const expected=kcc20AbortKey(sender,journals);
  assert(!expected.includes('signedTxJson'));
  const next=abortKcc20Journal(sender,journals,expected);
  assert.equal(next.pendingKcc20Compound,null);
  assert.equal(next.pendingKcc20Plans[other],journals.pendingKcc20Plans[other]);
  assert.equal(kcc20AbortKey(sender,next),null);
  assert.throws(()=>abortKcc20Journal(sender,next,expected),/changed/);
  assert.equal(journals.pendingKcc20Plans[sender],plan);
});
test('hard abort leaves unrelated legacy payments and rejects stale checkpoint or account',()=>{
  const journals={pendingKcc20Plans:{[sender]:plan},pendingKcc20Compound:{...old,amount:'8'}};
  const expected=kcc20AbortKey(sender,journals);
  assert.deepEqual(abortKcc20Journal(sender,journals,expected).pendingKcc20Compound,journals.pendingKcc20Compound);
  assert.throws(()=>abortKcc20Journal(other,journals,expected),/changed/);
  const moved={...journals,pendingKcc20Plans:{[sender]:{...plan,nextStep:1}}};
  assert.throws(()=>abortKcc20Journal(sender,moved,expected),/changed/);
});
test('legacy saved final payment can be aborted locally too',()=>{
  const journals={ pendingKcc20Compound:{...old,finalPayment:{transactionId:'e'.repeat(64)}} };
  assert.equal(abortKcc20Journal(sender,journals,kcc20AbortKey(sender,journals)).pendingKcc20Compound,null);
});
