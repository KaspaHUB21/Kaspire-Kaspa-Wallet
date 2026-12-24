import type {OperationHost} from './operations';
import * as api from '../../generated/vendor/apps/browser_extension/src/background/api';
import {isWyrmOrigin} from '../domain/wyrm-policy';

type Row=Record<string,any>;
const minter='kaspa:qp0mtdvzscrkfft702j85s8yzdl8a87n5d6pgtm8vrxg6hqu0wywzvwkevdk3';
const node='https://kaspire.kaslab.space/api/local-node';
const actions=new Set(['incubate','warm','hatch','feed','transfer','grow','die','name','sleep','wake','specialFeed']);
const busy=new Set<string>(),txid=/^[a-f0-9]{64}$/,addr=/^kaspa:[a-z0-9]{61,63}$/;
const amount=100000000;
const integer=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:
 typeof v==='string'&&/^\d{1,16}$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
const script=(v:any):string=>typeof v==='string'&&/^(?:[0-9a-f]{2})+$/i.test(v)?v.toLowerCase():
 v&&typeof v==='object'?script(v.scriptPublicKey??v.script_public_key):'';
const covenantScript=(v:unknown)=>script(v).replace(/^0000/,'');
async function own(path:string){
 const result=await fetch(node+path,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000)});
 if(!result.ok)throw Error('The local Kaspa node could not verify the Wyrm transaction.');
 const text=await result.text();if(text.length>4*1024*1024)throw Error('Wyrm node response is too large.');
 return JSON.parse(text);
}
const defaultIO={
 own,spending:(address:string)=>api.spendingData(address,'mainnet'),
 payment:(signed:Row)=>api.broadcast(signed.submitJson,'mainnet'),
 covenant:(signed:Row)=>api.broadcastKcc20(signed.wrpcJson,signed.transactionId),
 pause:(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms)),
};
type IO=typeof defaultIO;
export async function verifyWyrmCell(cell:Row,read:IO['own']){
 const {transactionId:id,covenantId,outputAddress:address}=cell,index=integer(cell.index),value=integer(cell.valueSompi),spk=covenantScript(cell.scriptPublicKey);
 if(!txid.test(id??'')||!txid.test(covenantId??'')||!addr.test(address??'')||index===null||!value||!spk)throw Error('Invalid Covenant Wyrm cell descriptor.');
 const accepted=await read('/transactions/'+id),out=Array.isArray(accepted?.outputs)?accepted.outputs.find((row:Row)=>integer(row.index)===index):undefined;
 if(accepted?.transaction_id!==id||accepted?.is_accepted!==true||out?.covenant_id!==covenantId||
    integer(out?.amount)!==value||covenantScript(out?.script_public_key)!==spk||out?.script_public_key_address!==address)
  throw Error('Covenant Wyrm data conflicts with the local Kaspa node.');
 const entries=await read('/addresses/'+encodeURIComponent(address)+'/utxos');
 if(!Array.isArray(entries)||!entries.some(row=>row.outpoint?.transactionId===id&&integer(row.outpoint?.index)===index&&
    integer(row.utxoEntry?.amount)===value&&row.utxoEntry?.isCoinbase!==true&&covenantScript(row.utxoEntry?.scriptPublicKey)===spk))
  throw Error('The Covenant Wyrm cell is no longer spendable on the local node.');
}
export async function wyrmCommitProof(address:string,id:string,read:IO['own']){
 if(!txid.test(id))throw Error('The saved Wyrm commit ID is invalid.');
 const entries=await read('/addresses/'+encodeURIComponent(address)+'/utxos');
 if(!Array.isArray(entries))throw Error('Invalid local-node Wyrm commit response.');
 const matches=entries.filter(row=>row.outpoint?.transactionId===id&&integer(row.outpoint?.index)===0);
 if(!matches.length)return null;
 const row=matches[0],entry=row.utxoEntry,daa=integer(entry?.blockDaaScore),spk=script(entry?.scriptPublicKey);
 if(matches.length!==1||row.address!==address||integer(entry?.amount)!==amount||!daa||!spk||
    integer(entry?.scriptPublicKey?.version)!==0||entry.isCoinbase!==false||entry.covenantId!=null||entry.covenant_id!=null)
  throw Error('The local node returned an invalid Wyrm action output. The original commit remains saved.');
 return JSON.stringify([{address,outpoint:{transactionId:id,index:0},utxoEntry:{amount,scriptPublicKey:{version:0,scriptPublicKey:spk},blockDaaScore:daa,isCoinbase:false}}]);
}
const resultCell=(signed:Row,state:Row)=>({covenantId:signed.covenantId,transactionId:signed.transactionId,index:0,valueSompi:signed.valueSompi,
 outputAddress:signed.outputAddress,scriptPublicKey:signed.scriptPublicKey,state});
