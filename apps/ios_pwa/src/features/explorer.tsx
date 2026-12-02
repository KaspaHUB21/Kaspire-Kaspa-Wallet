import {useEffect,useRef,useState} from 'react';
import {useWallet} from '../app/context';
import {Button,ErrorBox} from '../components/ui';
import {Icon} from '../components/icon';
import {wallet} from '../security/client';
import {themes,type Theme} from '../themes/tokens';
import {explorerReadRequest,explorerStorageKeys,explorerStorageKey} from '../domain/explorer-policy';
const prefix='kaspire.explorer.public.v1.';
export function explorerTheme(){
 const name=document.documentElement.dataset.theme as Theme,theme=name in themes?name:'midnight',c=themes[theme];
 const rgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)).join(' ');
 return {name:theme,colors:{'--kaspa-primary':rgb(c[0]),'--kaspa-background':rgb(c[2]),'--kaspa-card':rgb(c[3]),'--kaspa-border':rgb(c[4]),
  '--kaspa-text':theme==='glacier'?'23 58 71':theme==='paperwhite'?'24 24 24':'241 248 251',
  '--kaspa-muted':theme==='hub21'?'224 218 203':theme==='glacier'?'52 78 92':theme==='neptune'?'186 227 230':theme==='cosmic'?'190 205 229':theme==='paperwhite'?'80 80 80':'130 148 156',
  '--wallet-art':`url('/assets/themes/${theme}/${theme==='cosmic'?'nebula.png':theme==='neptune'?'ocean.png':theme==='glacier'?'aurora-glacier.png':'relief.png'}')`,
  '--wallet-surface':"url('/assets/themes/cosmic/surface-nebula.png')"}};
}
/** Opaque-origin frame. No wallet state, RPC, SDK, address, cookies or keys are injected. */
export default function Explorer(){
 const {navigate}=useWallet(),frame=useRef<HTMLIFrameElement>(null),channel=useRef(crypto.randomUUID()),[ready,setReady]=useState(false),[error,setError]=useState<unknown>(),[revision,setRevision]=useState(0);
 const send=useRef<(type:string,value?:unknown)=>void>(()=>{});
 useEffect(()=>{
  const node=frame.current;if(!node)return;let alive=true,started=false,lastActivity=0;const active=new Map<string,AbortController>();
  const post=(type:string,value?:unknown)=>{if(alive)node.contentWindow?.postMessage({channel:channel.current,type,value},'*');};send.current=post;
  const init=()=>{if(started)return;started=true;const storage:Record<string,string>={};for(const key of explorerStorageKeys){try{const v=localStorage.getItem(prefix+key);if(v!==null&&v.length<=262144)storage[key]=v;}catch{/* A session-only Explorer remains usable when public storage is unavailable. */}}post('init',{theme:explorerTheme(),storage});};
  const message=async(event:MessageEvent)=>{
   if(!alive||event.origin!=='null'||event.source!==node.contentWindow)return;
   const d=event.data;if(!d||d.channel!==channel.current)return;
   if(d.type==='hello'){init();return;}
   if(d.type==='ready'){setReady(true);return;}
   if(d.type==='error'){setError(Error('Explorer could not open: '+String(d.value).slice(0,500)));return;}
   if(d.type==='exit'){navigate('wallet');return;}
   if(d.type==='activity'){const now=Date.now();if(now-lastActivity>1000){lastActivity=now;wallet.touch();}return;}
   if(d.type==='storage'){
    const v=d.value;if(!v||!explorerStorageKey(v.key)||(v.value!==null&&(typeof v.value!=='string'||v.value.length>262144)))return;
    try{if(v.value===null)localStorage.removeItem(prefix+v.key);else localStorage.setItem(prefix+v.key,v.value);}catch{post('storage-error','Public Explorer preferences could not be saved.');}return;
   }
   if(d.type!=='read')return;
   let id:string|undefined;
   try{
    // Capture only a well-formed ID even when the policy later rejects the URL.
    if(typeof d.value==='string'&&d.value.length<=65536){const input=JSON.parse(d.value);if(typeof input.id==='string'&&/^\d{1,12}$/.test(input.id))id=input.id;}
    const r=explorerReadRequest(d.value);id=r.id;
    if(active.size>=16||active.has(id))throw Error('Explorer is busy. Please retry.');
    const controller=new AbortController();active.set(id,controller);const timer=setTimeout(()=>controller.abort(),35000);
    try{
     const response=await fetch(r.path,{method:r.method,body:r.body,signal:controller.signal,credentials:'omit',redirect:'error',cache:'no-store',headers:{accept:'application/json',...(r.method==='POST'?{'content-type':'application/json'}:{})}});
     if(!response.body)throw Error('Explorer response is unavailable.');
     const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0;
     while(true){const deadline=setTimeout(()=>controller.abort(),15000);let chunk:ReadableStreamReadResult<Uint8Array>;try{chunk=await reader.read();}finally{clearTimeout(deadline);}if(chunk.done)break;size+=chunk.value.length;if(size>8*1024*1024){controller.abort();throw Error('Explorer response too large.');}parts.push(chunk.value);}
     const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
     post('reply',{id,response:{status:response.status,body:new TextDecoder('utf-8',{fatal:true}).decode(bytes)}});
    }finally{clearTimeout(timer);active.delete(id);}
   }catch(e){if(id)post('reply',{id,response:{error:(e as Error).message}});}
  };
  window.addEventListener('message',message);const observer=new MutationObserver(()=>post('theme',explorerTheme()));observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  const timer=setTimeout(()=>{if(alive&&!started)setError(Error('Explorer could not open. Please retry.'));},20000);
  return()=>{alive=false;clearTimeout(timer);observer.disconnect();window.removeEventListener('message',message);for(const controller of active.values())controller.abort();active.clear();send.current=()=>{};};
 },[revision]);
 return <section className="explorer-host" data-explorer-host data-nft-artwork><header className="explorer-host-header"><Button className="icon icon-action" aria-label="Back" onClick={()=>send.current('back')}><Icon kind="back"/></Button><h1>Explorer</h1><Button className="secondary" onClick={()=>navigate('wallet')}>Back to Kaspire</Button></header>
  {error?<div className="explorer-host-error"><ErrorBox error={error}/><Button onClick={()=>{setError(undefined);setReady(false);channel.current=crypto.randomUUID();setRevision(n=>n+1);}}>Retry</Button></div>:<><iframe key={revision} ref={frame} title="Kaspire Explorer" sandbox="allow-scripts" referrerPolicy="no-referrer" src={'/assets/explorer/host.html?channel='+channel.current}/>{!ready&&<div className="explorer-host-loading" role="status"><progress aria-label="Loading Explorer"/></div>}</>}
 </section>;
}
