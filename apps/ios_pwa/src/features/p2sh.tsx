import {useEffect,useRef,useState} from 'react';
import '../themes/p2sh.css';
import {useWallet} from '../app/context';
import {wallet} from '../security/client';
import {Button,Card,Details,ErrorBox,Field,Tabs} from '../components/ui';
import {Icon} from '../components/icon';
import {PaymentRequest} from '../components/payment-request';
import {SettingsBackup} from '../components/settings-backup';
import {P2shReview} from '../components/p2sh-review';
import {formatAmount} from '../domain/amount';
import {p2shIntro,p2shSeparate,p2shRecovery,p2shExposure,p2shAccept,p2shHdRequired,p2shPending,p2shPreserved,p2shError,p2shDecimal} from '../domain/p2sh';
type Row=Record<string,any>;
function Introduction(){return <><p>{p2shIntro}</p><p>{p2shSeparate}</p><details><summary>KIP-22 recovery details</summary><p className="p2sh-descriptor">KIP-22 · PR #48<br/>Descriptor: kip22-p2sh-v1<br/>Derivation: m/22'/111111'/0'/branch/index<br/>Receive branch 0 · change branch 1 · discovery gap 20.<br/>Redeem script: &lt;x-only public key&gt; OP_CHECKSIG.</p><p>{p2shRecovery}</p><p>{p2shExposure}</p></details></>;}
export function P2sh(){
 const {account,privacy}=useWallet();
 // The parent key remounts this view for every wallet/account/network context.
 const [accepted,setAccepted]=useState(false),[tab,setTab]=useState('receive'),[data,setData]=useState<Row>(),[error,setError]=useState(''),[review,setReview]=useState<Row>(),[busy,setBusy]=useState(false),[stage,setStage]=useState(''),[completed,setCompleted]=useState(false),[recipient,setRecipient]=useState(''),[amount,setAmount]=useState(''),[max,setMax]=useState(false),[backup,setBackup]=useState(false),[notice,setNotice]=useState('');
 const running=useRef(false),mounted=useRef(true),eligible=account.wallet.kind==='mnemonic'&&account.network==='mainnet';
 useEffect(()=>{mounted.current=true;const progress=(event:Event)=>{if(running.current)setStage(String((event as CustomEvent).detail));};wallet.addEventListener('progress',progress);return()=>{mounted.current=false;wallet.removeEventListener('progress',progress);};},[]);
 async function command(command:string,args:Row={}){
  if(running.current||!eligible)return;running.current=true;setBusy(true);setError('');setNotice('');
  const checking=['p2shRefresh','p2shReceive','p2shPrepare'].includes(command);
  if(checking){setData(old=>old?{...old,balanceSompi:null,receiveAddress:undefined}:old);setReview(undefined);setStage('Checking account · 0 addresses');}
  else setStage(command==='p2shSubmit'?'Authorizing and sending payment…':'Checking the saved payment…');
  try{
   const result=await wallet.call<Row>('p2sh',{command,...args},600000);if(!mounted.current)return;
   if(command==='p2shPrepare'){setReview(result);setData(old=>({...old,balanceSompi:result.balanceSompi,receiveAddress:undefined}));if(max)setAmount(formatAmount(String(result.review.amountSompi),8).replaceAll(',',''));}
   else if(result.confirmed===true||result.payment?.confirmed===true){setCompleted(true);setData(undefined);setReview(undefined);setAmount('');}
   else{setData(result);setCompleted(false);if(result.activityError)setError('Activity lookup unavailable: '+result.activityError);}
   return result;
  }catch(e){if(mounted.current){setReview(undefined);setData(old=>old?{...old,balanceSompi:null,receiveAddress:undefined}:old);setError(p2shError(e));
   // Read only the durable journal after an interrupted signature/broadcast.
   // Never retry a payment or generate a replacement in this catch path.
   try{const saved=await wallet.call<Row>('p2sh',{command:'p2shState'});if(mounted.current&&saved.pending)setData({pending:saved.pending});}catch{/* Keep the original failure; recovery remains encrypted. */}
  }}finally{running.current=false;if(mounted.current){setBusy(false);setStage('');}}
 }
 const pending=data?.pending,balance=data?.balanceSompi!=null?formatAmount(String(data.balanceSompi),8)+' KAS':'Unavailable';
 async function copyTransaction(id:string){try{await navigator.clipboard.writeText(id);setNotice('Transaction ID copied');}catch(e){setError(p2shError(e));}}
 return <section className="p2sh-account"><div className="top-line"><h2 className="screen-title">P2SH account</h2><Button type="button" className="icon secondary" aria-label="Refresh account" disabled={!accepted||busy||completed} onClick={()=>void command('p2shRefresh')}><Icon kind="refresh"/></Button></div>
 {!accepted?<Card><Introduction/>{!eligible?<><h3>Seed-based HD wallet required</h3><p>{p2shHdRequired}</p></>:<label className="p2sh-consent"><input type="checkbox" checked={false} onChange={()=>{setAccepted(true);void command('p2shRefresh');}}/><span>{p2shAccept}</span></label>}</Card>:<Card><details><summary>Recovery and key exposure</summary><Introduction/></details></Card>}
 <ErrorBox error={error}/>{error&&!error.includes(p2shPreserved)&&<p>{p2shPreserved}</p>}{notice&&<p role="status">{notice}</p>}{busy&&<div className="p2sh-progress" role="status"><progress/><p>{stage}</p></div>}
 {completed?<Card><h3>Payment confirmed by the Kaspire node.</h3><Button className="full-action" disabled={busy} onClick={()=>void command('p2shRefresh')}>Return to account</Button></Card>:accepted&&<>
 {pending?<Card><h3>Confirming payment</h3><p>{p2shPending}</p><p className="mono break">{pending.transactionId}</p><Button className="full-action" disabled={busy} onClick={()=>void command('p2shResume')}>Check payment status</Button></Card>:<>
 {data&&<Tabs values={[{id:'receive',label:'Receive'},{id:'send',label:'Send'},{id:'activity',label:'Activity'}]} value={tab} disabled={busy} onChange={value=>{setTab(value);setReview(undefined);if(value==='activity'&&data.activityError)setError('Activity lookup unavailable: '+data.activityError);document.querySelector('.app-content')?.scrollTo({top:0});}}/>}
 {tab==='receive'&&data&&<><Card><h3>Separate KAS account balance</h3><p className="p2sh-balance">{privacy?'•••••• KAS':balance}</p><p>This balance is not part of your ordinary wallet balance.</p><Button className="secondary full-action" disabled={busy} onClick={()=>setBackup(true)}>Save encrypted recovery backup</Button></Card><h2>Receive KAS</h2><p>P2SH address · public key not published by this account</p>{data.receiveAddress&&!busy&&<PaymentRequest key={data.receiveAddress} address={data.receiveAddress}/>}<Button className="secondary full-action" disabled={busy||data.balanceSompi==null} onClick={()=>void command('p2shReceive',{fresh:true})}>Generate fresh receive address</Button></>}
 {tab==='send'&&data&&<><h2>Send KAS</h2><p>The native Rust core independently verifies UTXOs, outputs, change, fee and the approved review hash.</p><form onSubmit={event=>{event.preventDefault();void command('p2shPrepare',{recipient,amount:p2shDecimal(amount),sendAll:max});}}><fieldset disabled={busy}><Field label="Address / KNS / .k name" placeholder="Long press to paste" value={recipient} required autoComplete="off" spellCheck={false} onChange={e=>{setRecipient(e.target.value);setReview(undefined);}}/><div className="p2sh-amount"><Field label={max?'Amount (Max)':'Amount'} placeholder={max?'All spendable KAS':''} inputMode="decimal" value={amount} readOnly={max} required={!max} onChange={e=>{setAmount(e.target.value);setReview(undefined);}}/><span>KAS</span><Button type="button" className="secondary" onClick={()=>{setMax(!max);setAmount('');setReview(undefined);}}>{max?'Cancel':'Max'}</Button></div><p>Available: {privacy?'•••••• KAS':balance}</p>{max&&<p>The network fee is deducted automatically. Review shows the exact amount; no change output is created.</p>}<Card><Details value={{Network:'Kaspa Mainnet',Fee:'Live node estimate',Signer:'Rusty Kaspa v2.1.0'}}/></Card><Button className="full-action">Review transaction</Button></fieldset></form>{review&&<><P2shReview review={review.review}/><Button className="full-action" disabled={busy} onClick={()=>void command('p2shSubmit',{id:review.id})}>Authenticate, sign and send</Button></>}</>}
 {tab==='activity'&&data&&<><h2>Account activity</h2>{!data.activityError&&!data.activity?.length&&!busy&&<p>No confirmed activity found.</p>}{(data.activity??[]).map((row:Row)=><Card key={row.transactionId}><div className="row"><Icon kind={row.incoming?'receive':'send'}/><strong className="grow">{privacy?'••••••':formatAmount(String(row.amountSompi),8)} KAS</strong><Button type="button" className="secondary" title="Copy transaction ID" onClick={()=>void copyTransaction(row.transactionId)}>Copy transaction ID</Button></div><p className="mono break">{row.transactionId}</p></Card>)}{data.historyHasMore&&<><p>Older transactions are available. History is not complete yet.</p><Button className="secondary full-action" disabled={busy} onClick={()=>void command('p2shHistoryMore')}>Load more</Button></>}</>}
 </>}
 </>}
 {backup&&<SettingsBackup action="exportEncryptedBackup" onClose={()=>setBackup(false)} onNotice={setNotice}/>}
 </section>;
}
