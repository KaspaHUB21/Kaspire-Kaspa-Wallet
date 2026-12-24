import {useEffect,useRef,useState} from 'react';
import {useWallet} from '../app/context';
import {wallet} from '../security/client';
import {Button,Card,Copy,Details,ErrorBox,Field,Form,Modal,Tabs,TechnicalDetails} from '../components/ui';
import {MarketReceipt,OrderSummary} from '../components/market-order';
import {checkMarketPayment} from '../services/market-confirmation';
import {publicationAttention} from '../services/dotk-listing';
import {dotkBareDisplayName,dotkDisplayName} from '../domain/dotk-orders';
import {formatAmount,parseAmount} from '../domain/amount';
import {dotkWritesPaused,dotkFreezeTitle,dotkFreezeNotice} from '../domain/dotk-freeze';
type Row=Record<string,any>;
const call=(action:string,args:Row={})=>wallet.call('market.dotk.'+action,args,600000);
const terminal=(state:string)=>['sold','cancelled'].includes(state);
const stateLabel=(state:string)=>({active:'Listed',pending:'Awaiting confirmation',sold:'Sold',cancelled:'Cancelled · name returned to seller',unavailable:'Verification unavailable'}[state]??'Checking listing');
export default function DotkMarket(){
 const {account}=useWallet(),[tab,setTab]=useState('browse'),[query,setQuery]=useState(''),[sort,setSort]=useState('recent'),[lengths,setLengths]=useState<number[]>([]),[limit,setLimit]=useState(12);
 const [rows,setRows]=useState<Row[]>([]),[dataTab,setDataTab]=useState('browse'),[states,setStates]=useState<Record<string,Row>>({}),[published,setPublished]=useState<Set<string>|null>(null),[publishing,setPublishing]=useState<string>(),[revision,setRevision]=useState(0),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>();
 const [detail,setDetail]=useState<Row>(),[listing,setListing]=useState<Row>(),[receipt,setReceipt]=useState<Row>(),[recovery,setRecovery]=useState<Row>(),[restoring,setRestoring]=useState(false);
 const generation=useRef(0),statusCache=useRef<Record<string,Row>>({}),reads=useRef(new Map<string,Promise<Row>>());
 const scope=account.wallet.id+':'+account.address+':'+account.epoch;
 useEffect(()=>()=>{generation.current++;},[]);
 async function run(task:()=>Promise<void>){if(busy)return;setBusy(true);setError(undefined);try{await task();}catch(e){setError(e);}finally{setBusy(false);}}
 async function load(){
  const current=++generation.current;setLoading(true);setError(undefined);setPublished(null);
  // Directory membership is independent of the search/filter and of local
  // recovery. An unavailable directory must not erase a seller's saved offers.
  const directory=call('browse',{q:''});
  void directory.then(async offers=>{
   if(current!==generation.current)return;setPublished(new Set(offers.map((row:Row)=>row.listingTxId)));
   const own=offers.filter((row:Row)=>row.terms?.seller===account.address);if(!own.length)return;
   if(tab==='history'&&own.length){setRows(old=>[...old,...own.filter((row:Row)=>!old.some(saved=>saved.listingTxId===row.listingTxId))]);setDataTab(tab);setRevision(current);}
   let local:Row[];try{local=await call('saved');}catch{return;}
   for(const offer of own.filter((row:Row)=>!local.some(saved=>saved.listingTxId===row.listingTxId))){
    if(current!==generation.current)return;
    try{await call('remember',{offer});if(current===generation.current&&tab==='history')setRows(old=>old.some(row=>row.listingTxId===offer.listingTxId)?old:[...old,offer]);}catch{/* Read-only verification can be retried; existing recovery is retained. */}
   }
  },e=>{if(current===generation.current)setError(e);});
  try{
   const result=await (tab==='browse'?directory:call(tab==='assets'?'owned':'saved'));
   if(current!==generation.current)return;statusCache.current={};reads.current.clear();setStates({});setRows(old=>tab==='history'?[...result,...old.filter(row=>row.terms?.seller===account.address&&!result.some((saved:Row)=>saved.listingTxId===row.listingTxId))]:result);setDataTab(tab);setRevision(current);
  }catch(e){if(current===generation.current)setError(e);}finally{if(current===generation.current)setLoading(false);}
 }
 useEffect(()=>{setRows([]);setLimit(12);void load();return()=>{generation.current++;};},[tab,scope]);
 const shown=(dataTab===tab?rows:[]).filter(row=>{
  if(tab==='browse'&&terminal(states[row.listingTxId]?.state))return false;
  const name=dotkBareDisplayName(row.terms?.name??row.name),length=[...name].length;
  return name.toLowerCase().includes(dotkBareDisplayName(query).toLowerCase())&&(!lengths.length||lengths.some(n=>n===0?length<=3:n===1?length>=4&&length<=6:n===2?length>=7&&length<=9:length>=10));
 }).sort((a,b)=>{
  if(tab==='history'){const group=(row:Row)=>states[row.listingTxId]?.state==='active'?0:terminal(states[row.listingTxId]?.state)?2:1;return group(a)-group(b)||rows.indexOf(b)-rows.indexOf(a);}
  return sort==='recent'?Number(b.listedAt??0)-Number(a.listedAt??0):sort==='high'?Number(b.terms?.priceSompi??0)-Number(a.terms?.priceSompi??0):Number(a.terms?.priceSompi??0)-Number(b.terms?.priceSompi??0);
 }).slice(0,limit);
 const visibleKey=shown.map(row=>row.listingTxId??row.name).join('|');
 useEffect(()=>{
  if(tab==='assets')return;let active=true,index=0;const entries=[...shown];
  // A new generation always schedules fresh checks, even if the same IDs
  // remain visible. In-flight work is reused within a generation only.
  void Promise.all(Array.from({length:Math.min(2,entries.length)},async()=>{
   while(active&&revision===generation.current&&index<entries.length){const offer=entries[index++],id=offer.listingTxId;if(!id||statusCache.current[id])continue;const key=revision+':'+id;
    let pending=reads.current.get(key);if(!pending){pending=call('status',{offer}).catch(()=>({state:'unavailable'}));reads.current.set(key,pending);}
    const result=await pending;if(!active||revision!==generation.current)return;statusCache.current[id]=result;setStates(old=>({...old,[id]:result}));
   }
  }));return()=>{active=false;};
 },[revision,visibleKey,tab]);
 async function transact(offer:Row,action:string){
  setDetail(undefined);const result=await call('operation',{action,offer});setReceipt({...result,action,venue:'dotk',kind:'dotk',listingTxId:offer.listingTxId});await load();
 }
 async function publish(offer:Row){
  if(publishing)return;setPublishing(offer.listingTxId);setError(undefined);
  try{await call('publish',{offer});setPublished(old=>new Set([...(old??[]),offer.listingTxId]));if(receipt?.offer?.listingTxId===offer.listingTxId)setReceipt(old=>({...old,published:true,status:'confirmed'}));}
  catch(e){setError(e);}finally{setPublishing(undefined);}
 }
 async function checkReceipt(){if(!receipt)throw Error('No saved marketplace payment.');const id=receipt.transactionId,result=await checkMarketPayment(receipt);setReceipt(old=>old?.transactionId===id?result:old);return result;}
 function closeReceipt(){if(receipt?.action==='list'&&!receipt.published&&tab!=='history')setTab('history');else void load();setReceipt(undefined);}
 return <><h2>dot.k Market</h2>{dotkWritesPaused&&<Card><strong>{dotkFreezeTitle}</strong><p>{dotkFreezeNotice}</p></Card>}<Tabs values={[{id:'browse',label:'Browse'},{id:'assets',label:'My assets'},{id:'history',label:'My listings'}]} value={tab} onChange={value=>{if(!busy&&!publishing)setTab(value);}}/>
 <Form onSubmit={load}><Field label="Search .k name" value={query} onChange={e=>{setQuery(e.target.value);setLimit(12);}}/><label className="field"><span>Sort offers</span><select value={sort} onChange={e=>{setSort(e.target.value);setLimit(12);}}><option value="recent">Most recent listings</option><option value="low">Price: low to high</option><option value="high">Price: high to low</option></select></label><Button className="secondary" disabled={busy||!!publishing}>Search</Button></Form>
 <Card><details><summary>Name length</summary>{['1–3 characters','4–6 characters','7–9 characters','10 or more characters'].map((label,i)=><label className="check" key={label}><input type="checkbox" checked={lengths.includes(i)} onChange={e=>{setLimit(12);setLengths(old=>e.target.checked?[...old,i]:old.filter(n=>n!==i));}}/>{label}</label>)}</details></Card>
 {tab==='history'&&<><Button className="secondary full-action" disabled={busy||!!publishing} onClick={()=>setRestoring(true)}>Restore listing recovery code</Button>{!dotkWritesPaused&&<Card><p>Cancel a listing first to change its price. Once cancellation is confirmed, refresh My assets and list again. Recovery entries stay on this device even after a sale or cancellation.</p></Card>}</>}
 <ErrorBox error={error}/>{(busy||loading)&&<p role="status">Loading marketplace…</p>}
 {shown.map((offer,i)=>{const id=offer.listingTxId,status=states[id]?.state??'checking',mine=offer.terms?.seller===account.address,done=terminal(status);return <Card key={id??i}><h3>{dotkDisplayName(offer.terms?.name??offer.name)}</h3><Details value={tab==='assets'?{Status:'Owned'}:{Price:formatAmount(offer.terms.priceSompi,8)+' KAS',Status:stateLabel(status)}}/>
 {states[id]?.transactionId&&<p className="mono break">Transaction: {states[id].transactionId}</p>}
 {dotkWritesPaused?mine&&!done&&<Button className="secondary" onClick={()=>setRecovery(offer)}>Recovery code</Button>:tab==='assets'?<Button className="secondary" disabled={busy} onClick={()=>setListing(offer)}>List asset</Button>:mine?<>
 {!done&&<div className="actions"><Button className="secondary" disabled={busy} onClick={()=>setRecovery(offer)}>Recovery code</Button><Button className="secondary" disabled={busy||!!publishing||published?.has(id)===true} onClick={()=>void publish(offer)}>{published?.has(id)?'Published':publishing===id?'Publishing…':'Publish'}</Button><Button className="secondary" disabled={busy||!!publishing||status!=='active'} onClick={()=>void run(()=>transact(offer,'cancel'))}>Cancel listing</Button></div>}
 {!done&&published?.has(id)===false&&<p className="muted">Offer not published: tap Publish under My listings to make it visible in Browse. Do not create another listing.</p>}
 </>:<Button className="secondary" disabled={busy||status!=='active'} onClick={()=>void run(async()=>{const fresh=await call('status',{offer});setStates(old=>({...old,[id]:fresh}));if(fresh.state!=='active')throw Error(fresh.state==='unavailable'?'Listing verification is temporarily unavailable. No purchase was started.':'This listing is '+fresh.state+'. No purchase was started.');setDetail({...offer,status:'Listed'});})}>View order</Button>}
 </Card>;})}
 {!error&&!loading&&!shown.length&&<p>{tab==='assets'?'No dot.k names found for this address':tab==='history'?'No saved listings':'No offers found'}</p>}
 {rows.length>limit&&<Button className="secondary full-action" onClick={()=>setLimit(n=>n+12)}>Load more</Button>}
 {detail&&<Modal title="Order details" presentation="page" onClose={()=>setDetail(undefined)}><OrderSummary row={detail} kind="dotk"/><Button className="full-action" disabled={busy} onClick={()=>void run(()=>transact(detail,'buy'))}>Review purchase</Button><TechnicalDetails value={detail}/></Modal>}
 {listing&&<Modal title="Create listing" onClose={()=>setListing(undefined)}><h3>{dotkDisplayName(listing.name)}</h3><p>The name will be locked in a sale covenant. You receive 97.9% of the price. Listing and cancellation cost a network fee. A separate 1 KAS sale reserve is returned to you on sale or cancellation.</p><Form onSubmit={async data=>{const selected=listing,price=parseAmount(String(data.get('price')),8);if(price<1000000000n||price>9000000000000000n)throw Error('Listing price must be between 10 and 90,000,000 KAS.');setListing(undefined);await run(async()=>{const result=await call('operation',{action:'list',asset:selected,priceSompi:String(price)});setReceipt({...result,action:'list',kind:'dotk',venue:'dotk'});await load();});}}><Field name="price" label="Gross price in KAS" inputMode="decimal" required/><p className="muted">Marketplace minimum: 10 KAS</p><Button>Review listing</Button></Form></Modal>}
 {receipt&&(receipt.action==='list'?<Modal title={receipt.published?'Listed for sale':'Publication needs attention'} presentation="page" onClose={closeReceipt}><h2>{receipt.published?'Listed for sale':'Publication needs attention'}</h2><Card><p>{receipt.published?'Your name is listed in Browse. No further action is required.':receipt.submissionUncertain?'The signed listing is saved, but submission could not be confirmed. Open My listings and use Publish only after confirmation. Check the saved signing journal before doing anything else. Do not create another listing.':publicationAttention}</p><p className="mono break">{receipt.transactionId}</p><Copy value={receipt.transactionId} label="Copy ID"/></Card><TechnicalDetails value={receipt}/><Button className="full-action" onClick={closeReceipt}>{receipt.published?'Done':'Open My listings'}</Button></Modal>:<MarketReceipt row={receipt} title="dot.k Market" onClose={closeReceipt} onCheck={checkReceipt}/>)}
 {recovery&&<Modal title="Save listing recovery code" onClose={()=>setRecovery(undefined)}><p>Keep this public listing code alongside your wallet backup. Together with your wallet it lets you cancel if the marketplace directory is unavailable. It contains no private key. The name is not locked until you submit.</p><pre className="dotk-recovery-code">{JSON.stringify(recovery)}</pre><Copy value={JSON.stringify(recovery)} label="Copy recovery code"/></Modal>}
 {restoring&&<Modal title="Restore listing recovery code" onClose={()=>setRestoring(false)}><Form onSubmit={async data=>{await call('restore',{code:String(data.get('code'))});setRestoring(false);await load();}}><label className="field"><span>Listing JSON — never enter a seed or private key</span><textarea name="code" rows={6} maxLength={8192} required/></label><Button>Restore</Button></Form></Modal>}
 </>;
}
