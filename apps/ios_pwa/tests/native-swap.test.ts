import test from 'node:test';import assert from 'node:assert/strict';
import {nativeSwapReview,nativeBalance} from '../src/domain/trestly';
import {nativeSwapJournal} from '../src/services/native-swap-journal';
const review={profile:'trestly-mainnet-v2',side:'buy',amountIn:'100000000',amountOut:'1234567',maxFeeSompi:'30000000',tokenValueSompi:'150000000',reviewHash:'b'.repeat(64)};
test('native swap review has actual KAS/kUSDT units, storage and exact MAX',()=>{
 const buy=nativeSwapReview(review);assert.equal(buy['You pay'],'1 KAS');assert.equal(buy['You receive'],'1.234567 kUSDT');assert.equal(buy['Your token storage'],'1.5 KAS · not a fee');
 const sell=nativeSwapReview({...review,side:'sell',amountIn:'1234567',amountOut:'100000000'});assert.equal(sell['You pay'],'1.234567 kUSDT');assert.equal(sell['You receive'],'1 KAS');assert(!Object.hasOwn(sell,'Your token storage'));
 const balance={verifiedRaw:'19999999999999999',maximumRaw:'999999999999999',maximumAmount:'999999999.999999',complete:false,count:64};assert.deepEqual(nativeBalance(balance),balance);
 assert.throws(()=>nativeBalance({...balance,maximumAmount:'999999999.999998'}));assert.throws(()=>nativeBalance({...balance,complete:null}));assert.throws(()=>nativeSwapReview({...review,profile:'other'}));
});
function fixture(){
 const records=new Map<string,string>(),address='kaspa:fixture',key='trestly.pending.v1.'+address,id='a'.repeat(64),request={sender:address,side:'buy'},result={transactionId:id,wrpcJson:'{"sequence":18446744073709551615}',review},entry={operation:'signTrestly',walletAddress:'root',request:JSON.stringify(request),reviewHash:review.reviewHash,result,at:1},entries:Record<string,any>={[id]:entry};let accepted=false,fail=false;
 const journal=nativeSwapJournal({address,rootAddress:'root',guard:async()=>{},read:async k=>records.get(k)??null,write:async(k,v)=>{if(fail)throw Error('Storage unavailable');v===null?records.delete(k):records.set(k,v);},signed:async()=>entries,check:async()=>({confirmed:accepted})});
 return {records,key,id,request,result,entry,entries,journal,setAccepted:()=>{accepted=true;},fail:()=>{fail=true;}};
}
test('signature/receipt crash recovers original exact bytes; only independent confirmation permits retirement',async()=>{
 const f=fixture(),raw=await f.journal.read(f.key),record=JSON.parse(raw!);assert.equal(record.wrpcJson,f.result.wrpcJson);assert.equal(f.records.get(f.key),raw);
 await f.journal.beforeSubmit(f.id,f.result.wrpcJson);await assert.rejects(f.journal.beforeSubmit(f.id,'{"sequence":18446744073709552000}'),/exact durably saved/);
 await f.journal.write(f.key+'.last',JSON.stringify({...record,status:'confirmed'}));await assert.rejects(f.journal.write(f.key,null),/confirmation is unavailable/);assert(f.records.has(f.key));
 f.setAccepted();await f.journal.write(f.key,null);assert(!f.records.has(f.key));(f.entry as any).confirmed=true;assert.equal(await f.journal.read(f.key),null);
});
test('unknown ownership, changed requests, storage failure and multiple unresolved swaps fail closed',async()=>{
 const f=fixture();await f.journal.read(f.key);await assert.rejects(f.journal.write(f.key,JSON.stringify({...f.result,request:{sender:'other'}})),/differs/);await assert.rejects(f.journal.read('other'),/Wrong/);
 const broken=fixture();broken.fail();await assert.rejects(broken.journal.read(broken.key),/Storage/);assert.equal(broken.entry.result.wrpcJson,broken.result.wrpcJson);
 const multiple=fixture();multiple.entries['c'.repeat(64)]={...multiple.entry,result:{...multiple.result,transactionId:'c'.repeat(64)}};await assert.rejects(multiple.journal.read(multiple.key),/Multiple/);
});
