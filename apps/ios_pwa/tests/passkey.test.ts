import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PasskeyAuthentication,type PasskeyStatus} from '../src/security/passkey';
import * as ceremony from '../vendor/apps/pwa_runtime/src/biometric';

const credential={credentialId:'AQIDBAUGBwgJCgsMDQ4PEA',prfSalt:Array(32).fill(7),origin:'https://ios.kaspire.me'};
const status:PasskeyStatus={...credential,enabled:true,generation:4};
function fixture(){
 const calls:{method:string;args:any}[]=[],key=Array(32).fill(19);
 const browser={available:async()=>true,create:async()=>credential,get:async()=>({...credential,prfKey:key})};
 const port={call:async(method:string,args:any)=>{calls.push({method,args:structuredClone(args)});return true as any;}};
 return {calls,key,browser,port,auth:new PasskeyAuthentication(port,browser)};
}

test('registration starts the ceremony synchronously, without an awaited support probe',async()=>{
 const f=fixture();let started=false;
 f.browser.available=async()=>{throw Error('Must not precede a user-initiated ceremony.');};
 f.browser.create=async()=>{started=true;return credential;};
 const pending=f.auth.register();assert.equal(started,true);assert.deepEqual(await pending,credential);assert.equal(f.calls.length,0);
});
test('unlock reuses the first-PWA PRF result and expected vault generation',async()=>{
 const f=fixture();await f.auth.unlock(status);
 assert.equal(f.calls[0].method,'wallet.unlockBiometric');assert.equal(f.calls[0].args.generation,4);
 assert.deepEqual(f.calls[0].args.prfKey,Array(32).fill(19));assert(f.key.every(v=>v===0));
 assert(!JSON.stringify(f.calls).includes('password'));
});
test('signing auth answers only the chosen outstanding review',async()=>{
 const f=fixture();await f.auth.approve(status,'review-fixture-17');
 assert.equal(f.calls[0].method,'approval.answerBiometric');assert.equal(f.calls[0].args.id,'review-fixture-17');
 assert.equal(f.calls[0].args.generation,4);assert.equal(f.calls[0].args.approved,undefined);assert(f.key.every(v=>v===0));
});
test('setup saves only after a second assertion and includes fresh password verification',async()=>{
 const f=fixture();await f.auth.register();assert.equal(f.calls.length,0);
 await f.auth.enable(credential,'Disposable fixture password',4);
 assert.equal(f.calls[0].method,'wallet.enableBiometric');assert.equal(f.calls[0].args.password,'Disposable fixture password');
 assert(f.key.every(v=>v===0));
});
test('cancelling the OS prompt leaves the review unanswered for password fallback',async()=>{
 const f=fixture();f.browser.get=async()=>{throw new DOMException('Cancelled','NotAllowedError');};
 await assert.rejects(f.auth.approve(status,'review-fixture-17'),/Cancelled/);assert.equal(f.calls.length,0);
 // The busy latch is released, not permanently stuck after cancellation.
 f.browser.get=async()=>({...credential,prfKey:f.key});await f.auth.unlock(status);assert.equal(f.calls.length,1);
});
test('failed worker authentication also clears the transient PRF array',async()=>{
 const f=fixture();f.port.call=async()=>{throw Error('Wallet context changed.');};
 await assert.rejects(f.auth.unlock(status),/context changed/);assert(f.key.every(v=>v===0));
});
test('disabled passkeys do not start an OS request or create an auth grant',async()=>{
 const f=fixture();f.browser.get=async()=>{throw Error('Must not run');};
 await assert.rejects(f.auth.unlock({...status,enabled:false}),/not enabled/);assert.equal(f.calls.length,0);
});
test('concurrent requests cannot open a second biometric prompt',async()=>{
 const f=fixture();let finish!:(v:any)=>void;
 f.browser.get=()=>new Promise(resolve=>{finish=resolve;});
 const first=f.auth.unlock(status);await assert.rejects(f.auth.approve(status,'other'),/already open/);
 finish({...credential,prfKey:f.key});await first;assert.equal(f.calls.length,1);
});

const encode=(value:Uint8Array)=>Buffer.from(value).toString('base64url');
type AssertionChanges={client?:Record<string,unknown>;flags?:number;rpHash?:Uint8Array;id?:string;prfLength?:number};
async function withBrowser(changes:AssertionChanges,run:()=>Promise<void>){
 const saved=new Map<string,PropertyDescriptor|undefined>();
 function set(key:string,value:unknown){saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true});}
 set('isSecureContext',true);set('location',{origin:credential.origin,hostname:'ios.kaspire.me'});
 set('navigator',{credentials:{get:async({publicKey}:any)=>{
  const rp=changes.rpHash??new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('ios.kaspire.me')));
  const auth=new Uint8Array(37);auth.set(rp);auth[32]=changes.flags??5;
  return {rawId:Buffer.from(changes.id??credential.credentialId,'base64url'),response:{
   clientDataJSON:new TextEncoder().encode(JSON.stringify({type:'webauthn.get',origin:credential.origin,crossOrigin:false,challenge:encode(publicKey.challenge),...changes.client})),authenticatorData:auth},
   getClientExtensionResults:()=>({prf:{results:{first:new Uint8Array(changes.prfLength??32).fill(23)}}})};
 }}});
 try{await run();}finally{for(const [key,value]of saved)value?Object.defineProperty(globalThis,key,value):Reflect.deleteProperty(globalThis,key);}
}
test('the reused ceremony validates an assertion before returning a PRF proof (synthetic browser fixture)',async()=>{
 await withBrowser({},async()=>{const proof=await ceremony.get(credential);assert.equal(proof?.prfKey.length,32);proof!.prfKey.fill(0);});
});
for(const [label,changes]of Object.entries<AssertionChanges>({
 'different origin':{client:{origin:'https://other.invalid'}},
 'different challenge':{client:{challenge:'unrelated'}},
 'cross-origin context':{client:{crossOrigin:true}},
 'missing user verification':{flags:1},
 'missing user presence':{flags:4},
 'different RP hash':{rpHash:new Uint8Array(32)},
 'different credential':{id:'EREREREREREREREREREREQ'},
 'missing PRF output':{prfLength:0}
}))test('the reused ceremony rejects '+label,async()=>{
 await withBrowser(changes,async()=>{await assert.rejects(ceremony.get(credential),/verification failed|credential differs|unavailable/i);});
});
test('an old-PWA origin configuration cannot be silently used at another origin',async()=>{
 await withBrowser({},async()=>{await assert.rejects(ceremony.get({...credential,origin:'https://other.invalid'}),/another wallet origin/);});
});
