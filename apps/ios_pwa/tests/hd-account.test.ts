import {test} from 'node:test';import assert from 'node:assert/strict';
import {kaspaAccountScope,nextReceiveIndex} from '../src/domain/hd-account';
const primary={address:'primary',coinType:111111,account:0,change:0,index:0},rotation={...primary,address:'rotation',index:1,receiveRotation:true,explicit:true},child={...primary,address:'child',index:2,explicit:true},change={...primary,address:'change',change:1};
test('KAS scope matches Android: primary and rotation aggregate but explicit subwallet stays separate',()=>{
 const all=[child,rotation,change,primary],before=structuredClone(all);
 for(const selected of [primary,rotation]){const scope=kaspaAccountScope('mnemonic',selected,all);assert.equal(scope.primary.address,'primary');assert.deepEqual(scope.addresses,[primary,rotation]);assert(scope.canRotate);}
 for(const selected of [child,change]){const scope=kaspaAccountScope('mnemonic',selected,all);assert.deepEqual(scope.addresses,[selected]);assert.equal(scope.primary,selected);assert(!scope.canRotate);}
 assert.deepEqual(all,before);
});
test('KAS scopes separate coin types, BIP44 accounts, private/watch wallets and missing primaries',()=>{
 for(const coinType of [111111,972])for(const account of [0,1]){
  const p={...primary,coinType,account},r={...rotation,coinType,account},otherCoin={...rotation,coinType:coinType===972?111111:972},otherAccount={...rotation,account:account+1};
  assert.deepEqual(kaspaAccountScope('mnemonic',r,[otherCoin,otherAccount,p,r]).addresses,[p,r]);
  assert.deepEqual(kaspaAccountScope('mnemonic',r,[r]).addresses,[r]);assert(!kaspaAccountScope('mnemonic',r,[r]).canRotate);
  for(const kind of ['private-key','watch-only']){const s=kaspaAccountScope(kind,p,[p,r]);assert.deepEqual(s.addresses,[p]);assert(!s.canRotate);}
 }
});
test('new receive issuance preserves explicit/rotated coordinates, ignores unused lookahead and bounds discovery gap',()=>{
 assert.equal(nextReceiveIndex(primary,[primary,rotation,child]),3);
 assert.equal(nextReceiveIndex(primary,[primary,{...child,index:19,explicit:false}]),1);
 assert.equal(nextReceiveIndex(primary,[primary,{...child,index:18}]),19);
 assert.throws(()=>nextReceiveIndex(primary,[primary,{...child,index:19}]),/gap limit/);
 assert.equal(nextReceiveIndex(primary,[primary,{...child,index:19,used:true}]),20);
 assert.throws(()=>nextReceiveIndex(primary,[primary,{...child,index:2147483646,used:true}]),/gap limit/);
 assert.equal(nextReceiveIndex(primary,[primary,{...child,coinType:972,index:50,used:true}]),1);
});
