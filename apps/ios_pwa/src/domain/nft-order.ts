export function nftOrderMatches(row:Record<string,any>,ticker:string,tokenId:string,seller:string,listingId:string,venue:'nft'|'kaspacom'){
 return String(row.ticker??row.tick??'').toUpperCase()===ticker&&String(row.tokenId)===tokenId&&
  (venue==='nft'?row.seller:row.sellerWalletAddress)===seller&&
  (venue==='nft'?row.listingTransactionId:row.psktTransactionId)===listingId&&
  row.status===(venue==='nft'?'active':'LISTED_FOR_SALE');
}
