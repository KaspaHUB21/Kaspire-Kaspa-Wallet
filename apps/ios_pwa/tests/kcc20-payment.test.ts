import test from 'node:test';import assert from 'node:assert/strict';
import {kcc20PlanReview,waitForPreparation,runSavedKcc20,recoverKcc20Journal} from '../src/services/kcc20-payment';
import type {OperationHost} from '../src/services/operations';
const sender='fixture-sender',recipient='fixture-recipient',hash='a'.repeat(64),first='b'.repeat(64),last='c'.repeat(64);
const record=()=>({type:'kcc20-plan',operation:{kind:'kcc20',sender,recipient,covenantId:'d'.repeat(64),ticker:'FIXTURE',amount:'210',decimals:1},plan:{reviewHash:hash,totalFeeSompi:100,transactions:[{transactionId:first,signedTxJson:'fixed-first'},{transactionId:last,signedTxJson:'fixed-last'}]},review:{steps:[{feeSompi:50,psktRequest:{tradeSummary:{amount:1000}}},{feeSompi:50}]},next:0,at:1});
function host(){const data=new Map<string,string>(),events:string[]=[];const h={context:{address:sender,network:'mainnet'},read:async(key:string)=>data.get(key)??null,write:async(key:string,value:string|null)=>{if(value===null)data.delete(key);else data.set(key,value);},guard:async()=>{events.push('guard');},publish:()=>{}} as unknown as OperationHost;return {h,data,events};}
test('cell-reserve review separates top-up/release from total network fees',()=>{
 const request={cells:[{valueSompi:100}],borrowedReceive:{valueSompi:200}},plan={totalFeeSompi:9,transactionCount:2,steps:[{}, {lockedKasOutputSompi:350}]};
 const review=kcc20PlanReview(request,plan);assert.equal(review.feeSompi,9);assert.equal(review.lockedKasSompi,'300');assert.equal(review.lockedKasTopUpSompi,'50');assert.equal(review.lockedKasReleasedSompi,'0');assert.match(review.details[0],/existing cell reused/);
 const released=kcc20PlanReview(request,{...plan,steps:[{lockedKasOutputSompi:250}]});assert.equal(released.lockedKasReleasedSompi,'50');
});
test('cancellation rejects immediately; late completion cannot return a prepared result',async()=>{
 let finish!:(v:string)=>void;const task=new Promise<string>(r=>finish=r),controller=new AbortController(),result=waitForPreparation(task,controller.signal);controller.abort();await assert.rejects(result,/cancelled.*Nothing was signed/);finish('late review');await new Promise(r=>setTimeout(r,0));await assert.rejects(result,/cancelled/);
 const aborted=new AbortController();aborted.abort();await assert.rejects(waitForPreparation(Promise.resolve('late'),aborted.signal),/cancelled/);
});
test('complete signed plan is saved before broadcast; final ID only and every step recorded once',async()=>{
 const {h,data,events}=host(),r=record();let persisted:any;const seen=new Set<string>();
 const result=await runSavedKcc20(r,h,{save:async p=>{persisted=structuredClone(p);events.push('save:'+p.next);},accepted:async id=>seen.has(id),broadcast:async tx=>{assert(persisted);assert.equal(persisted.plan.transactions[0].signedTxJson,'fixed-first');events.push('send:'+tx.transactionId);seen.add(tx.transactionId);}});
 assert.equal(result.transactionId,last);assert.equal(result.status,'confirmed');assert.equal(persisted.completed,true);assert(events.indexOf('save:0')<events.indexOf('send:'+first));assert(events.indexOf('save:1')<events.indexOf('send:'+last));
 const activity=JSON.parse(data.get('activity.mainnet.'+sender)!);assert.equal(activity.length,2);assert.equal(activity[0].counterparty,recipient);assert.equal(activity[1].counterparty,sender);assert.equal(activity[0].displayAmount,'21.0');assert.equal(activity[1].displayAmount,'100.0');assert.equal(data.get('kcc20.confirmed.'+hash),'true');
 const timestamps=activity.map((row:any)=>row.blockTime);await runSavedKcc20(r,h,{save:async()=>{},accepted:async()=>true,broadcast:async()=>assert.fail('must not rebroadcast accepted steps')});const replay=JSON.parse(data.get('activity.mainnet.'+sender)!);assert.equal(replay.length,2);assert.deepEqual(replay.map((row:any)=>row.blockTime),timestamps);
});
test('journal/storage failures stop before sending and leave immutable bytes intact',async()=>{
 const {h}=host();await assert.rejects(runSavedKcc20(record(),h,{save:async()=>{throw Error('storage unavailable');},accepted:async()=>false,broadcast:async()=>assert.fail('no send before save')}),/storage unavailable/);
 const other=host();other.h.context.address='different';await assert.rejects(runSavedKcc20(record(),other.h,{save:async()=>{},accepted:async()=>false,broadcast:async()=>assert.fail('wrong wallet')}),/different wallet/);
});
test('an orphan durable signature is recovered without signing replacement bytes',async()=>{
 const {h}=host(),r=record(),request={...r.operation,cells:[],amount:210};let recovered:any,prepare=0;
 h.call=async method=>{if(method==='savedSignedOperations')return {[hash]:{operation:'signKcc20Plan',request:JSON.stringify(request),reviewHash:hash,result:r.plan,at:1}};assert.equal(method,'prepareKcc20Plan');prepare++;return {...r.review,reviewHash:hash};};
 await assert.rejects(recoverKcc20Journal(h,null,async()=>false,async p=>{recovered=p;}),/recovered.*Continue/);assert.equal(prepare,1);assert.deepEqual(recovered.plan,r.plan);assert.equal(recovered.next,0);
});
test('fully accepted orphan journal restores activity and avoids new broadcasts or re-signing',async()=>{
 const {h,data}=host(),r=record();let saved:any;
 h.call=async method=>method==='savedSignedOperations'?{[hash]:{operation:'signKcc20Plan',request:JSON.stringify({...r.operation,cells:[],amount:210}),reviewHash:hash,result:r.plan,at:1}}:{...r.review,reviewHash:hash};
 await recoverKcc20Journal(h,null,async()=>true,async p=>{saved=p;});assert.equal(saved.completed,true);assert.equal(JSON.parse(data.get('activity.mainnet.'+sender)!).length,2);assert.equal(data.get('kcc20.confirmed.'+hash),'true');
});
