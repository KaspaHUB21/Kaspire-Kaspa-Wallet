import type {OperationHost} from './operations';
import {formatAmount,parseAmount} from '../domain/amount';
import {escrowMessage} from '../domain/escrow-state';
import * as api from '../../generated/vendor/apps/browser_extension/src/background/api';

type Row=Record<string,any>;
const base='https://kaspire.kaslab.space/kaspacom-escrow-v1';
const own='https://kaspire.kaslab.space/api/local-node/transactions/';
const address=/^kaspa:[a-z0-9]{61,63}$/,txid=/^[a-f0-9]{64}$/,order=/^[A-Za-z0-9_-]{1,128}$/;
const ticker=/^[A-Z0-9]{1,10}$/,token=/^(?:0|[1-9][0-9]{0,19})$/;
const states=['awaiting-payment','awaiting-delivery','marketplace-complete','delivered'];
const ioDefault={
 fetch:(url:string,options:RequestInit)=>fetch(url,options),now:()=>Date.now(),
 pause:(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms)),
 spending:(owner:string)=>api.spendingData(owner,'mainnet'),broadcast:(signed:Row)=>api.broadcast(signed.submitJson,'mainnet'),
};
type IO=typeof ioDefault;

export function escrowQuote(row:Row,buyer:string){
 const t=String(row.ticker??''),id=String(row.tokenId??''),orderId=String(row.orderId??row.id??'');
 const seller=String(row.sellerWalletAddress??'');
 if(row.isDecentralized!==false||row.status!=='LISTED_FOR_SALE'||!ticker.test(t)||!token.test(id)||!order.test(orderId)||
    !address.test(buyer)||!address.test(seller)||seller===buyer)throw Error('A current escrow NFT offer from another wallet is required.');
 const price=parseAmount(String(row.totalPrice??''),8),debit=parseAmount(String(row.requiredKaspa??''),8);
 if(price<=0n||debit<price||debit>9000000000000000n)throw Error('The escrow price is missing or invalid.');
 return {ticker:t,tokenId:id,orderId,seller,priceSompi:String(price),amountSompi:String(debit)};
}
export function verifyEscrowReservation(q:ReturnType<typeof escrowQuote>,r:Row,buyer:string,now:number) {
 if(Object.keys(q).some(key=>String(r[key])!==String(q[key as keyof typeof q]))||r.buyer!==buyer||
    !address.test(r.escrow??'')||r.escrow===buyer||r.escrow===q.seller||typeof r.proof!=='string'||
    !r.proof||r.proof.length>4096||!Number.isSafeInteger(r.until)||r.until<=now)
  throw Error('Reservation does not match your NFT, wallet or quoted price. No KAS was sent.');
}
export function escrowView(row:Row) {
 if(row.action!=='escrow-buy')return row;
 const {proof:_proof,escrowAddress:_escrow,...publicRow}=row;return publicRow;
}

