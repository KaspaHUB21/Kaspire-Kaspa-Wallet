/** Real browser adapters for reused service I/O. Not a Chrome API polyfill. */
let read:(key:string)=>Promise<string|null>=async()=>{throw Error('Encrypted storage is not ready.');};
let write:(key:string,value:string|null)=>Promise<void>=async()=>{throw Error('Encrypted storage is not ready.');};
let publish:(message:unknown)=>void=()=>{throw Error('Event transport is not ready.');};
const session=new Map<string,unknown>();
export function configurePlatform(adapter:{read:typeof read;write:typeof write;publish:typeof publish}){read=adapter.read;write=adapter.write;publish=adapter.publish;}
export function clearPlatformSession(){session.clear();}
function keysOf(keys:string|string[]|null){if(keys===null)throw Error('Unbounded wallet storage reads are forbidden.');return typeof keys==='string'?[keys]:keys;}
const local={
 async get(keys:string|string[]){const result:Record<string,any>={};for(const key of keysOf(keys)){const raw=await read('platform.'+key);if(raw!==null)result[key]=JSON.parse(raw);}return result;},
 async set(values:Record<string,unknown>){for(const [key,value]of Object.entries(values))await write('platform.'+key,JSON.stringify(value));},
 async remove(keys:string|string[]){for(const key of keysOf(keys))await write('platform.'+key,null);}
};
export const platform={storage:{local,session:{
 async get(keys:string|string[]):Promise<Record<string,any>>{return Object.fromEntries(keysOf(keys).filter(k=>session.has(k)).map(k=>[k,session.get(k)]));},
 async set(values:Record<string,unknown>){for(const [k,v]of Object.entries(values))session.set(k,v);},
 async remove(keys:string|string[]){for(const key of keysOf(keys))session.delete(key);},
 async setAccessLevel(options:{accessLevel:string}){if(options.accessLevel!=='TRUSTED_CONTEXTS')throw Error('Untrusted session access.');}
}},runtime:{async sendMessage(message:unknown){publish(message);},getURL(path:string){if(path!=='wasm/kron_kaspa_bg.wasm')throw Error('Unregistered browser asset.');return new URL('/runtime/kron_kaspa_bg.wasm',self.location.origin).href;}}};
