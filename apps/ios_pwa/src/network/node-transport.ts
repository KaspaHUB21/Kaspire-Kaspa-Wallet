import {validateNodeEndpoint} from './node-config';
const prefix='/node-rpc/';
const maxBody=1024*1024,maxReply=4*1024*1024;
export function nodeTarget(input:string,origin:string,method:string):URL{
 const url=new URL(input),path=url.pathname.slice(prefix.length),at=path.indexOf('/');
 if(url.origin!==origin||!url.pathname.startsWith(prefix)||at<1)throw Error('Invalid node transport request.');
 const endpoint=validateNodeEndpoint(decodeURIComponent(path.slice(0,at)));if(!endpoint)throw Error('No custom node configured.');
 const route=decodeURIComponent(path.slice(at));
 const address='(?:kaspa|kaspatest):[a-z0-9]{61,63}';
 const reads=new RegExp('^/(?:addresses/'+address+'/(?:utxos|balance|full-transactions)|info/(?:fee-estimate|blockdag)|transactions/[a-fA-F0-9]{64})$');
 if(method==='GET'?!reads.test(route):method!=='POST'||route!=='/transactions')throw Error('This node operation is not permitted.');
 if(url.search){
  if(method!=='GET'||!route.endsWith('/full-transactions'))throw Error('Unexpected node query.');
  const seen=new Set<string>();for(const [key,value]of url.searchParams){if(seen.has(key))throw Error('Repeated node query.');seen.add(key);if(key==='limit'?(!/^\d+$/.test(value)||Number(value)<1||Number(value)>100):key==='offset'?(!/^\d+$/.test(value)||Number(value)>1000):key==='resolve_previous_outpoints'?value!=='light':true)throw Error('Invalid node query.');}
 }
 const target=new URL(endpoint+route);target.search=url.search;return target;
}
function reply(body:BodyInit,status=200){return new Response(body,{status,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','x-kaspire-node-transport':'1'}});}
export async function forwardNode(request:Request,origin:string,clientUrl:string,send:typeof fetch=fetch):Promise<Response>{
 try{
  if(!clientUrl)throw Error('The requesting wallet window is not controlled yet. Reopen Kaspire after updating.');
  const client=new URL(clientUrl),walletClient=client.pathname==='/'||client.pathname==='/index.html'||/^\/assets\/wallet\.worker-[A-Za-z0-9_-]+\.js$/.test(client.pathname);if(client.origin!==origin||!walletClient||request.mode==='navigate'||request.mode==='no-cors')throw Error('Only Kaspire iOS clients may use the node transport.');
  const target=nodeTarget(request.url,origin,request.method),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{
   let body:ArrayBuffer|undefined;
   if(request.method==='POST'){
    if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??''))throw Error('Signed transactions require JSON.');
    body=await bounded(request,maxBody);JSON.parse(new TextDecoder().decode(body));
   }
   const response=await send(target.href,{method:request.method,body,headers:{accept:'application/json',...(body?{'content-type':'application/json'}:{})},credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:controller.signal});
   if(!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')??''))throw Error('The custom node did not return JSON.');
   const bytes=await bounded(response,maxReply);JSON.parse(new TextDecoder().decode(bytes));
   return reply(bytes,response.status);
  }finally{clearTimeout(timer);}
 }catch(error){return reply(JSON.stringify({error:error instanceof Error?error.message:'Custom node request failed.'}),502);}
}
async function bounded(value:Request|Response,max:number){
 const length=value.headers.get('content-length');if(length&&(!/^\d+$/.test(length)||Number(length)>max))throw Error('Node message is too large.');
 const reader=value.body?.getReader();if(!reader)return new ArrayBuffer(0);
 const parts:Uint8Array[]=[];let size=0;
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>max)throw Error('Node message is too large.');parts.push(part.value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const result=new Uint8Array(size);let offset=0;for(const part of parts){result.set(part,offset);offset+=part.length;}return result.buffer;
}
// WebWorker DOM lib declarations are deliberately not added to the UI build.
const scope=globalThis as any;
if(typeof scope.ServiceWorkerGlobalScope!=='undefined'&&scope instanceof scope.ServiceWorkerGlobalScope)scope.addEventListener('fetch',(event:any)=>{
 const url=new URL(event.request.url);if(url.origin!==scope.location.origin||!url.pathname.startsWith(prefix))return;
 event.respondWith((async()=>{const client=event.clientId?await scope.clients.get(event.clientId):undefined;return forwardNode(event.request,scope.location.origin,client?.url??'');})());
});
