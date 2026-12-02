/** Public listing metadata only. Publication recovery never signs or submits a transaction. */
type Row=Record<string,any>;
export const dotkRecoveryKey='platform.dotkMarketRecoveryV1';
export const publicationAttention='Your name is locked in the sale covenant, but the offer is NOT visible in Browse yet. Open My listings and tap Publish after confirmation. Do not create another listing.';
export type ListingHost={context:{address:string;network:string;wallet:{id:string;address:string};epoch:number};guard:()=>Promise<void>;read:(key:string)=>Promise<string|null>;write:(key:string,value:string)=>Promise<void>};
export type ListingIO={parse:(value:unknown)=>Row;verify:(offer:Row)=>Promise<unknown>;publish:(offer:Row)=>Promise<unknown>;pause:(ms:number)=>Promise<void>};
let writes=Promise.resolve();
const publications=new Map<string,Promise<Row>>();
function owned(h:ListingHost,offer:Row){if(h.context.network!=='mainnet'||offer.terms.seller!==h.context.address)throw Error('Select the selling Mainnet wallet before restoring or publishing this listing.');}
export async function saveDotkOffer(h:ListingHost,io:ListingIO,input:unknown){
 const offer=io.parse(input);owned(h,offer);
 const work=writes.then(async()=>{await h.guard();const raw=await h.read(dotkRecoveryKey),rows=raw?JSON.parse(raw):[];if(!Array.isArray(rows))throw Error('Listing recovery data is unreadable. Nothing was removed.');const clean=rows.map(io.parse),old=clean.find(row=>row.listingTxId===offer.listingTxId);
  if(old&&(old.saleId!==offer.saleId||JSON.stringify(old.terms)!==JSON.stringify(offer.terms)))throw Error('Listing recovery terms conflict with the saved offer. Nothing was replaced.');
  if(!old){await h.guard();await h.write(dotkRecoveryKey,JSON.stringify([...clean,offer]));}return offer;
 });writes=work.then(()=>undefined,()=>undefined);return work;
}
export async function restoreDotkOffer(h:ListingHost,io:ListingIO,raw:unknown){
 if(typeof raw!=='string'||raw.length>8192)throw Error('Choose a listing recovery code of at most 8192 characters. Never enter a seed or private key.');
 const offer=io.parse(JSON.parse(raw));owned(h,offer);await io.verify(offer);await h.guard();return saveDotkOffer(h,io,offer);
}
export async function publishDotkOffer(h:ListingHost,io:ListingIO,input:unknown){
 const offer=io.parse(input);owned(h,offer);await h.guard();
 const key=[h.context.wallet.id,h.context.address,h.context.epoch,offer.listingTxId,offer.saleId,JSON.stringify(offer.terms)].join(':');
 let task=publications.get(key);
 if(!task){task=(async()=>{
  // Both exact original outpoints, native covenant scripts and accepted node
  // transaction must match. Directory presence alone is not chain proof.
  for(let attempt=0;attempt<3;attempt++){
   await h.guard();try{await io.verify(offer);await h.guard();await saveDotkOffer(h,io,offer);await h.guard();await io.publish(offer);await h.guard();return {action:'list',kind:'dotk',venue:'dotk',transactionId:offer.listingTxId,status:'confirmed',published:true,offer};}
   catch(error){await h.guard();if(attempt===2)throw Error('Offer is saved on this device, but directory publication is pending. Retry Publish after confirmation.');await io.pause(2000);}
  }
  throw Error('Publication needs attention');
 })();publications.set(key,task);void task.finally(()=>{if(publications.get(key)===task)publications.delete(key);}).catch(()=>{});}
 const result=await task;await h.guard();return result;
}
