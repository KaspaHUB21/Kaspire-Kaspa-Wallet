import test from 'node:test';import assert from 'node:assert/strict';
import {loadTokenMarket,displayPrice,kassealSpot} from '../src/services/token-market';
import {assetExplorer} from '../src/domain/asset-links';
import {nftListingRoute,nftListingSelection} from '../src/domain/nft-listing-route';
const krc={id:'krc20-kasbtc',symbol:'KASBTC',kind:'krc20',standard:'',network:'mainnet'},cid='a'.repeat(64);
test('public KRC20 links use canonical ticker IDs, independent of market availability',()=>{
 assert.equal(assetExplorer('krc20','','KASBTC'),'https://kaspatoken.kaslab.space/token/krc20-kasbtc');assert.equal(assetExplorer('krc20','incorrect-id','KaSbTc'),'https://kaspatoken.kaslab.space/token/krc20-kasbtc');assert.equal(assetExplorer('kcc20',cid,'KASBTC'),'https://kaspatoken.kaslab.space/kcc20/'+cid);assert.equal(assetExplorer('kcc20','broken','X'),undefined);assert.equal(assetExplorer('krc20','','bad/ticker'),undefined);
});
test('KRC20 native floor overrides metadata and derives the correct fiat estimate',async()=>{
 const result=await loadTokenMarket(krc,async()=>.03,async url=>url.includes('floor-price')?[{ticker:'KASBTC',floor_price:0.906}]:{data:{id:'krc20-kasbtc',price_kas:9,price_usd:.27}});assert.equal(result.priceKas,.906);assert.equal(result.priceUsd,.906*.03);
});
test('unavailable floor and USD sources retain real explorer price, never turn null into zero',async()=>{
 const result=await loadTokenMarket(krc,async()=>{throw Error('offline')},async url=>{if(url.includes('floor-price'))throw Error('offline');return {data:{id:krc.id,price_kas:'0.928',price_usd:null}};});assert.equal(result.priceKas,.928);assert.equal(result.priceUsd,null);
 for(const value of [null,undefined,'',false,{},NaN,Infinity,-1])assert.equal(displayPrice(value),null);assert.equal(displayPrice(0),0);assert.equal(displayPrice('0.00002'),.00002);
});
test('metadata for another identity cannot set a token price and Testnet never uses Mainnet prices',async()=>{
 const result=await loadTokenMarket(krc,async()=>null,async()=>({data:{id:'krc20-other',price_kas:100}}));assert.equal(result.priceKas,null);const tn=await loadTokenMarket({...krc,network:'testnet-10'},async()=>{throw Error('must not call')},async()=>{throw Error('must not call')});assert.equal(tn.priceKas,null);
});
test('Kasseal spot uses whole-token supply, not its 1,000-token lot, and does not wait on an unneeded explorer',async()=>{
 const token={meta:{covenantId:cid,decimals:0},verification:'verified',marketCapSompi:'2400000000000',supply:{total:'1200000000'},curve:{nextLotPrice:'2000000'}};
 assert.equal(kassealSpot(token,cid),.00002);assert.equal(kassealSpot(token,'b'.repeat(64)),null);assert.equal(kassealSpot({...token,verification:'unknown'},cid),null);assert.equal(kassealSpot({...token,supply:{total:'0'}},cid),null);
 const calls:string[]=[];const result=await loadTokenMarket({id:cid,symbol:'SEAL',kind:'kcc20',standard:'kasseal-kcc20',network:'mainnet'},async()=>.03,async url=>{calls.push(url);assert(url.includes('/kasseal-mainnet/tokens?'));return {tokens:[token]};});assert.equal(result.priceKas,.00002);assert.equal(result.priceUsd,.00002*.03);assert.equal(calls.length,1);
});
test('Kasseal unavailable native data falls back by exact covenant ID without guessing token units',async()=>{
 const result=await loadTokenMarket({id:cid,symbol:'SEAL',kind:'kcc20',standard:'kasseal-kcc20',network:'mainnet'},async()=>.03,async url=>{if(url.includes('/tokens?'))throw Error('offline');return {data:{market:{covenant_id:cid,price_kas:.002,price_usd:.00006}}};});assert.equal(result.priceKas,.002);assert.equal(result.priceUsd,.00006);
});
test('NFT route opens an existing listing form for exactly the selected NFT, not a signing action',()=>{
 const route=nftListingRoute({tokenId:'215',imageUrl:'https://example.org/nft.png',secret:'must not travel'},'kasgoths');assert(!route.includes('secret'));assert.deepEqual(nftListingSelection('#/'+route),{ticker:'KASGOTHS',tokenId:'215',imageUrl:'https://example.org/nft.png',rarityRank:undefined});assert.equal(nftListingSelection('#/nft?list=invalid'),undefined);assert.equal(nftListingSelection('#/nft?list='+encodeURIComponent('{"ticker":"bad/ticker","tokenId":"1"}')),undefined);
});
