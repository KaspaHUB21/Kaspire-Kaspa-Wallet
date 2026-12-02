import {test} from 'node:test';import assert from 'node:assert/strict';
import {ActivityFeed,mergeActivity} from '../generated/vendor/apps/browser_extension/src/shared/activityFeed';
const row=(n:number,extra:Record<string,unknown>={})=>({transactionId:String(n).padStart(64,'0'),assetKind:'KAS',blockTime:n,...extra});
test('activity is progressive, starts at 50, retains partial/error data and accepts late results',async()=>{
 const feed=new ActivityFeed();let finish!:(v:any)=>void,updates=0;const slow=feed.load('slow',()=>new Promise(resolve=>{finish=resolve;}),()=>updates++);
 await feed.load('fast',async()=>({items:Array.from({length:70},(_,i)=>row(i+1))}),()=>updates++);
 assert.equal(feed.snapshot().items.length,50);assert.equal(feed.loading.has('slow'),true);feed.showMore();assert.equal(feed.snapshot().items.length,70);
 finish({items:[row(99)]});await slow;assert.equal(feed.snapshot().items[0].blockTime,99);
 await feed.load('fast',async()=>{throw Error('Offline');},()=>updates++);assert.equal(feed.snapshot().items.length,71);assert(feed.warnings.has('fast'));
 await feed.load('fast',async()=>({items:[row(100)],warnings:['Partial index']}),()=>updates++);assert.equal(feed.snapshot().items.length,72);assert(updates>=8);
});
test('activity reopening ignores superseded responses and keeps verified token units',async()=>{
 const feed=new ActivityFeed();let old!:(v:any)=>void;const outdated=feed.load('a',()=>new Promise(resolve=>{old=resolve;}),()=>{});
 await feed.load('a',async()=>({items:[row(20)]}),()=>{});old({items:[row(1)]});await outdated;assert.equal(feed.snapshot().items[0].blockTime,20);
 const verified=row(1,{assetKind:'KCC20',tokenId:'a'.repeat(64),unitSource:'verified-kcc20',displayAmount:'250'}),stale={...verified,unitSource:'unverified',displayAmount:'0.025'};
 const rows=mergeActivity([[verified],[stale]]);assert.equal(rows.length,1);assert.equal(rows[0].displayAmount,'250');
 assert.equal(mergeActivity([[verified],[{...verified,tokenId:'b'.repeat(64)}]]).length,2);
});
