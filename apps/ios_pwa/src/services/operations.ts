import * as api from '../../generated/vendor/apps/browser_extension/src/background/api';
import * as evm from '../../generated/vendor/apps/browser_extension/src/background/evm';
import * as kron from '../../generated/vendor/apps/browser_extension/src/background/kronDex';
import * as seal from '../../generated/vendor/apps/browser_extension/src/background/kasseal';
import * as rocket from '../../generated/vendor/apps/browser_extension/src/background/kasparocket';
import * as rocketRecovery from '../../generated/vendor/apps/browser_extension/src/background/rocketSwaps';
import * as nft from '../../generated/vendor/apps/browser_extension/src/background/nftMarket';
import * as dotk from '../../generated/vendor/apps/browser_extension/src/background/dotkMarket';
import * as nexus from '../../generated/vendor/apps/browser_extension/src/background/nexus';
import {p2shCommand,validateP2shState} from '../../generated/vendor/apps/browser_extension/src/background/p2sh';
import {kaspacom} from './kaspacom';
import {prepareKronTransfer} from '../../generated/vendor/apps/browser_extension/src/background/reactKronTransfer';
import {parseAmount,formatAmount} from '../domain/amount';
import {assertRecipientAllowed} from '../security/recipient-policy';
import {paymentStatus} from '../domain/payment-status';
import {checkEvmPayment,evmTransferOperation} from './evm-payment';
import {assertNoPendingProvider,providerEntries,providerReceipt,recoverProvider} from './evm-provider-recovery';
import {evmTokenDecimals,tokenDecimals} from './evm-read';
import {maxEvmTransfer} from '../domain/evm-max';
import {evmUint256} from '../domain/evm-integers';
import {evmTransactionFields} from './evm-fields';
import {kaspaAccountScope} from '../domain/hd-account';
import {resolveRecipient} from './recipient';
import {recoverInscription,exactJson} from '../../vendor/apps/pwa_runtime/src/inscriptionRecovery';
import type {AccountContext} from '../app/context';
import {recoverKcc20Journal,runSavedKcc20,kcc20PlanReview} from './kcc20-payment';
import {dotkRecoveryKey,saveDotkOffer,restoreDotkOffer,publishDotkOffer} from './dotk-listing';
import {guardDotkFreeze} from '../domain/dotk-freeze';
type Row=Record<string,any>;
export type PrepareSignOptions={prepare?:'prepareKaspacomCommit'|'prepareKaspacomReveal'|'prepareKaspacomPskt';operation?:Row;continueListing?:boolean;recipientPolicy?:{recipient:string;selfCompound?:boolean};beforeSign?:()=>Promise<void>};
export type OperationHost={runtime:any;call:(method:string,args?:Row)=>Promise<any>;core:()=>Promise<any>;context:AccountContext;guard:()=>Promise<void>;prepareSign:(method:string,request:Row,title:string,options?:PrepareSignOptions)=>Promise<any>;requestApproval:(operation:string,title:string,review:Row,hash:string)=>Promise<any>;read:(key:string)=>Promise<string|null>;write:(key:string,value:string|null)=>Promise<void>;publish:(event:string,value:unknown)=>void;signal?:AbortSignal;preparation?:(work:(signal:AbortSignal,progress:(stage:string)=>void)=>Promise<any>)=>Promise<any>};
type Prepared={request:Row;review:Row;operation:Row;type:string;wallet:string;network:string;epoch:number;at:number;method:string;plan?:Row};
const prepared=new Map<string,Prepared>(),busy=new Set<string>();
const rocketPlans=new Map<string,Row>();
const nexusAuthentications=new Map<string,Promise<void>>();
const p2shSnapshots=new Map<string,Row>();
const key=(h:OperationHost)=>`payment.${h.context.network}.${h.context.wallet.id}.${h.context.address}`;
function safeNumber(raw:bigint){if(raw<0n||raw>BigInt(Number.MAX_SAFE_INTEGER))throw Error('The current transaction profile cannot represent this integer exactly.');return Number(raw);}
async function resolvePaymentRecipient(h:OperationHost,value:string){
 const wasm=await h.core(),address=await resolveRecipient(value,h.context.network,{resolve:api.resolveWalletInput,validate:(address,testnet)=>wasm.addressWithPrefix(address,testnet)});
 await h.guard();return address;
}
async function save(h:OperationHost,record:Row){await h.write(key(h),JSON.stringify(record));}
async function saved(h:OperationHost){
 const raw=await h.read(key(h));let record=raw?JSON.parse(raw):null;
 if(record?.type==='inscription'){
  const core=await h.core(),next=recoverInscription(record,await h.call('savedSignedOperations'),h.context.wallet.address,op=>JSON.parse(core.prepareInscription(JSON.stringify(op))));
  if(next!==record){await save(h,next);record=next;}
 }
 return record;
}
async function reconcileEvm(h:OperationHost,record:Row,attempts=1){
 const status=await checkEvmPayment(record,h.context.network,{attempts,guard:h.guard});
 if(status.record!==record){
  await h.guard();const current=await saved(h);
  if(current?.signed?.transactionHash!==record.signed.transactionHash)throw Error('Saved payment changed. Refresh this wallet.');
  await save(h,status.record);
  if(status.record.receipt)await h.write('evm.provider.'+record.signed.transactionHash.slice(2),JSON.stringify({source:'wallet',status:status.record.stage,receipt:status.record.receipt}));
 }
 return status;
}
async function accepted(h:OperationHost,id:string){
 const root=h.context.network==='testnet-10'?'https://api-tn10.kaspa.org':'https://kaspire.kaslab.space/api/local-node';
 const response=await fetch(`${root}/transactions/${id}`,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
 if(response.status===404)return false;if(!response.ok)throw Error('Confirmation is unavailable. The saved transaction remains preserved.');
 const value=await response.json();return value.transaction_id===id&&value.is_accepted===true;
}
async function broadcast(h:OperationHost,signed:Row,covenant=false){
 await h.guard();const id=String(signed.transactionId);if(!/^[0-9a-f]{64}$/.test(id))throw Error('The signer returned an invalid transaction ID.');
 const result=covenant?await api.broadcastKcc20(String(signed.wrpcJson??signed.signedTxJson),id):await api.broadcast(String(signed.submitJson),h.context.network);
 if(result&&result!==id)throw Error('The node returned a different transaction ID. Saved bytes remain preserved.');
 return {transactionId:id,status:'pending'};
}
async function retainAndSend(h:OperationHost,signed:Row,operation:Row,type:string){
 await save(h,{type,operation,signed,stage:'signed',at:Date.now()});
 await assertRecipientAllowed(h,operation.recipient,operation.compound===true);
 const result=await broadcast(h,signed,type==='kcc20'||type==='kron');
 await save(h,{type,operation,signed,stage:'pending',at:Date.now()});return {...result,operation};
}
async function prepareTransfer(h:OperationHost,a:Row){
 const c=h.context,sender=c.address,kind=String(a.kind??'kas');
 const old=await saved(h);if(old&&!old.completed)throw Error('A saved payment needs attention. Check or resume it before creating another payment.');
 if(c.wallet.kind==='watch-only')throw Error('Watch-only wallets cannot sign.');
 const recipient=await resolvePaymentRecipient(h,String(a.recipient??''));
 await assertRecipientAllowed(h,a.compound&&kind==='kas'?sender:recipient,a.compound===true&&kind==='kas');
 let request:Row,operation:Row,type:string,method:string,review:Row,plan:Row|undefined;
 const wasm=await h.core();
 if(kind==='kas'){
  const scope=kaspaAccountScope(c.wallet.kind,c.row,c.wallet.addresses),rows=scope.addresses,prefix=(r:Row)=>wasm.addressWithPrefix(r.address,c.network==='testnet-10');
  const spend=await api.spendingDataForAddresses(rows.map(prefix),c.network);
  let utxos=JSON.parse(spend.utxosJson);
  if(a.compound){if(utxos.length<2)throw Error('This account has fewer than two UTXOs.');utxos=utxos.sort((x:Row,y:Row)=>BigInt(x.utxoEntry.amount)>BigInt(y.utxoEntry.amount)?-1:1).slice(0,80);}
  request={sender:prefix(scope.primary),recipient:a.compound?sender:recipient,amountSompi:a.sendAll||a.compound?0:safeNumber(parseAmount(String(a.amount),8)),feeRate:spend.feeRate,utxosJson:JSON.stringify(utxos),sendAll:!!a.sendAll||!!a.compound,signers:rows.length>1?rows.map((r:Row)=>({address:prefix(r),derivationPath:r.derivationPath})):[]};
  type='kas';method='signTransaction';operation={kind,sender,recipient:request.recipient,compound:!!a.compound};review=await h.call('prepareTransaction',{request:JSON.stringify(request)});
 }else if(kind==='kcc20'){
  if(c.network!=='mainnet')throw Error('These covenant transfers require Mainnet.');
  const cid=String(a.covenantId??'');if(!/^[a-f0-9]{64}$/.test(cid))throw Error('Select a covenant token.');
  await recoverKcc20Journal(h,old,id=>accepted(h,id),r=>save(h,r));
  h.signal?.throwIfAborted();h.publish('progress','Resolving the requested KCC20 token…');
  const asset=await api.selectedKcc20Asset(sender,cid,true);if(!asset)throw Error('Token holdings could not be verified.');
  const amount=safeNumber(a.rawAmount!==undefined?BigInt(a.rawAmount):parseAmount(String(a.amount),asset.decimals));if(amount<=0)throw Error('Invalid KCC20 amount.');
  if(asset.standard==='kron-native'){
   const native=await prepareKronTransfer(sender,recipient,cid,amount,String(a.amount),stage=>h.publish('progress',stage));
   h.signal?.throwIfAborted();await h.guard();const id=crypto.randomUUID();prepared.set(id,{request:native.request,review:native.review,operation:native.operation,type:'kron',method:'signPskt',wallet:c.wallet.id,network:c.network,epoch:c.epoch,at:Date.now()});return {id,review:native.review,operation:native.operation,type:'kron'};
  }
  const data:Row=asset.standard==='kasparocket-kcc20'?await rocket.rocketTransferData(sender,cid,amount,{fullPlan:true,signal:h.signal}):await api.standardKcc20SigningData(sender,cid,amount,{fullPlan:true,signal:h.signal,progress:stage=>h.publish('progress',stage)});
  h.signal?.throwIfAborted();if(data.standard&&data.standard!==asset.standard||a.rawAmount===undefined&&data.decimals!=null&&data.decimals!==asset.decimals)throw Error('Verified token units or policy changed. Refresh this token before sending.');
  const funding=await api.spendingData(sender,'mainnet');let borrowedReceive:unknown;
  if(asset.standard!=='kasseal-kcc20'&&sender!==recipient){h.publish('progress','Checking recipient cell reuse…');try{borrowedReceive=await api.kcc20BorrowedReceive(recipient,cid,amount,data.cells[0],data.templateHash,{signal:h.signal});}catch(error){throw Error('Recipient cell lookup unavailable. No new cell was funded and no payment was signed. '+(error as Error).message);}}
  request={sender,recipient,covenantId:cid,ticker:data.ticker??asset.symbol,amount,decimals:data.decimals??asset.decimals,feeRate:funding.feeRate,templateHash:data.templateHash,cells:data.cells,fundingUtxosJson:funding.utxosJson,...(borrowedReceive?{borrowedReceive}:{})};
  operation={kind,sender,recipient,covenantId:cid,ticker:request.ticker,amount:String(amount),decimals:request.decimals};
  if(asset.standard==='kcc20'||data.cells.length+Number(Boolean(borrowedReceive))>(data.inputLimit??3)){
   type='kcc20-plan';method='signKcc20Plan';review=kcc20PlanReview(request,await h.call('prepareKcc20Plan',{request:JSON.stringify(request)}));
  }else{const native=await h.call('prepareKronTransfer',{request:JSON.stringify(request)});request=native.psktRequest;type='kcc20';method='signPskt';review=await h.call('preparePskt',{request:JSON.stringify(request)});}
 }else{
  if(c.network!=='mainnet'||!['krc20','krc721','kns'].includes(kind))throw Error('Select a supported Mainnet asset.');
  const ticker=String(a.ticker??'').toUpperCase();operation={kind,sender,recipient,ticker,amount:'',tokenId:'',assetId:''};
  if(kind==='krc20'){
   const assets=await api.inscriptionAssets(sender),asset=assets.tokens.find((t:Row)=>t.symbol.toUpperCase()===ticker);if(!asset)throw Error('Token balance could not be verified.');
   const raw=parseAmount(String(a.amount),Number(asset.decimals??8));if(raw<=0n||raw>BigInt(asset.raw_balance))throw Error('Insufficient token balance.');operation.amount=raw.toString();operation.displayAmount=String(a.amount);
  }else if(kind==='krc721'){operation.tokenId=String(a.tokenId);await api.verifyKrc721Ownership(sender,ticker,operation.tokenId);}
  else{const assets=await api.inscriptionAssets(sender);if(!assets.domains.some((r:Row)=>r.asset_id===a.assetId))throw Error('KNS ownership could not be verified.');operation.assetId=String(a.assetId);}
  plan=await h.call('prepareInscription',{request:JSON.stringify(operation)});
  if(!old){
   const intent={type:'inscription',operation,plan,stage:'commit-prepared',at:Date.now()},recovered=recoverInscription(intent,await h.call('savedSignedOperations'),c.wallet.address,op=>JSON.parse(wasm.prepareInscription(JSON.stringify(op))),true);
   if(recovered.signed){
    await save(h,recovered);const request=recovered.commitRequest,review=JSON.parse(wasm.prepareTransaction(JSON.stringify(request))),id=crypto.randomUUID();
    prepared.set(id,{request,review,operation,type:'inscription-recovery',method:'signTransaction',plan,wallet:c.wallet.id,network:c.network,epoch:c.epoch,at:Date.now()});return {id,review,operation,type:'inscription-recovery',plan,recovered:true};
   }
  }
  const spend=await api.spendingData(sender,c.network);
  request={sender,walletAddress:sender,recipient:plan!.commitAddress,amountSompi:plan!.commitAmountSompi,feeRate:spend.feeRate,utxosJson:spend.utxosJson,sendAll:false};type='inscription';method='signTransaction';review=await h.call('prepareTransaction',{request:JSON.stringify(request)});
 }
 h.signal?.throwIfAborted();await h.guard();const id=crypto.randomUUID();prepared.set(id,{request,review,operation,type,method,plan,wallet:c.wallet.id,network:c.network,epoch:c.epoch,at:Date.now()});
 return {id,review,operation,type,plan};
}
async function resumeInscription(h:OperationHost,record:Row){
 const {operation,plan}=record;
 await assertRecipientAllowed(h,operation.recipient);
 if(!record.signed){
  if(!record.commitRequest)throw Error('The saved commit intent is incomplete. Keep your backup; no replacement was created.');
  try{await h.prepareSign('signTransaction',record.commitRequest,'Review asset commit',{recipientPolicy:{recipient:operation.recipient}});}
  catch(error){try{const current=await saved(h);if(current?.type==='inscription'&&!current.signed&&exactJson(current.commitRequest)===exactJson(record.commitRequest))await h.write(key(h),null);}catch{/* Locked or unavailable storage retains the pre-sign intent. */}throw error;}
  record=await saved(h);if(!record?.signed)throw Error('The commit signature is saved but its workflow could not be loaded. Reopen Send assets.');
 }
 if(!record.reveal){
  if(!await accepted(h,record.signed.transactionId)){try{await broadcast(h,record.signed);}catch(error){if(!await accepted(h,record.signed.transactionId))throw error;}}
  h.publish('progress','Waiting for the same saved commit output…');
  const commitUtxosJson=await api.waitForUtxo(plan.commitAddress,record.signed.transactionId,h.context.network),feeRate=(await api.spendingData(plan.commitAddress,h.context.network)).feeRate;
  const request={operation,commitTransactionId:record.signed.transactionId,commitUtxosJson,feeRate};
  await h.prepareSign('signReveal',request,'Review asset reveal',{recipientPolicy:{recipient:operation.recipient}});
  record=await saved(h);if(!record?.reveal)throw Error('The reveal signature is saved. Reopen Send assets to resume its original bytes.');
 }
 if(!await accepted(h,record.reveal.transactionId)){await assertRecipientAllowed(h,operation.recipient);try{await broadcast(h,record.reveal);}catch(error){if(!await accepted(h,record.reveal.transactionId))throw error;}}
 const status=await paymentStatus(record,id=>accepted(h,id));await save(h,status.record);return {...status.result,commitTransactionId:record.signed.transactionId};
}
async function submitTransfer(h:OperationHost,id:string){
 const p=prepared.get(id),c=h.context;if(!p||p.wallet!==c.wallet.id||p.network!==c.network||p.epoch!==c.epoch||Date.now()-p.at>300000)throw Error('Review expired or wallet changed.');
 prepared.delete(id);await h.guard();
 await assertRecipientAllowed(h,p.operation.recipient,p.operation.compound===true);
 if(p.type==='inscription-recovery'){const record=await saved(h);if(!record?.signed||exactJson(record.commitRequest)!==exactJson(p.request))throw Error('Saved inscription changed. Reopen Send assets.');return resumeInscription(h,record);}
 if(p.type==='inscription'){await save(h,{type:'inscription',operation:p.operation,plan:p.plan,commitRequest:p.request,stage:'commit-prepared',at:Date.now()});return resumeInscription(h,await saved(h));}
 const signed=await h.prepareSign(p.method,p.request,p.type==='inscription'?'Review asset commit':'Review transfer',{recipientPolicy:{recipient:p.operation.recipient,selfCompound:p.operation.compound===true}});
 if(p.type==='kcc20-plan'){
  const record={type:p.type,operation:p.operation,plan:signed,review:p.review,next:0,stage:'signed',at:Date.now()};await save(h,record);try{return await resumePlan(h,record);}catch(error){throw Error('KCC20 payment signed and saved. Use Continue in Send assets; do not pay again. '+(error as Error).message);}
 }
 return retainAndSend(h,signed,p.operation,p.type);
}
async function resumePlan(h:OperationHost,record:Row){
 return runSavedKcc20(record,h,{save:r=>save(h,r),accepted:id=>accepted(h,id),broadcast:async tx=>{await assertRecipientAllowed(h,record.operation.recipient);return broadcast(h,tx,true);}});
}
function swapContext(h:OperationHost,state:Row,saveState:(v:Row)=>Promise<void>){
 const c=h.context;
 return {address:c.address,network:c.network,binding:`${c.wallet.id}:${c.network}:${c.address}:${c.epoch}`,guard:h.guard,
  balance:async()=>String((await api.walletBalance(c.address,c.network)).balanceSompi),load:()=>structuredClone(state),save:async(v:Row)=>{await saveState(v);state=v;},
  prepare:(request:Row)=>h.call('preparePskt',{request:JSON.stringify(request)}),sign:(request:Row,hash:string)=>h.prepareSign('signPskt',request,'Review swap transaction'),
  approve:async(title:string,details:string[],raw:unknown)=>{await h.requestApproval('confirm',title,{details,raw},'');return true;},
  broadcast:(raw:string,id:string)=>api.broadcastKcc20(raw,id),record:async(address:string,row:Row)=>{const k=`activity.${c.network}.${address}`,old=await h.read(k);const rows=old?JSON.parse(old):[];await h.write(k,JSON.stringify([row,...rows.filter((v:Row)=>v.transactionId!==row.transactionId)].slice(0,1000)));}};
}
export async function executeOperation(h:OperationHost,method:string,a:Row):Promise<any>{
 guardDotkFreeze(method,a.operation);
 if(['transfer.submit','transfer.resume','transfer.check','market.dotk.operation'].includes(method)){
  const id=h.context.wallet.id;if(busy.has(id))throw Error('A payment is already in progress.');busy.add(id);
  try{return await executeApplicationOperation(h,method,a);}finally{busy.delete(id);}
 }
 return executeApplicationOperation(h,method,a);
}
async function executeApplicationOperation(h:OperationHost,method:string,a:Row):Promise<any>{
 const listingIO={parse:dotk.marketOffer,verify:(offer:Row)=>dotk.verifiedMarketCells(dotk.marketOffer(offer)),publish:(offer:Row)=>dotk.publishOffer(dotk.marketOffer(offer)),pause:(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))};
 if(method==='market.dotk.publish')return publishDotkOffer(h,listingIO,a.offer);
 if(method==='market.dotk.restore')return restoreDotkOffer(h,listingIO,a.code);
 if(method==='market.dotk.saved'){
  if(h.context.network!=='mainnet')throw Error('The dot.k marketplace is available on Layer 1 only.');
  const raw=await h.read(dotkRecoveryKey),rows=raw?JSON.parse(raw):[];if(!Array.isArray(rows))throw Error('Listing recovery data is unreadable.');
  // Recover the tiny crash window between durable signing and the public
  // offer journal. Never infer terms from a ticker, current owner or indexer.
  const journal=await h.call('savedSignedOperations'),wasm=await h.core();
  for(const [id,entry]of Object.entries(journal) as [string,Row][]){
   if(entry.operation!=='signDotkMarket'||entry.walletAddress!==h.context.wallet.address||entry.result?.transactionId!==id)continue;
   const request=JSON.parse(entry.request);if(request.action!=='list'||request.sender!==h.context.address)continue;
   const review=JSON.parse(wasm.prepareDotkMarket(entry.request));
   if(review.reviewHash!==entry.reviewHash)throw Error('Saved listing review does not match its signed record.');
   const offer=dotk.marketOffer({terms:request.terms,listingTxId:id,saleId:review.covenantId});
   if(!rows.some((row:Row)=>row.listingTxId===id)){await saveDotkOffer(h,listingIO,offer);rows.push(offer);}
  }
  await h.guard();return rows.map(dotk.marketOffer).filter((row:Row)=>row.terms.seller===h.context.address);
 }
 if(method==='market.dotk.remember'){
  const offer=dotk.marketOffer(a.offer);await dotk.verifiedMarketCells(offer);await h.guard();return saveDotkOffer(h,listingIO,offer);
 }
 if(method.startsWith('kaspacom.'))return kaspacom(h,method.slice(9),a);
 if(method.startsWith('nexus.')){
  const c=h.context;if(c.network!=='mainnet')throw Error('Nexus Offers requires Kaspa Mainnet.');
  if(method==='nexus.notifications'){const session={address:c.address,generation:c.epoch,revision:c.epoch};if(!nexus.nexusConnected(session)&&!await nexus.nexusRestoreSession(session))return {connected:false,unread:0};const value=await nexus.nexusRequest(session,'dashboard/notifications'),rows=Array.isArray(value)?value:value.notifications??value.items;if(!Array.isArray(rows))throw Error('Notifications are unavailable.');await h.guard();return {connected:true,unread:rows.filter((r:Row)=>r.readAt==null).length};}
  const session={address:c.address,generation:c.epoch,revision:c.epoch};await h.guard();
  if(method==='nexus.status'){const connected=nexus.nexusConnected(session)||await nexus.nexusRestoreSession(session);await h.guard();return {connected};}
  if(method==='nexus.connect'){
   if(c.wallet.kind==='watch-only')throw Error('A signing wallet is required for private offers.');
   if(nexus.nexusConnected(session)||await nexus.nexusRestoreSession(session)){await h.guard();return {connected:true};}
   const identity=JSON.stringify([c.wallet.id,c.network,c.address,c.epoch]);
   let authentication=nexusAuthentications.get(identity);
   if(!authentication){authentication=(async()=>{
   const challenge=await nexus.nexusRequest(session,'auth/internal-challenge',{}, {walletAddress:c.address}),message=nexus.validateNexusChallenge(c.address,challenge);
   await h.requestApproval('confirm','Authenticate Nexus private offers',{address:c.address,message,purpose:'Login only; no payment or offer is signed.'},'');await h.guard();
   await h.call('setInternalNexusUnlocked',{enabled:true});
   try{const signed=await h.call('signInternalNexusChallenge',{address:c.address,message}),publicKey=(await h.call('publicKey',{address:c.address})).publicKey;
    const result=await nexus.nexusRequest(session,'auth/internal-verify',{}, {walletAddress:c.address,nonce:challenge.nonce,signature:signed.signature,publicKey});await h.guard();nexus.nexusSetSession(session,result);
   }finally{await h.call('setInternalNexusUnlocked',{enabled:false});}
   })();nexusAuthentications.set(identity,authentication);}
   try{await authentication;await h.guard();return {connected:nexus.nexusConnected(session)};}finally{if(nexusAuthentications.get(identity)===authentication)nexusAuthentications.delete(identity);}
  }
  if(method==='nexus.request'){const result=await nexus.nexusRequest(session,String(a.path),a.query??{},a.body);await h.guard();return result;}
  throw Error('Unknown private-offer action.');
 }
 if(method==='market.dotk.operation'){
  const c=h.context;if(c.network!=='mainnet'||c.wallet.kind==='watch-only')throw Error('Select a Mainnet signing wallet.');
  const action=String(a.action);if(!['list','buy','cancel'].includes(action))throw Error('Invalid marketplace action.');
  const spending=await api.spendingData(c.address,'mainnet');let input:Row;
  if(action==='list'){
   const price=BigInt(String(a.priceSompi));if(price<1000000000n||price>9000000000000000n)throw Error('Listing price must be between 10 and 90,000,000 KAS.');
   input={name:String(a.asset?.name??a.name??''),priceSompi:safeNumber(price),feeAddress:await resolvePaymentRecipient(h,'hub21.kas')};
   const existing=await executeApplicationOperation(h,'market.dotk.saved',{});
   for(const offer of existing.filter((row:Row)=>row.terms.name===input.name.replace(/\.k$/,''))){const status=await dotk.marketStatus(offer);await h.guard();if(!['sold','cancelled'].includes(status.state))throw Error('A saved listing for this name needs attention. Open My listings and use Publish or Cancel listing. If submission is unknown, check the saved signing journal. Do not create another listing.');}
  }else input={offer:dotk.marketOffer(a.offer)};
  const built=await dotk.prepareMarketRequest(action as 'list'|'buy'|'cancel',c.address,input,spending.feeRate,spending.utxosJson);await h.guard();
  await h.requestApproval('confirm','Review dot.k '+action,built.review,'');
  const signed=await h.prepareSign('signDotkMarket',built.request,'Authorize dot.k '+action);
  const record:Row={signed,request:built.request,review:built.review,stage:'signed'};
  if(action==='list'){
   record.offer=dotk.marketOffer({terms:built.request.terms,listingTxId:signed.transactionId,saleId:built.review.covenantId});
   await saveDotkOffer(h,listingIO,record.offer);await h.write('dotk.pending.'+c.address,JSON.stringify(record));
   await h.requestApproval('confirm','Save listing recovery code',{profile:'dotk-listing-recovery-v1',message:'Keep this public listing code alongside your wallet backup. Together with your wallet it lets you cancel if the marketplace directory is unavailable. It contains no private key. The name is not locked until you submit.',offer:record.offer},'');
  }else await h.write('dotk.pending.'+c.address,JSON.stringify(record));
  await h.guard();try{await api.broadcastKcc20(signed.wrpcJson,signed.transactionId);}catch(error){
   if(action!=='list')throw error;
   await h.guard();await h.write('dotk.pending.'+c.address,JSON.stringify({...record,stage:'submission-unknown',published:false}));
   return {action,kind:'dotk',venue:'dotk',transactionId:signed.transactionId,status:'unknown',published:false,submissionUncertain:true,offer:record.offer,review:built.review};
  }let published=action!=='list';
  if(record.offer){try{await publishDotkOffer(h,listingIO,record.offer);published=true;}catch{/* Exact offer and signed bytes remain preserved; UI exposes Publish and recovery. */}}
  await h.guard();
  await h.write('dotk.pending.'+c.address,JSON.stringify({...record,stage:'pending',published}));
  let confirmed=published&&action==='list';try{confirmed=await accepted(h,signed.transactionId)||confirmed;}catch{/* An unavailable read never erases a saved signature or masks publication recovery. */}await h.guard();
  return {action,kind:'dotk',venue:'dotk',transactionId:signed.transactionId,status:confirmed?'confirmed':'pending',published,offer:record.offer,review:built.review};
 }
 if(method==='p2sh'){
  const c=h.context;if(c.network!=='mainnet'||c.wallet.kind!=='mnemonic')throw Error('P2SH requires a seed-based HD wallet. An imported private key cannot generate this account. Create or restore an HD wallet using a recovery phrase (seed), then open P2SH again. Your existing private-key wallet remains unchanged.');
  const binding=c.wallet.id+':'+c.epoch;let state=validateP2shState(await h.call('hiddenKasState'));
  const context={walletId:c.wallet.id,binding,guard:h.guard,load:()=>structuredClone(state),progress:(stage:string)=>h.publish('progress',stage),
   save:async(next:Row)=>{if(state.pending&&!next.pending)await h.call('confirmHiddenKas',{transactionId:state.pending.transactionId});await h.call('updateHiddenKasState',{state:JSON.stringify(next)});state=validateP2shState(await h.call('hiddenKasState'));},
   derive:(branch:number,start:number,count:number)=>h.call('deriveHiddenKas',{branch,start,count}),
   validate:(address:Row,rows:Row[])=>h.call('validateHiddenKasUtxos',{address:JSON.stringify(address),rows:JSON.stringify(rows)}),
   prepare:(request:Row)=>h.call('prepareHiddenKas',{request:JSON.stringify(request)}),
   sign:async(request:Row)=>{const result=await h.prepareSign('signHiddenKas',request,'Review payment',{recipientPolicy:{recipient:request.recipient}});state=validateP2shState(await h.call('hiddenKasState'));return result;},
   verify:async(value:Row)=>{await h.call('verifyHiddenKasRecovery',{saved:JSON.stringify(value)});},
   beforeBroadcast:async(value:Row)=>{await assertRecipientAllowed(h,value.request?.recipient);},
   // The explicit send action opens ONE hash-bound financial authorization.
   approve:async()=>true};
  const input={...a};
  if(input.command==='p2shActivity')input.command='p2shHistoryMore';
  if(input.command==='p2shPrepare'){
   input.recipient=await resolvePaymentRecipient(h,String(input.recipient??''));
   await assertRecipientAllowed(h,input.recipient);
  }
  const previous=p2shSnapshots.get(binding)??{};
  try{
   const result=await p2shCommand(context as any,input);await h.guard();
   if(input.command==='p2shState')return {...result,pending:state.pending};
   const keepPrevious=input.command==='p2shHistoryMore'||input.command==='p2shReceive';
   const value:Row={...(keepPrevious?previous:{}),...result,receiveAddress:result.receive?.address??result.address?.address??(keepPrevious?previous.receiveAddress:undefined),activity:result.transactions??(keepPrevious?previous.activity:[]),pending:state.pending};
   if(state.pending||result.confirmed===true||result.payment?.confirmed===true){value.balanceSompi=null;value.receiveAddress=undefined;value.activity=[];}
   if(p2shSnapshots.size>16)p2shSnapshots.clear();p2shSnapshots.set(binding,value);return value;
  }catch(error){p2shSnapshots.delete(binding);throw error;}
 }
 if(method.startsWith('rocket.')){
  const c=h.context;rocket.requireRocketNetwork(c.network);const action=method.split('.')[1],storageKey='rocket.swap.'+c.address,old=await h.read(storageKey);let state=old?JSON.parse(old):{};
  const context={address:c.address,network:c.network,binding:`${c.wallet.id}:${c.epoch}`,guard:h.guard,load:()=>structuredClone(state),save:async(v:Row)=>{await h.write(storageKey,JSON.stringify(v));state=v;},record:async(address:string,row:Row)=>{const key='activity.mainnet.'+address,text=await h.read(key);const rows=text?JSON.parse(text):[];await h.write(key,JSON.stringify([row,...rows].slice(0,1000)));}};
  if(action==='tokens')return rocket.rocketTokens(c.network);
  if(action==='saved')return state;
  if(action==='activity')return rocket.rocketActivity(c.address);
  if(action==='context'){
   const history=await rocket.rocketActivity(c.address).then(activity=>({activity,activityWarning:undefined}),()=>({activity:undefined,activityWarning:'KaspaRocket history is temporarily unavailable. Previously loaded entries and saved swaps are retained. Refresh to retry.'}));
   const common={saved:[state.pending&&{...state.pending,state:'pending'},state.partial&&{...state.partial,state:'partial'},state.obsolete&&{...state.obsolete,state:'obsolete'}].filter(Boolean),...history};
   if(!a.tokenId)return common;
   const [poolId,holding,balance]=await Promise.all([rocket.rocketPool(a.tokenId),rocket.rocketHolding(c.address,a.tokenId),api.walletBalance(c.address,c.network)]);return {...common,poolId,holdingRaw:rocket.rocketHoldingRaw(holding).toString(),balanceSompi:String(balance.balanceSompi)};
  }
  if(action==='status')return rocketRecovery.exclusiveRocket(context,async()=>{
   if(state.partial)return {...state.partial,state:'partial',confirmed:false};
   if(!state.pending)return {state:'none'};
   const all=await Promise.all(state.pending.transactionIds.map((id:string)=>rocketRecovery.rocketAccepted(id)));
   if(all.every(Boolean))return {...await rocketRecovery.resumeRocketSwap(context,false,{submit:async()=>{throw Error('Status changed. Explicitly resume the saved swap; nothing was resubmitted.');}}),confirmed:true};
   if(await rocketRecovery.retireRocketSwap(context))return {...state.obsolete,state:'obsolete'};
   return {...state.pending,state:'pending',confirmed:false};
  });
  if(action==='resume')return rocketRecovery.exclusiveRocket(context,async()=>{
   if(state.partial){
    const p=state.partial,signed:Row[]=p.signed??[],transactionIds:string[]=p.transactionIds??[];
    if(!Array.isArray(p.requests)||!p.requests.length||p.requests.length>8||!Array.isArray(p.reviews)||p.requests.length!==p.reviews.length||!Array.isArray(p.plan?.transactions)||p.requests.length!==p.plan.transactions.length||signed.length!==transactionIds.length||signed.length>p.requests.length||p.requests.some((r:Row)=>r.sender!==c.address))throw Error('Invalid partial Rocket recovery plan. Existing data is preserved.');
    await rocketRecovery.verifyRocketInputs(p.requests,p.reviews);
    for(let i=signed.length;i<p.requests.length;i++){
     const review=await h.call('preparePskt',{request:JSON.stringify(p.requests[i])});if(review.reviewHash!==p.reviews[i].reviewHash)throw Error('The saved Rocket review changed. Nothing new was signed.');
     const result=await h.prepareSign('signPskt',p.requests[i],'Resume KaspaRocket signature '+(i+1)+'/'+p.requests.length);
     signed.push(rocket.mergeRocketTransaction(p.plan.transactions[i].tx,result.signedTxJson,result.transactionId));transactionIds.push(result.transactionId);await context.save({...state,partial:{...p,signed,transactionIds}});
    }
    const next={...state};delete next.partial;next.pending={address:c.address,network:c.network,token:p.token,side:p.side,poolId:p.poolId,signed,transactionIds,next:0,receipts:[],summary:p.plan.summary,reviews:p.reviews,plan:p.plan,timestamp:Date.now()};await context.save(next);
   }
   return rocketRecovery.resumeRocketSwap(context);
  });
  if(action==='quote'||action==='prepare'){
   await rocketRecovery.requireFreshRocketSwap(context);if(state.partial)throw Error('Resume the saved partially signed swap before preparing another.');
   const token=(await rocket.rocketTokens(c.network)).find(t=>t.tokenId===a.tokenId);if(!token)throw Error('Verified Rocket token is unavailable.');
   if(!['buy','sell'].includes(a.side))throw Error('Invalid swap direction.');
   const raw=rocket.rawRocketAmount(String(a.amount),a.side==='buy'?8:3),[poolId,holding,balance]=await Promise.all([rocket.rocketPool(a.tokenId),rocket.rocketHolding(c.address,a.tokenId),api.walletBalance(c.address,c.network)]);
   rocket.validateRocketFunds(a.side,raw,holding,balance.balanceSompi,undefined,token.ticker);
   const quote=await rocket.rocketQuote(a.tokenId,poolId,a.side,raw);rocket.validateRocketFunds(a.side,raw,holding,balance.balanceSompi,quote,token.ticker);
   if(action==='quote')return {quote,token,poolId};
   if(quote.uneconomic)throw Error('This trade is uneconomic after fees.');
   const plan=await rocket.rocketPlan(c.address,a.tokenId,poolId,a.side,raw),transactions=plan.transactions;
   if(!Array.isArray(transactions)||transactions.length<1||transactions.length>8)throw Error('Invalid Rocket transaction plan.');
   const requests=transactions.map((planned:Row)=>rocket.rocketSigningRequest(c.address,token,poolId,a.side,plan.summary,planned)),reviews=[];
   for(const request of requests)reviews.push(await h.call('preparePskt',{request:JSON.stringify(request)}));
   await rocketRecovery.verifyRocketInputs(requests,reviews);await h.guard();const id=crypto.randomUUID();rocketPlans.set(id,{token,side:a.side,poolId,plan,requests,reviews,context:context.binding,at:Date.now()});return {id,token,side:a.side,poolId,summary:plan.summary,reviews};
  }
  if(action==='submit')return rocketRecovery.exclusiveRocket(context,async()=>{
   await rocketRecovery.requireFreshRocketSwap(context);const plan=rocketPlans.get(a.id);if(!plan||plan.context!==context.binding||Date.now()-plan.at>300000)throw Error('Rocket review expired.');rocketPlans.delete(a.id);
   await rocketRecovery.verifyRocketInputs(plan.requests,plan.reviews);
   const signed:Row[]=[],transactionIds:string[]=[];await context.save({...state,partial:{...plan,signed,transactionIds}});
   for(let i=0;i<plan.requests.length;i++){const result=await h.prepareSign('signPskt',plan.requests[i],'Review KaspaRocket swap '+(i+1)+'/'+plan.requests.length);signed.push(rocket.mergeRocketTransaction(plan.plan.transactions[i].tx,result.signedTxJson,result.transactionId));transactionIds.push(result.transactionId);await context.save({...state,partial:{...plan,signed,transactionIds}});}
   const next={...state};delete next.partial;next.pending={address:c.address,network:c.network,token:plan.token,side:plan.side,poolId:plan.poolId,signed,transactionIds,next:0,receipts:[],summary:plan.plan.summary,reviews:plan.reviews,plan:plan.plan,timestamp:Date.now()};await context.save(next);return rocketRecovery.resumeRocketSwap(context,false);
  });
 }
 if(method==='transfer.prepare')return a.kind==='kcc20'&&h.preparation?h.preparation((signal,progress)=>prepareTransfer({...h,signal,publish:(event,value)=>{if(event==='progress')progress(String(value));else h.publish(event,value);}},a)):prepareTransfer(h,a);
 if(method==='transfer.submit'){
  return submitTransfer(h,String(a.id));
 }
 if(method==='transfer.saved'){
  const record=await saved(h);
  if(record?.type==='evm'&&!record.completed){try{return (await reconcileEvm(h,record)).record;}catch{await h.guard();return record;}}
  return record;
 }
 if(method==='transfer.resume'||method==='transfer.check'){
  const record=await saved(h);if(!record)throw Error('No saved payment.');
  if(record.type==='evm'){
   let status=await reconcileEvm(h,record);if(status.result.status!=='pending'||method==='transfer.check')return status.result;
   await h.guard();const hash=record.signed.transactionHash,result=await evm.evmRpc(h.context.network,'eth_sendRawTransaction',[record.signed.rawTransaction]);
   if(String(result).toLowerCase()!==hash.toLowerCase())throw Error('L2 node returned a different transaction hash.');
   try{status=await reconcileEvm(h,record,12);}catch{await h.guard();}
   return status.result;
  }
  if(record.type==='inscription'&&method==='transfer.resume')return resumeInscription(h,record);
  if(record.type==='kcc20-plan'&&method==='transfer.resume')return resumePlan(h,record);
  if(record.type==='kcc20-plan'){
   const status=await paymentStatus(record,id=>accepted(h,id));
   // Read-only status checks also restore activity for accepted steps; they
   // never submit even the exact approved bytes.
   if(status.result.status==='confirmed')return runSavedKcc20({...record,next:0},h,{save:r=>save(h,r),accepted:async()=>true,broadcast:async()=>{throw Error('Status checks cannot broadcast.');}});
   await save(h,status.record);return status.result;
  }
  const status=await paymentStatus(record,id=>accepted(h,id));await save(h,status.record);
  if(method==='transfer.resume'&&status.result.status!=='confirmed'){await assertRecipientAllowed(h,record.operation?.recipient,record.operation?.compound===true);await broadcast(h,record.reveal??record.signed,record.type==='kcc20'||record.type==='kron');}return status.result;
 }
 if(method==='evm.prepare'){
  const c=h.context,config=evm.evmConfig(c.network),address=(await h.call('deriveEvmAddress')).address;
  await assertNoPendingProvider(h,address);
  const previous=await saved(h);if(previous&&!previous.completed){const status=previous.type==='evm'?await reconcileEvm(h,previous):null;if(status?.result.status!=='confirmed'&&status?.result.status!=='reverted')throw Error('A saved payment is still pending. Its status is checked automatically; do not create another payment.');}
  if(!/^0x[0-9a-fA-F]{40}$/.test(a.recipient))throw Error('Enter a valid Layer 2 address.');
  const actualChain=evmUint256(await evm.evmRpc(c.network,'eth_chainId'));if(actualChain!==BigInt(config.chainId))throw Error('L2 RPC chain differs from the selected network.');
  let decimals=18;
  if(a.token){
   const type=a.token.type;if(type!=null&&String(type).toUpperCase()!=='ERC-20')throw Error('Only fungible ERC20 transfers are supported in this Layer 2 flow.');
   const verified=await evmTokenDecimals(c.network,String(a.token.contract));await h.guard();
   if(tokenDecimals(a.token.decimals)!==verified)throw Error('Token units changed or are unavailable. Refresh balances before reviewing a transfer.');
   decimals=verified;
  }
  let amount=parseAmount(String(a.amount),decimals),value=a.token?0n:amount;
  const to=a.token?String(a.token.contract):a.recipient,data=a.token?evm.erc20Data(a.recipient,amount):'';
  let fields:{nonce:bigint;gasPrice:bigint;gas:bigint},balance:bigint;
  if(a.sendAll&&!a.token){
   const [nonce,price,funds]=await Promise.all([evm.evmRpc(c.network,'eth_getTransactionCount',[address,'pending']),evm.evmRpc(c.network,'eth_gasPrice',[]),evm.evmRpc(c.network,'eth_getBalance',[address,'latest'])]);
   balance=evmUint256(funds);const gasPrice=evmUint256(price);
   const maximum=await maxEvmTransfer(balance,gasPrice,async(candidate,priced)=>{
    await h.guard();const result=await evm.evmRpc(c.network,'eth_estimateGas',[{from:address,to,value:'0x'+candidate.toString(16),gasPrice:priced?'0x'+gasPrice.toString(16):'0x0'}]);await h.guard();return evmUint256(result);
   });
   fields={nonce:BigInt(nonce),gasPrice,gas:maximum.gas};amount=value=maximum.value;
  }else{
   fields=await evmTransactionFields(c.network,address,to,value,data);balance=evmUint256(await evm.evmRpc(c.network,'eth_getBalance',[address,'latest']));
  }
  if(amount<=0n||balance<value+fields.gas*fields.gasPrice)throw Error('Insufficient balance for amount and network fee.');
  const request={walletAddress:c.row.address,from:address,to,recipient:a.recipient,valueWei:value.toString(),nonce:safeNumber(fields.nonce),gasLimit:safeNumber(fields.gas),gasPriceWei:fields.gasPrice.toString(),chainId:config.chainId,data,tokenSymbol:a.token?.symbol??config.nativeSymbol,displayAmount:formatAmount(amount,decimals).replaceAll(',','')};
  const review=await h.call('prepareEvmTransaction',{request:JSON.stringify(request)}),id=crypto.randomUUID(),operation=evmTransferOperation(request,c.network,a.token);prepared.set(id,{request,review,operation,type:'evm',method:'signEvmTransaction',wallet:c.wallet.id,network:c.network,epoch:c.epoch,at:Date.now()});return {id,review,operation,type:'evm'};
 }
 if(method==='evm.submit'){
  const p=prepared.get(a.id);if(!p||p.wallet!==h.context.wallet.id||p.network!==h.context.network||p.epoch!==h.context.epoch)throw Error('L2 review expired.');prepared.delete(a.id);
  const signed=await h.prepareSign('signEvmTransaction',p.request,'Review Layer 2 transfer'),record={type:'evm',signed,operation:p.operation,stage:'signed'};await save(h,record);
  const hash=await evm.evmRpc(h.context.network,'eth_sendRawTransaction',[signed.rawTransaction]);if(hash?.toLowerCase()!==signed.transactionHash.toLowerCase())throw Error('L2 RPC returned a different transaction hash. Saved bytes remain preserved.');
  await h.guard();await save(h,{...record,stage:'submitted'});
  try{return (await reconcileEvm(h,{...record,stage:'submitted'},12)).result;}catch{await h.guard();return {transactionId:hash,status:'pending',operation:p.operation};}
 }
 if(method==='evm.provider.saved'||method==='evm.provider.recover'){
  const from=(await h.call('deriveEvmAddress')).address,rows=await providerEntries(h,from);
  if(method.endsWith('.recover')){const row=rows.find(r=>r.hash===a.hash);if(!row)throw Error('Saved dApp payment not found.');return recoverProvider(h,row,a.resend===true);}
  return Promise.all(rows.map(async row=>({hash:row.hash,request:row.request,status:await providerReceipt(h,row).catch(()=>null)??'pending'})));
 }
 if(method.startsWith('kasseal.')||method.startsWith('kron.')){
  if(h.context.network!=='mainnet')throw Error('This DEX is available on Mainnet.');
  const isSeal=method.startsWith('kasseal.'),action=method.split('.')[1],storageKey=`${isSeal?'kasseal':'kron'}.${h.context.address}`,raw=await h.read(storageKey),state:Row=raw?JSON.parse(raw):{},context=swapContext(h,state,v=>h.write(storageKey,JSON.stringify(v)));
  if(isSeal){
   if(action==='tokens')return seal.kassealTokens(String(a.search??''),String(a.cursor??''));
   if(action==='holdings')return seal.kassealHoldings(h.context.address);
   if(action==='context'){const [assets,balanceSompi]=await Promise.all([seal.kassealHoldings(h.context.address),context.balance().catch(()=>null)]);return {assets,balanceSompi,saved:[state.pending&&{...state.pending,state:'pending'},...(state.history??[]).map((r:Row)=>({...r,confirmed:true})),...(state.preparations??[]).map((r:Row)=>({...r,confirmed:true})),state.obsolete&&{...state.obsolete,state:'obsolete'}].filter(Boolean)};}
   if(action==='quote')return seal.kassealQuote(context as any,String(a.tokenId),a.side,String(a.amount));
   if(action==='prepare')return seal.prepareKasseal(context as any,a.id);
   if(action==='submit')return {...await seal.submitKasseal(context as any,a.id),confirmed:true};
   if(action==='resume')return {...await seal.resumeKasseal(context as any),confirmed:true};
   if(action==='status'){
    if(!state.pending)return {state:'none'};
    if(await accepted(h,state.pending.transactionId))return {...await seal.resumeKasseal(context as any),confirmed:true};
    if(await seal.retireKasseal(context as any))return {...context.load().obsolete,state:'obsolete'};
    return {...state.pending,state:'pending',confirmed:false};
   }
  }else{
   if(action==='tokens')return kron.kronTokens();
   if(action==='context'){const pending=await kron.pendingKronSwap(h.context.address),raw=await h.read('activity.mainnet.'+h.context.address),history=raw?JSON.parse(raw):[];return {...(a.tokenId?await kron.kronTokenContext(h.context.address,a.tokenId,()=>context.balance()):{}),saved:[pending&&{...pending,state:'pending',confirmed:false}].filter(Boolean),activity:history.filter((r:Row)=>r.type==='kron-swap')};}
   if(action==='quote')return kron.getKronQuote(h.context.address,a.tokenId,a.side,String(a.amount),()=>context.balance());
   if(action==='prepare')return kron.prepareKronSwap(context as any,a.id);
   // These helpers return only after own-node acceptance, never merely POST.
   if(action==='submit')return {...await kron.submitKronSwap(context as any,a.id),network:h.context.network,state:'confirmed',confirmed:true};
   if(action==='resume')return {...await kron.resumeKronSwap(context as any),network:h.context.network,state:'confirmed',confirmed:true};
   if(action==='status'){
    if(a.id!==undefined&&!/^[a-f0-9]{64}$/.test(String(a.id)))throw Error('Invalid KRON swap identity.');
    const pending=await kron.pendingKronSwap(h.context.address);
    if(a.id&&pending?.transactionId!==a.id){
     const raw=await h.read('activity.mainnet.'+h.context.address),history:Row[]=raw?JSON.parse(raw):[],entry=history.find(row=>row.type==='kron-swap'&&row.transactionId===a.id),receipt=entry?.rawJson;
     if(!receipt||receipt.address!==h.context.address||receipt.transactionId!==a.id)throw Error('Saved KRON swap is unavailable. No transaction was created.');
     const confirmed=await accepted(h,a.id);await h.guard();return {...receipt,network:h.context.network,state:confirmed?'confirmed':'unknown',confirmed};
    }
    const value=await kron.checkKronSaved(context as any);
    return {...value.receipt,...value,network:h.context.network,confirmed:value.state==='confirmed'};
   }
  }
 }
 if(method==='market.nft.operation')return nft.nftOperation({address:h.context.address,guard:h.guard,approve:async(title,details,raw)=>{await h.requestApproval('confirm',title,{details,raw},'');return true;},sign:(kind,request)=>h.prepareSign('sign'+kind,request,'Review NFT market transaction')},a);
 throw Error('Unregistered application operation: '+method);
}
