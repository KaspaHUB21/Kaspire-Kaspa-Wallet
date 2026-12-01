import {useEffect,useRef,useState} from 'react';
import {Link,useParams,useSearchParams} from 'react-router-dom';
import {node,readJson,State,useRead} from './nativeApi';
import {TransactionTokens} from './TokenFlow';
import {getWalletTransactions} from './services/api';
import {exactTokenAmount} from './amount';
import type {TokenTransaction} from './types/token';
import {transactionLink,transactionReadPath,isCoinbase} from './blockTransaction';
// Preserve JSON u64s before JS can round them. Only native-chain DTOs use this.
export function exactJson(raw:string):any{let out='',quoted=false,escape=false;for(let i=0;i<raw.length;){const c=raw[i]!;if(quoted){out+=c;i++;if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')quoted=false;continue;}if(c==='"'){quoted=true;out+=c;i++;continue;}if(c==='-'||/\d/.test(c)){const m=/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(raw.slice(i));if(m){const n=m[0];if(!/[.eE]/.test(n)&&!Number.isSafeInteger(Number(n)))out+=JSON.stringify(n);else out+=n;i+=n.length;continue;}}out+=c;i++;}return JSON.parse(out);}
export async function chainRead(path:string,signal?:AbortSignal){const r=await fetch(node+path,{signal});if(!r.ok)throw Error('Kaspa data unavailable ('+r.status+'). Please retry.');return exactJson(await r.text());}
export function rawAmount(v:unknown):bigint|null{if(typeof v==='number'&&!Number.isSafeInteger(v))return null;if(typeof v!=='string'&&typeof v!=='number')return null;return /^\d+$/.test(String(v))?BigInt(v):null;}
export function kas(v:unknown){const n=typeof v==='bigint'?v:rawAmount(v);if(n===null)return 'Unavailable';const a=n<0n?-n:n;return(n<0n?'-':'')+(a/100000000n).toLocaleString('en-US')+((a%100000000n)?'.'+String(a%100000000n).padStart(8,'0').replace(/0+$/,''):'')+' KAS';}
const addr=(v:any)=>String(v?.previous_outpoint_address??v?.script_public_key_address??v?.address??'');
const inputValue=(v:any)=>rawAmount(v?.previous_outpoint_amount??v?.amount??v?.value);
const outputValue=(v:any)=>rawAmount(v?.amount??v?.value);
export function movement(tx:any,address:string){let ins=0n,outs=0n,known=true;for(const i of tx.inputs??[]){if(!addr(i)||inputValue(i)===null)known=false;else if(addr(i)===address)ins+=inputValue(i)!;}for(const o of tx.outputs??[]){if(!addr(o)||outputValue(o)===null)known=false;else if(addr(o)===address)outs+=outputValue(o)!;}return known?outs-ins:null;}
export const txId=(t:any)=>String(t.transaction_id??t.transactionId??t.id??'');
const when=(t:any)=>{const n=Number(t.block_time??t.timestamp??0);return n?new Date(n<1e12?n*1000:n).toLocaleString():'Time unavailable';};
function Status({tx,observed=false}:{tx:any;observed?:boolean}){return <span className={tx.is_accepted===true?'tx-status accepted':'tx-status'}>{tx.is_accepted===true?'Accepted':tx.is_accepted===false?(observed?'Acceptance not confirmed':'Not accepted'):'Status unavailable'}</span>}
export function ChainBalance({address}:{address:string}){const [s,set]=useState<any>({loading:true,error:'',data:null}),[rev,retry]=useState(0);useEffect(()=>{const c=new AbortController();set({loading:true,error:'',data:null});chainRead('/addresses/'+encodeURIComponent(address)+'/balance',c.signal).then(data=>{if(!c.signal.aborted)set({loading:false,error:'',data})}).catch(e=>{if(!c.signal.aborted)set({loading:false,error:e.message,data:null})});return()=>c.abort()},[address,rev]);return <div className="kaspa-panel my-4 rounded-md p-5"><h2>Kaspa balance</h2><State state={{...s,retry:()=>retry(n=>n+1)}}/>{s.data?<strong>{kas(s.data.balance)}</strong>:null}</div>}
type ActivityPage<T>={rows:T[];next:string|null;partial?:boolean};
function useActivityFeed<T>(enabled:boolean,read:(cursor:string|null,signal:AbortSignal)=>Promise<ActivityPage<T>>,identity:(row:T)=>string,poll=0){
 const [state,set]=useState<{key:number;rows:T[];next:string|null;partial:boolean;loading:boolean;error:string}>({key:0,rows:[],next:null,partial:false,loading:enabled,error:''});
 const request=useRef<AbortController|null>(null),failed=useRef<string|null>(null),version=useRef(0),paginated=useRef(false);
 async function load(cursor:string|null,background=false){
  if(request.current||!enabled)return;
  const controller=new AbortController(),key=version.current;
  request.current=controller;
  if(!background)set(s=>({...s,loading:true,error:''}));
  const timer=window.setTimeout(()=>controller.abort(),15000);
  try{
   const page=await read(cursor,controller.signal);
   if(version.current!==key)return;
   if(controller.signal.aborted)throw Error('Source timed out.');
   if(cursor!==null)paginated.current=true;
   set(s=>{
    const merged=new Map(s.rows.map(row=>[identity(row),row]));
    for(const row of page.rows)merged.set(identity(row),row);
    return {key,rows:[...merged.values()],partial:page.partial===true,
      next:background&&paginated.current?s.next:page.next,loading:false,error:''};
   });
  }catch(error){
   if(version.current!==key)return;
   failed.current=cursor;
   set(s=>({...s,loading:false,error:controller.signal.aborted?'Source timed out. Retry to complete activity.':(error as Error).message}));
  }finally{clearTimeout(timer);if(request.current===controller)request.current=null;}
 }
 useEffect(()=>{
  if(!enabled)return;
  void load(null);
  const interval=poll?window.setInterval(()=>void load(null,true),poll):null;
  return()=>{version.current++;request.current?.abort();request.current=null;if(interval)clearInterval(interval);};
 },[enabled]);
 return {...state,retry:()=>void load(failed.current),more:()=>{if(state.next)void load(state.next);}};
}
const hex64=/^[a-f0-9]{64}$/;
export function kcc20ActivityTxId(row:TokenTransaction){
 const id=row.transaction_id??row.id?.split(':')[2];
 return typeof id==='string'&&hex64.test(id)?id:'';
}
export function ChainActivity({address,tokensOnly=false}:{address:string;tokensOnly?:boolean}){
 const native=useActivityFeed(!tokensOnly,async(cursor,signal)=>{
  const data=await chainRead('/addresses/'+encodeURIComponent(address)+'/full-transactions?'+new URLSearchParams({limit:'20',offset:cursor??'0',resolve_previous_outpoints:'light'}),signal);
  const rows=Array.isArray(data)?data:data.transactions;
  if(!Array.isArray(rows)||rows.some(row=>!hex64.test(txId(row))))throw Error('Invalid Kaspa transaction page.');
  return {rows,next:rows.length===20?String(Number(cursor??0)+20):null};
 },txId);
 const tokens=useActivityFeed(true,async(cursor,signal)=>{
  const result=await getWalletTransactions('krc20',address,cursor,'kcc20',signal),{transactions,next_cursor}=result.data;
  if(!Array.isArray(transactions)||transactions.some(row=>!kcc20ActivityTxId(row)||!/^kcc20-[a-f0-9]{64}$/.test(row.token_id)))throw Error('Invalid KCC20 transaction page.');
  return {rows:transactions,next:next_cursor,partial:result.source_mode!=='LIVE'};
 },row=>kcc20ActivityTxId(row)+':'+row.token_id,30000);
 const groups=new Map<string,{id:string;time:number;native?:any;tokens:TokenTransaction[]}>();
 for(const tx of native.rows){const n=Number(tx.block_time??tx.timestamp??0);const time=n&&n<1e12?n*1000:n;groups.set(txId(tx),{id:txId(tx),time:time||0,native:tx,tokens:[]});}
 for(const tx of tokens.rows){const id=kcc20ActivityTxId(tx),time=Date.parse(tx.timestamp)||0,group=groups.get(id)??{id,time,tokens:[]};group.tokens.push(tx);groups.set(id,group);}
 const rows=[...groups.values()].sort((a,b)=>b.time-a.time||a.id.localeCompare(b.id));
 return <section className="kaspa-panel my-5 rounded-md p-4">
  <h2 className="text-lg font-bold">{tokensOnly?'Transactions · KCC20':'Transactions · All Kaspa L1 activity'}</h2>
  {!tokensOnly?<><p className="text-sm text-kaspa-muted">Native transactions and indexed KCC20 owner changes</p><State state={native}/></>:null}
  <State state={tokens}/>{tokens.partial?<p role="status" className="text-sm text-kaspa-muted">KCC20 history is still being indexed. Recent transfers can appear later.</p>:null}
  {!rows.length&&!native.loading&&!tokens.loading&&!native.error&&!tokens.error?<p>{tokens.partial?'No indexed transactions to show yet.':'No transactions found.'}</p>:null}
  {rows.map(row=>{
   const tx=row.native,delta=tx?movement(tx,address):null,direction=delta===null?'unknown':delta>0n?'in':delta<0n?'out':'self',peers=tx?[...new Set((direction==='in'?(tx.inputs??[]):(tx.outputs??[])).map(addr).filter((a:string)=>a&&a!==address))] as string[]:[];
   return <article className={'chain-row '+direction} data-wallet-activity-tx={row.id} key={row.id}>
    <div className="flex flex-wrap justify-between gap-2"><span>{row.time?new Date(row.time).toLocaleString():'Time unavailable'}</span>{tx?<Status tx={tx}/>:<span>KCC20 · indexed</span>}</div>
    <Link to={'/tx/'+row.id} className="break-all text-kaspa-primary">{row.id}</Link>
    {tx?<div className="tx-value">{direction==='in'?'↓ +':direction==='out'?'↑ ':direction==='self'?'↔ ':''}{delta===null?'KAS amount unavailable':kas(delta)}</div>:null}
    {row.tokens.map(token=>{
     const side=token.wallet_direction??(token.to_wallet===address?(token.from_wallet===address?'self':'in'):token.from_wallet===address?'out':undefined);
     const amount=token.raw_amount!==undefined?exactTokenAmount(token.raw_amount,token.token_decimals??null):Number.isFinite(token.amount)?token.amount.toLocaleString('en-US',{maximumFractionDigits:20}):'Amount unavailable';
     return <div key={token.token_id} className="tx-value break-all" data-wallet-kcc20={token.token_id}>{side==='in'?'↓ +':side==='out'?'↑ −':side==='self'?'↔ ':''}{amount} {token.token_symbol??'KCC20'}</div>;
    })}
    {tx?<details><summary>{peers.length?peers.length+' counterparty address(es)':'Inputs / outputs'}</summary>{peers.map(a=><Link className="block break-all" key={a} to={'/wallet/krc20/'+encodeURIComponent(a)}>{a}</Link>)}<Link to={'/tx/'+row.id}>View transaction details</Link></details>:null}
   </article>;
  })}
  <div className="flex flex-wrap gap-3 mt-4">{!tokensOnly&&native.next?<button disabled={native.loading} onClick={native.more}>Load older Kaspa transactions</button>:null}{tokens.next?<button disabled={tokens.loading} onClick={tokens.more}>Load older KCC20 transfers</button>:null}</div>
 </section>;
}
function Coins({items,input}:{items:any[],input:boolean}){return <div data-tx-panel={input?'inputs':'outputs'} className={'kaspa-panel rounded-md p-4 coin-list '+(input?'out':'in')}><h2>{input?'Inputs':'Outputs'} ({items.length})</h2>{items.map((v,i)=>{const a=addr(v);return <article className="chain-row" key={i}><b>{input?'↑ ':'↓ '}{kas(input?inputValue(v):outputValue(v))}</b>{a?<Link className="block break-all" to={'/wallet/krc20/'+encodeURIComponent(a)}>{a}</Link>:<p>Address unavailable · script output</p>}{v.covenant?<p className="break-all">Covenant: {String(v.covenant.covenant_id??v.covenant.covenantId??'')}</p>:null}</article>})}</div>}
export function TransactionPage(){
 const {id=''}=useParams(),[query]=useSearchParams(),blocks=query.getAll('blockHash'),context=JSON.stringify(blocks),key=id+':'+context;
 const [state,set]=useState<any>({key:'',loading:true,error:'',data:null}),[revision,retry]=useState(0);
 useEffect(()=>{
  const c=new AbortController();set({key,loading:true,error:'',data:null});
  try{
   const path=transactionReadPath(id,blocks);
   chainRead(path,c.signal).then(data=>{
    if(txId(data)!==id.toLowerCase())throw Error('Transaction identity differs.');
    if(!c.signal.aborted)set({key,loading:false,error:'',data});
   }).catch(e=>{if(!c.signal.aborted)set({key,loading:false,error:e.message,data:null});});
  }catch(e){set({key,loading:false,error:(e as Error).message,data:null});}
  return()=>c.abort();
 },[id,context,revision]);
 const s=state.key===key?state:{loading:true,error:'',data:null},t=s.data,observed=blocks.length===1;
 const iv=t?.inputs?.map(inputValue),ov=t?.outputs?.map(outputValue),coinbase=!!t&&isCoinbase(t);
 const fee=iv?.every((v:any)=>v!==null)&&ov?.every((v:any)=>v!==null)?iv.reduce((a:bigint,b:bigint)=>a+b,0n)-ov.reduce((a:bigint,b:bigint)=>a+b,0n):null;
 return <section className="transaction-detail space-y-4">
  <div data-tx-panel="identity" className="kaspa-panel rounded-md p-4"><h1>Transaction</h1><p className="break-all my-3 font-mono text-xs">{id}</p><State state={{...s,retry:()=>retry(n=>n+1)}}/>{t?<><Status tx={t} observed={observed}/>{observed?<><p className="mt-3 text-xs text-kaspa-muted">Live block data can appear before the transaction index confirms acceptance.</p><button className="mt-3 min-h-11 rounded-md border border-kaspa-border px-3 text-sm" onClick={()=>retry(n=>n+1)}>Refresh transaction</button></>:null}</>:null}</div>
  {t?<><TransactionTokens tx={t}/><div data-tx-panel="summary" className="kaspa-panel rounded-md p-4">{coinbase?<h2 className="mb-3">Mining reward (coinbase)</h2>:null}<dl className="grid gap-4 sm:grid-cols-2"><div><dt className="text-xs text-kaspa-muted">Time</dt><dd className="mt-1">{when(t)}</dd></div><div><dt className="text-xs text-kaspa-muted">Network fee</dt><dd className="mt-1 font-bold">{coinbase?'Not applicable (coinbase)':fee!==null&&fee>=0n?kas(fee):'Unavailable'}</dd></div></dl></div><div className="grid items-start gap-4 md:grid-cols-2"><Coins input items={t.inputs??[]}/><Coins input={false} items={t.outputs??[]}/></div></>:null}
 </section>;
}
export function LookupPage(){
 const {id=''}=useParams(),s=useRead(node+'/blocks/'+encodeURIComponent(id)+'?includeTransactions=true');
 const ids=(s.data?.transactions??[]).map((t:any)=>txId(t)||t.verboseData?.transactionId).filter((v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/i.test(v));
 const block=s.data?.verboseData?.hash??id;
 return <section><h1>TX ID / Block hash</h1><p className="break-all">{id}</p><Link to={'/tx/'+id}>Look up transaction →</Link><h2 className="mt-5">Block</h2><State state={s}/>{s.data?<div className="kaspa-panel p-4"><p className="break-all">Hash: {block}</p><p>DAA score: {String(s.data.header?.daaScore??'Unavailable')}</p><p>Blue score: {String(s.data.verboseData?.blueScore??'Unavailable')}</p>{/^[a-f0-9]{64}$/i.test(block)?ids.map((tx:string)=><Link className="block break-all" key={tx} to={transactionLink(tx,block)}>{tx}</Link>):null}</div>:null}</section>;
}
