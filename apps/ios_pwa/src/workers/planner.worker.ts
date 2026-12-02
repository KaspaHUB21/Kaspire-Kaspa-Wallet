export {};
declare global {var kaspireDexInvoke:(raw:string)=>Promise<string>;var kaspireDexHost:(raw:string)=>Promise<string>;}
let loaded:Promise<unknown>|undefined,current:{id:number;capability:string}|undefined,counter=0;
const pending=new Map<number,{resolve:(v:string)=>void}>();
globalThis.kaspireDexHost=request=>new Promise(resolve=>{if(!current)throw Error('No DEX job.');const host=++counter;pending.set(host,{resolve});postMessage({...current,host,request});});
self.onmessage=async({data})=>{
 if(data.hostResult){const p=pending.get(data.hostResult);pending.delete(data.hostResult);p?.resolve(JSON.stringify(data.error?{ok:false,error:data.error}:{ok:true,value:data.value}));return;}
 if(current){postMessage({id:data.id,capability:data.capability,error:'DEX worker is busy.'});return;}
 current={id:data.id,capability:data.capability};
 try {loaded??=import(/* @vite-ignore */ new URL('/runtime/dex-engine.js',self.location.origin).href);await loaded;
  const result=await globalThis.kaspireDexInvoke(data.payload);postMessage({...current,result});
 }catch(e){postMessage({...current,error:e instanceof Error?e.message:'DEX engine failed.'});}finally{current=undefined;}
};
