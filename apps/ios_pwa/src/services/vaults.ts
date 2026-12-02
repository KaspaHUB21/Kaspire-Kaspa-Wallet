import {vaultDaa,vaultGet,parseVaultJson,parseVaultKas} from '../../generated/vendor/apps/browser_extension/src/background/covenantVaults';
import {boundedResponseText} from '../../generated/vendor/apps/browser_extension/src/shared/boundedResponse';
import {parseKcc20BroadcastId} from '../../generated/vendor/apps/browser_extension/src/background/api';
import {encryptedVaultFile,sameVault,vaultId,vaultFileLimit} from '../../generated/vendor/apps/pwa_runtime/src/vaultFiles';

type Row=Record<string,any>;
type Item={record:Row;pending?:Row};
type Key={free():void;commitment():string;seal(password:Uint8Array,record:string):string};
type Grant={free():void};
export type VaultHost={
 address:string;addresses:string[];binding:string;network:string;wasm:any;guard():Promise<void>;
 call(method:string,args?:Row):Promise<any>;
 changed(items:ReturnType<typeof publicItems>):void;
 sign(request:Row,title:string,take:()=>Grant|undefined,beforeSign:()=>Promise<void>):Promise<Row>;
};
type Prepared={binding:string;request:Row;review:Row; key?:Key;file?:string;verified?:boolean;expires:number;timer:ReturnType<typeof setTimeout>;controller:AbortController};
const prepared=new Map<string,Prepared>();
const busy=new Set<string>();
let vaultSession=new AbortController();
const ZERO=(n:unknown)=>n===0||n==='0';
const integer=(n:unknown)=>{if(!/^\d+$/.test(String(n))||typeof n==='number'&&!Number.isSafeInteger(n))throw Error('Invalid vault integer from the node.');return BigInt(String(n));};
const equal=(a:unknown,b:unknown)=>integer(a)===integer(b);
const secured=(r:Row)=>r.terms.kind==='timeLock'&&!!r.terms.openingHash;
const protocolV1='kaspire-covenant-vault-v1',protocolV2='kaspire-covenant-vault-v2';
const parse=(r:string)=>JSON.parse(r);
function drop(id:string){
 const row=prepared.get(id);if(!row)return;
 prepared.delete(id);clearTimeout(row.timer);row.controller.abort();row.key?.free();row.key=undefined;
}
export function clearVaults(){vaultSession.abort();vaultSession=new AbortController();for(const id of prepared.keys())drop(id);}
function draft(h:VaultHost,id:unknown){
 const row=prepared.get(String(id));
 if(!row||row.binding!==h.binding||row.request.sender!==h.address||Date.now()>=row.expires)throw Error('Secure vault review expired. Prepare and review again.');
 return row;
}
function active(row:Prepared){if(row.controller.signal.aborted||Date.now()>=row.expires)throw Error('Vault review expired or closed. Review again.');}
function password<T>(args:Row,fn:(bytes:Uint8Array)=>T):T{
 const p=args.password;
 if(!Array.isArray(p)||p.length<12||p.length>1024||p.some(v=>!Number.isInteger(v)||v<0||v>255)){if(Array.isArray(p))p.fill(0);throw Error('Use a strong recovery password (12–1024 UTF-8 bytes).');}
 const bytes=Uint8Array.from(p);p.fill(0);
 try{return fn(bytes);}finally{bytes.fill(0);}
}
const rows=async(h:VaultHost):Promise<Item[]>=>h.call('loadCovenantVaults');
function publicItems(h:VaultHost,items:Item[]){
 return items.map(({record,pending})=>({record,...(pending?{pending:{transactionId:pending.transactionId,submitted:!!pending.submitted,action:pending.action}}:{}),
  role:record.terms.owner===h.address?'owner':record.terms.beneficiary===h.address?'beneficiary':'other'}));
}
function validate(h:VaultHost,r:Row):Row{return parse(h.wasm.validateVaultRecord(JSON.stringify(r)));}
async function put(h:VaultHost,list:Item[]){await h.guard();await h.call('saveCovenantVaults',{catalog:JSON.stringify(list)});}
function itemFor(items:Item[],id:unknown){const row=items.find(i=>i.record.covenantId===id);if(!vaultId(id)||!row)throw Error('The saved vault was not found in this wallet.');return row;}
async function exclusive<T>(h:VaultHost,work:()=>Promise<T>){
 if(busy.has(h.binding))throw Error('A vault check or transaction is already in progress.');
 busy.add(h.binding);try{await h.guard();return await work();}finally{busy.delete(h.binding);}
}
const outputs=(tx:any)=>Array.isArray(tx?.outputs)?tx.outputs as Row[]:[];
const accepted=(tx:any,id:unknown)=>tx?.is_accepted===true&&tx.transaction_id===id;
const matchesOutput=(o:Row,r:Row)=>ZERO(o.index)&&o.covenant_id===r.covenantId&&o.script_public_key===r.scriptPublicKey&&equal(o.amount,r.amountSompi);
async function cell(r:Row,signal:AbortSignal){
 const coins=await vaultGet('/addresses/'+encodeURIComponent(r.vaultAddress)+'/utxos',false,signal),matches:Row[]=[];
 if(!Array.isArray(coins))throw Error('Invalid vault outputs from the node.');
 for(const {outpoint:p,utxoEntry:e} of coins){
  const spk=e?.scriptPublicKey;
  if(!vaultId(p?.transactionId)||!ZERO(p.index)||spk?.scriptPublicKey!==r.scriptPublicKey||!ZERO(spk.version??0)||e.isCoinbase!==false||!equal(e.amount,r.amountSompi)||integer(e.blockDaaScore)<=0n)continue;
  const tx=await vaultGet('/transactions/'+p.transactionId,false,signal);
  if(accepted(tx,p.transactionId)&&outputs(tx).some(o=>matchesOutput(o,r)))matches.push({covenantId:r.covenantId,transactionId:p.transactionId,index:0,valueSompi:String(e.amount),blockDaaScore:Number(e.blockDaaScore),scriptPublicKey:r.scriptPublicKey});
 }
 if(matches.length>1)throw Error('Ambiguous vault outputs. No transaction will be signed.');
 return matches[0]??null;
}
const history=(address:string,offset:number,s:AbortSignal)=>vaultGet('/addresses/'+encodeURIComponent(address)+'/full-transactions?limit=100&offset='+offset+'&resolve_previous_outpoints=light',false,s);
async function opened(r:Row,signal:AbortSignal){
 const recipient=r.terms.kind==='timeLock'?r.terms.owner:r.terms.beneficiary;
 for(let offset=0;offset<1000;offset+=100){
  const page=await history(r.vaultAddress,offset,signal);if(!Array.isArray(page))throw Error('Invalid vault history from the node.');
  for(const tx of page){
   if(tx?.is_accepted!==true||tx.inputs?.length!==1||outputs(tx).length!==1)continue;
   const [input]=tx.inputs,[o]=outputs(tx),id=input?.previous_outpoint_hash;
   if(o!.script_public_key_address!==recipient||o!.covenant_id!=null||integer(o!.amount)<=0n||integer(o!.amount)>integer(r.amountSompi)||!vaultId(id)||!ZERO(input.previous_outpoint_index))continue;
   const parent=await vaultGet('/transactions/'+id,false,signal);
   if(accepted(parent,id)&&outputs(parent).some(o=>matchesOutput(o,r)))return true;
  }
  if(page.length<100)break;
 }
 return false;
}
async function reconcile(i:Item,s:AbortSignal,includeOpened=false):Promise<Item>{
 const r=i.record,p=i.pending;if(!p&&r.status==='opened'&&!includeOpened)return i;
 const live=await cell(r,s);
 const locked=()=>({record:{...r,transactionId:live!.transactionId,lastConfirmedCell:live,status:'locked'}});
 if(live&&(!p||p.transactionId===live.transactionId))return locked();
 if(p){
  if(!vaultId(p.transactionId))throw Error('Invalid saved vault transaction. Existing data was preserved.');
  const tx=await vaultGet('/transactions/'+p.transactionId,true,s);
  if(accepted(tx,p.transactionId)){
   if(p.action==='release'||p.action==='claim')return {record:{...r,status:'opened'}};
   if(['create','heartbeat'].includes(p.action)&&outputs(tx).some(o=>matchesOutput(o,r)))
    return live?locked():{record:{...r,status:(await opened(r,s))?'opened':'pending'}};
  }
 }
 if(!live&&await opened(r,s))return {record:{...r,status:'opened'}};
 if(!live&&!p&&r.status==='locked')return {record:{...r,status:'pending'}};
 return i;
}
const funding=(address:string,s:AbortSignal)=>vaultGet('/addresses/'+encodeURIComponent(address)+'/utxos',false,s);
async function prepare(h:VaultHost,a:Row,s:AbortSignal){
 const currentDaa=await vaultDaa(s);let terms:Row,amountSompi:string,live:Row|null=null,key:Key|undefined;
 try{
  if(a.action==='create'){
   if(a.kind!=='timeLock'&&a.kind!=='deadManSwitch')throw Error('Invalid vault type.');
   const deadline=integer(a.deadline);if(deadline<=BigInt(currentDaa)||deadline>=500_000_000_000n)throw Error('Choose an unlock DAA score in the future.');
   const instance=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
   terms={kind:a.kind,owner:h.address,beneficiary:a.kind==='deadManSwitch'?String(a.beneficiary??'').trim():'',name:String(a.name??'').trim(),limitDaa:Number(a.kind==='timeLock'?deadline:deadline-BigInt(currentDaa)),instance};
   amountSompi=parseVaultKas(String(a.amount??'').trim());
   if(a.kind==='timeLock'){key=new h.wasm.VaultOpeningDraft() as Key;terms.openingHash=key.commitment();}
  }else{
   const item=itemFor(await rows(h),a.covenantId);
   if(item.pending||item.record.status==='opened')throw Error('Refresh the saved vault before preparing an action.');
   terms=item.record.terms;amountSompi=String(item.record.amountSompi);live=await cell(item.record,s);
   if(!live)throw Error('No confirmed spendable vault output was found. It may still be pending. Refresh before trying again.');
  }
  const funds=['create','heartbeat'].includes(a.action)?await funding(h.address,s):[];
  if(!Array.isArray(funds))throw Error('Invalid funding outputs from the node.');
  const request={action:a.action,terms,amountSompi,cell:live,sender:h.address,currentDaa,feeRate:100,fundingUtxosJson:JSON.stringify(funds)};
  const review=parse(h.wasm.prepareCovenantVault(JSON.stringify(request)));
  await h.guard();
  for(const [id,p] of prepared)if(p.binding===h.binding)drop(id);
  const id=crypto.randomUUID(),expires=Date.now()+600000;
  prepared.set(id,{binding:h.binding,request,review,key,expires,timer:setTimeout(()=>drop(id),600000),controller:new AbortController()});key=undefined;
  return {id,review,needsPassword:secured(review.record)&&a.action==='release',hasOpeningFile:secured(review.record)&&a.action==='release'?!!(await h.call('vaultOpeningFile',{covenantId:review.covenantId})):false};
 }finally{key?.free();}
}
async function verifyInputs(h:VaultHost,row:Prepared,s:AbortSignal){
 active(row);await h.guard();
 const r=row.request,current=await vaultDaa(s);
 if(r.action==='create'&&r.terms.kind==='timeLock'&&integer(r.terms.limitDaa)<=BigInt(current))throw Error('The prepared unlock DAA has already passed. Prepare again. Nothing was broadcast.');
 const original=parse(r.fundingUtxosJson);
 if(original.length){
  const now=await funding(h.address,s);
  const identity=({outpoint:p,utxoEntry:e}:Row)=>[p.transactionId,p.index,e.amount,e.blockDaaScore,e.isCoinbase,e.scriptPublicKey.version??0,e.scriptPublicKey.scriptPublicKey].map(String).join(':');
  if(!Array.isArray(now))throw Error('Invalid funding outputs from the node.');
  const ids=new Set(now.map(identity));if(!original.every((v:Row)=>ids.has(identity(v))))throw Error('Wallet outputs changed during review. Prepare again. Nothing was broadcast.');
 }
 if(r.cell){const currentCell=await cell(row.review.record,s);if(!currentCell||Object.keys(r.cell).some(k=>String(r.cell[k])!==String(currentCell[k])))throw Error('The vault output changed during review. Refresh and review again.');}
 await h.guard();active(row);
}
async function resume(h:VaultHost,cid:string,s:AbortSignal){
 const list=await rows(h),i=itemFor(list,cid),id=i.pending?.transactionId??i.record.transactionId;
 if(!i.pending)return {transactionId:id,confirmed:i.record.status!=='pending',covenantId:cid};
 const saved=await reconcile(i,s),replace=async(value:Item)=>{const current=await rows(h),old=itemFor(current,cid);if(old.pending?.transactionId!==id)throw Error('The saved vault transaction changed. Refresh before continuing.');await put(h,current.map(x=>x===old?value:x));};
 if(!saved.pending){await replace(saved);return {transactionId:id,confirmed:true,covenantId:cid};}
 const p=saved.pending;
 if(!vaultId(id)||typeof p.wrpcJson!=='string'||p.wrpcJson.length>524288||parseVaultJson(p.wrpcJson).id!==id)throw Error('Saved vault transaction is unreadable. No replacement was created.');
 await h.guard();s.throwIfAborted();
 const response=await fetch('https://gothdag.kaslab.space/api/covenant-broadcast',{
  method:'POST',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify({signedTxJson:p.wrpcJson}),
  cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([s,AbortSignal.timeout(45000)]),
 });
 const result=parse(await boundedResponseText(response,65536));
 if(!response.ok)throw Error('Vault submission was not acknowledged. The exact signed transaction is saved; resume it without creating a replacement.');
 parseKcc20BroadcastId(result,id);
 const updated={record:{...saved.record,status:p.action==='release'||p.action==='claim'?'opening':'pending'},pending:{...p,submitted:true}};
 await replace(updated);
 let final=updated as Item;
 try{final=await reconcile(updated,s);}catch{/* Unavailable is not confirmed. Preserve exact bytes. */}
 if(final!==updated)await replace(final);
 return {transactionId:id,confirmed:!final.pending,covenantId:cid};
}
async function discover(h:VaultHost,s:AbortSignal){
 const list=await rows(h),known=new Set(list.map(i=>i.record.covenantId));let count=0;
 for(let offset=0;offset<10000;offset+=100){
  await h.guard();
  const page=await history(h.address,offset,s);if(!Array.isArray(page))throw Error('Invalid vault discovery response.');
  const added:Item[]=[];
  for(const tx of page){
   if(tx?.is_accepted!==true||!vaultId(tx.transaction_id)||typeof tx.payload!=='string'||tx.payload.length>32768||! /^(?:[a-f0-9]{2})+$/.test(tx.payload))continue;
   try{
    const payload=parseVaultJson(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from((tx.payload as string).match(/../g)!,x=>parseInt(x,16))));
    if(![protocolV1,protocolV2].includes(payload.p)||payload.action!=='create'||![payload.terms?.owner,payload.terms?.beneficiary].includes(h.address))continue;
    const descriptor=parse(h.wasm.describeCovenantVault(JSON.stringify(payload.terms))),out=outputs(tx).find(o=>ZERO(o.index));
    if(!out||!vaultId(out.covenant_id)||known.has(out.covenant_id)||descriptor.protocol!==payload.p||descriptor.scriptPublicKey!==out.script_public_key||descriptor.vaultAddress!==payload.vaultAddress||!equal(out.amount,payload.amountSompi))continue;
    const record=validate(h,{...descriptor,covenantId:out.covenant_id,transactionId:tx.transaction_id,genesisTransactionId:tx.transaction_id,index:0,amountSompi:String(out.amount),status:'pending'});
    added.push({record});known.add(out.covenant_id);
   }catch{/* Unrelated or invalid public metadata. */}
  }
  if(added.length){list.push(...added);await put(h,list);count+=added.length;}
  if(page.length<100)return count;
 }
 throw Error('Scanned the first 10,000 transactions. Import a recovery file for older vaults. Existing records were preserved.');
}
export async function vaultCommand(h:VaultHost,a:Row):Promise<any>{
 if(h.network!=='mainnet')throw Error('Covenant vaults require Kaspa Mainnet. Switch back before continuing.');
 await h.guard();const s=vaultSession.signal;
 switch(a.command){
  case 'covenantVaultSaved':return publicItems(h,await rows(h));
  case 'covenantVaultDaa':return vaultDaa(s);
  case 'covenantVaultCancel':{
   if(prepared.get(String(a.id))?.binding===h.binding)drop(String(a.id));
   const st=await h.call('vaultCreationDraft');
   if(st?.id===a.id&&st.request?.sender===h.address)await h.call('saveVaultCreationDraft',{draft:null});
   return null;
  }
  case 'covenantVaultRestoreDraft':return exclusive(h,async()=>{
   const st=await h.call('vaultCreationDraft');
   if(!st||st.request?.sender!==h.address||st.request.action!=='create')return null;
   if(!Number.isSafeInteger(st.expires)||st.expires<=Date.now()||(await rows(h)).some(i=>i.record.covenantId===st.covenantId)){
    await h.call('saveVaultCreationDraft',{draft:null});return null;
   }
   const review=parse(h.wasm.prepareCovenantVault(JSON.stringify(st.request)));
   if(review.reviewHash!==st.reviewHash||review.covenantId!==st.covenantId)throw Error('Saved vault review changed. Keep its recovery file; no funds were moved.');
   if(secured(review.record))encryptedVaultFile(st.file);
   else if(!sameVault(validate(h,parseVaultJson(st.file)),review.record))throw Error('Saved recovery file differs from the vault.');
   const id=String(st.id);drop(id);
   prepared.set(id,{binding:h.binding,request:st.request,review,file:st.file,expires:st.expires,timer:setTimeout(()=>drop(id),st.expires-Date.now()),controller:new AbortController()});
   return {id,review,hasBackup:true};
  });
  case 'covenantVaultPrepare':return exclusive(h,()=>prepare(h,a,s));
  case 'covenantVaultRefresh':return exclusive(h,async()=>{
   const items=await rows(h);let error='';
   for(const [i,item] of items.entries()){
    if(a.covenantId&&item.record.covenantId!==a.covenantId)continue;
    if(a.pendingOnly&&!item.pending&&item.record.status!=='pending')continue;
    try{
     const next=await reconcile(item,s,a.includeOpened===true);
     if(JSON.stringify(next)!==JSON.stringify(item)){
      const updated=items.map((v,j)=>i===j?next:v);
      await put(h,updated);items[i]=next;
      h.changed(publicItems(h,items));
     }
    }catch(e){error||=(e as Error).message;}
   }
   await h.guard();return {items:publicItems(h,items),error};
  });
  case 'covenantVaultDiscover':return exclusive(h,()=>discover(h,s));
  case 'covenantVaultResume':return exclusive(h,()=>resume(h,a.covenantId,s));
  case 'covenantVaultExport':return exclusive(h,async()=>{
   const d=a.id?draft(h,a.id):null;
   if(d&&d.request.action!=='create')throw Error('Only a prepared creation can export a new file.');
   const r=d?.review.record??itemFor(await rows(h),a.covenantId).record;
   let file=d?.file;
   if(!file&&secured(r)&&!d)file=await h.call('vaultOpeningFile',{covenantId:r.covenantId});
   if(!file){
    if(secured(r)&&!d?.key)throw Error('Import this vault’s encrypted opening file first. The wallet seed alone cannot open it.');
    file=r.terms.kind==='deadManSwitch'?JSON.stringify(r):password(a,bytes=>d?.key
      ?d.key.seal(bytes,JSON.stringify(r)):h.wasm.sealVaultRecovery(bytes,JSON.stringify(r)));
   }
   if(d){
    active(d);
    // Persist only the encrypted envelope (or public DMS metadata) and the
    // unsigned review. A Files handoff can lock or terminate the PWA here.
    await h.call('saveVaultCreationDraft',{draft:{id:a.id,request:d.request,reviewHash:d.review.reviewHash,covenantId:r.covenantId,file,expires:d.expires}});
    active(d);d.file=file;d.key?.free();d.key=undefined;
   }
   await h.guard();return {envelope:file,covenantId:r.covenantId,filename:'Kaspire-Vault_'+r.covenantId.slice(0,16)+'_'+(d?d.expires-600000:Date.now())+'.json'};
  });
  case 'covenantVaultVerifyBackup':return exclusive(h,async()=>{
   const d=draft(h,a.id);
   if(!d.file||d.file!==a.envelope)throw Error('Choose the exact recovery file exported for this vault. Nothing was signed.');
   if(secured(d.review.record))await h.call('cacheVaultOpeningFile',{record:d.review.record,file:d.file});
   active(d);d.verified=true;d.key?.free();d.key=undefined;return true;
  });
  case 'covenantVaultImport':return exclusive(h,async()=>{
   if(typeof a.envelope!=='string'||a.envelope.length>vaultFileLimit)throw Error('Choose a valid vault recovery file (maximum 512 KiB).');
   const encrypted=JSON.parse(a.envelope)?.format==='kaspire-vault-recovery-pq-v1';
   const r=encrypted?password(a,b=>parse(h.wasm.openVaultRecovery(b,encryptedVaultFile(a.envelope)))):validate(h,parseVaultJson(a.envelope));
   if(!encrypted&&r.terms.kind!=='deadManSwitch')throw Error('Time Lock recovery requires an encrypted file.');
   if(!h.addresses.some(address=>address===r.terms.owner||address===r.terms.beneficiary))throw Error('Select the owner or beneficiary wallet before importing this vault.');
   const list=await rows(h),existing=list.find(i=>i.record.covenantId===r.covenantId);
   if(existing&&!sameVault(existing.record,r))throw Error('This file does not match the saved covenant.');
   if(secured(r))await h.call('cacheVaultOpeningFile',{record:r,file:a.envelope});
   let item=existing??{record:{...r,status:'pending'}},error='';
   if(!existing)await put(h,[...list,item]);
   try{const next=await reconcile(item,s);if(JSON.stringify(next)!==JSON.stringify(item)){await put(h,(await rows(h)).map(i=>i.record.covenantId===r.covenantId?next:i));item=next;}}catch(e){await h.guard();error=(e as Error).message;}
   return {item:publicItems(h,[item])[0],added:!existing,checked:!error,error};
  });
  case 'covenantVaultSubmit':return exclusive(h,async()=>{
   const d=draft(h,a.id),r=d.review.record,signal=AbortSignal.any([s,d.controller.signal]);let grant:Grant|undefined;
   try{
    if(d.request.action==='create'&&(!d.verified||a.recoverySaved!==true))throw Error('Verify the external recovery file before funding the vault.');
    if((await rows(h)).some(i=>i.pending))throw Error('Resume or refresh the saved vault transaction first.');
    if(secured(r)&&d.request.action==='release'){
     const file=await h.call('vaultOpeningFile',{covenantId:r.covenantId});if(!file)throw Error('Import this vault’s encrypted opening file first.');
     grant=password(a,b=>h.wasm.unlockVaultOpening(b,file,JSON.stringify(d.request),d.review.reviewHash));
    }
    active(d);
    const signed=await h.sign(d.request,d.request.action==='create'?'Create covenant vault':d.request.action==='heartbeat'?'Owner Pulse':'Open Vault',
     ()=>{active(d);const value=grant;grant=undefined;return value;},()=>verifyInputs(h,d,signal));
    if(signed.transactionId!==d.review.transactionId)throw Error('Signed vault transaction differs from the reviewed transaction.');
    drop(String(a.id));return resume(h,r.covenantId,s);
   }finally{grant?.free();}
  });
  default:throw Error('Unknown covenant vault command.');
 }
}
