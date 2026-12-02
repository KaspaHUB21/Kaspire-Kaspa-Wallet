import test from 'node:test';import assert from 'node:assert/strict';
import {saveDotkOffer,restoreDotkOffer,publishDotkOffer,dotkRecoveryKey,type ListingHost,type ListingIO} from '../src/services/dotk-listing';
import {createElement} from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {CoreReview} from '../src/components/operation-review';
const offer={terms:{name:'fixture',seller:'kaspa:fixture',feeAddress:'kaspa:fee',priceSompi:1500000000},listingTxId:'a'.repeat(64),saleId:'b'.repeat(64)};
test('before submission the public listing recovery code is visible and copyable outside technical details',()=>{const html=renderToStaticMarkup(createElement(CoreReview,{review:{profile:'dotk-listing-recovery-v1',message:'It contains no private key.',offer}}));assert.match(html,/Copy recovery code/);assert.match(html,/dotk-recovery-code/);assert.match(html,new RegExp(offer.listingTxId));assert.doesNotMatch(html,/<details/);});
function setup(){let value:string|null=null,posts=0,checks=0,valid=true;const h:ListingHost={context:{address:offer.terms.seller,network:'mainnet',wallet:{id:crypto.randomUUID(),address:offer.terms.seller},epoch:1},guard:async()=>{if(!valid)throw Error('Context changed');},read:async key=>{assert.equal(key,dotkRecoveryKey);return value;},write:async(key,next)=>{assert.equal(key,dotkRecoveryKey);value=next;}};
 const io:ListingIO={parse:raw=>structuredClone(raw as Record<string,any>),verify:async()=>{checks++;},publish:async row=>{assert.deepEqual(row,offer);posts++;},pause:async()=>{}};
 return {h,io,get value(){return value;},get posts(){return posts;},get checks(){return checks;},invalidate(){valid=false;}};
}
test('publication recovery is metadata-only, verifies exact offer and deduplicates rapid clicks',async()=>{
 const f=setup();let release!:()=>void;const wait=new Promise<void>(r=>release=r);f.io.verify=async()=>wait;
 const a=publishDotkOffer(f.h,f.io,offer),b=publishDotkOffer(f.h,f.io,offer);release();const results=await Promise.all([a,b]);assert.equal(f.posts,1);assert(results.every(row=>row.published&&row.transactionId===offer.listingTxId));assert.deepEqual(JSON.parse(f.value!)[0],offer);
});
test('late confirmation and busy directory retry the same offer without another transaction',async()=>{
 const f=setup();let verifies=0,attempts=0;f.io.verify=async()=>{if(++verifies===1)throw Error('Not accepted yet');};f.io.publish=async row=>{assert.deepEqual(row,offer);if(++attempts===1)throw Error('Directory busy');};
 const result=await publishDotkOffer(f.h,f.io,offer);assert.equal(result.published,true);assert.equal(verifies,3);assert.equal(attempts,2);
});
test('unavailable publication remains recoverable; restored metadata never signs or publishes',async()=>{
 const f=setup();f.io.publish=async()=>{throw Error('Unavailable');};await assert.rejects(publishDotkOffer(f.h,f.io,offer),/publication is pending/);assert.deepEqual(JSON.parse(f.value!)[0],offer);
 const g=setup();await restoreDotkOffer(g.h,g.io,JSON.stringify(offer));assert.equal(g.posts,0);assert.equal(g.checks,1);
 await assert.rejects(restoreDotkOffer(g.h,g.io,'x'.repeat(8193)),/8192/);
});
test('wrong seller, wrong network, invalid proof and changed session cannot publish or write recovery',async()=>{
 for(const mode of ['seller','network','proof','session']){const f=setup();if(mode==='seller')f.h.context.address='kaspa:someone-else';if(mode==='network')f.h.context.network='testnet-10';if(mode==='proof')f.io.verify=async()=>{throw Error('Invalid proof');};if(mode==='session')f.io.verify=async()=>{f.invalidate();};await assert.rejects(publishDotkOffer(f.h,f.io,offer));assert.equal(f.posts,0);assert.equal(f.value,null);}
});
test('same transaction cannot replace terms or sale covenant; concurrent saves retain both offers',async()=>{
 const f=setup();await saveDotkOffer(f.h,f.io,offer);for(const changed of [{...offer,saleId:'c'.repeat(64)},{...offer,terms:{...offer.terms,priceSompi:2000000000}}])await assert.rejects(saveDotkOffer(f.h,f.io,changed),/conflict/);assert.deepEqual(JSON.parse(f.value!)[0],offer);
 const g=setup();await Promise.all([saveDotkOffer(g.h,g.io,offer),saveDotkOffer(g.h,g.io,{...offer,listingTxId:'d'.repeat(64)})]);assert.equal(JSON.parse(g.value!).length,2);
});
