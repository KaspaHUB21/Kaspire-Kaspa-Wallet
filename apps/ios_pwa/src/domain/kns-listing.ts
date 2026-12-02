/** Legacy journals kept asset_id, while the KaspaCom API requires assetId.
 * The inscription operation is retained; conflicting identities are rejected. */
export function knsListingId(row:Record<string,any>):string{
 const values=[row.operation?.assetId,row.assetId,row.asset_id].filter(value=>value!=null&&value!=='').map(value=>{
  if(typeof value!=='string'||!/^[a-f0-9]{64}i0$/i.test(value))throw Error('Invalid KNS inscription ID. Saved listing data remains intact.');
  return value.toLowerCase();
 });
 if(!values.length)throw Error('KNS inscription ID is missing. Saved listing data remains intact.');
 if(new Set(values).size!==1)throw Error('KNS listing identities differ. Saved listing data remains intact.');
 return values[0];
}
export function knsIsListed(row:Record<string,any>):boolean{
 const status=typeof row.status==='object'?row.status?.state:row.status;
 return typeof status==='string'&&['listed','listed_for_sale'].includes(status.toLowerCase());
}
export function knsOrderMatches(row:Record<string,any>,assetId:string,seller:string):boolean{
 try{return row.status==='LISTED_FOR_SALE'&&row.sellerWalletAddress===seller&&knsListingId(row)===assetId&&typeof row.orderId==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(row.orderId);}catch{return false;}
}
