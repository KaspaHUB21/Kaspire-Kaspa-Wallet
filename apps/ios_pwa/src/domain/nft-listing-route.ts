type Nft={ticker:string;tokenId:string;imageUrl?:string;rarityRank?:number};
export function nftListingRoute(nft:Record<string,any>,ticker:string){
 const asset={ticker:ticker.toUpperCase(),tokenId:String(nft.tokenId),imageUrl:nft.imageUrl,rarityRank:nft.rarityRank};
 if(!valid(asset))throw Error('Invalid NFT listing selection.');
 return 'nft?list='+encodeURIComponent(JSON.stringify(asset));
}
const valid=(asset:any):asset is Nft=>!!asset&&/^[A-Z0-9_-]{1,32}$/.test(asset.ticker)&&typeof asset.tokenId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(asset.tokenId);
export function nftListingSelection(hash:string){try{const raw=new URLSearchParams(hash.split('?')[1]??'').get('list');if(!raw||raw.length>4096)return undefined;const asset=JSON.parse(raw);return valid(asset)?{ticker:asset.ticker,tokenId:asset.tokenId,imageUrl:typeof asset.imageUrl==='string'?asset.imageUrl:undefined,rarityRank:Number.isSafeInteger(asset.rarityRank)?asset.rarityRank:undefined}:undefined;}catch{return undefined;}}
