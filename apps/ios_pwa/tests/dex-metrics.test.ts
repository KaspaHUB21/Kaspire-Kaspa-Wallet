import {test} from 'node:test';import assert from 'node:assert/strict';
import {dexMarket,dexMetrics,kronNativeMarket} from '../src/domain/dex-metrics';
import {kassealBrowserUrl} from '../src/network/kasseal-browser';
import {loadKronMarkets} from '../src/services/dex-metrics';
const cid='a'.repeat(64),seal={meta:{covenantId:cid,decimals:0},verification:'verified',marketCapSompi:'200000000000',volume24hSompi:'1250000000',supply:{total:'10000'}};
test('Kasseal uses sompi cap, whole-token supply and KAS volume, not lot price',()=>{
 assert.deepEqual(dexMarket('kasseal',seal),{priceKas:.2,marketCapKas:2000,volume24hKas:12.5});
 assert.deepEqual(dexMetrics('kasseal',seal,.03),{'Market cap':'$60 USD','Price per token':'0.2 KAS','24h volume':'12.5 KAS'});
 assert.equal(dexMetrics('kasseal',{...seal,volume24hSompi:'0'},.03)['24h volume'],'0 KAS');
 assert.equal(dexMetrics('kasseal',seal,null)['Market cap'],'Unavailable');
 assert.equal(dexMetrics('kasseal',{...seal,supply:{total:'0'}},.03)['Price per token'],'Unavailable');
});
test('All catalogue venues label volume as KAS and preserve missing vs zero',()=>{
 for(const venue of ['rocket','kforge','kasforge','kron']){
  assert.equal(dexMetrics(venue,{volume24hKas:1234.5},null)['24h volume'],'1,234.5 KAS');
  assert.equal(dexMetrics(venue,{},null)['24h volume'],'Unavailable');
  assert.equal(dexMetrics(venue,{volume24hKas:0},null)['24h volume'],'0 KAS');
 }
});
const kron={covenant_id:cid,token_units:{decimals:3,status:'verified'},current_supply_complete:true,current_supply_raw:'10000000',market:{covenant_id:cid,price_kas:'.2',volume_24h_kas:'12'}};
test('KRON supply and decimals are independently qualified for display cap',()=>{
 const value=kronNativeMarket({...kron,market:{...kron.market,price_kas:'0.2'}})!;
 assert.equal(value.marketCapKas,2000);assert.equal(dexMetrics('kron',{},.03,value)['Market cap'],'$60 USD');
 assert.equal(kronNativeMarket({...kron,current_supply_complete:false})?.marketCapKas,null);
 assert.equal(kronNativeMarket({...kron,token_units:{decimals:3,status:'unknown'}}),null);
 assert.equal(kronNativeMarket({...kron,market:{covenant_id:'b'.repeat(64)}}),null);
 const noTrades=kronNativeMarket({...kron,market:null})!;
 assert.equal(dexMetrics('kron',{priceKas:.2},.03,noTrades)['Market cap'],'$60 USD');
});
test('Browser adapter only maps exact existing Kasseal reads and signed-submit transport',()=>{
 const address='kaspa:'+'q'.repeat(61),origin='https://ios.kaspire.me';
 assert.equal(kassealBrowserUrl('https://app.kasseal.com/v1/address/'+encodeURIComponent(address)+'/tokens','GET',origin),origin+'/read-v1/kasseal/v1/address/'+encodeURIComponent(address)+'/tokens');
 assert.equal(kassealBrowserUrl('https://app.kasseal.com/v1/tx','POST',origin),origin+'/swap-v1/kasseal/mainnet/tx');
 for(const url of ['https://testnet.kasseal.com/v1/tx','https://app.kasseal.com.evil.test/v1/tx','https://app.kasseal.com/v1/tx?redirect=elsewhere','https://user@app.kasseal.com/v1/tx'])assert.equal(kassealBrowserUrl(url,'POST',origin),url);
 assert.equal(kassealBrowserUrl('https://app.kasseal.com/v1/tx','GET',origin),'https://app.kasseal.com/v1/tx');
});
test('KRON display scan paginates once for the whole list and never mutates balances',async()=>{
 const original=globalThis.fetch,calls:string[]=[],published:unknown[]=[];
 globalThis.fetch=async input=>{calls.push(String(input));return new Response(JSON.stringify(calls.length===1?{data:[],pagination:{has_more:true,next_cursor:'page2'}}:{data:[{...kron,market:{...kron.market,price_kas:'0.2'}}],pagination:{has_more:false}}));};
 try{await loadKronMarkets(new Set([cid]),new AbortController().signal,rows=>published.push(rows));assert.equal(calls.length,2);assert(calls[1]!.includes('cursor=page2'));assert.equal((published.at(-1) as any)[cid].marketCapKas,2000);}finally{globalThis.fetch=original;}
});
