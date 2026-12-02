import type {Approval} from './protocol';
export class WalletClient extends EventTarget {
 private worker?:Worker;private id=0;private pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
 private started?:Promise<unknown>;private activity=Date.now();private suspendedAt=0;
 private controlledNodeTransport=false;
 private lockMinutes=15;private workerReady=false;private closing?:Promise<void>;private touchSentAt=0;
 get autoLockMinutes(){return this.lockMinutes;}
 set autoLockMinutes(value:number){this.lockMinutes=Number.isInteger(value)&&value>=0&&value<=1440?value:15;if(this.workerReady)void this.call('session.configure',{minutes:this.lockMinutes}).catch(()=>{/* The locked worker remains authoritative. */});}
 start(){return this.started??=(async()=>{
  if(!isSecureContext||!crypto?.getRandomValues||!crypto.subtle)throw Error('Kaspire requires HTTPS and secure browser cryptography.');
  this.controlledNodeTransport=!!navigator.serviceWorker?.controller;
  this.worker=new Worker(new URL('../workers/wallet.worker.ts',import.meta.url),{type:'module'});
  this.worker.onmessage=({data})=>{
   if(data.event){this.dispatchEvent(new CustomEvent(data.event,{detail:data.value}));return;}
   const task=this.pending.get(data.id);if(!task)return;clearTimeout(task.timer);this.pending.delete(data.id);
   data.error?task.reject(Error(data.error)):task.resolve(data.result);
  };
  this.worker.onerror=()=>{for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(Error('The wallet worker stopped. Saved data remains encrypted.'));}this.pending.clear();this.dispatchEvent(new Event('locked'));};
  const initialized=await this.call('initialize',{});this.workerReady=true;await this.call('session.configure',{minutes:this.lockMinutes});return initialized;
 })().catch(e=>{this.started=undefined;this.worker?.terminate();this.worker=undefined;throw e;});}
 call<T=any>(method:string,args:Record<string,unknown>={},timeout=180000):Promise<T>{
  const worker=this.worker;if(!worker)return Promise.reject(Error('Wallet is starting.'));
  if((method==='node.test'||method==='node.set'&&args.endpoint)&&!this.controlledNodeTransport)return Promise.reject(Error('Reopen Kaspire once to activate the custom-node transport after its first installation or update. No custom node setting or payment was submitted.'));
  const id=++this.id;
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('Operation timed out. Check saved recovery before retrying a payment.'));},timeout);this.pending.set(id,{resolve,reject,timer});worker.postMessage({version:1,id,method,args});});
 }
 touch(){this.activity=Date.now();if(this.workerReady&&this.activity-this.touchSentAt>=1000){this.touchSentAt=this.activity;void this.call('session.touch').catch(()=>{/* Authorization independently checks expiry in the worker. */});}}
 endSession(){this.activity=0;this.dispatchEvent(new Event('locked'));return this.closing??=this.call<void>('wallet.lock').finally(()=>{this.closing=undefined;});}
 async lock(){await this.call('wallet.lock');this.dispatchEvent(new Event('locked'));}
 async lifecycle(hidden:boolean){
  if(this.closing)await this.closing;
  if(hidden){this.suspendedAt=Date.now();if(this.autoLockMinutes===0)await this.lock();return;}
  if(this.autoLockMinutes>0&&(Date.now()-this.activity>=this.autoLockMinutes*60000||this.suspendedAt&&Date.now()-this.suspendedAt>=this.autoLockMinutes*60000))await this.lock();
  this.suspendedAt=0;this.dispatchEvent(new Event('resume'));
 }
 async authenticate(operation:string,binding:string,password:string){return this.call<string>('wallet.authorizeOperation',{operation,binding,password});}
 async answerApproval(id:string,approved:boolean,password?:string){return this.call('approval.answer',{id,approved,password});}
}
export const wallet=new WalletClient();
export type {Approval};
