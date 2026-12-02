// Display metadata is never evidence of ownership or authority to sign.
export function nftRarityRank(value:unknown):number|null{
 if(typeof value!=='number'&&typeof value!=='string')return null;
 if(typeof value==='string'&&!/^-?\d+$/.test(value))return null;
 const rank=Number(value);return Number.isSafeInteger(rank)&&(rank>0||rank===-1)?rank:null;
}
export function nftRarityLabel(value:unknown):string{
 const rank=nftRarityRank(value);return rank===-1?'Unranked':rank===null?'Rarity rank unavailable':'Rarity rank #'+rank;
}
export function matchesNftDisplay(row:Record<string,any>|null|undefined,ticker:string,tokenId:string):boolean{
 return !!row&&/^[A-Z0-9_-]{1,32}$/.test(ticker)&&/^\d{1,20}$/.test(tokenId)&&String(row.ticker??row.symbol??'').trim().toUpperCase()===ticker&&String(row.tokenId??'')===tokenId;
}
