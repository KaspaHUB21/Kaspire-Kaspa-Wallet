/** Bound allocations while streaming, including a peer that never finishes. */
export async function boundedResponseText(response:Response,limit=4*1024*1024,timeoutMs=15000){
 const length=response.headers.get('content-length');
 if(length&&(!/^\d+$/.test(length)||Number(length)>limit))throw Error('Response is too large.');
 const reader=response.body?.getReader();if(!reader)return '';
 let timer:ReturnType<typeof setTimeout>|undefined,size=0;const chunks:Uint8Array[]=[];
 const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{reject(Error('Response body timed out.'));void reader.cancel().catch(()=>{});},timeoutMs);});
 try{
  for(;;){const item=await Promise.race([reader.read(),timeout]);if(item.done)break;size+=item.value.length;if(size>limit)throw Error('Response is too large.');chunks.push(item.value);}
  const all=new Uint8Array(size);let at=0;for(const chunk of chunks){all.set(chunk,at);at+=chunk.length;}
  return new TextDecoder('utf-8',{fatal:true}).decode(all);
 }finally{clearTimeout(timer);await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function boundedResponseJson(response:Response,limit?:number){return JSON.parse(await boundedResponseText(response,limit));}
