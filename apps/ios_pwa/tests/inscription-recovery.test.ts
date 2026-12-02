import test from 'node:test';import assert from 'node:assert/strict';
import {inscriptionSignatureTarget,recoverInscription,sameInscription} from '../vendor/apps/pwa_runtime/src/inscriptionRecovery';
const sender='kaspa:sender',owner='kaspa:root',wallet='fixture',operation={kind:'krc20',sender,recipient:'kaspa:recipient',ticker:'TEST',amount:'100',tokenId:'',assetId:''},plan={commitAddress:'kaspa:commit',commitAmountSompi:30000000},describe=()=>plan;
const request={sender,walletAddress:sender,recipient:plan.commitAddress,amountSompi:30000000,sendAll:false,utxosJson:'[]'},id='a'.repeat(64),revealId='b'.repeat(64),signed={transactionId:id,submitJson:'commit'},reveal={transactionId:revealId,submitJson:'reveal'},key=`payment.mainnet.${wallet}.${sender}`;
const intent=()=>({type:'inscription',operation,plan,commitRequest:request,stage:'commit-prepared'});
const commit=()=>({operation:'signTransaction',walletAddress:owner,request:JSON.stringify(request),result:signed});
const revealEntry=()=>({operation:'signReveal',walletAddress:owner,request:JSON.stringify({operation,commitTransactionId:id,commitUtxosJson:'[]',feeRate:100}),result:reveal});
test('native signing checkpoint binds exact wallet, operation, commit script and request before atomic persistence',()=>{
 const records={[key]:JSON.stringify(intent())},t=inscriptionSignatureTarget(records,wallet,'signTransaction',JSON.stringify(request),describe)!;
 assert.equal(t.key,key);assert.equal(t.step,'signed');assert.equal(inscriptionSignatureTarget(records,'foreign','signTransaction',JSON.stringify(request),describe),null);
 assert.equal(inscriptionSignatureTarget(records,wallet,'signTransaction',JSON.stringify({...request,amountSompi:1}),describe),null);
 assert.throws(()=>inscriptionSignatureTarget(records,wallet,'signTransaction',JSON.stringify(request),()=>({...plan,commitAddress:'foreign'})),/differs/);
 assert.throws(()=>inscriptionSignatureTarget({[key]:JSON.stringify({...intent(),signed})},wallet,'signTransaction',JSON.stringify(request),describe),/already/);
 const r={...intent(),signed},entry=revealEntry();assert.equal(inscriptionSignatureTarget({[key]:JSON.stringify(r)},wallet,'signReveal',entry.request,describe)!.step,'reveal');
 assert.equal(inscriptionSignatureTarget({[key]:JSON.stringify(r)},wallet,'signReveal',JSON.stringify({...JSON.parse(entry.request),commitTransactionId:revealId}),describe),null);
});
test('crash recovery adopts original signatures without mutation or replacement and rejects foreign or changed intent',()=>{
 const original=intent(),journal={[id]:commit(),[revealId]:revealEntry()},before=structuredClone(journal),r=recoverInscription(original,journal,owner,describe);
 assert.equal(r.signed,signed);assert.equal(r.reveal,reveal);assert.equal(original.stage,'commit-prepared');assert.deepEqual(journal,before);
 assert.equal(recoverInscription(original,journal,'foreign',describe),original);
 assert.equal(recoverInscription({...original,commitRequest:{...request,utxosJson:'changed'}},journal,owner,describe).signed,undefined);
 assert.equal(recoverInscription({...original,signed,operation:{...operation,recipient:'foreign'}},{[revealId]:revealEntry()},owner,describe).reveal,undefined);
 assert(sameInscription({...operation,displayAmount:'1.00'},{...operation,displayAmount:'1'}));
});
test('old orphan repair requires the locally derived exact intent and ambiguity fails closed',()=>{
 const legacy={type:'inscription',operation,plan,stage:'commit-prepared'},r=recoverInscription(legacy,{[id]:commit()},owner,describe,true);
 assert.equal(r.signed,signed);assert.deepEqual(r.commitRequest,request);
 assert.throws(()=>recoverInscription(legacy,{[id]:commit(),[revealId]:{...commit(),result:reveal}},owner,describe,true),/Multiple/);
 assert.throws(()=>recoverInscription({...legacy,plan:{...plan,commitAmountSompi:1}},{[id]:commit()},owner,describe,true),/differs/);
 assert.equal(recoverInscription({...legacy,operation:{...operation,sender:'kaspa:foreign'}},{[id]:commit()},owner,describe,true).signed,undefined);
});
