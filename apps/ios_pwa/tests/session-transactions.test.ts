import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {UnlockedSession,requireSessionReview,sessionTransactionOperations} from '../vendor/apps/pwa_runtime/src/sessionTransactions';
test('unlocked lease cannot be revived through activity after idle expiry, clock rollback or closing',()=>{
 const s=new UnlockedSession();assert(s.expired(1000));assert.equal(s.touch(1000),false);
 s.configure(1);s.unlocked(1000);assert.equal(s.expired(60999),false);assert(s.expired(61000));assert.equal(s.touch(61000),false);assert(s.expired(62000));
 s.unlocked(100000);assert(s.touch(150000));assert(!s.expired(209999));assert(s.expired(210000));
 s.unlocked(300000);assert(s.expired(299999));s.clear();assert(s.expired(300001));assert(!s.touch(300001));
 s.configure(0);s.unlocked(400000);assert(!s.expired(999999999));s.clear();assert(s.expired(999999999));
 for(const minutes of [-1,1.5,NaN,Infinity,1441,'5'])assert.throws(()=>s.configure(minutes));
});
test('session grants are restricted to current exact financial reviews, never messages, secrets, exports or delete',()=>{
 const hash='a'.repeat(64),r={operation:'signPskt',wallet:'root-A',epoch:7,at:1000};requireSessionReview('signPskt',hash,r,'root-A',7,2000);
 for(const operation of ['exportPrivateKey','exportPrivateKeys','exportRecoveryBackup','exportEncryptedBackup','exportRecoveryPhrase','deleteWallet','signPersonalMessage','signUnknown']){assert(!sessionTransactionOperations.has(operation));assert.throws(()=>requireSessionReview(operation,hash,{...r,operation},'root-A',7,2000));}
 for(const [operation,binding,review,wallet,epoch,now]of [
 ['signPskt',hash,undefined,'root-A',7,2000],['signPskt','wrong',r,'root-A',7,2000],['signTransaction',hash,r,'root-A',7,2000],['signPskt',hash,r,'root-B',7,2000],['signPskt',hash,r,'root-A',8,2000],['signPskt',hash,r,'root-A',7,301001],['signPskt',hash,r,'root-A',7,999]
 ] as any[])assert.throws(()=>requireSessionReview(operation,binding,review,wallet,epoch,now));
});
test('session grant is internal-only, credential-free, rechecked before signing and still one-shot',()=>{
 const adapter=fs.readFileSync('scripts/adapt-runtime.mjs','utf8'),protocol=fs.readFileSync('src/security/protocol.ts','utf8');
 assert(!protocol.includes("'authorizeSessionTransaction'"));assert(adapter.includes('sessionTransaction:true'));assert(adapter.includes('grant.sessionTransaction&&this.transactionSession.expired()'));
 const runtime=fs.readFileSync('vendor/apps/pwa_runtime/src/runtime.ts','utf8');assert(runtime.includes('this.approvals.delete(token)'));assert(runtime.includes('grant.epoch!==this.epoch||grant.wallet!==this.selected().id'));assert(runtime.includes('review.request!==request'));
 const lease=fs.readFileSync('vendor/apps/pwa_runtime/src/sessionTransactions.ts','utf8');assert(!/localStorage|sessionStorage|indexedDB|password\s*[:=]/.test(lease));
});
