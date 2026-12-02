import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeHdView,hdWalletCommand,hdId,hdVisible,hdKey} from '../src/services/hd-wallets';
function fixture(){
 const base={coinType:111111,account:0,change:0,index:0,address:'kaspa:primary',derivationPath:"m/44'/111111'/0'/0/0",used:true},context:any={wallet:{id:'w1',address:base.address,kind:'mnemonic',addresses:[base]},row:base},records=new Map([['payment.saved','keep-signed-bytes']]),calls:string[]=[];
 const h={context,guard:async()=>{},call:async(method:string,a:any={})=>{calls.push(method);if(method==='store.read')return records.get(a.key)??null;if(method==='store.write'){records.set(a.key,a.value);return null;}if(method==='unlock'){if(a.password!=='fixture password')throw Error('incorrect password');return true;}if(method==='deriveAddresses')return [{...a,address:`kaspa:${a.account}-${a.change}-${a.start}`,index:a.start,derivationPath:`m/44'/${a.coinType}'/${a.account}'/${a.change}/${a.start}`}];if(method==='registerHdAddresses'){for(const row of JSON.parse(a.addresses))if(!context.wallet.addresses.some((v:any)=>v.address===row.address))context.wallet.addresses.push(row);return null;}throw Error(method);}};return {h,records,calls};
}
test('HD creation derives and locally registers account receive/change and named subwallets',async()=>{
 const {h,calls,records}=fixture();const account:any=await hdWalletCommand(h,'hd.create',{walletId:'w1',kind:'account',coinType:111111,account:1,name:'Savings',password:'fixture password'});assert.equal(account.address,'kaspa:1-0-0');assert.equal(h.context.wallet.addresses.length,3);assert(calls.indexOf('unlock')<calls.indexOf('deriveAddresses'));assert.equal(decodeHdView(records.get(hdKey('kaspa:primary'))!).names['111111:1:0'],'Savings');
 await hdWalletCommand(h,'hd.create',{walletId:'w1',kind:'subwallet',coinType:111111,account:1,index:2,name:'Receipts',password:'fixture password'});assert.equal(h.context.wallet.addresses.length,4);assert.equal(records.get('payment.saved'),'keep-signed-bytes');
});
test('HD removal is local visibility metadata, retains all addresses and saved signatures, and is reversible',async()=>{
 const {h,records}=fixture(),row=h.context.row;await assert.rejects(hdWalletCommand(h,'hd.remove',{walletId:'w1',address:row.address,scope:'account',confirm:'REMOVE',password:'wrong'}),/incorrect/);assert.equal(records.size,1);
 const removed:any=await hdWalletCommand(h,'hd.remove',{walletId:'w1',address:row.address,scope:'account',confirm:'REMOVE',password:'fixture password'});assert.equal(removed.fallbackAddress,row.address);assert.equal(h.context.wallet.addresses.length,1);assert(!hdVisible(removed.view,row));assert.equal(records.get('payment.saved'),'keep-signed-bytes');
 const restored:any=await hdWalletCommand(h,'hd.restore',{walletId:'w1',address:row.address});assert(hdVisible(restored.view,row));
});
test('HD names and mutations are wallet/address/context bound and malformed state fails closed',async()=>{
 const {h,records}=fixture();await assert.rejects(hdWalletCommand(h,'hd.rename',{walletId:'other',address:h.context.row.address,name:'No'}),/wallet changed/);await assert.rejects(hdWalletCommand(h,'hd.rename',{walletId:'w1',address:'kaspa:foreign',name:'No'}),/does not belong/);await assert.rejects(hdWalletCommand(h,'hd.create',{walletId:'w1',kind:'subwallet',coinType:111111,account:0,index:2147483647,password:'fixture password'}),/valid BIP/);
 await hdWalletCommand(h,'hd.rename',{walletId:'w1',address:h.context.row.address,name:'Main'});assert.equal(decodeHdView(records.get(hdKey('kaspa:primary'))!).names[hdId(h.context.row)],'Main');assert.throws(()=>decodeHdView('{"version":1}'),/invalid/);h.guard=async()=>{throw Error('changed');};await assert.rejects(hdWalletCommand(h,'hd.restore',{walletId:'w1',address:h.context.row.address}),/changed/);
});
test('Receive rotation is primary/rotation only, skips explicit children, and retains existing metadata',async()=>{
 const {h,records}=fixture();h.context.network='mainnet';
 const child={...h.context.row,index:2,address:'kaspa:child',explicit:true},rotation={...h.context.row,index:1,address:'kaspa:rotation',explicit:true,receiveRotation:true};
 h.context.wallet.addresses.push(rotation,child);const before=JSON.stringify(h.context.wallet.addresses);
 h.context.row=child;await assert.rejects(hdWalletCommand(h,'hd.rotate',{walletId:'w1'}),/primary address/);assert.equal(JSON.stringify(h.context.wallet.addresses),before);
 h.context.row=rotation;const row:any=await hdWalletCommand(h,'hd.rotate',{walletId:'w1'});assert.equal(row.index,3);assert.equal(row.receiveRotation,true);assert.equal(row.explicit,true);assert.equal(JSON.stringify(h.context.wallet.addresses.slice(0,3)),before);assert.equal(records.get('payment.saved'),'keep-signed-bytes');
});
test('Receive rotation fails closed on unsupported network, exhausted gap, stale context or bad derivation',async()=>{
 for(const scenario of ['network','gap','stale','derive']){
  const {h,calls}=fixture();h.context.network='mainnet';const before=JSON.stringify(h.context.wallet.addresses);
  if(scenario==='network')h.context.network='igra';
  if(scenario==='gap')h.context.wallet.addresses.push({...h.context.row,index:19,address:'kaspa:19',used:false,explicit:true});
  const expected=JSON.stringify(h.context.wallet.addresses),call=h.call;
  if(scenario==='stale')h.guard=async()=>{throw Error('context changed');};
  if(scenario==='derive')h.call=async(m,a)=>m==='deriveAddresses'?[]:call(m,a);
  await assert.rejects(hdWalletCommand(h,'hd.rotate',{walletId:'w1'}));assert.equal(JSON.stringify(h.context.wallet.addresses),expected);assert(!calls.includes('registerHdAddresses'));assert(before.length>0);
 }
});
