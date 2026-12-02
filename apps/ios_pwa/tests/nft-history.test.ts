import test from 'node:test';import assert from 'node:assert/strict';
import {nftHistoryCursor,nftHistoryPage} from '../src/domain/nft-history';
test('different local and remote page sizes cannot skip saved NFT listings',()=>{
 const own=Array.from({length:25},(_,i)=>({listingTransactionId:'own-'+i,createdAt:100-i})),seen=new Set<string>();
 let cursor=nftHistoryCursor(''),page=nftHistoryPage(own,{offers:[{listingTransactionId:'remote-1'}],nextOffset:50},cursor);page.records.forEach(r=>seen.add(r.listingTransactionId));
 cursor=nftHistoryCursor(page.nextCursor);assert.equal(cursor.local,10);assert.equal(cursor.remote,50);
 page=nftHistoryPage(own,{offers:[{listingTransactionId:'remote-2'}],nextOffset:null},cursor);page.records.forEach(r=>seen.add(r.listingTransactionId));cursor=nftHistoryCursor(page.nextCursor);assert.equal(cursor.local,20);assert.equal(cursor.remote,null);
 page=nftHistoryPage(own,{offers:[],nextOffset:null},cursor);page.records.forEach(r=>seen.add(r.listingTransactionId));assert.equal(page.nextCursor,null);assert.equal(seen.size,27);for(const row of own)assert(seen.has(row.listingTransactionId));
});
test('NFT cursors are bounded and matching local/remote listing identities merge',()=>{assert.throws(()=>nftHistoryCursor('null'));assert.throws(()=>nftHistoryCursor('{'));assert.throws(()=>nftHistoryCursor('{"version":1,"local":-1,"remote":0}'));const r=nftHistoryPage([{localId:'saved',listingTransactionId:'a',status:'active'}],{offers:[{listingTransactionId:'a',status:'sold'}],nextOffset:null},nftHistoryCursor(''));assert.equal(r.records.length,1);assert.equal(r.records[0].localId,'saved');assert.equal(r.records[0].status,'sold');assert.throws(()=>nftHistoryPage([],{offers:[],nextOffset:0},nftHistoryCursor('')));});
