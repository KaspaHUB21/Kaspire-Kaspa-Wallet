/** Wait for the existing iOS Service Worker, not an Android APK manifest. */
export async function checkPwaUpdate(container:ServiceWorkerContainer){
 const reg=await container.getRegistration('/');
 if(!reg||new URL(reg.scope).pathname!=='/'||!reg.active||(globalThis.location&&new URL(reg.scope).origin!==globalThis.location.origin))throw Error('The iOS update worker is not active. Reopen Kaspire and try again.');
 await reg.update();
 const installing=reg.installing;
 if(installing&&installing.state!=='installed'&&installing.state!=='redundant')await new Promise<void>((resolve,reject)=>{
  const done=()=>{clearTimeout(timer);installing.removeEventListener('statechange',changed);};
  const changed=()=>{if(installing.state==='installed'){done();resolve();}else if(installing.state==='redundant'){done();reject(Error('Update installation failed. The current build and wallet data are preserved.'));}};
  const timer=setTimeout(()=>{done();reject(Error('Update check is still pending. Retry shortly; wallet data is preserved.'));},20000);
  installing.addEventListener('statechange',changed);changed();
 });
 return reg;
}
