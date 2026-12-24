type Row=Record<string,any>;
export function needsMarketSync(row:Row):boolean{
 return ['buy','cancel'].includes(row.action)&&!row.outcome&&/^[a-f0-9]{64}$/.test(row.confirmedTransactionId??'')&&row.marketSync!=='complete';
}
export function marketStatusMatches(action:string,status:unknown):boolean{
 return action==='cancel'?['CANCELLED','CANCELED'].includes(String(status)):action==='buy'&&status==='COMPLETED';
}
export function marketReceiptState(row:Row){
 if(row.action==='escrow-buy'){
  const confirmed=row.escrowState==='delivered',accepted=['marketplace-complete','awaiting-delivery'].includes(row.escrowState);
  return {confirmed,listed:false,checking:!confirmed,syncing:false,transactionId:row.transactionId,
   title:confirmed?'NFT received':accepted?'Waiting for NFT delivery':'Checking escrow payment'};
 }
 const localCancel=row.outcome==='cancelled-locally',confirmed=!!row.confirmedTransactionId||row.status==='confirmed'||localCancel,syncing=!['nft','dotk'].includes(row.venue)&&needsMarketSync(row),listed=['create','list'].includes(row.action)&&(row.stage==='done'||row.published===true),invalidated=row.outcome==='invalidated';
 return {confirmed,listed,checking:!invalidated&&!localCancel&&['buy','cancel'].includes(row.action)&&(!confirmed||syncing),
  title:invalidated?'Saved attempt superseded':localCancel?'Saved purchase cancelled':confirmed?(row.action==='cancel'?'Listing cancelled':row.action==='buy'?'Purchase confirmed':'Transaction confirmed'):listed?'Listing published':row.action==='buy'?'Completing purchase':row.action==='cancel'?'Confirming cancellation':row.action==='list'?'Listing saved':'Processing transaction',
  syncing,transactionId:row.confirmedTransactionId??row.transactionId??(localCancel?row.cancellation?.transactionId:row.signed?.transactionId)??row.listingTransactionId??row.commitTransactionId};
}
