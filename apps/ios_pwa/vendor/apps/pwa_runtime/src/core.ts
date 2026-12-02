import init, * as module from 'kaspire-wasm';
import initTrestly,* as trestly from 'kaspire-trestly-wasm';
import trestlyUrl from 'kaspire-trestly-bytes';
import {secureCore} from '../../browser_extension/src/background/secretInputs';

let loading: Promise<any> | undefined;
declare const KASPIRE_WASM_SHA256:string;
declare const KASPIRE_TRESTLY_WASM_SHA256:string;
export async function core() {
  return loading ??= (async () => {
    const response=await fetch(new URL('./kaspa_secure_core_bg.wasm',import.meta.url),{cache:'no-store',redirect:'error'});
    if(!response.ok)throw Error('The signing core is unavailable. Existing wallet data was not changed.');
    const bytes=await response.arrayBuffer();
    const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
    if(digest!==KASPIRE_WASM_SHA256)throw Error('Mixed signing-core build detected. Close all Kaspire windows and reload; nothing was signed.');
    const instance = await init({module_or_path: bytes});
    if (module.secretBoundaryVersion?.() !== 1) throw Error('Incompatible signing core. Close all wallet windows and reload the complete application.');
    const nativeResponse=await fetch(trestlyUrl,{cache:'no-store',redirect:'error',credentials:'omit'});
    if(!nativeResponse.ok)throw Error('The native swap core is unavailable. Existing wallet data was not changed.');
    const nativeBytes=await nativeResponse.arrayBuffer();
    const nativeHash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',nativeBytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
    if(nativeHash!==KASPIRE_TRESTLY_WASM_SHA256)throw Error('Mixed native swap core detected. Reload the complete application. Nothing was signed.');
    await initTrestly({module_or_path:nativeBytes});
    return secureCore({...module,describeTrestly:trestly.describeTrestly,prepareTrestly:trestly.prepareTrestly,signTrestly:trestly.signTrestly}, instance.memory);
  })().catch(error => { loading = undefined; throw error; });
}
