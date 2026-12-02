import {validateNodeEndpoint} from './node-config';
let endpoint:string|null=null;
export function configureNodeEndpoint(value:string|null){endpoint=validateNodeEndpoint(value);}
export function nodeBase(network:string,otherwise:string){return network==='mainnet'&&endpoint?new URL('/node-rpc/'+encodeURIComponent(endpoint),globalThis.location.origin).href:otherwise;}
export async function nodeRequest(input:string,init:RequestInit={}){
 const virtual=new URL(input,globalThis.location.origin),custom=virtual.origin===globalThis.location.origin&&virtual.pathname.startsWith('/node-rpc/');
 const response=await fetch(input,init);
 if(custom&&response.headers.get('x-kaspire-node-transport')!=='1')throw Error('The custom node transport is not active yet. Update or reopen Kaspire. No fallback node was contacted.');
 return response;
}
