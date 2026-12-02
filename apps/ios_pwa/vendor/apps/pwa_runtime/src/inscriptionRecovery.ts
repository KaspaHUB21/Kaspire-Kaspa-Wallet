type Row=Record<string,any>;
const kinds=new Set(['krc20','krc721','kns']);
const txid=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const exactJson=(v:unknown):string=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
function operation(v:Row){return Object.fromEntries(['kind','sender','recipient','ticker','amount','tokenId','assetId'].map(k=>[k,v?.[k]??'']));}
export function sameInscription(a:Row,b:Row){return exactJson(operation(a))===exactJson(operation(b));}
export function validateInscription(record:Row,describe:(op:Row)=>Row){
 if(record?.type!=='inscription'||!kinds.has(record.operation?.kind)||!record.operation.sender?.startsWith('kaspa:'))throw Error('Invalid saved inscription transfer. Existing data was preserved.');
 const plan=describe(record.operation);
 if(plan.commitAddress!==record.plan?.commitAddress||String(plan.commitAmountSompi)!==String(record.plan?.commitAmountSompi))throw Error('Saved inscription plan differs from local derivation. Nothing was signed.');
 return plan;
}
function commitMatches(record:Row,data:Row){return data.sender===record.operation.sender&&(data.walletAddress??data.sender)===data.sender&&data.recipient===record.plan.commitAddress&&String(data.amountSompi)===String(record.plan.commitAmountSompi)&&data.sendAll===false;}
/** Called in the runtime BEFORE signing, then included in its SAME encrypted commit. */
export function inscriptionSignatureTarget(records:Record<string,string>,walletId:string,method:string,request:string,describe:(op:Row)=>Row){
 if(method!=='signTransaction'&&method!=='signReveal')return null;
 const data=JSON.parse(request),sender=method==='signReveal'?data.operation?.sender:data.walletAddress??data.sender;
 const key=`payment.mainnet.${walletId}.${sender}`,raw=records[key];if(!raw)return null;
 const record=JSON.parse(raw);if(record?.type!=='inscription')return null;
 const step=method==='signReveal'?'reveal':'signed';
 const matches=step==='signed'?record.commitRequest&&exactJson(record.commitRequest)===exactJson(data)&&commitMatches(record,data):sameInscription(record.operation,data.operation)&&txid(record.signed?.transactionId)&&record.signed.transactionId===data.commitTransactionId;
 if(!matches)return null;
 validateInscription(record,describe);
 if(record[step])throw Error('This inscription step already has a saved signature. Resume its original bytes.');
 return {key,record,step,stage:step==='signed'?'commit-signed':'reveal-signed'};
}
/** Repair legacy/crash gaps from exact native signatures. Never signs or sends.
 * allowPlanMatch is ONLY used after the user re-enters an independently checked
 * asset intent whose locally derived commit script binds that exact operation. */
export function recoverInscription(record:Row,journal:Row,owner:string,describe:(op:Row)=>Row,allowPlanMatch=false):Row{
 validateInscription(record,describe);let next=record;
 const entries=Object.values(journal).filter((e:any)=>e?.walletAddress===owner&&txid(e.result?.transactionId)) as Row[];
 const request=(e:Row)=>{try{return JSON.parse(e.request);}catch{return null;}};
 if(!next.signed){
  const candidates=entries.filter(e=>{const d=request(e);return e.operation==='signTransaction'&&d&&commitMatches(next,d)&&(allowPlanMatch||next.commitRequest&&exactJson(d)===exactJson(next.commitRequest));});
  if(candidates.length>1)throw Error('Multiple signed inscription commits match. Keep the signing journal; no replacement was created.');
  if(candidates.length)next={...next,commitRequest:request(candidates[0]),signed:candidates[0].result,stage:'commit-signed'};
 }
 if(next.signed&&!next.reveal){
  const candidates=entries.filter(e=>{const d=request(e);return e.operation==='signReveal'&&d&&d.commitTransactionId===next.signed.transactionId&&sameInscription(d.operation,next.operation);});
  if(candidates.length>1)throw Error('Multiple signed inscription reveals match. Keep the signing journal; no replacement was created.');
  if(candidates.length)next={...next,reveal:candidates[0].result,stage:'reveal-signed'};
 }
 return next;
}
