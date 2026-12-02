import {useEffect,useRef,useState} from 'react';
import {wallet} from '../security/client';
import {waitForRefresh} from './refresh';
export function useRead<T=any>(method:string,args:Record<string,unknown>,identity:string,enabled=true){
 const [result,setResult]=useState<{key:string;data?:T;error?:unknown;loading:boolean}>(),reloadRef=useRef<()=>Promise<void>>(async()=>{});
 const encoded=JSON.stringify(args),key=JSON.stringify([method,encoded,identity]);
 useEffect(()=>{if(!enabled)return;let active=true,revision=0;
  const load=async(refresh=false)=>{const turn=++revision;setResult(old=>({key,data:old?.key===key?old.data:undefined,loading:true}));
   try{const data=await wallet.call<T>(method,{...JSON.parse(encoded),refresh});if(active&&turn===revision)setResult({key,data,loading:false});}
   catch(error){if(active&&turn===revision)setResult(old=>({key,data:old?.key===key?old.data:undefined,error,loading:false}));}
  };
  reloadRef.current=()=>load(true);void load(true);
  const refresh=(event:Event)=>waitForRefresh(event,load(true));window.addEventListener('kaspire:refresh',refresh);
  return()=>{active=false;reloadRef.current=async()=>{};window.removeEventListener('kaspire:refresh',refresh);};
 },[method,encoded,identity,key,enabled]);
 // Rendering belongs to the keyed account shell; old-account data is never reused.
 return {data:enabled&&result?.key===key?result.data:undefined,error:enabled&&result?.key===key?result.error:undefined,loading:enabled&&(result?.key!==key||result.loading),reload:()=>void reloadRef.current()};
}
