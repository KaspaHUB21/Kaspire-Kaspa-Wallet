import {test} from 'node:test';import assert from 'node:assert/strict';
import {nftOrderMatches} from '../src/domain/nft-order';
test('NFT order routing binds collection, token, seller, official listing outpoint and marketplace status',()=>{
 const tx='a'.repeat(64),seller='fixture';
 for(const venue of ['nft','kaspacom'] as const){const row={ticker:'21mcoven',tokenId:'21',...(venue==='nft'?{seller,listingTransactionId:tx,status:'active'}:{sellerWalletAddress:seller,psktTransactionId:tx,status:'LISTED_FOR_SALE'})};assert(nftOrderMatches(row,'21MCOVEN','21',seller,tx,venue));for(const patch of [{ticker:'OTHER'},{tokenId:'22'},{status:'cancelled'},{seller:'foreign',sellerWalletAddress:'foreign'},{listingTransactionId:'b'.repeat(64),psktTransactionId:'b'.repeat(64)}])assert(!nftOrderMatches({...row,...patch},'21MCOVEN','21',seller,tx,venue));}
});