async function note(h:OperationHost,id:string,action:string,serial?:number){
 try{
  const key='wyrm.activity.'+h.context.address,rows:Row[]=JSON.parse(await h.read(key)??'[]');
  await h.write(key,JSON.stringify([{transactionId:id,blockTime:Date.now(),assetKind:'Covenant Wyrm',
   assetSymbol:serial?'Wyrm #'+serial:'Covenant Wyrm',displayAmount:'',operationLabel:action,incoming:false,
   isAccepted:false},...rows.filter(row=>row.transactionId!==id)].slice(0,200)));
  h.publish('refresh',null);
 }catch{/* Activity cannot turn a submitted transaction into a retry instruction. */}
}
export async function wyrmRequest(h:OperationHost,method:string,params:Row,origin:string,io:IO=defaultIO){
 const {address,network,wallet}=h.context;
 if(!isWyrmOrigin(origin)||network!=='mainnet'||!addr.test(address)||params.from!==undefined&&params.from!==address)
  throw Error('Covenant Wyrm requests require the selected GothDAG Mainnet account.');
 if(wallet.kind==='watch'||h.context.row?.watchOnly)throw Error('Select a signing wallet for this Covenant Wyrm.');
 const scope=wallet.id+':'+address;
 if(busy.has(scope))throw Error('A Covenant Wyrm operation is already in progress.');
 busy.add(scope);
 try{
  await h.guard();
  if(method==='kaspa_mintCovenantWyrm'){
   const serial=integer(params.serial),element=integer(params.element);
   if(Object.keys(params).some(k=>!['serial','element','from'].includes(k))||address!==minter||serial===null||element===null||serial!==element+1||element>12)
    throw Error('Invalid or unauthorized Covenant Wyrm genesis request.');
   const funding=await io.spending(address),request={sender:address,serial,element,feeRate:funding.feeRate,fundingUtxosJson:funding.utxosJson};
   const reviewed=await h.call('prepareWyrmGenesis',{request:JSON.stringify(request)});
   const signed=await h.prepareSign('signWyrmGenesis',request,'Mint Covenant Wyrm Genesis Egg');
   await h.guard();await io.covenant(signed);await note(h,signed.transactionId,'Covenant Egg Minted',serial);
   return {transactionId:signed.transactionId,covenantId:signed.covenantId,serial,element,templateHash:reviewed.templateHash,
    feeSompi:reviewed.feeSompi,cell:resultCell(signed,signed.state)};
  }
  const action=String(params.action??''),cell=params.cell;
  if(method!=='kaspa_actCovenantWyrm'||Object.keys(params).some(k=>!['from','action','cell','recipient','name','specialFeedKind','specialization'].includes(k))||
     !actions.has(action)||!cell||typeof cell!=='object'||Array.isArray(cell))throw Error('Invalid Covenant Wyrm action request.');
  if(!txid.test(cell.covenantId??''))throw Error('Invalid Covenant Wyrm identifier.');
  const key='wyrm.commit.'+address+'.'+cell.covenantId+'.'+action;
  const stored=await h.read(key);let commit=stored?JSON.parse(stored):null;
  if(commit&&(!txid.test(commit.id??'')||commit.address!==address))throw Error('The saved Wyrm commit could not be verified. No replacement was sent.');
  if(commit?.result){
   if(!txid.test(commit.result.transactionId??'')||commit.result.covenantId!==cell.covenantId||commit.result.action!==action||
      commit.requestCell!==cell.transactionId)throw Error('The requested Wyrm action differs from the saved transition.');
   const confirmed=await io.own('/transactions/'+commit.result.transactionId);
   if(confirmed?.is_accepted!==true||confirmed.transaction_id!==commit.result.transactionId)
    throw Error('The saved Wyrm transition has not been confirmed. No new transaction was signed or sent.');
   await h.write(key,null);return commit.result;
  }
  await verifyWyrmCell(cell,io.own);
  const isNew=!commit;
  if(!commit){
   const funding=await io.spending(address),request={sender:address,walletAddress:address,recipient:address,amountSompi:amount,
    feeRate:funding.feeRate,utxosJson:funding.utxosJson,sendAll:false,kaspireWyrmCommit:key};
   const signed=await h.prepareSign('signTransaction',request,'Step 1 of 2 · Prepare Covenant Wyrm action');
   if(!txid.test(signed.transactionId))throw Error('Invalid Wyrm commit transaction ID.');
   commit={id:signed.transactionId,address,feeSompi:signed.feeSompi??0};
   await h.write(key,JSON.stringify(commit));await h.guard();
   try{const id=await io.payment(signed);if(id!==commit.id)throw Error('Different commit ID.');}
   catch{await h.guard();/* The exact saved ID is still the only valid action clock. */}
  }
  let proof:string|null=null;
  for(let attempt=0;attempt<(isNew?30:1);attempt++){
   await h.guard();proof=await wyrmCommitProof(address,commit.id,io.own);
   if(proof)break;
   if(isNew&&attempt<29)await io.pause(1500);
  }
  if(!proof)throw Error('The Wyrm commit is saved but the local node has not confirmed its output. Retry the same action. No replacement was sent.');
  const request={sender:address,action,cell,recipient:String(params.recipient??''),name:String(params.name??''),
   specialFeedKind:params.specialFeedKind??0,specialization:params.specialization??0,
   feeRate:(await io.spending(address)).feeRate,actionUtxosJson:proof};
  const reviewed=await h.call('prepareWyrmTransition',{request:JSON.stringify(request)});
  const signed=await h.prepareSign('signWyrmTransition',request,'Step 2 of 2 · Apply Covenant Wyrm action',{
   beforeSign:async()=>{
    await verifyWyrmCell(cell,io.own);
    if(await wyrmCommitProof(address,commit.id,io.own)!==proof)throw Error('The saved Wyrm commit changed. No replacement or transition was sent.');
   },
  });
  if(!txid.test(signed.transactionId??''))throw Error('Invalid signed Wyrm transition ID.');
  const result={commitTransactionId:commit.id,transactionId:signed.transactionId,covenantId:signed.covenantId,
   action,nextState:signed.nextState,feeSompi:Number(commit.feeSompi??0)+Number(reviewed.feeSompi),cell:resultCell(signed,signed.nextState)};
  await h.write(key,JSON.stringify({...commit,requestCell:cell.transactionId,result}));await h.guard();await io.covenant(signed);
  await h.write(key,null);
  await note(h,signed.transactionId,'Covenant Wyrm · '+action,reviewed.serial);
  return result;
 }finally{busy.delete(scope);}
}
