import test from 'node:test';import assert from 'node:assert/strict';
import {confirmedMarketPayment} from '../src/domain/market-confirmation';
import {marketReceiptState} from '../src/domain/market-settlement';
import {createElement} from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {MarketReceipt} from '../src/components/market-order';
const id='a'.repeat(64);
test('native NFT and dot.k purchases stay in progress until the exact journal signature is confirmed',()=>{
 for(const kind of ['krc721','dotk']){
  const row={kind,venue:kind==='dotk'?'dotk':'nft',action:'buy',transactionId:id,published:true},operation=kind==='dotk'?'signDotkMarket':'signPskt';
  const pending=confirmedMarketPayment(row,{transactionId:id,operation,confirmed:false});assert.equal(pending.status,'pending');assert.equal(marketReceiptState(pending).listed,false);assert.equal(marketReceiptState(pending).checking,true);
  const done=confirmedMarketPayment(row,{transactionId:id,operation,confirmed:true});assert.equal(marketReceiptState(done).title,'Purchase confirmed');assert.equal(marketReceiptState(done).checking,false);assert.equal(marketReceiptState(done).syncing,false);
 }
});
test('a different ID, wrong operation or accepted inscription commit cannot complete a marketplace purchase',()=>{
 const row={kind:'krc721',action:'buy',transactionId:id};
 for(const proof of [{transactionId:'b'.repeat(64),operation:'signPskt',confirmed:true},{transactionId:id,operation:'signTransaction',confirmed:true},{transactionId:id,operation:'signPskt',confirmed:true,assetTransfer:true}])assert.throws(()=>confirmedMarketPayment(row,proof),/does not match/);
 assert.throws(()=>confirmedMarketPayment({transactionId:'not-an-id'},{}),/identity/);
});
test('KaspaCom finalization keeps one visible transaction identity and a progress surface',()=>{
 const html=renderToStaticMarkup(createElement(MarketReceipt,{row:{action:'buy',localId:'local-fixture',confirmedTransactionId:id,marketSync:'pending'},title:'KaspaCom Marketplace',onClose(){}}));
 assert.equal(html.split(id).length-1,1);assert.match(html,/<progress aria-label="Finalizing purchase"/);assert.doesNotMatch(html,/Purchase confirmed/);
});
