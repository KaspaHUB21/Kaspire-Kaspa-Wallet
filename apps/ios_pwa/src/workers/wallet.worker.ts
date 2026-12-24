import {WalletRuntime} from '../../generated/vendor/apps/pwa_runtime/src/runtime';
import {BrowserVaultStore} from '../../generated/vendor/apps/pwa_runtime/src/store';
import {core} from '../../generated/vendor/apps/pwa_runtime/src/core';
import {configurePlatform,clearPlatformSession} from '../storage/platform';
import {validateRpc,rpcErrorMessage,type Approval,type Network} from '../security/protocol';
import * as api from '../../generated/vendor/apps/browser_extension/src/background/api';
import {activitySource} from '../../generated/vendor/apps/browser_extension/src/background/activity';
import {runDexEngine} from '../../generated/vendor/apps/browser_extension/src/background/dexEngine';
import * as evm from '../../generated/vendor/apps/browser_extension/src/background/evm';
import * as nft from '../../generated/vendor/apps/browser_extension/src/background/nftMarket';
import * as dotk from '../../generated/vendor/apps/browser_extension/src/background/dotkMarket';
import {configureDotkDeriver,resolveDotkName} from '../../generated/vendor/apps/browser_extension/src/background/dotk';
import {clearVaults,vaultCommand} from '../services/vaults';
import {parseAmount} from '../domain/amount';
import {guardDotkFreeze} from '../domain/dotk-freeze';
import {loadTokenMarket} from '../services/token-market';
import {executeOperation,type PrepareSignOptions} from '../services/operations';
import {kaspacom} from '../services/kaspacom';
import {kcc20PlanReview,waitForPreparation} from '../services/kcc20-payment';
import {providerRequest} from '../services/provider';
import {assertRecipientAllowed,decodeRecipientPolicy,recipientPolicyKey} from '../security/recipient-policy';
import {configureNodeEndpoint,nodeRequest} from '../network/node-client';
import {decodeNodeConfig,nodeConfigKey,validateNodeEndpoint} from '../network/node-config';
import {nftHistoryCursor,nftHistoryPage} from '../domain/nft-history';
import * as evmRead from '../services/evm-read';
import {hdWalletCommand} from '../services/hd-wallets';
import {kaspaAccountScope} from '../domain/hd-account';
import {resolveRecipient} from '../services/recipient';
import {nexusDisconnect} from '../../generated/vendor/apps/browser_extension/src/background/nexus';
import {nativeSwapJournal} from '../services/native-swap-journal';
import {sessionTransactionOperations} from '../../generated/vendor/apps/pwa_runtime/src/sessionTransactions';

