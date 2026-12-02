import {test} from 'node:test';import assert from 'node:assert/strict';
import {marketStatusMatches,needsMarketSync,marketReceiptState} from '../src/domain/market-settlement';
const id='a'.repeat(64);
test('published Agora listing has a success receipt, without inventing purchase confirmation',()=>{
 const listed=marketReceiptState({action:'list',transactionId:id,published:true});assert(listed.listed);assert.equal(listed.title,'Listing published');assert.equal(listed.transactionId,id);assert(!listed.checking);assert(!listed.confirmed);
 const pending=marketReceiptState({action:'list',transactionId:id,published:false});assert(!pending.listed);assert.equal(pending.title,'Listing saved');
});
test('accepted legacy cancellation remains recoverable until marketplace synchronization completes',()=>{
 const old={stage:'done',action:'cancel',confirmedTransactionId:id,signed:{transactionId:id}};
 assert(needsMarketSync(old));assert.equal(marketReceiptState(old).title,'Listing cancelled');assert(marketReceiptState(old).checking);
 assert(!needsMarketSync({...old,marketSync:'complete'}));assert(!marketReceiptState({...old,marketSync:'complete'}).checking);
 assert(!needsMarketSync({...old,outcome:'invalidated'}));assert(!needsMarketSync({...old,action:'create'}));
});
test('pending receipts show the known signed ID and never pretend confirmation or market completion',()=>{
 const state=marketReceiptState({stage:'settle',action:'cancel',status:'pending',signed:{transactionId:id}});
 assert.equal(state.transactionId,id);assert.equal(state.title,'Confirming cancellation');assert(!state.confirmed);assert(state.checking);
 assert(marketStatusMatches('cancel','CANCELLED'));assert(!marketStatusMatches('cancel','LISTED_FOR_SALE'));assert(!marketStatusMatches('cancel','COMPLETED'));assert(marketStatusMatches('buy','COMPLETED'));
 assert.equal(marketReceiptState({action:'buy',outcome:'cancelled-locally',stage:'done'}).title,'Saved purchase cancelled');
});
