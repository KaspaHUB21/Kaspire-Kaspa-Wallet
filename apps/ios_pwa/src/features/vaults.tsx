import {useEffect,useRef,useState,type ReactNode} from 'react';
import {useWallet} from '../app/context';
import {Button,Card,ErrorBox,Field,Form,Modal,download} from '../components/ui';
import {Icon,type IconKind} from '../components/icon';
import {VaultLine,VaultReview,vaultAmount,vaultKind} from '../components/vault-review';
import {wallet} from '../security/client';
import {PullRefresh} from '../components/pull-refresh';

type Row=Record<string,any>;
type Item={record:Row;pending?:Row;role:'owner'|'beneficiary'|'other'};
type Notice={title:string;text:string;button?:string;tx?:string};
type Draft={id:string;review:Row;needsPassword?:boolean;hasOpeningFile?:boolean;hasBackup?:boolean};
const durations=[[3000,'5 minutes (for tests)'],[36000,'1 hour'],[864000,'1 day'],[6048000,'7 days'],[25920000,'30 days'],[51840000,'60 days'],[77760000,'90 days'],[155520000,'180 days'],[315360000,'365 days']] as const;
const recoveryHelp='New Time Lock opening files use Argon2id, XChaCha20-Poly1305, ML-KEM-1024 and ML-DSA-87. Kaspire stores only the encrypted file. A strong password and an external backup are mandatory; the wallet seed alone is not enough. Dead Man’s Switch uses public recovery metadata and needs no opening-file password. Existing vault rules are unchanged. Wallet signatures remain Schnorr, not post-quantum signatures.';
const types=[
 ['timeLock','Lock KAS until a chosen DAA score. Release to the fixed owner address after maturity.','timelockedvault.png','lock'],
 ['deadManSwitch','Keep control with Owner Pulses. The beneficiary can claim only after the configured inactivity period.','deadmansswitch.png','heart'],
] as const;
const action=(command:string,args:Row={})=>wallet.call('market.vault',{command:'covenantVault'+command,...args},600000);
const status=(i:Item)=>i.pending?(i.pending.submitted?'Awaiting confirmation':'Transaction incomplete'):i.record.status==='pending'?'Checking vault state':i.record.status;
const activeLock=(r:Row)=>r.terms.kind==='timeLock'&&!!r.terms.openingHash;
const passwordField=(confirm=false)=><><Field name="password" label="Recovery file password" type="password" minLength={12} maxLength={256} autoComplete={confirm?'new-password':'off'} required/>{confirm&&<Field name="confirmation" label="Repeat recovery file password" type="password" minLength={12} maxLength={256} autoComplete="new-password" required/>}</>;
async function passwordCall(command:string,values:Row,data:FormData,form:HTMLFormElement,confirm=false){
 const p=String(data.get('password')??'');
 if(confirm&&p!==data.get('confirmation'))throw Error('Recovery passwords do not match.');
 const raw=new TextEncoder().encode(p),bytes=Array.from(raw);
 try{return action(command,{...values,password:bytes});}
 finally{raw.fill(0);bytes.fill(0);form.reset();}
}
async function fileText(file:File){
 if(!file||file.size<2||file.size>512*1024)throw Error('Choose a vault recovery file of at most 512 KiB.');
 return file.text();
}
function VaultButton({icon,children,...props}:React.ButtonHTMLAttributes<HTMLButtonElement>&{icon:IconKind;children:ReactNode}){
 return <Button type="button" {...props} className={'vault-action '+(props.className??'')}><Icon kind={icon}/>{children}</Button>;
}
function VaultHeader(){
 return <section className="vault-intro">
  <p className="vault-eyebrow">KASPA L1 · NON-CUSTODIAL · COVENANT ENFORCED</p>
  <h2>Your money.<br/>Your rules.</h2>
  <p className="vault-lead">Programmable self-custody and true sovereignty. Secured by covenant logic and Kaspa consensus.</p>
  <div className="vault-promises">{['Your keys stay in your wallet','Rules enforced on Kaspa L1','Portable recovery path'].map(v=><span key={v}>{v}</span>)}</div>
 </section>;
}
function importNotice(result:Row):Notice{
 const i=result.item as Item,base=result.added?'Recovery metadata was saved.':'This vault was already saved. No duplicate was added and its newer local record was preserved.';
 if(!result.checked)return {title:'Recovery saved · status unavailable',text:base+' The current on-chain status could not be checked. This does not confirm an active vault or restore funds. Keep the recovery file and use Refresh vaults to retry.\n\n'+result.error,button:'View saved vault'};
 if(i.record.status==='opened')return {title:'Vault already opened',text:base+' This vault has already been opened and is hidden from the active overview. Importing it cannot restore spent funds.',button:'Return to vaults'};
 if(i.pending)return {title:'Saved vault transaction preserved',text:base+' The saved transaction was not replaced, signed again or submitted by this import.',button:'View saved vault'};
 if(i.record.status==='locked')return {title:result.added?'Active vault confirmed':'Vault already saved',text:base+' A confirmed spendable vault output was found. Opening still requires the appropriate wallet, covenant conditions and a separate approval.',button:'View saved vault'};
 return {title:'Recovery saved · status unconfirmed',text:base+' No confirmed spendable output or verified opening was found. The vault may be pending or the node history may be incomplete. No active vault or payout is assumed. Use Refresh vaults to check again.',button:'View saved vault'};
}
function Countdown({deadline,daa}:{deadline:number;daa?:{score:number;at:number}}){
 const [now,setNow]=useState(Date.now());useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
 const remaining=daa&&deadline?Math.max(0,Math.floor((deadline-daa.score-Math.floor((now-daa.at)/100))/10)):undefined;
 return <>{remaining===undefined?'Refresh to confirm the vault output':remaining===0?'Unlock DAA reached — refresh before opening':`${Math.floor(remaining/86400)}d ${Math.floor(remaining/3600)%24}h ${Math.floor(remaining/60)%60}m ${remaining%60}s`}</>;
}
export default function Vaults({banner}:{banner?:ReactNode}){
 const {account,navigate}=useWallet();
 const [items,setItems]=useState<Item[]>(),[selected,setSelected]=useState(''),[kind,setKind]=useState(''),[draft,setDraft]=useState<Draft>();
 const [name,setName]=useState(''),[amount,setAmount]=useState('1'),[beneficiary,setBeneficiary]=useState(''),[duration,setDuration]=useState(864000),[deadline,setDeadline]=useState('');
 const [daa,setDaa]=useState<{score:number;at:number}>(),[busy,setBusy]=useState(''),[error,setError]=useState<unknown>(),[notice,setNotice]=useState<Notice>();
 const [modal,setModal]=useState<'seal'|'backup'|'open'|'legacyExport'|'import'|''>(''),[backup,setBackup]=useState<{file:string;name:string;verified:boolean}>(),[importFile,setImportFile]=useState<{file:string;encrypted:boolean}>();
 const [clock,setClock]=useState(Date.now());
 const live=useRef(false),operation=useRef(false),data=useRef<Item[]>([]),picker=useRef<HTMLInputElement>(null),scroll=useRef<HTMLDivElement>(null),homeInit=useRef(false);
 const current=items?.find(row=>row.record.covenantId===selected);
 const estimated=daa?daa.score+Math.floor((clock-daa.at)/100):0;
 const openedDeadline=current?(current.record.terms.kind==='timeLock'?Number(current.record.terms.limitDaa):current.record.lastConfirmedCell?Number(current.record.lastConfirmedCell.blockDaaScore)+Number(current.record.terms.limitDaa):0):0;
 const canOpen=openedDeadline>0&&estimated>openedDeadline&&current?.record.status==='locked'&&!current.pending;
 function publish(next:Item[]){if(live.current){data.current=next;setItems(next);}}
 async function cached(){const rows:Item[]=await action('Saved');publish(rows);return rows;}
 async function refreshVaults(pendingOnly=false,withDaa=true,cid?:string,includeOpened=false){
  const update=action('Refresh',{pendingOnly,covenantId:cid,includeOpened});
  const da=withDaa?action('Daa').then(score=>{if(live.current)setDaa({score,at:Date.now()});}):undefined;
  const [r,d]=await Promise.allSettled([update,da]);
  if(r.status==='fulfilled'){publish(r.value.items);if(r.value.error)throw Error(r.value.error);}
  else throw r.reason;
  if(d.status==='rejected')throw d.reason;
 }
 async function run(label:string,task:()=>Promise<unknown>){
  if(operation.current)return;
  operation.current=true;setBusy(label);setError(undefined);
  try{await task();}catch(e){if(live.current)setError(e);}
  finally{operation.current=false;if(live.current)setBusy('');}
 }
 useEffect(()=>{
  live.current=true;
  if(account.network!=='mainnet')return()=>{live.current=false;};
  function refresh(pendingOnly:boolean,withDaa:boolean){
   if(document.visibilityState!=='visible')return;
   void run('Checking vaults…',()=>refreshVaults(pendingOnly,withDaa));
  }
  void run('Checking vaults…',async()=>{
   await cached();
   if(!homeInit.current){
    homeInit.current=true;const restored:Draft|null=await action('RestoreDraft');
    if(restored&&live.current){
     const t=restored.review.terms;
     setKind(t.kind);setName(t.name);setBeneficiary(t.beneficiary);setAmount(vaultAmount(restored.review.amountSompi).replaceAll(',','').replace(' KAS',''));
     setDeadline(String(t.kind==='timeLock'?t.limitDaa:t.limitDaa+restored.review.currentDaa));setDraft(restored);
     await exportFile(restored);
    }
   }
   await refreshVaults();
  });
  const fast=setInterval(()=>{if(data.current.some(i=>i.pending||i.record.status==='pending'))refresh(true,false);},5000);
  const slow=setInterval(()=>refresh(false,true),30000);
  const ticker=setInterval(()=>{if(document.visibilityState==='visible')setClock(Date.now());},1000);
  const visible=()=>refresh(false,true);
  const changed=(event:Event)=>{const r=(event as CustomEvent).detail;if(r.walletId===account.wallet.id&&r.address===account.address&&r.epoch===account.epoch)publish(r.items);};
  document.addEventListener('visibilitychange',visible);wallet.addEventListener('resume',visible);wallet.addEventListener('vaults.changed',changed);
  return()=>{live.current=false;clearInterval(fast);clearInterval(slow);clearInterval(ticker);document.removeEventListener('visibilitychange',visible);wallet.removeEventListener('resume',visible);wallet.removeEventListener('vaults.changed',changed);};
 },[account.network]);
 useEffect(()=>{scroll.current?.closest('.app-content')?.scrollTo({top:0});},[kind,selected]);
 function cancelDraft(){
  if(draft)void action('Cancel',{id:draft.id}).catch(()=>{/* Lock clears all live approvals. */});
  setDraft(undefined);setBackup(undefined);
 }
 function home(){cancelDraft();setKind('');setSelected('');setModal('');setError(undefined);}
 function start(k:string){
  home();setKind(k);setName(vaultKind(k));setAmount('1');setBeneficiary('');setDuration(864000);setDeadline(estimated?String(estimated+864000):'');
  if(!estimated)void run('Checking network DAA…',async()=>{const score=await action('Daa');setDaa({score,at:Date.now()});setDeadline(String(score+864000));});
 }
 async function exportFile(d?:Draft,promise?:Promise<Row>){
  const exported=await (promise??action('Export',d?{id:d.id}:{covenantId:selected}));
  if(!live.current)return;
  const filename=exported.filename;
  // Set the next screen before handing off to Files. The worker stores this
  // encrypted unsigned draft before returning the file, even across a lock.
  if(d){
   setDraft({...d,hasBackup:true});setBackup({file:exported.envelope,name:filename,verified:false});setModal('backup');
  }else{
   setModal('');setNotice({title:'Export recovery',text:filename+'\n\nKeep a separate copy. '+(current?.record.terms.kind==='deadManSwitch'?'This file is public recovery metadata; no password is required.':'Keep the password safe. The file never contains your wallet seed or private key.'),button:'Back to vault'});
  }
  // iOS may discard a synthetic download after asynchronous encryption or
  // transfer focus out of a standalone PWA. Use the explicit backup button
  // for creation and never auto-download again when that screen is restored.
  if(!d)download(filename,exported.envelope);
 }
 async function finish(receipt:Row){
  setSelected(receipt.covenantId);setKind('');setDraft(undefined);setModal('');setBackup(undefined);
  let confirmed=receipt.confirmed;await cached();
  for(let i=0;!confirmed&&i<8&&live.current;i++){
   try{await refreshVaults(true,false,receipt.covenantId);}catch{break;}
   const item=data.current.find(x=>x.record.covenantId===receipt.covenantId);
   confirmed=!!item&&!item.pending;
   if(!confirmed&&i<7)await new Promise(r=>setTimeout(r,2000));
  }
  if(live.current)setNotice(confirmed
   ?{title:'Vault transaction confirmed',text:'The Kaspire node confirmed the transaction.',tx:receipt.transactionId}
   :{title:'Transaction not yet confirmed',text:'The signed transaction is safely saved, but the action is not complete yet. Kaspire will keep checking automatically. Resume only this transaction; do not create a replacement.',tx:receipt.transactionId,button:'View pending vault'});
 }
 async function submit(d:Draft,promise:Promise<Row>){
  setModal('');setSelected(d.review.covenantId);
  try{await finish(await promise);}
  finally{if(live.current){const saved=await cached();if(saved.some(i=>i.record.covenantId===d.review.covenantId)){setKind('');setDraft(undefined);setBackup(undefined);}}}
 }
 async function importSaved(promise:Promise<Row>){
  const result=await promise;
  setModal('');setImportFile(undefined);setKind('');setSelected(result.item.record.status==='opened'?'':result.item.record.covenantId);
  await cached();setNotice(importNotice(result));
 }
 function importPick(){picker.current?.click();}
 async function prepareSpend(v:string){
  const result=await action('Prepare',{action:v,covenantId:selected});
  setDraft(result);setModal('open');
 }
 const pending=(items??[]).filter(i=>i.pending&&(!current||current===i)),shown=(items??[]).filter(i=>i.pending||i.record.status!=='opened');
 const refresh=()=>run('Checking vaults…',()=>refreshVaults(false,true,undefined,true));
 return <div className="vault-shell">
  <PullRefresh header={<>{banner}<header className="vault-top">
   <Button className="icon-action" aria-label="Back to wallet" onClick={()=>{home();navigate('wallet');}}><Icon kind="back"/></Button>
   <h1>Kaspire Covenant Vaults</h1>
   <Button className="icon-action" aria-label="Vault overview" disabled={!!busy} onClick={home}><Icon kind="home"/></Button>
   <Button className="icon-action" aria-label="Refresh" disabled={!!busy||account.network!=='mainnet'} onClick={()=>void refresh()}><Icon kind="refresh"/></Button>
  </header></>} onRefresh={refresh}>
  <div ref={scroll} className="vault-screen">
  {account.network!=='mainnet'?<Card className="vault-panel"><p>Covenant vaults require Kaspa Mainnet. Switch back before continuing.</p></Card>:<>
   {!kind&&pending.map(i=><Card className="vault-panel vault-pending" key={i.record.covenantId}>
    <h2>{i.pending?.submitted?'Awaiting node confirmation':'Action required · Transaction incomplete'}</h2>
    <p>{i.pending?.submitted?'The transaction was submitted, but is not confirmed yet. Kaspire checks automatically. Do not create a replacement vault.':'A signed transaction is saved. Vault creation or the requested action is NOT complete. Retry this exact transaction; do not create a second vault.'}</p>
    <VaultButton icon="refresh" disabled={!!busy} onClick={()=>void run('Resuming saved transaction…',async()=>{setSelected(i.record.covenantId);await finish(await action('Resume',{covenantId:i.record.covenantId}));})}>Resume saved transaction</VaultButton>
   </Card>)}
   <VaultHeader/>
   {busy&&<progress className="vault-progress" aria-label={busy}/>}
   {!!error&&<><ErrorBox error={error}/><p>Saved vaults and recovery records are preserved.</p></>}
   {kind?<><Card className="vault-panel"><h2>{vaultKind(kind)}</h2><Form onSubmit={async()=>run('Preparing vault…',async()=>setDraft(await action('Prepare',{action:'create',kind,name,amount,beneficiary,deadline})))}>
    <Field label="Vault name" value={name} disabled={!!busy} maxLength={80} onChange={e=>{setName(e.target.value);cancelDraft();}} required/>
    <span className="vault-name-length">{name.length}/80</span>
    <label className="field vault-with-unit"><span>Amount in KAS</span><input inputMode="decimal" value={amount} disabled={!!busy} onChange={e=>{setAmount(e.target.value);cancelDraft();}} required/><span className="vault-unit">KAS</span></label>
    {kind==='deadManSwitch'&&<Field label="Beneficiary Kaspa address" value={beneficiary} disabled={!!busy} onChange={e=>{setBeneficiary(e.target.value);cancelDraft();}} required/>}
    <dl className="vault-facts"><VaultLine label="Current DAA score (last node check)">{daa?.score??'Unavailable'}</VaultLine></dl>
    <label className="field"><span>Duration estimate</span><select value={duration} disabled={!!busy} onChange={e=>{const n=Number(e.target.value);setDuration(n);if(estimated)setDeadline(String(estimated+n));cancelDraft();}}>{durations.map(([n,label])=><option value={n} key={n}>{label}</option>)}</select></label>
    <Field label="Initial unlock DAA score" inputMode="numeric" value={deadline} disabled={!!busy} onChange={e=>{setDeadline(e.target.value);cancelDraft();}} required/>
    <p>{kind==='timeLock'?'Funds stay locked until this DAA score. The owner is the fixed payout recipient. New Time Locks require their encrypted opening file and password. The covenant enforces the opening key held by that file. Keep an external backup; the wallet seed is not enough.':'The owner can pulse at any time. Each confirmed pulse restarts the inactivity duration; only the beneficiary wallet can claim afterwards. No opening-file password is required.'}</p>
    <VaultButton icon="shield" type="submit" disabled={!!busy}>Prepare vault</VaultButton>
   </Form></Card>
   {draft&&draft.review.action==='create'&&<Card className="vault-panel"><VaultReview review={draft.review}/>
    <p>{kind==='timeLock'?'First save the encrypted opening file and secure an external backup, then approve the wallet signature. Test with a small amount only.':'First save the public recovery metadata, then approve the wallet signature. No opening-file password is required. Test with a small amount only.'}</p>
    <VaultButton icon="lock" disabled={!!busy} onClick={()=>{if(kind==='timeLock'&&!draft.hasBackup)setModal('seal');else void run('Preparing recovery file…',()=>exportFile(draft));}}>{draft.hasBackup?'Continue with recovery file':'Save recovery · Sign & broadcast'}</VaultButton>
   </Card>}
   <VaultButton icon="back" disabled={!!busy} onClick={home}>Back to vault selection</VaultButton></>
   :current?<Card className="vault-panel">
    <h2>{current.record.terms.name}</h2>
    <dl className="vault-facts">
     <VaultLine label="Vault type">{vaultKind(current.record.terms.kind)}</VaultLine>
     <VaultLine label="Locked amount">{vaultAmount(current.record.amountSompi)}</VaultLine>
     <VaultLine label="Status">{status(current)}</VaultLine>
     <VaultLine label="Opening protection">{current.record.terms.kind==='deadManSwitch'?'Beneficiary wallet + inactivity covenant. No opening-file password.':activeLock(current.record)?'File-bound v2 · encrypted file + password + owner wallet':'Legacy v1 · original wallet/time rules, no file-key requirement'}</VaultLine>
     {current.record.status!=='opened'&&<VaultLine label="Estimated countdown"><Countdown deadline={openedDeadline} daa={daa}/></VaultLine>}
    </dl>
    <p>Time estimates assume 10 DAA/s. Consensus and a fresh node check determine spendability.</p>
    <details className="vault-expansion"><summary>Technical details<Icon kind="chevron"/></summary><dl className="vault-facts">
     <VaultLine label="Vault address">{current.record.vaultAddress}</VaultLine>
     <VaultLine label="Covenant ID">{current.record.covenantId}</VaultLine>
     <VaultLine label="Owner">{current.record.terms.owner}</VaultLine>
     {current.record.terms.beneficiary&&<VaultLine label="Beneficiary">{current.record.terms.beneficiary}</VaultLine>}
     <VaultLine label="Genesis transaction">{current.record.genesisTransactionId??current.record.transactionId}</VaultLine>
     <VaultLine label="Current output transaction">{current.record.transactionId}</VaultLine>
     <VaultLine label="Compiler">{current.record.compiler}</VaultLine>
     <VaultLine label={current.record.terms.kind==='timeLock'?'Unlock DAA':'Inactivity DAA'}>{current.record.terms.limitDaa}</VaultLine>
    </dl></details>
    {!current.pending&&current.record.terms.kind==='deadManSwitch'&&current.role==='owner'&&current.record.status==='locked'&&<VaultButton icon="heart" disabled={!!busy} onClick={()=>void run('Preparing Owner Pulse…',()=>prepareSpend('heartbeat'))}>Owner Pulse</VaultButton>}
    {!current.pending&&(current.record.terms.kind==='timeLock'?current.role==='owner':current.role==='beneficiary')&&<VaultButton icon="lock" disabled={!!busy||!canOpen} onClick={()=>void run('Checking the vault output…',()=>prepareSpend(current.record.terms.kind==='timeLock'?'release':'claim'))}>Open Vault</VaultButton>}
    <VaultButton icon="update" disabled={!!busy} onClick={()=>{if(current.record.terms.kind==='timeLock'&&!activeLock(current.record))setModal('legacyExport');else void run('Exporting recovery…',()=>exportFile());}}>Export recovery</VaultButton>
    <VaultButton icon="refresh" disabled={!!busy} onClick={()=>void refresh()}>Refresh vaults</VaultButton>
    <VaultButton icon="plus" disabled={!!busy} onClick={home}>Create another vault</VaultButton>
   </Card>
   :<><Card className="vault-panel"><h2>My Vaults</h2>{items===undefined?<p role="status">Loading saved vaults…</p>:!shown.length?<p>{items.length?'No active vaults. Opened vaults are hidden from this overview.':'No saved vaults yet. Create a vault, import a recovery file, or scan the DAG.'}</p>
   :shown.map(i=><Button className="vault-list-item" key={i.record.covenantId} disabled={!!busy} onClick={()=>setSelected(i.record.covenantId)}><Icon kind={i.record.terms.kind==='timeLock'?'lock':'heart'}/><span>{i.record.terms.name}<small>{vaultAmount(i.record.amountSompi)} · {status(i)}</small></span><Icon kind="chevron"/></Button>)}</Card>
   <Card className="vault-panel"><h2>Recovery</h2><details className="vault-expansion"><summary>Post-quantum recovery protection<Icon kind="chevron"/></summary><p>{recoveryHelp}</p></details>
    <VaultButton icon="backup" disabled={!!busy} onClick={importPick}>Import recovery file</VaultButton>
    <VaultButton icon="search" disabled={!!busy} onClick={()=>void run('Scanning owner and beneficiary vaults…',async()=>{const count=await action('Discover');await cached();setNotice({title:'DAG scan completed',text:`${count} new vault record${count===1?'':'s'} restored. Existing records were preserved.`});})}>Scan owner / beneficiary vaults</VaultButton>
   </Card>
   {types.map(([k,description,image])=><Card className="vault-panel vault-type" key={k}><img src={'/assets/vaults/'+image} alt=""/><h2>{vaultKind(k)}</h2><p>{description}</p><VaultButton icon="forward" disabled={!!busy} aria-label={'Start '+vaultKind(k)} onClick={()=>start(k)}>Start</VaultButton></Card>)}</>}
  </>}
  <input className="vault-picker" aria-label="Recovery file picker" type="file" accept=".json,application/json,text/plain" ref={picker} onChange={e=>{
   const input=e.currentTarget,f=input.files?.[0];input.value='';if(!f)return;
   void run('Reading recovery file…',async()=>{const file=await fileText(f),encrypted=JSON.parse(file)?.format==='kaspire-vault-recovery-pq-v1';if(encrypted){setImportFile({file,encrypted});setModal('import');}else await importSaved(action('Import',{envelope:file}));});
  }}/>
  </div></PullRefresh>
  {modal==='seal'&&draft&&<Modal title="Encrypt the opening file" sensitive onClose={()=>setModal('')}><p>Choose a strong password. The password and encrypted file are both needed to open this vault.</p><Form onSubmit={(d,f)=>exportFile(draft,passwordCall('Export',{id:draft.id},d,f,true))}>{passwordField(true)}<VaultButton type="submit" icon="update">Export recovery file</VaultButton></Form></Modal>}
  {modal==='backup'&&draft&&backup&&<Modal title={activeLock(draft.review.record)?'Opening file is mandatory':'Save public recovery file'} onClose={()=>setModal('')}>
   <p className="vault-backup-file">{backup.name}</p>
   <p>{activeLock(draft.review.record)?'Keep a separate external copy and its password. The wallet seed alone CANNOT open this vault. Losing the encrypted file or password permanently locks these funds.':'Keep a separate copy of the public recovery metadata. Only the beneficiary wallet can claim after the inactivity period.'}</p>
   <VaultButton icon="update" onClick={()=>download(backup.name,backup.file)}>Save recovery file</VaultButton>
   <Form onSubmit={async(d)=>{await action('VerifyBackup',{id:draft.id,envelope:await fileText(d.get('file') as File)});setBackup(old=>old?{...old,verified:true}:old);}}>
    <Field label="Verify the saved file in Files" type="file" name="file" accept=".json,application/json,text/plain" required/>
    <VaultButton icon="check" type="submit">Verify backup</VaultButton>
   </Form>
   {backup.verified&&<p role="status">Saved file verified.</p>}
   <div className="actions vault-dialog-actions"><Button className="secondary" onClick={()=>setModal('')}>Not yet</Button><Button className="vault-action" disabled={!backup.verified||!!busy} onClick={()=>void run('Creating covenant vault…',()=>submit(draft,action('Submit',{id:draft.id,recoverySaved:true})))}>Backup secured · Continue</Button></div>
  </Modal>}
  {modal==='open'&&draft&&<Modal title={draft.review.action==='heartbeat'?'Owner Pulse':'Open Vault'} sensitive={draft.needsPassword} onClose={()=>{setModal('');cancelDraft();}}>
   <VaultReview review={draft.review}/>
   {draft.needsPassword?draft.hasOpeningFile?<Form onSubmit={(d,f)=>run('Opening vault…',()=>submit(draft,passwordCall('Submit',{id:draft.id},d,f)))}>{passwordField()}<div className="actions vault-dialog-actions"><Button type="button" className="secondary" onClick={()=>{setModal('');cancelDraft();}}>Cancel</Button><Button className="vault-action" disabled={!!busy}>Sign &amp; broadcast</Button></div></Form>
    :<><p>Import this vault’s encrypted opening file first. The wallet seed alone cannot open it.</p><VaultButton icon="backup" onClick={()=>{setModal('');cancelDraft();importPick();}}>Import recovery file</VaultButton></>
   :<div className="actions vault-dialog-actions"><Button className="secondary" onClick={()=>{setModal('');cancelDraft();}}>Cancel</Button><Button className="vault-action" disabled={!!busy} onClick={()=>void run('Submitting vault transaction…',()=>submit(draft,action('Submit',{id:draft.id})))}>Sign &amp; broadcast</Button></div>}
  </Modal>}
  {modal==='legacyExport'&&<Modal title="Export recovery" sensitive onClose={()=>setModal('')}><Form onSubmit={(d,f)=>exportFile(undefined,passwordCall('Export',{covenantId:selected},d,f,true))}>{passwordField(true)}<VaultButton type="submit" icon="update">Export encrypted recovery file</VaultButton></Form></Modal>}
  {modal==='import'&&importFile&&<Modal title="Import recovery file" sensitive onClose={()=>{setModal('');setImportFile(undefined);}}><Form onSubmit={(d,f)=>importSaved(passwordCall('Import',{envelope:importFile.file},d,f))}>{passwordField()}<VaultButton type="submit" icon="backup">Import recovery</VaultButton></Form></Modal>}
  {notice&&<Modal title={notice.title} onClose={()=>setNotice(undefined)}><p className="vault-notice-text">{notice.text}</p>{notice.tx&&<dl className="vault-facts"><VaultLine label="Transaction ID">{notice.tx}</VaultLine></dl>}<div className="actions vault-dialog-actions"><Button className="secondary" onClick={()=>{setNotice(undefined);if(notice.title==='Vault transaction confirmed')home();}}>{notice.button??'Return to vaults'}</Button></div></Modal>}
 </div>;
}
