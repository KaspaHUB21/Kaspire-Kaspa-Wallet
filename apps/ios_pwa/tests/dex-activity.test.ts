import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readDexActivity,dexActivityTitle,dexActivityDetails} from '../src/domain/dex-activity';
const row={side:'buy',ticker:'GUZA',amount_tokens:'90151',kas_flow_sompi:'2499981529',txid:'a'.repeat(64)};
test('DEX history accepts real Rocket object envelopes and existing direct-list providers',()=>{for(const response of [[row],{activity:[row],page:1,total:1},{items:[row]},{data:[row]},{data:{items:[row]}}])assert.deepEqual(readDexActivity(response),{rows:[row]});});
test('Valid empty history is distinct from unknown, failed or malformed history',()=>{for(const response of [[],{activity:[]},{items:[]},{data:[]}])assert.deepEqual(readDexActivity(response),{rows:[]});for(const response of [null,undefined,{},'bad',{error:'offline',activity:[]},{activity:{}},{activity:[null]},{items:[row,17]},[[]]]){const v=readDexActivity(response);assert.equal(v.rows,null);assert(v.warning?.includes('retained'));}});
test('Rocket activity converts pinned 3-decimal token units and sompi exactly',()=>{assert.equal(dexActivityTitle(row),'buy GUZA');assert.deepEqual(dexActivityDetails('rocket',row),{'Token amount':'90.151 GUZA','KAS trade amount':'24.99981529 KAS','Transaction ID':'a'.repeat(64),'Token covenant ID':undefined});});
test('History does not crash on invalid quantities or object-valued labels',()=>{for(const value of [null,{},[],false,'NaN','1.2',9007199254740992]){const v=dexActivityDetails('rocket',{amount_tokens:value,kasSompi:value});assert.equal(v['Token amount'],'Unavailable');assert.equal(v['KAS trade amount'],'Unavailable');}assert.equal(dexActivityTitle({side:{},symbol:{}}),'Swap');});
test('History retains exact large raw quantities and separates known token profiles',()=>{assert.equal(dexActivityDetails('rocket',{amount_tokens:'9007199254740993000'})['Token amount'],'9,007,199,254,740,993 tokens');assert.equal(dexActivityDetails('kasforge',{tick:'F',tokens:'1000000',kasSompi:'100000001'})['Token amount'],'1,000,000 F');assert.equal(dexActivityDetails('braid',{tokens:'1000000'})['Token amount'],'Unavailable');});
test('Preformatted activity quantities and transaction aliases remain supported',()=>{const v=dexActivityDetails('kasforge',{displayAmount:'1,000.123',symbol:'F',transaction_id:'b'.repeat(64),status:'filled'});assert.equal(v['Token amount'],'1,000.123 F');assert.equal(v['Transaction ID'],'b'.repeat(64));assert.equal(v.Status,'filled');});
test('KRON history reads exact KAS trade amount only from the matching saved transaction and token',()=>{
 const id='a'.repeat(64),cid='c'.repeat(64),entry={transactionId:id,covenantId:cid,assetSymbol:'KRON',displayAmount:'3,308',rawJson:{transactionId:id,token:{covenantId:cid},summary:{grossKasSompi:'2500000000'}}};
 const d=dexActivityDetails('kron',entry);assert.equal(d['Token amount'],'3,308 KRON');assert.equal(d['KAS trade amount'],'25 KAS');
 assert.equal(dexActivityDetails('kron',{...entry,transactionId:'b'.repeat(64)})['KAS trade amount'],'Unavailable');
 assert.equal(dexActivityDetails('kron',{...entry,covenantId:'d'.repeat(64)})['KAS trade amount'],'Unavailable');
 assert.equal(dexActivityDetails('kron',{rawJson:entry.rawJson})['KAS trade amount'],'Unavailable');
});
