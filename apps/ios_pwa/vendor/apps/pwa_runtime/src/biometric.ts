// Browser ceremony only. No password, wallet secret or persistent PRF key.
const bytes=(v:BufferSource)=>v instanceof ArrayBuffer?new Uint8Array(v):new Uint8Array(v.buffer,v.byteOffset,v.byteLength);
const encode=(v:Uint8Array)=>btoa(String.fromCharCode(...v)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const decode=(v:string)=>Uint8Array.from(atob(v.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
const random=()=>crypto.getRandomValues(new Uint8Array(32));
let lastFailure='';
export function failureMessage(){return lastFailure||'Device authentication was not completed. Your password and wallet are unchanged.';}
function failure(error:unknown):never{
  const name=error instanceof DOMException?error.name:'';
  lastFailure=name==='NotAllowedError'
    ? 'Apple did not complete the passkey request. Check that Face ID and iCloud Passwords & Keychain are enabled, then try again. Cancelling or timing out also causes this message. Your Kaspire password still works.'
    : name==='SecurityError'
    ? 'iOS blocked passkeys for this wallet origin. Open the installed Kaspire app at ios.kaspire.me, not an embedded browser. Your password still works.'
    : name==='NotSupportedError'
    ? 'This iOS version or selected password provider does not support the passkey operation. Use iOS 18 or later with Apple Passwords, or keep using your Kaspire password.'
    : error instanceof Error?error.message:'The passkey operation failed. Your Kaspire password still works.';
  throw Error(lastFailure);
}
export async function available(){
  return isSecureContext && !!globalThis.PublicKeyCredential &&
    await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
}
export async function create(){
 try{
  lastFailure='';
  if(!isSecureContext||!navigator.credentials?.create)throw Error('Passkeys require a secure browser with WebAuthn support. Your Kaspire password still works.');
  const salt=random();
  const credential=await navigator.credentials.create({publicKey:{
    challenge:random(),rp:{id:location.hostname,name:'Kaspire'},
    user:{id:random(),name:'Kaspire wallet',displayName:'Kaspire wallet'},
    pubKeyCredParams:[{type:'public-key',alg:-7}],
    authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'},
    // Enable at registration, evaluate in the separate user-initiated assertion.
    attestation:'none',timeout:60000,extensions:{prf:{}}
  } as PublicKeyCredentialCreationOptions}) as PublicKeyCredential|null;
  if(!credential)throw Error('Passkey creation was cancelled. Your password still works.');
  if(credential.getClientExtensionResults().prf?.enabled===false)
    throw Error('This passkey does not support encrypted wallet unlock. Use iOS 18 or later with Apple Passwords, or keep using your Kaspire password.');
  return {credentialId:encode(bytes(credential.rawId)),prfSalt:[...salt],origin:location.origin};
 }catch(error){failure(error);}
}
export async function get(options:{credentialId:string;prfSalt:number[];origin:string}){
 try{
  lastFailure='';
  if(options.origin!==location.origin||!Array.isArray(options.prfSalt)||options.prfSalt.length!==32)
    throw Error('Face ID configuration belongs to another wallet origin.');
  const challenge=random();
  const credential=await navigator.credentials.get({publicKey:{
    challenge,rpId:location.hostname,allowCredentials:[{id:decode(options.credentialId),type:'public-key',transports:['internal']}],
    userVerification:'required',timeout:60000,
    extensions:{prf:{eval:{first:new Uint8Array(options.prfSalt)}}}
  } as PublicKeyCredentialRequestOptions}) as PublicKeyCredential|null;
  if(!credential||encode(bytes(credential.rawId))!==options.credentialId)throw Error('Face ID credential differs.');
  const response=credential.response as AuthenticatorAssertionResponse;
  const data=JSON.parse(new TextDecoder().decode(response.clientDataJSON));
  const auth=bytes(response.authenticatorData),rpHash=bytes(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(location.hostname)));
  if(data.type!=='webauthn.get'||data.origin!==location.origin||data.crossOrigin===true||data.challenge!==encode(challenge)
    ||auth.length<37||(auth[32]&5)!==5||!rpHash.every((v,i)=>auth[i]===v))throw Error('Face ID verification failed.');
  const prf=credential.getClientExtensionResults().prf?.results?.first;
  if(!prf||prf.byteLength!==32)throw Error('Encrypted passkey unlock is unavailable. Your password still works.');
  return {...options,prfKey:[...bytes(prf)]};
 }catch(error){failure(error);}
}
