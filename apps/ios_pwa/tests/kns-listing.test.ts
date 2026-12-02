import {test} from 'node:test';
import assert from 'node:assert/strict';
import {knsListingId,knsIsListed,knsOrderMatches} from '../src/domain/kns-listing';
const id='c'.repeat(64)+'i0',other='d'.repeat(64)+'i0';
test('KNS listing normalizes owned rows and retained pre-fix publication journals',()=>{
 assert.equal(knsListingId({name:'Bigbootybuttstuff.kas',asset_id:id}),id);
 assert.equal(knsListingId({stage:'publish',operation:{assetId:id},asset_id:id}),id);
 assert.equal(knsListingId({assetId:id.toUpperCase(),asset_id:id}),id);
 assert.equal(knsListingId({operation:{assetId:id},assetId:id,asset_id:id}),id);
});
test('KNS listed actions use exact inscription ID, live order status and the current seller',()=>{
 for(const status of ['listed','LISTED_FOR_SALE',{state:'listed'}])assert(knsIsListed({status}));
 for(const status of ['default','owned','cancelled',null,{}])assert(!knsIsListed({status}));
 const seller='kaspa:fixture',row={orderId:'known-order',assetId:id,sellerWalletAddress:seller,status:'LISTED_FOR_SALE'};
 assert(knsOrderMatches(row,id,seller));
 for(const changed of [{...row,assetId:other},{...row,sellerWalletAddress:'someone-else'},{...row,status:'CANCELLED'},{...row,orderId:'../wrong'},{...row,assetId:undefined,name:'Bigbootybuttstuff.kas'}])assert(!knsOrderMatches(changed,id,seller));
});
test('KNS listing never uses a domain name as inscription identity or ignores conflicting IDs',()=>{
 for(const row of [{name:'Bigbootybuttstuff.kas'},{asset_id:'Bigbootybuttstuff.kas'},{assetId:id.slice(0,64)},{assetId:id,asset_id:other},{operation:{assetId:other},assetId:id},{operation:{assetId:42},asset_id:id}])assert.throws(()=>knsListingId(row),/KNS/);
});