declare const KASPIRE_WASM_SHA256:string;
const runtime=new WalletRuntime(new BrowserVaultStore(),core);
let mutations=Promise.resolve(),network:Network='mainnet',generation=0,selectedAddress:string|undefined;
let initialized=false;
type ApprovalAnswer={password:string}|{biometric:Record<string,any>}|{session:true};
const approvals=new Map<string,{epoch:number;resolve:(v:ApprovalAnswer)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
const publish=(event:string,value:unknown)=>postMessage({event,value});
const preparations=new Map<string,AbortController>();
function cancelPreparations(){for(const [id,controller]of preparations){controller.abort();publish('preparation-closed',{id});}preparations.clear();}
async function preparation(work:(signal:AbortSignal,progress:(stage:string)=>void)=>Promise<any>){
 if(preparations.size)throw Error('Another KCC20 payment is being prepared. Finish or cancel it first.');
 const id=crypto.randomUUID(),controller=new AbortController();preparations.set(id,controller);
 const progress=(stage:string)=>{if(!controller.signal.aborted)publish('preparation',{id,title:'Preparing native KCC20 payment',stage});};
 progress('Resolving the requested token and spendable cells…');
 try{return await waitForPreparation(work(controller.signal,progress),controller.signal);}
 finally{preparations.delete(id);controller.abort();publish('preparation-closed',{id});}
}
const serial=<T>(work:()=>Promise<T>)=>{const task=mutations.then(work,work);mutations=task.then(()=>undefined,()=>undefined);return task;};
const call=(method:string,args:Record<string,any>={})=>serial(()=>runtime.call(method,args));
configurePlatform({read:key=>key==='platform.covenantVaultsV1'?call('loadCovenantVaults').then(JSON.stringify):call('store.read',{key}),write:async(key,value)=>{if(key==='platform.covenantVaultsV1'){if(value===null)throw Error('Vault recovery cannot be removed.');await call('saveCovenantVaults',{catalog:value});}else await call(value===null?'store.delete':'store.write',{key,value});},publish:message=>publish('progress',message)});
configureDotkDeriver(async request=>JSON.parse((await core()).deriveDotkDeed(JSON.stringify(request))));

function invalidate(){generation++;clearVaults();cancelPreparations();configureNodeEndpoint(null);clearPlatformSession();nexusDisconnect();runtime.lock();for(const item of approvals.values()){clearTimeout(item.timer);item.reject(Error('Wallet locked. Review again after unlocking.'));}approvals.clear();publish('locked',null);}
function changeContext(){generation++;clearVaults();cancelPreparations();clearPlatformSession();nexusDisconnect();for(const item of approvals.values()){clearTimeout(item.timer);item.reject(Error('Wallet or network changed. Review again.'));}approvals.clear();publish('approval-reset',null);}
async function context(){
 const status=await runtime.call('status');if(status.locked)throw Error('Unlock Kaspire first.');
 const wallets=await runtime.call('listWallets'),wallet=wallets.find((w:any)=>w.active);if(!wallet)throw Error('Create or import a wallet first.');
 const row=wallet.addresses.find((a:any)=>a.address===selectedAddress)??wallet.addresses[0];
 const address=(await core()).addressWithPrefix(row.address,network==='testnet-10');
 return {wallet,row,address,network,epoch:generation};
}
async function guard(old:Awaited<ReturnType<typeof context>>){const current=await context();if(old.epoch!==generation||old.wallet.id!==current.wallet.id||old.address!==current.address||old.network!==network)throw Error('Wallet, account or network changed. Review again.');}
async function requestApproval(operation:string,title:string,review:any,hash:string){
 const id=crypto.randomUUID(),epoch=generation;
  const answer=await new Promise<ApprovalAnswer>((resolve,reject)=>{const timer=setTimeout(()=>{approvals.delete(id);reject(Error('Approval expired. No transaction was signed.'));},300000);approvals.set(id,{epoch,resolve,reject,timer});publish('approval',{id,operation,title,review,hash,...(sessionTransactionOperations.has(operation)?{authentication:'session' as const}:{})} satisfies Approval);});
 try{
  if(epoch!==generation)throw Error('Wallet context changed before authorization.');
  if(operation==='confirm')return true;
  if('session' in answer){try{return await call('authorizeSessionTransaction',{operation,binding:hash});}catch(error){if((await call('status')).locked)invalidate();throw error;}}
  if('biometric' in answer)return await call('authorizeOperationBiometric',{...answer.biometric,operation,binding:hash});
  return await call('authorizeOperation',{operation,binding:hash,password:answer.password});
 }finally{if('biometric' in answer&&Array.isArray(answer.biometric.prfKey))answer.biometric.prfKey.fill(0);}
}
async function prepareSign(method:string,request:any,title:string,options?:PrepareSignOptions,expected?:Awaited<ReturnType<typeof context>>,vault?:{take:()=>unknown;beforeSign:()=>Promise<void>}){
 const prepare=options?.prepare??method.replace(/^sign/,'prepare'),raw=JSON.stringify(request),c=expected??await context();
 const nativeReview=await serial(async()=>{await guard(c);return runtime.call(prepare,{request:raw,...(options?.operation?{operation:JSON.stringify(options.operation)}:{})});});await guard(c);
 const review=method==='signKcc20Plan'?kcc20PlanReview(request,nativeReview):
   method.startsWith('signWyrm')?{...nativeReview,kaspireWyrmReview:true,action:request.action,
    recipient:request.recipient,name:request.name,specialFeedKind:request.specialFeedKind,
    specialization:request.specialization}:nativeReview;
 // Reuse only the runtime's exact KaspaCom listing scope. That implementation
 // checks asset, amount, price, predecessor, wallet, epoch and the 3-minute
 // deadline; purchases, cancellation and other marketplace profiles never qualify.
 let token=options?.continueListing?await call('continueKaspacomListing',{operation:method,binding:review.reviewHash}):null;
 if(token)await requestApproval('confirm',title,review,'');
 else token=await requestApproval(method,title,review,review.reviewHash);
 await guard(c);
 if(options?.beforeSign)await options.beforeSign();
 if(vault){await vault.beforeSign();return serial(async()=>{await guard(c);return runtime.call(method,{request:raw,reviewHash:review.reviewHash,authorizationToken:token,stageVault:true,takeOpeningGrant:vault.take});});}
 if(options?.recipientPolicy){const policy=options.recipientPolicy;return serial(async()=>{await assertRecipientAllowed({read:key=>runtime.call('store.read',{key}),core,guard:()=>guard(c),context:c},policy.recipient,policy.selfCompound===true);return runtime.call(method,{request:raw,reviewHash:review.reviewHash,authorizationToken:token});});}
 return serial(async()=>{await guard(c);return runtime.call(method,{request:raw,reviewHash:review.reviewHash,authorizationToken:token});});
}
async function readRecord(key:string){return call('store.read',{key});}
async function writeRecord(key:string,value:string|null){await call(value===null?'store.delete':'store.write',{key,value});}
async function dispatch(method:string,args:Record<string,any>){
 guardDotkFreeze(method,args.operation);
 if(method==='initialize'){
  if(initialized)throw Error('Wallet already initialized.');
  if(!navigator.locks)throw Error('This Safari version cannot safely coordinate wallet windows. Update iOS.');
  await new Promise<void>((resolve,reject)=>{void navigator.locks.request('kaspire-react-v1-writer',{ifAvailable:true},async lock=>{if(!lock){reject(Error('Kaspire iOS is open in another window. Close it first.'));return;}initialized=true;resolve();await new Promise(()=>{});}).catch(reject);});
  return {boundary:1,wasm:KASPIRE_WASM_SHA256};
 }
 if(!initialized)throw Error('Initialize the wallet first.');
 if(method==='session.configure'||method==='session.touch'){
  const wasLocked=(await call('status')).locked;
  const value=await call(method==='session.configure'?'configureSessionLock':'touchUnlockedSession',args);
  if(!wasLocked&&(await call('status')).locked)invalidate();
  return value;
 }
 if(method==='operation.cancel'){const controller=preparations.get(String(args.id));if(controller)controller.abort();return !!controller;}
 if(method==='approval.answer'||method==='approval.answerBiometric'){
  const item=approvals.get(args.id);if(!item||item.epoch!==generation)throw Error('Approval is no longer valid.');approvals.delete(args.id);clearTimeout(item.timer);
  if(method==='approval.answerBiometric')item.resolve({biometric:{credentialId:args.credentialId,prfKey:args.prfKey,prfSalt:args.prfSalt,origin:args.origin,generation:args.generation}});
  else if(args.approved===true&&args.session===true&&args.password===undefined)item.resolve({session:true});
  else if(args.approved===true&&typeof args.password==='string'&&args.session!==true)item.resolve({password:args.password});else item.reject(Error('Request rejected.'));
  return true;
 }
 if(method==='wallet.lock'){invalidate();return null;}
 if(method==='wallet.mnemonicWordStatus'){if(typeof args.phrase!=='string'||args.phrase.length>512)throw Error('Invalid recovery words.');return JSON.parse((await core()).mnemonicWordStatus(args.phrase));}
 if(method.startsWith('wallet.')){
  const name=method.slice(7);
  if(name==='createWatch')args={...args,address:await api.resolveWalletInput(String(args.address??''),'mainnet')};
  if(['selectWallet','deleteWallet','contextChanged'].includes(name)){changeContext();selectedAddress=undefined;}
  if(name==='resumeSavedPayment'){
   const c=await context(),entries=await call('savedSignedOperations'),entry=entries[String(args.transactionId)];
   if(entry?.operation==='signTransaction'&&!entry.confirmed){let request:any;try{request=JSON.parse(entry.request);}catch{throw Error('Saved payment request is unreadable. Nothing was removed.');}await assertRecipientAllowed({read:readRecord,core,guard:()=>guard(c),context:c},request.recipient);}
  }
  try{const result=await call(name,args);if(['unlock','unlockBiometric','finishCreate','importWallet','importPrivateKey','createWatch','restoreEncryptedBackup','selectWallet','deleteWallet'].includes(name)){const status=await call('status');if(!status.locked)configureNodeEndpoint(decodeNodeConfig(await readRecord(nodeConfigKey)));}if(['selectWallet','deleteWallet'].includes(name))publish('context',null);return result;}
  finally{if(['unlockBiometric','enableBiometric','authorizeOperationBiometric'].includes(name)&&Array.isArray(args.prfKey))args.prfKey.fill(0);}
 }
 if(method==='context')return context();
 if(method==='context.set'){
  if(!['mainnet','testnet-10','kasplex','igra'].includes(args.network))throw Error('Unknown network.');
  const c=await context();if(args.address&&!c.wallet.addresses.some((a:any)=>a.address===args.address))throw Error('Unknown wallet address.');
  changeContext();network=args.network;selectedAddress=args.address;await call('contextChanged');publish('context',null);return context();
 }
 const c=await context();
 const wasm=await core();
 // Capture the request's ORIGINAL context, not whichever wallet/network is
 // selected when a slow provider/DEX response eventually becomes signable.
 const scopedCall=(name:string,values:Record<string,any>={})=>serial(async()=>{await guard(c);const result=await runtime.call(name,values);await guard(c);return result;});
 const scopedSign=(name:string,request:any,title:string,options?:PrepareSignOptions)=>prepareSign(name,request,title,options,c);
 const scopedRead=(key:string)=>serial(async()=>{await guard(c);return runtime.call('store.read',{key});});
 const scopedWrite=(key:string,value:string|null)=>serial(async()=>{await guard(c);return runtime.call(value===null?'store.delete':'store.write',{key,value});});
 if(method==='market.vault')return vaultCommand({
  address:c.address,addresses:c.wallet.addresses.map((row:any)=>row.address),binding:`${c.wallet.id}:${c.epoch}`,network:c.network,wasm,
  guard:()=>guard(c),call:scopedCall,
  changed:items=>publish('vaults.changed',{walletId:c.wallet.id,address:c.address,epoch:c.epoch,items}),
  sign:(request,title,take,beforeSign)=>prepareSign('signCovenantVault',request,title,undefined,c,{take,beforeSign}),
 },args);
 if(method==='wc.store')return serial(async()=>{
  await guard(c);
  const expected=args.context;
  if(!expected||expected.walletId!==c.wallet.id||expected.epoch!==c.epoch||expected.address!==c.address||expected.network!==c.network)throw Error('WalletConnect wallet context changed. Unlock and reconnect.');
  const key=String(args.key??'');
  if(key!=='walletconnect.sdk.react.v1'&&!/^wc\.response\.[a-f0-9]{64}\.\d{1,20}$/.test(key))throw Error('Invalid WalletConnect record.');
  if(args.operation==='read')return runtime.call('store.read',{key});
  if(args.operation!=='write'||typeof args.value!=='string'||args.value.length>1000000)throw Error('Invalid WalletConnect storage operation.');
  return runtime.call('store.write',{key,value:args.value});
 });
 if(method.startsWith('hd.')){
  const value=await serial(()=>hdWalletCommand({context:c,call:(name,args)=>runtime.call(name,args??{}),guard:()=>guard(c)},method,args));
  if('fallbackAddress' in value&&value.fallbackAddress){await guard(c);changeContext();selectedAddress=value.fallbackAddress;await call('contextChanged');publish('context',null);}
  return value;
 }
 if(method==='node.get')return {endpoint:decodeNodeConfig(await readRecord(nodeConfigKey))};
 if(method==='node.set'){
  const endpoint=validateNodeEndpoint(args.endpoint);await writeRecord(nodeConfigKey,JSON.stringify({version:1,endpoint}));changeContext();configureNodeEndpoint(endpoint);await call('contextChanged');publish('context',null);return {endpoint};
 }
 if(method==='node.test'){
  const endpoint=validateNodeEndpoint(args.endpoint);if(!endpoint)throw Error('Enter an HTTPS REST endpoint first.');
  const url=new URL('/node-rpc/'+encodeURIComponent(endpoint)+'/info/blockdag',location.origin),response=await nodeRequest(url.href,{credentials:'omit',cache:'no-store'});
  const value=await response.json();if(!response.ok)throw Error('Custom node request failed ('+response.status+'): '+String(value?.error??'Endpoint unavailable.').slice(0,160));if(!value||typeof value!=='object'||Array.isArray(value)||!Number.isSafeInteger(value.virtualDaaScore??value.virtual_daa_score)||Number(value.virtualDaaScore??value.virtual_daa_score)<0)throw Error('The endpoint did not return a valid Kaspa block-DAG response.');await guard(c);return {ok:true};
 }
 if(method==='policy.recipients.get')return decodeRecipientPolicy(await readRecord(recipientPolicyKey));
 if(method==='policy.recipients.set'){if(typeof args.enabled!=='boolean')throw Error('Invalid recipient policy.');await writeRecord(recipientPolicyKey,JSON.stringify({version:1,enabled:args.enabled}));return {version:1,enabled:args.enabled};}
 if(method==='api.addressForNetwork')return wasm.addressWithPrefix(String(args.address),network==='testnet-10');
 if(method==='api.dotkDetail'){if(network!=='mainnet')throw Error('dot.k names require Kaspa Mainnet.');return resolveDotkName(String(args.name));}
 const scope=kaspaAccountScope(c.wallet.kind,c.row,c.wallet.addresses);
 const accountAddresses=scope.addresses.map(r=>wasm.addressWithPrefix(r.address,network==='testnet-10'));
 if(method==='api.balance')return api.walletBalanceForAddresses(accountAddresses,network);
 if(method==='api.snapshot')return api.walletCoreSnapshotForAddresses(accountAddresses,network);
 if(method==='api.category'){
  const category=String(args.category);
  if(category==='kforge'||category==='kasforge'){
   if(network!=='mainnet'&&network!=='testnet-10')return [];
   const context={address:c.address,network,guard:()=>guard(c),ensure:()=>guard(c),progress:(value:string)=>publish('progress',value),read:readRecord,write:writeRecord,
    onAssets:(items:any[])=>publish('covenant-assets',{key:c.wallet.id+':'+c.network+':'+c.address,source:category,items}),
    prepare:async()=>{throw Error('Read-only discovery cannot prepare signatures.');},sign:async()=>{throw Error('Read-only discovery cannot sign.');},broadcast:async()=>{throw Error('Read-only discovery cannot submit.');}};
   return runDexEngine(context,category,'assets');
  }
  if(category==='kcc20'){const unsubscribe=api.observeCovenantAssets(c.address,items=>publish('covenant-assets',{key:c.wallet.id+':'+c.network+':'+c.address,source:category,items}));try{return await api.walletAssetCategory(c.address,network,category,args.refresh===true);}finally{unsubscribe();}}
  return api.walletAssetCategory(c.address,network,category==='krc20'?'tokens':category==='kns'?'domains':category,args.refresh===true);
 }
 if(method==='api.price')return api.marketPrice(String(args.currency??'USD'));
 if(method==='api.resolve'){const target=args.contact===true&&['kasplex','igra'].includes(network)?'mainnet':network;const result=await resolveRecipient(String(args.value),target,{resolve:api.resolveWalletInput,validate:(address,testnet)=>wasm.addressWithPrefix(address,testnet)});await guard(c);return result;}
 if(method==='api.diagnostics')return api.networkDiagnostics(c.address,network);
 if(method==='api.nftCollection'){const result=await api.nftCollection(c.address,String(args.ticker),String(args.offset??''));await guard(c);return result;}
 if(method==='api.nftRarity'){const result=await api.nftRarity(String(args.ticker),String(args.tokenId));await guard(c);return result;}
 if(method==='api.nftCollections'){const rows=await api.walletAssetCategory(c.address,network,'krc721');await guard(c);return [...new Set(rows.map((row:any)=>String(row.ticker??row.symbol??'').toUpperCase()).filter((ticker:string)=>/^[A-Z0-9_-]{1,32}$/.test(ticker)))].sort();}
 if(method==='api.tokenMarket'){
  const result=await loadTokenMarket({id:String(args.tokenId??''),symbol:String(args.symbol??''),kind:args.category==='krc20'?'krc20':'kcc20',standard:String(args.standard??''),network},async()=>(await api.marketPrice('USD')).kasUsd);await guard(c);return result;
 }
 if(['evm.snapshot','evm.balance','evm.tokens'].includes(method)){const address=(await call('deriveEvmAddress')).address;const value=await (method==='evm.balance'?evmRead.evmBalance:method==='evm.tokens'?evmRead.evmTokens:evmRead.evmSnapshot)(network,address);await guard(c);return value;}
 if(method==='evm.history'){const address=(await call('deriveEvmAddress')).address,result=await evmRead.evmHistory(network,address);await guard(c);return {...result,items:result.items.map(row=>({...row,incoming:String(row.to).toLowerCase()===address.toLowerCase(),assetSymbol:row.symbol,assetKind:row.isToken?'L2 token':'L2 native',displayAmount:row.amount,isEvm:true,network}))};}
 if(method==='dex'){
  if(!['braid','kforge','kasforge','trestly'].includes(args.venue))throw Error('Unknown DEX.');
  if(network!=='mainnet'&&network!=='testnet-10')throw Error('Switch to a Kaspa network.');
  const native=args.venue==='trestly';
  if(native&&network!=='mainnet')throw Error('KAS / kUSDT native swaps require Kaspa Mainnet.');
  const journal=nativeSwapJournal({address:c.address,rootAddress:c.wallet.address,guard:()=>guard(c),read:scopedRead,write:scopedWrite,signed:()=>scopedCall('savedSignedOperations'),check:id=>scopedCall('checkSavedPayment',{transactionId:id})});
  return runDexEngine({address:c.address,network,guard:()=>guard(c),ensure:()=>guard(c),progress:value=>publish('progress',value),
   read:native?journal.read:scopedRead,write:native?journal.write:scopedWrite,
   trestly:{describe:request=>scopedCall('describeTrestly',{request:JSON.stringify(request)}),prepare:request=>scopedCall('prepareTrestly',{request:JSON.stringify(request)}),
    canSign:async()=>{await guard(c);return c.wallet.kind!=='watch-only';},
    sign:async(request,hash)=>{const review=await scopedCall('prepareTrestly',{request:JSON.stringify(request)});if(review.reviewHash!==hash)throw Error('Native swap review changed.');return scopedSign('signTrestly',request,'KAS / kUSDT · Review swap');},beforeSubmit:journal.beforeSubmit},
   prepare:request=>scopedCall('preparePskt',{request:JSON.stringify(request)}),
   sign:async(request,hash)=>{const review=await scopedCall('preparePskt',{request:JSON.stringify(request)});if(review.reviewHash!==hash)throw Error('DEX review changed.');return scopedSign('signPskt',request,args.venue+' · Review transaction');},
   broadcast:async(raw,id)=>{await guard(c);const signed=await call('savedSignedOperations');if(!Object.values(signed).some((row:any)=>row.result?.transactionId===id&&[row.result?.wrpcJson,row.result?.signedTxJson,row.result?.submitJson].includes(raw)))throw Error('Only durably saved exact DEX bytes may be broadcast.');return api.broadcastKcc20(raw,id);}
  },args.venue,String(args.action),args.args??{});
 }
 if(method==='market.nft.browse')return nft.nftBrowse(args);
 if(method==='market.nft.owned')return nft.nftOwned(c.address,String(args.cursor??''),String(args.collection??''));
 if(method==='market.nft.listings'){
  const cursor=nftHistoryCursor(args.cursor),[page,own]=await Promise.all([cursor.remote===null?{offers:[],nextOffset:null}:nft.nftBrowse({seller:c.address,offset:cursor.remote,sort:'recent',refresh:args.refresh===true}),nft.nftSaved(c.address)]);
  await guard(c);return nftHistoryPage(own,page,cursor);
 }
 if(method==='market.nft.pending'){const record=await readRecord('platform.nftMarketBroadcastV1:'+c.address),saved=(await nft.nftSaved(c.address)).filter((row:any)=>row.stage!=='complete');await guard(c);return {pending:record!==null,saved};}
 if(method==='market.dotk.browse')return dotk.marketOffers(String(args.q??''));
 if(method==='market.dotk.owned')return dotk.marketNames(c.address);
 if(method==='market.dotk.status'){const result=await dotk.marketStatus(dotk.marketOffer(args.offer));await guard(c);return result;}
 // A slow P2SH discovery may outlive a wallet switch. Recheck inside the
 // mutation queue, not only before entering it, before touching recovery data.
 const host={runtime,call:scopedCall,core,context:c,guard:()=>guard(c),prepareSign:scopedSign,
  requestApproval:async(operation:string,title:string,review:any,hash:string)=>{await guard(c);const answer=await requestApproval(operation,title,review,hash);await guard(c);return answer;},
  read:scopedRead,write:scopedWrite,publish,preparation};
 if(method==='api.history'){
  const source=String(args.source),limit=Math.min(1000,Number(args.limit??50));
  const remote=activitySource(c.address,c.network,accountAddresses,source,limit);
  if(c.network!=='mainnet'||!['Covenant history','NFT/name history'].includes(source))return remote;
  const local=(source==='Covenant history'?scopedRead('wyrm.activity.'+c.address).then(raw=>JSON.parse(raw??'[]')):
   kaspacom(host,'escrowActivity',{kind:'krc721'})).catch(()=>[]);
  const [unpacked,rows]=await Promise.all([remote.then(feed=>({feed}),error=>({error})),local]);
  await guard(c);
  if('error' in unpacked&&!rows.length)throw unpacked.error;
  const feed='feed' in unpacked&&unpacked.feed?unpacked.feed:{items:[],warnings:[source+' temporarily unavailable; local receipts are still shown.']};
  return {...feed,items:[...rows.filter((row:any)=>!feed.items.some(item=>item.transactionId===row.transactionId)),...feed.items].slice(0,limit)};
 }
 if(method==='provider.request'){
  const expected=args.sessionContext;
  if(expected&&(expected.walletId!==c.wallet.id||expected.epoch!==c.epoch||expected.address!==c.address||expected.network!==c.network))throw Error('WalletConnect wallet context changed. Reconnect before requesting approval.');
  return providerRequest(host,args);
 }
 return executeOperation(host,method,args);
}
self.onmessage=({data})=>{
 let message;try{message=validateRpc(data);}catch(e){postMessage({id:data?.id,error:rpcErrorMessage(e)});return;}
 void dispatch(message.method,message.args).then(result=>postMessage({id:message.id,result}),e=>postMessage({id:message.id,error:rpcErrorMessage(e)}));
};
