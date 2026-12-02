import {runKcc20PaymentPlan,type Kcc20PaymentPlan} from '../../generated/vendor/apps/browser_extension/src/shared/kcc20Plan';
import type {OperationHost} from './operations';
type Row=Record<string,any>;
export function kcc20PlanReview(request:Row,plan:Row){
 const last=plan.steps.at(-1),locked=request.cells.reduce((sum:bigint,c:Row)=>sum+BigInt(c.valueSompi),0n)+BigInt(request.borrowedReceive?.valueSompi??0),out=BigInt(last.lockedKasOutputSompi);
 return {...plan,feeSompi:plan.totalFeeSompi,lockedKasSompi:locked.toString(),lockedKasOutputSompi:out.toString(),lockedKasTopUpSompi:(out>locked?out-locked:0n).toString(),lockedKasReleasedSompi:(locked>out?locked-out:0n).toString(),details:[
  `Recipient token cell: ${request.borrowedReceive?'existing cell reused':'new cell required'}`,
  `${plan.transactionCount} on-chain transaction(s). Only the final transaction pays the recipient.`,
  'One approval signs the complete fixed plan. Interrupted signed payments remain saved; do not pay again.',
  'Reserve top-ups keep token cells spendable and are separate from network fees.'
 ]};
}
export function waitForPreparation<T>(task:Promise<T>,signal:AbortSignal):Promise<T>{
 return new Promise((resolve,reject)=>{const abort=()=>reject(Error('KCC20 preparation cancelled. Nothing was signed or sent.'));signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();void task.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));});
}
export async function runSavedKcc20(record:Row,h:OperationHost,io:{save:(record:Row)=>Promise<void>;accepted:(id:string)=>Promise<boolean>;broadcast:(tx:Row)=>Promise<unknown>}){
 if(!record.review?.steps){
  const entries=await h.call('savedSignedOperations'),entry=Object.values(entries).find((row:any)=>row.operation==='signKcc20Plan'&&row.reviewHash===record.plan.reviewHash) as Row|undefined;
  if(!entry?.request)throw Error('Saved KCC20 review is unavailable. Signed bytes remain preserved; nothing new was signed.');
  const review=await h.call('prepareKcc20Plan',{request:entry.request});if(review.reviewHash!==record.plan.reviewHash)throw Error('Saved KCC20 review changed. Signed bytes remain preserved.');
  record={...record,review};
 }
 const amount=(raw:string,decimals:number)=>{const s=raw.padStart(decimals+1,'0');return decimals?s.slice(0,-decimals)+'.'+s.slice(-decimals):s;};
 const plan:Kcc20PaymentPlan={sender:record.operation.sender,operation:record.operation,reviewHash:record.plan.reviewHash,totalFeeSompi:record.plan.totalFeeSompi,nextStep:record.next,createdAt:record.at,
  transactions:record.plan.transactions.map((tx:Row,i:number)=>({...tx,feeSompi:record.review?.steps?.[i]?.feeSompi??0,operation:{...record.operation,compound:i+1<record.plan.transactions.length,recipient:i+1<record.plan.transactions.length?record.operation.sender:record.operation.recipient,
   displayAmount:amount(String(record.review?.steps?.[i]?.psktRequest?.tradeSummary?.amount??record.operation.amount),record.operation.decimals)}}))};
 const final=await runKcc20PaymentPlan(plan,h.context.address,{save:async p=>{await io.save({...record,next:p.nextStep});},accepted:io.accepted,broadcast:async(bytes,id)=>{const tx=record.plan.transactions.find((t:Row)=>t.transactionId===id);if(!tx||tx.signedTxJson!==bytes)throw Error('Saved KCC20 bytes changed.');return io.broadcast(tx);},check:h.guard,progress:stage=>h.publish('progress',stage),record:async tx=>{
  const key=`activity.${h.context.network}.${h.context.address}`,old=await h.read(key),rows=old?JSON.parse(old):[];
  const previous=rows.find((r:Row)=>r.transactionId===tx.transactionId);
  const item={...previous,transactionId:tx.transactionId,blockTime:previous?.blockTime??Date.now(),isAccepted:true,incoming:false,assetKind:'KCC20',assetSymbol:tx.operation.ticker,displayAmount:tx.operation.displayAmount,tokenId:tx.operation.covenantId,covenantId:tx.operation.covenantId,counterparty:tx.operation.recipient,from:[{address:h.context.address}],to:[{address:tx.operation.recipient}],feeSompi:tx.feeSompi,type:tx.operation.compound?'compound':'transfer'};
  await h.write(key,JSON.stringify([item,...rows.filter((r:Row)=>r.transactionId!==tx.transactionId)].sort((a:Row,b:Row)=>b.blockTime-a.blockTime).slice(0,1000)));
 }});
 await io.save({...record,next:plan.transactions.length,completed:true,stage:'confirmed'});
 await h.write('kcc20.confirmed.'+record.plan.reviewHash,'true');
 return {transactionId:final.transactionId,status:'confirmed',operation:record.operation};
}

// Recover the crash gap between the runtime's durable signature journal and
// the screen's payment record. Never prepare replacement bytes for that gap.
export async function recoverKcc20Journal(h:OperationHost,current:Row|null,accepted:(id:string)=>Promise<boolean>,save:(record:Row)=>Promise<void>){
 const entries=await h.call('savedSignedOperations');
 for(const entry of Object.values(entries) as Row[]){
  if(entry.operation!=='signKcc20Plan'||typeof entry.request!=='string')continue;
  const request=JSON.parse(entry.request);if(request.sender!==h.context.address||h.context.network!=='mainnet')continue;
  const signed=entry.result;if(!signed?.transactions?.length||signed.reviewHash!==entry.reviewHash)throw Error('Saved KCC20 plan needs recovery. No new payment was prepared.');
  if(await h.read('kcc20.confirmed.'+entry.reviewHash)||current?.completed&&current.plan?.reviewHash===entry.reviewHash)continue;
  let complete=true;for(const tx of signed.transactions)if(!await accepted(tx.transactionId)){complete=false;break;}
  const review=await h.call('prepareKcc20Plan',{request:entry.request});if(review.reviewHash!==entry.reviewHash)throw Error('Saved KCC20 review changed. Nothing new was signed.');
  await h.guard();const record={type:'kcc20-plan',plan:signed,review,operation:{kind:'kcc20',sender:request.sender,recipient:request.recipient,covenantId:request.covenantId,ticker:request.ticker,amount:String(request.amount),decimals:request.decimals},next:0,stage:'signed',at:entry.at};
  if(complete){await runSavedKcc20(record,h,{save,accepted:async()=>true,broadcast:async()=>{throw Error('Confirmed journal recovery must not broadcast.');}});continue;}
  await save(record);
  throw Error('An approved KCC20 plan was recovered. Use Continue in Send assets. Do not pay again.');
 }
}
