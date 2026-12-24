// Explicitly authorized by the user for the separate React PWA. No automatic
// signatures or payments: all value-moving requests require core review and
// fresh local user authorization. No live transaction is executed by this code's tests.
import {Core} from '@walletconnect/core';
import {WalletKit} from '@reown/walletkit';
import type {SessionTypes,SignClientTypes} from '@walletconnect/types';
import {wallet} from '../security/client';
import {createRelayRecovery} from './relay-recovery';
import {interactiveMethods,journalRequest} from './request-journal';
import {isWyrmOrigin,wyrmMethods} from '../domain/wyrm-policy';
export const kaspaMethods=['kaspa_getAccounts','kaspa_getNetwork','kaspa_getBalance','kaspa_getPublicKey','kaspa_switchNetwork','kaspa_signPersonal','kaspa_signAuth','kaspa_sendTransaction','kaspa_sendKrc20','kaspa_sendKrc721','kaspa_sendKcc20','kaspa_signPskt','kaspa_signVaultTransaction'];
export const evmMethods=['eth_accounts','eth_requestAccounts','eth_chainId','wallet_switchEthereumChain','eth_sendTransaction'];
const chains=['kaspa:mainnet','kaspa:testnet-10','eip155:202555','eip155:38833'];
const storageKey='walletconnect.sdk.react.v1';
type Binding={walletId:string;epoch:number;address:string;network:string};
async function binding():Promise<Binding>{const c=await wallet.call('context');return {walletId:c.wallet.id,epoch:c.epoch,address:c.address,network:c.network};}
const recordRead=(context:Binding,key:string)=>wallet.call<string|null>('wc.store',{context,key,operation:'read'});
const recordWrite=(context:Binding,key:string,value:string)=>wallet.call('wc.store',{context,key,value,operation:'write'});
export type DappProgress={id:string;title:string;message:string;complete?:boolean};
class EncryptedSdkStorage {
 private values=new Map<string,unknown>();private queue=Promise.resolve();private active=true;
 constructor(private context:Binding){}
 async init(){const text=await recordRead(this.context,storageKey);if(text){const entries=JSON.parse(text);if(!Array.isArray(entries)||entries.length>10000)throw Error('Invalid encrypted session store.');this.values=new Map(entries);}return this;}
 private check(){if(!this.active)throw Error('Unlock Kaspire to restore dApp sessions.');}
 async getKeys(){this.check();return [...this.values.keys()];}
 async getEntries<T=any>():Promise<[string,T][]>{this.check();return [...this.values.entries()] as [string,T][];}
 async getItem<T=any>(key:string):Promise<T|undefined>{this.check();return this.values.get(key) as T|undefined;}
 private async save(){const text=JSON.stringify([...this.values]);if(text.length>1000000)throw Error('Session storage is full. Disconnect unused sessions.');const task=this.queue.then(async()=>{this.check();await recordWrite(this.context,storageKey,text);});this.queue=task.catch(()=>{});await task;}
 async setItem<T=any>(key:string,value:T){this.check();this.values.set(key,value);await this.save();}
 async removeItem(key:string){this.check();this.values.delete(key);await this.save();}
 close(){this.active=false;this.values.clear();}
}
export function validatePairing(uri:string){
 if(uri.length>4096||!/^wc:[a-f0-9]{64}@2\?/.test(uri))throw Error('Use a WalletConnect v2 pairing URI.');
 const query=new URLSearchParams(uri.slice(uri.indexOf('?')+1));
 if(query.get('relay-protocol')!=='irn'||!/^[a-f0-9]{64}$/.test(query.get('symKey')??'')||query.has('relay-data'))throw Error('Unsupported WalletConnect pairing.');
 const expiry=query.get('expiryTimestamp');if(expiry&&(!/^\d+$/.test(expiry)||Number(expiry)*1000<Date.now()))throw Error('This pairing request expired. Create a new one in the dApp.');
 return uri.slice(3,67);
}
type Proposal={id:number;params:SignClientTypes.EventArguments['session_proposal']['params'];verifyContext?:unknown};
type Request=SignClientTypes.EventArguments['session_request'];
export class DappSessions extends EventTarget {
 private kit?:Awaited<ReturnType<typeof WalletKit.init>>;private starting?:Promise<void>;private store?:EncryptedSdkStorage;private epoch=0;
 private consumed=new Set<string>();private pending=new Map<string,Promise<void>>();private proposals=new Map<number,Proposal>();
 private approving=new Set<number>();private context?:Binding;private recover=createRelayRecovery();private progress?:DappProgress;
 private pairings=new Map<string,{resolve:()=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
 private message:(title:string,details:unknown)=>Promise<boolean>=async()=>{throw Error('Connection approval UI is not attached.');};
 configure(approve:typeof this.message){this.message=approve;}
 status(){return this.progress;}
 private show(progress:DappProgress){this.progress=progress;this.dispatchEvent(new CustomEvent('status',{detail:progress}));}
 dismiss(id:string){if(this.progress?.id===id){this.progress=undefined;this.dispatchEvent(new CustomEvent('status',{detail:undefined}));}}
 async start(){if(this.starting)return this.starting;const epoch=this.epoch;return this.starting=(async()=>{
  const context=await binding(),store=await new EncryptedSdkStorage(context).init();if(epoch!==this.epoch){store.close();throw Error('Wallet changed during session initialization.');}this.store=store;this.context=context;
  const projectId=import.meta.env.VITE_REOWN_PROJECT_ID??'3dae39e7c46fbc79ee7bc33018184dd1';if(!/^[a-f0-9]{32}$/.test(projectId))throw Error('The configured WalletConnect project identity is invalid.');
  const core=new Core({projectId,storage:store,customStoragePrefix:'kaspire-react-v1',logger:'silent',telemetryEnabled:false});
  const kit=await WalletKit.init({core,metadata:{name:'Kaspire',description:'Kaspire iOS wallet',url:'https://ios.kaspire.me/',icons:['https://ios.kaspire.me/assets/branding/kaspire_app_icon_v4.png']}});
  if(epoch!==this.epoch){store.close();core.heartbeat.stop();core.crypto.keychain.keychain.clear();void core.relayer.transportClose();throw Error('Wallet was locked during relay initialization.');}
  this.kit=kit;
  kit.on('session_proposal',p=>{if(epoch!==this.epoch)return;this.proposals.set(p.id,p);this.dispatchEvent(new Event('change'));void this.proposal(p).catch(e=>this.error(e));});
  kit.on('session_request',r=>{if(epoch===this.epoch)void this.request(r).catch(e=>this.error(e));});
  for(const name of ['session_delete','proposal_expire','session_request_expire'] as const)kit.on(name,()=>this.dispatchEvent(new Event('change')));
  await this.resume().catch(e=>this.error(e));
 })().catch(e=>{if(epoch===this.epoch)this.starting=undefined;throw e;});}
 private error(error:unknown){this.dispatchEvent(new CustomEvent('error',{detail:error instanceof Error?error.message:'The encrypted dApp connection failed.'}));}
 async pair(uri:string){
  const topic=validatePairing(uri);if(this.consumed.has(topic)||this.pairings.has(topic))throw Error('This pairing is already being processed. Return to your dApp when Kaspire confirms the connection.');
  this.show({id:topic,title:'Connecting to dApp',message:'Opening the encrypted connection. Keep Kaspire open for the connection review.'});
  try{await this.start();}catch(error){this.dismiss(topic);throw error;}const epoch=this.epoch;this.consumed.add(topic);
  const settled=new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{this.pairings.delete(topic);reject(Error('Connection confirmation is taking longer. Return to the dApp, then reopen Kaspire. Do not create another pairing while approval is pending.'));},120000);this.pairings.set(topic,{resolve,reject,timer});});
  // Attach a rejection handler before the first relay await (lock may happen there).
  void settled.catch(()=>{});
  try{await this.kit!.pair({uri});await settled;}
  catch(error){const pending=this.pairings.get(topic);if(pending){clearTimeout(pending.timer);this.pairings.delete(topic);pending.reject(error instanceof Error?error:Error('Connection failed.'));}if(epoch===this.epoch)this.dismiss(topic);throw error;}
 }
 async namespaces(proposal:Proposal){
  const c=await wallet.call('context'),evm=(await wallet.call('wallet.deriveEvmAddress')).address;
  const accounts:Record<string,string>={'kaspa:mainnet':'kaspa:mainnet:'+c.row.address.split(':')[1],'kaspa:testnet-10':'kaspa:testnet-10:'+c.row.address.split(':')[1],'eip155:202555':'eip155:202555:'+evm,'eip155:38833':'eip155:38833:'+evm};
  const out:SessionTypes.Namespaces={};
  const add=(key:string,value:any,required:boolean)=>{
   const namespace=key.split(':')[0];
   const requested=value.chains??(key.includes(':')?[key]:chains.filter(c=>c.startsWith(namespace+':')));
   const wyrms=isWyrmOrigin(proposal.params.proposer.metadata.url)&&requested.includes('kaspa:mainnet');
   const supported=namespace==='kaspa'?[...kaspaMethods,...(wyrms?wyrmMethods:[])]:namespace==='eip155'?evmMethods:[];
   if(required&&(!supported.length||requested.some((x:string)=>!chains.includes(x))||value.methods.some((x:string)=>!supported.includes(x))))throw Error('This dApp requires an unsupported chain or method.');
   const accepted=requested.filter((x:string)=>chains.includes(x)),methods=value.methods.filter((x:string)=>supported.includes(x));if(!accepted.length||!methods.length)return;
   const previous=out[key];out[key]={chains:[...new Set([...(previous?.chains??[]),...accepted])],methods:[...new Set([...(previous?.methods??[]),...methods])],events:[...new Set([...(previous?.events??[]),...(value.events??[]).filter((x:string)=>['accountsChanged','networkChanged','balanceChanged','chainChanged'].includes(x))])],accounts:[...new Set([...(previous?.accounts??[]),...accepted.map((x:string)=>accounts[x])])]};
  };
  for(const [key,value]of Object.entries(proposal.params.requiredNamespaces))add(key,value,true);
  for(const [key,value]of Object.entries(proposal.params.optionalNamespaces??{}))add(key,value,false);
  if(!Object.keys(out).length)throw Error('No compatible wallet permissions requested.');return out;
 }
 private async proposal(p:Proposal){
  if(this.approving.has(p.id))return;this.approving.add(p.id);
  const kit=this.kit!,epoch=this.epoch,context=this.context!,topic=p.params.pairingTopic;try{
   const namespaces=await this.namespaces(p),approved=await this.message('Connect dApp',{name:p.params.proposer.metadata.name,url:p.params.proposer.metadata.url,verifyContext:p.verifyContext,namespaces});
   if(!approved)throw Error('Connection rejected.');
   if(epoch!==this.epoch||kit!==this.kit)throw Error('Wallet context changed.');
   await recordRead(context,storageKey);
   this.show({id:topic,title:'Confirming dApp connection',message:'Connection approved. Waiting for the dApp to acknowledge it. If this takes longer, return to the dApp, then reopen Kaspire.'});
   await kit.approveSession({id:p.id,namespaces});
   if(epoch!==this.epoch||kit!==this.kit)return;
   const pending=this.pairings.get(topic);if(pending){clearTimeout(pending.timer);this.pairings.delete(topic);pending.resolve();}
   this.show({id:topic,title:'dApp connected',message:'Your encrypted session is ready. Return to the dApp. If it requests the free login signature or a payment, reopen Kaspire to review that separate request.',complete:true});
  }catch(error){
   if(epoch===this.epoch&&kit===this.kit){const pending=this.pairings.get(topic);if(pending){clearTimeout(pending.timer);this.pairings.delete(topic);pending.reject(error instanceof Error?error:Error('Connection rejected.'));}this.dismiss(topic);await kit.rejectSession({id:p.id,reason:{code:5000,message:'Connection rejected or unsupported permissions.'}}).catch(()=>{});}
  }finally{if(epoch===this.epoch){this.approving.delete(p.id);this.proposals.delete(p.id);this.dispatchEvent(new Event('change'));}}
 }
 sessions(){return Object.values(this.kit?.getActiveSessions()??{});}
 async disconnect(topic:string){await this.kit?.disconnectSession({topic,reason:{code:6000,message:'User disconnected.'}});this.dispatchEvent(new Event('change'));}
 async resume(force=false){
  const kit=this.kit,epoch=this.epoch;if(!kit)return;
  await this.recover(kit.core.relayer,{force,epoch});
  if(kit!==this.kit||epoch!==this.epoch)return;
  for(const request of kit.getPendingSessionRequests())void this.request(request).catch(e=>this.error(e));
  for(const p of Object.values(kit.getPendingSessionProposals()))if(!this.proposals.has(p.id)){const restored:Proposal={id:p.id,params:p};this.proposals.set(p.id,restored);void this.proposal(restored).catch(e=>this.error(e));}
  this.dispatchEvent(new Event('change'));
 }
 private async request(r:Request){
  const id=r.topic+':'+r.id;if(this.pending.has(id))return this.pending.get(id);
  const work=this.handle(r);this.pending.set(id,work);try{await work;}finally{this.pending.delete(id);}
 }
 private async handle(r:Request){
  const kit=this.kit,epoch=this.epoch,context=this.context;if(!kit||!context)return;
  const session=kit.getActiveSessions()[r.topic],chain=r.params.chainId,method=r.params.request.method;
  let response:any;
  try{
   if(!session||session.expiry*1000<Date.now())throw Error('Session expired.');
   if(wyrmMethods.includes(method)&&(chain!=='kaspa:mainnet'||!isWyrmOrigin(session.peer.metadata.url)||
     r.verifyContext?.verified?.validation==='INVALID'||r.verifyContext?.verified?.isScam===true))
    throw Error('Covenant Wyrm requests require GothDAG on Kaspa Mainnet.');
   if(r.params.request.expiryTimestamp!==undefined&&r.params.request.expiryTimestamp*1000<=Date.now())throw Error('This request expired. Start it again in the dApp.');
   const permissions=Object.values(session.namespaces).find(n=>n.methods.includes(method)&&n.accounts.some(a=>a.startsWith(chain+':')));if(!permissions)throw Error('This method or account was not approved.');
   const account=permissions.accounts.find(a=>a.startsWith(chain+':'))!,address=account.slice(chain.length+1);
   const requestData=JSON.stringify([chain,method,r.params.request.params]),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(requestData))),n=>n.toString(16).padStart(2,'0')).join('');
   const record='wc.response.'+r.topic+'.'+r.id,id=r.topic+':'+r.id,interactive=interactiveMethods.has(method);
   if(interactive)this.show({id,title:'Processing dApp request',message:'Checking the requested account and transaction. Review the next approval in Kaspire; keep this app open until it finishes.'});
   response=await journalRequest({id:r.id,digest,interactive,read:()=>recordRead(context,record),write:text=>recordWrite(context,record,text),invoke:async()=>{
    if(epoch!==this.epoch||kit!==this.kit)throw Error('Wallet locked during request.');
    const result=await wallet.call('provider.request',{chain,method,params:r.params.request.params,account:address,origin:session.peer.metadata.url,requestId:id,sessionContext:context},600000);
    if(epoch!==this.epoch||kit!==this.kit)throw Error('Wallet locked during request.');return result;
   }});
  }catch(error){response={id:r.id,jsonrpc:'2.0',error:{code:/reject/i.test(String(error))?4001:-32000,message:error instanceof Error?error.message:'Request failed safely.'}};}
  if(epoch===this.epoch&&this.kit===kit){await kit.respondSessionRequest({topic:r.topic,response});const id=r.topic+':'+r.id;if(interactiveMethods.has(method))this.show({id,title:response.error?'dApp request needs attention':'Response sent to dApp',message:response.error?response.error.message:'Return to the dApp to continue. A wallet response is not a separate payment request or proof of game entry.',complete:true});this.dispatchEvent(new Event('change'));}
 }
 async changed(event:string,data:unknown){for(const session of this.sessions())for(const value of Object.values(session.namespaces)){if(!value.events.includes(event))continue;const chain=value.chains?.[0]??value.accounts[0].split(':').slice(0,2).join(':');await this.kit!.emitSessionEvent({topic:session.topic,chainId:chain,event:{name:event,data}});}}
 stop(){this.epoch++;const kit=this.kit;this.kit=undefined;this.starting=undefined;this.store?.close();this.store=undefined;this.context=undefined;this.pending.clear();this.proposals.clear();this.approving.clear();this.consumed.clear();for(const pending of this.pairings.values()){clearTimeout(pending.timer);pending.reject(Error('Wallet locked or changed. Unlock to restore the connection.'));}this.pairings.clear();if(this.progress)this.dismiss(this.progress.id);if(kit){kit.core.heartbeat.stop();kit.core.crypto.keychain.keychain.clear();void kit.core.relayer.transportClose().catch(()=>{});}this.dispatchEvent(new Event('change'));}
}
export const dapps=new DappSessions();