export class EscrowCheckout{
 private token?:string;private expires=0;
 constructor(private h:OperationHost,private save:(record:Row)=>Promise<void>,private io:IO=ioDefault){}
 private get buyer(){return this.h.context.address;}
 private async json(url:string,options:RequestInit={}){
  await this.h.guard();
  const response=await this.io.fetch(url,{...options,cache:'no-store',redirect:'error',signal:options.signal??AbortSignal.timeout(10000)});
  if(response.status===401||response.status===403){this.token=undefined;this.expires=0;}
  if(!response.ok)throw Error('KaspaCom escrow verification is temporarily unavailable.');
  const text=await response.text();if(text.length>1024*1024)throw Error('KaspaCom response is too large.');
  const data=JSON.parse(text);await this.h.guard();return data;
 }
 private post(path:string,body:Row,authenticated=false){
  return this.json(base+path,{method:'POST',headers:{'content-type':'application/json',
   ...(authenticated&&this.token?{authorization:'Bearer '+this.token}:{})},body:JSON.stringify(body)});
 }
 private call(route:'reserve'|'check'|'release'|'status'|'settle',body:Row){return this.post('/escrow/'+route,body,true);}
 private async auth(background=false){
  if(this.token&&this.expires>this.io.now())return true;
  if(background)return false;
  const challenge=await this.post('/challenge',{address:this.buyer}),{message,nonce}=challenge;
  if(typeof message!=='string'||message.length>1024||typeof nonce!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(nonce)||
     !message.startsWith('Kaspire KaspaCom Marketplace\nDomain: kaspire.kaslab.space\nWallet: '+this.buyer+'\nNonce: '+nonce+'\n'))
   throw Error('The KaspaCom escrow authentication challenge is invalid.');
  const grant=await this.h.requestApproval('signPersonalMessage','Authenticate KaspaCom escrow',
   {address:this.buyer,origin:base,message},this.buyer+'\u0000'+message);
  const signed=await this.h.call('signPersonalMessage',{address:this.buyer,message,authorizationToken:grant});
  const response=await this.post('/authenticate',{address:this.buyer,nonce,signature:signed.signature});
  if(typeof response.token!=='string'||response.token.length>4096||!Number.isFinite(response.expiresAt)||response.expiresAt<=this.io.now())
   throw Error('Invalid KaspaCom escrow session.');
  this.token=response.token;this.expires=response.expiresAt;return true;
 }
 async browse(search:string,sort:string,offset:number,traits:Row){
  const t=search.trim().toUpperCase();
  if(!ticker.test(t))throw Error('Select an NFT collection first.');
  const response=await this.json('https://api.kaspa.com/krc721-orders-v2/sell-orders?ticker='+encodeURIComponent(t),{
   method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
    pagination:{limit:10,offset},completedOrders:false,onlyDecentralize:false,
    sort:{field:sort.startsWith('rank')?'rarityRank':sort==='recent'?'createdAt':'totalPrice',direction:['low','rankLow'].includes(sort)?'asc':'desc'},
    ...(Object.keys(traits).length?{traits}:{}),
   }),
  });
  if(!Array.isArray(response.orders)||!Number.isSafeInteger(response.totalCount)||response.totalCount<0)
   throw Error('KaspaCom did not confirm the NFT listing page.');
  return response;
 }
 async buy(row:Row){
  if(this.h.context.wallet.kind==='watch'||this.h.context.row?.watchOnly)throw Error('Choose a signing wallet for an escrow purchase.');
  const quote=escrowQuote(row,this.buyer),funding=await this.io.spending(this.buyer);
  await this.auth();
  const reservation=await this.call('reserve',quote);
  verifyEscrowReservation(quote,reservation,this.buyer,this.io.now());
  const {escrow,proof}=reservation;
  let mayHaveBroadcast=false;
  try{
   if((await this.h.core()).addressWithPrefix(escrow,false)!==escrow)throw Error('Invalid escrow address.');
   const request={sender:this.buyer,walletAddress:this.buyer,recipient:escrow,amountSompi:Number(quote.amountSompi),
    feeRate:funding.feeRate,utxosJson:funding.utxosJson,sendAll:false,kaspacomEscrowPayment:quote.orderId};
   const review=await this.h.call('prepareTransaction',{request:JSON.stringify(request)});
   const fee=BigInt(review.feeSompi);
   if(String(review.amountSompi)!==quote.amountSompi||fee<0n)throw Error('The payment differs from the quote.');
   await this.h.requestApproval('confirm','Buy NFT through KaspaCom escrow',{
    NFT:quote.ticker+' #'+quote.tokenId,Seller:quote.seller,'KaspaCom escrow recipient':escrow,
    'Listing price':formatAmount(quote.priceSompi,8)+' KAS','Escrow payment':formatAmount(quote.amountSompi,8)+' KAS',
    'Network fee':formatAmount(fee,8)+' KAS','Total wallet debit':formatAmount(BigInt(quote.amountSompi)+fee,8)+' KAS',
    Settlement:'Custodial KaspaCom escrow. NFT delivery follows the KAS payment; not an atomic PSKT swap.',
   },'');
   const ready=async()=>{
    if(reservation.until<=this.io.now()||(await this.call('check',{proof})).ready!==true)
     throw Error('The reservation is no longer safe to pay. No KAS was sent.');
   };
   const signed=await this.h.prepareSign('signTransaction',request,'Authorize exact KaspaCom escrow payment',{beforeSign:ready,recipientPolicy:{recipient:escrow}});
   await ready();
   if(!txid.test(signed.transactionId??'')||typeof signed.submitJson!=='string')throw Error('Invalid signed escrow payment.');
   const record={...quote,escrowAddress:escrow,proof,localId:signed.transactionId,transactionId:signed.transactionId,
    kind:'krc721',action:'escrow-buy',stage:'escrow-status',escrowState:'awaiting-payment',createdAt:this.io.now()};
   await this.save(record);await this.h.guard();mayHaveBroadcast=true;
   this.h.publish('progress',escrowMessage(record));
   try{if(await this.io.broadcast(signed)!==signed.transactionId)throw Error('Unexpected broadcast receipt.');}
   catch{/* Acceptance of this exact transaction is checked below. Never pay again. */}
   return escrowView(await this.checkPurchase(record,true,6));
  }finally{
   if(!mayHaveBroadcast)try{await this.call('release',{proof});}catch{/* Let the reservation expire. */}
  }
 }
 async verifyDelivery(record:Row){
  if(record.deliveryTransactionId||!txid.test(record.transactionId??'')||!address.test(record.escrowAddress??'')||
     !ticker.test(record.ticker??'')||!token.test(String(record.tokenId??'')))return record;
  const history=await this.json('https://krc721-indexer.kaspa.com/api/v1/krc721/mainnet/history/'+record.ticker.toLowerCase()+'/'+record.tokenId);
  if(history?.message!=='success'||history.next!=null||!Array.isArray(history.result))return record;
  const scores=new Set<string>(),changes=[...history.result];
  if(changes.some(row=>{const value=String(row.opScoreMod??'');if(!/^\d{1,32}$/.test(value)||scores.has(value))return true;scores.add(value);return false;}))return record;
  changes.sort((a,b)=>BigInt(a.opScoreMod)<BigInt(b.opScoreMod)?-1:1);
  const candidates=[...new Set<string>(changes.filter((row,i)=>i>0&&row.owner===this.buyer&&
   changes[i-1].owner===record.escrowAddress&&row.txIdRev!==record.transactionId&&txid.test(row.txIdRev??'')).map(row=>row.txIdRev))];
  if(!candidates.length||candidates.length>8)return record;
  const payment=await this.json(own+record.transactionId),paid=payment.accepting_block_time;
  if(payment.transaction_id!==record.transactionId||payment.is_accepted!==true||!Number.isSafeInteger(paid)||paid<=0||
     !payment.outputs?.some((out:Row)=>out.script_public_key_address===record.escrowAddress&&String(out.amount)===record.amountSompi))return record;
  const matches:Row[]=[];
  for(const id of candidates){
   const tx=await this.json(own+id),at=tx.accepting_block_time;
   if(tx.transaction_id===id&&tx.is_accepted===true&&Number.isSafeInteger(at)&&at>=paid)matches.push({id,at});
  }
  if(matches.length!==1)return record;
  const verified={...record,escrowState:'delivered',stage:'done',deliveryTransactionId:matches[0].id,deliveredAt:matches[0].at};
  await this.save(verified);return verified;
 }
 async checkPurchase(row:Row,background=false,attempts=1){
  let current=row;
  if(!current.deliveryTransactionId&&current.escrowState!=='awaiting-payment')
   try{current=await this.verifyDelivery(current);}catch{await this.h.guard();}
  if(current.escrowState==='delivered'||!await this.auth(background))return current;
  const start=this.io.now();
  for(let i=0;i<attempts&&this.io.now()-start<18000;i++){
   try{
    const state=current.escrowState==='marketplace-complete'?'status':'settle';
    const reply=await this.call(state,{proof:current.proof,transactionId:current.transactionId});
    if(states.indexOf(reply.state)>Math.max(0,states.indexOf(current.escrowState))){
     current={...current,escrowState:reply.state,...(reply.state==='delivered'?{stage:'done'}:{})};await this.save(current);
    }
   }catch{await this.h.guard();}
   this.h.publish('progress',escrowMessage(current));
   if(['marketplace-complete','delivered'].includes(current.escrowState))break;
   if(i+1<attempts)await this.io.pause(1500);
  }
  if(current.escrowState==='delivered')try{current=await this.verifyDelivery(current);}catch{await this.h.guard();}
  return current;
 }
}
