import {test} from 'node:test';import assert from 'node:assert/strict';
import {listingDecimal,listingTotal,listingUnitPrice,marketImage} from '../src/domain/market-listing';
test('iOS decimal comma is canonicalized without ambiguous grouping or float rounding',()=>{
 assert.equal(listingDecimal(' 00021,5000 '),'21.5000');assert.equal(listingTotal('69','0,928'),'64.03');assert.equal(listingTotal('21,5','0.928'),'19.95');
 for(const v of ['1,000.5','1.000,5','1,2,3','-1','1e3','Infinity',''])assert.throws(()=>listingDecimal(v));
 assert.equal(listingTotal('1','0.005'),'0.01');assert.throws(()=>listingTotal('1','0.004'));assert.throws(()=>listingTotal('1','0.000000001'));
 assert.equal(listingUnitPrice('69','64.03'),'0.92797101');
});
test('KRC20 listing and order images use the same token logo fallback',()=>{
 assert.equal(marketImage({symbol:'KASBTC'},'krc20'),'https://kaspire.kaslab.space/api/token-logos/krc20/kasbtc');
 assert.equal(marketImage({ticker:'KASBTC',image_url:'https://example.com/logo.png'},'krc20'),'https://example.com/logo.png');
 assert.equal(marketImage({ticker:'COL',tokenId:'1'},'krc721'),'https://kaspire.kaslab.space/krc721-read-v1/images/COL/1');
});
