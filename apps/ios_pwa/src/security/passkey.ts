// Reuse the first PWA's WebAuthn ceremony, not a Face ID success flag.
// PRF output is transient and the worker still verifies the encrypted envelope,
// wallet generation and exact single-use review authorization.
import * as ceremony from '../../vendor/apps/pwa_runtime/src/biometric';

export type PasskeyCredential={credentialId:string;prfSalt:number[];origin:string};
export type PasskeyStatus=Partial<PasskeyCredential>&{enabled:boolean;generation:number};
type Port={call<T=any>(method:string,args?:Record<string,unknown>):Promise<T>};
type Ceremony=Pick<typeof ceremony,'available'|'create'|'get'>;

function configured(status:PasskeyStatus):PasskeyCredential{
 if(!status.enabled||!status.credentialId||!status.origin||!Array.isArray(status.prfSalt))
  throw Error('Face ID / passkey is not enabled for this React wallet. Your password still works.');
 return {credentialId:status.credentialId,prfSalt:status.prfSalt,origin:status.origin};
}

export class PasskeyAuthentication {
 private busy=false;
 constructor(private port:Port,private browser:Ceremony=ceremony){}
 private async exclusive<T>(work:()=>Promise<T>){
  if(this.busy)throw Error('A device authentication request is already open.');
  this.busy=true;try{return await work();}finally{this.busy=false;}
 }
 // Call directly from a click. Registration and PRF assertion deliberately
 // use separate clicks, as in the first PWA, to retain Safari user activation.
 register(){return this.exclusive(async()=>{
  // create() performs the secure-context/support checks itself. Do not put
  // an asynchronous feature probe before Safari's user-initiated ceremony.
  const value=await this.browser.create();if(!value)throw Error('Passkey creation was cancelled.');return value;
 });}
 private async proof<T>(credential:PasskeyCredential,work:(proof:PasskeyCredential&{prfKey:number[]})=>Promise<T>){
  const result=await this.browser.get(credential);
  if(!result)throw Error('Device authentication was cancelled. Your password still works.');
  try{return await work(result);}finally{result.prfKey.fill(0);}
 }
 enable(credential:PasskeyCredential,password:string,generation:number){
  return this.exclusive(()=>this.proof(credential,proof=>this.port.call('wallet.enableBiometric',{...proof,password,generation})));
 }
 unlock(status:PasskeyStatus){
  return this.exclusive(()=>this.proof(configured(status),proof=>this.port.call('wallet.unlockBiometric',{...proof,generation:status.generation})));
 }
 approve(status:PasskeyStatus,approvalId:string){
  return this.exclusive(()=>this.proof(configured(status),proof=>this.port.call('approval.answerBiometric',{id:approvalId,...proof,generation:status.generation})));
 }
}
