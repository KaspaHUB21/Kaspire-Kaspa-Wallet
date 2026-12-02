type Row=Record<string,any>;
export function marketTransactionId(row:Row){
 const id=row.transactionId??row.signed?.transactionId;
 if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))throw Error('The saved marketplace transaction identity is unavailable. Recovery remains preserved.');
 return id;
}
export function confirmedMarketPayment(row:Row,proof:Row){
 const id=marketTransactionId(row),expected=row.kind==='dotk'?'signDotkMarket':'signPskt';
 if(proof.transactionId!==id||proof.operation!==expected||proof.assetTransfer===true)throw Error('The confirmation does not match this saved marketplace payment.');
 return {...row,status:proof.confirmed===true?'confirmed':'pending',confirmedTransactionId:proof.confirmed===true?id:undefined};
}
