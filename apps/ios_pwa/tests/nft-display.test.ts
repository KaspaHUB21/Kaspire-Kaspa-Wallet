import {test} from 'node:test';import assert from 'node:assert/strict';
import {matchesNftDisplay,nftRarityRank,nftRarityLabel} from '../src/domain/nft-display';
test('NFT rarity renders local numeric/string ranks without treating unknown state as zero',()=>{
 for(const value of [10,'10']){assert.equal(nftRarityRank(value),10);assert.equal(nftRarityLabel(value),'Rarity rank #10');}
 for(const value of [null,undefined,'',0,'0',-2,'unknown',{},true,NaN,Infinity,1.5,Number.MAX_SAFE_INTEGER+1]){assert.equal(nftRarityRank(value),null);assert.equal(nftRarityLabel(value),'Rarity rank unavailable');}
 assert.equal(nftRarityLabel(-1),'Unranked');assert.equal(nftRarityLabel('-1'),'Unranked');
});
test('NFT display metadata is bound to the exact collection and token, not a collection thumbnail',()=>{
 assert(matchesNftDisplay({ticker:'uifixnft',tokenId:'2',rarityRank:20},'UIFIXNFT','2'));
 assert(matchesNftDisplay({symbol:'UIFIXNFT',tokenId:2},'UIFIXNFT','2'));
 for(const row of [null,{symbol:'UIFIXNFT',rarityRank:10},{ticker:'OTHER',tokenId:'2'},{ticker:'UIFIXNFT',tokenId:'1'}])assert(!matchesNftDisplay(row,'UIFIXNFT','2'));
 assert(!matchesNftDisplay({ticker:'UIFIXNFT',tokenId:'2'},'UIFIXNFT','02'));
 assert(!matchesNftDisplay({ticker:'../BAD',tokenId:'1'},'../BAD','1'));
});
