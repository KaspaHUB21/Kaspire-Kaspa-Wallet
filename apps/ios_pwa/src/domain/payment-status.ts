type Row=Record<string,any>;
const txid=(value:unknown)=>{if(typeof value!=='string'||! /^[a-f0-9]{64}$/.test(value))throw Error('Invalid saved payment identity. Nothing was removed.');return value;};
// Purely observational: no signing, broadcasting, or guessing that an absent
// output proves a transaction obsolete. Only the final accepted step completes.
export async function paymentStatus(record:Row,accepted:(id:string)=>Promise<boolean>):Promise<{record:Row;result:Row}>{
 if(record.type==='kcc20-plan'){
  const steps=record.plan?.transactions;if(!Array.isArray(steps)||!steps.length)throw Error('Invalid saved covenant plan. Nothing was removed.');
  for(let i=0;i<steps.length;i++){const id=txid(steps[i]?.transactionId);if(!await accepted(id))return {record:{...record,next:i,completed:false},result:{transactionId:id,status:'pending',completedSteps:i,totalSteps:steps.length}};}
  return {record:{...record,next:steps.length,completed:true,stage:'confirmed'},result:{transactionId:txid(steps.at(-1)?.transactionId),status:'confirmed',completedSteps:steps.length,totalSteps:steps.length,operation:record.operation}};
 }
 if(record.type==='inscription'&&!record.reveal){const id=txid(record.signed?.transactionId),commitConfirmed=await accepted(id);return {record:{...record,completed:false,stage:commitConfirmed?'commit-confirmed':record.stage},result:{transactionId:id,status:'pending',commitConfirmed,requiresReveal:true,operation:record.operation}};}
 const id=txid((record.reveal??record.signed)?.transactionId),confirmed=await accepted(id);
 return {record:{...record,completed:confirmed,...(confirmed?{stage:'confirmed'}:{})},result:{transactionId:id,status:confirmed?'confirmed':'pending',operation:record.operation}};
}
