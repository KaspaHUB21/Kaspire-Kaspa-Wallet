import test from 'node:test';
import assert from 'node:assert/strict';
import {visibleSubwallets} from '../src/domain/subwallets';
import {checkPwaUpdate} from '../src/app/update-check';
test('subwallet presentation matches native active HD groups, excludes change/rotation/gap rows',()=>{
 const row=(account:number,index:number,extra={})=>({coinType:111111,account,index,change:0,address:`address-${account}-${index}`, ...extra});
 const rows=[row(0,0),row(0,1),row(0,2,{explicit:true}),row(0,3,{used:true}),row(0,4,{used:true,receiveRotation:true}),row(0,5,{explicit:true,change:1}),row(1,0),row(2,0),row(2,2,{explicit:true}),row(0,0,{coinType:972,used:true,address:'legacy'})];
 assert.deepEqual(visibleSubwallets(rows).map(r=>r.address),['legacy','address-0-0','address-0-2','address-0-3','address-2-0','address-2-2']);assert.equal(rows.length,10,'No rows or holdings are removed by a display preference.');
});
test('PWA check rejects missing, inactive and wrong-scope workers rather than claiming up to date',async()=>{
 for(const reg of [undefined,{scope:'https://ios.kaspire.me/react/',active:{}},{scope:'https://ios.kaspire.me/',active:null}])await assert.rejects(checkPwaUpdate({getRegistration:async()=>reg} as any),/not active/);
});
test('wallet overview omits only the parent address and duplicate aliases, not real account/subwallet entries',()=>{
 const row=(account:number,index:number,address:string)=>({coinType:111111,account,index,address,change:0,explicit:true});
 const rows=[row(0,0,'parent'),row(0,0,'parent'),row(0,1,'child'),row(1,0,'account')];
 assert.deepEqual(visibleSubwallets(rows,'parent').map(r=>r.address),['child','account']);assert.equal(rows.length,4);assert.deepEqual(visibleSubwallets([rows[0]],'parent'),[]);
});
test('PWA check uses the React registration and leaves activation to explicit local approval',async()=>{
 let updates=0;const waiting={postMessage:()=>{throw Error('Must not auto-activate');}},reg={scope:'https://ios.kaspire.me/',active:{},waiting,update:async()=>{updates++;}};
 assert.equal(await checkPwaUpdate({getRegistration:async(scope:string)=>{assert.equal(scope,'/');return reg;}} as any),reg);assert.equal(updates,1);
});
test('PWA install is awaited and failed checks are not reported as successful',async()=>{
 const installing=Object.assign(new EventTarget(),{state:'installing'}),reg={scope:'https://ios.kaspire.me/',active:{},installing,update:async()=>{setTimeout(()=>{installing.state='installed';installing.dispatchEvent(new Event('statechange'));},1);}};
 assert.equal(await checkPwaUpdate({getRegistration:async()=>reg} as any),reg);
 await assert.rejects(checkPwaUpdate({getRegistration:async()=>({...reg,update:async()=>{throw Error('offline fixture');}})} as any),/offline fixture/);
});
