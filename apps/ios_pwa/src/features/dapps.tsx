import {useEffect,useState} from 'react';
import {dapps} from '../walletconnect/session';
import {Button,Card,Details,ErrorBox,Field,Form,Modal,Scan} from '../components/ui';
import {Icon} from '../components/icon';
import {wallet} from '../security/client';
import {useWallet} from '../app/context';
import {evmCallDetails} from '../domain/evm-review';
export default function Dapps(){
 const [sessions,setSessions]=useState(dapps.sessions()),[uri,setUri]=useState(''),[scan,setScan]=useState(false),[disconnect,setDisconnect]=useState<{topic:string;name:string}>(),[error,setError]=useState<unknown>();
 useEffect(()=>{const update=()=>setSessions(dapps.sessions()),failed=(event:Event)=>setError((event as CustomEvent).detail);dapps.addEventListener('change',update);dapps.addEventListener('error',failed);void dapps.start().catch(setError);return()=>{dapps.removeEventListener('change',update);dapps.removeEventListener('error',failed);};},[]);
 return <><h2>Pair dApp</h2><ErrorBox error={error}/>
 <ProviderPayments/>
 <Card className="pairing-intro"><Icon kind="qr"/><h3>Connect to a dApp</h3><p>Open the connection QR code on a desktop or another device, then scan it securely inside Kaspire.</p><Button className="full-action" type="button" onClick={()=>setScan(true)}>Scan pairing QR</Button></Card><h3>Pair Manually</h3><Form onSubmit={async(data,form)=>{const value=uri;setUri('');form.reset();await dapps.pair(value);}}><Field label="WalletConnect pairing URI" value={uri} onChange={e=>setUri(e.target.value)} autoComplete="off" spellCheck={false} required/><Button>Pair dApp</Button></Form><p className="muted">Pairing links contain connection secrets. Do not share or screenshot them. Returning manually to the installed PWA is always supported.</p>
 <h3>Active sessions</h3>{!sessions.length&&<p className="muted">No dApps connected.</p>}{sessions.map(session=><Card key={session.topic}><div className="row"><Icon kind="browser"/><div className="grow"><h3>{session.peer.metadata.name}</h3><p className="break">{session.peer.metadata.url}</p><p className="muted break">{[...new Set(Object.values(session.namespaces).flatMap(value=>value.methods))].join(' · ')}</p></div></div><details><summary>Approved account permissions</summary><Details value={session.namespaces}/></details><Button className="secondary" onClick={()=>setDisconnect({topic:session.topic,name:session.peer.metadata.name})}>Disconnect</Button></Card>)}<Button className="secondary full-action" onClick={()=>void dapps.resume(true).catch(setError)}>Reconnect and check pending requests</Button><p className="muted">Pairing does not authorize transactions. Account permissions and each later signing request require separate approval.</p>
 {disconnect&&<Modal title={'Disconnect '+disconnect.name+'?'} onClose={()=>setDisconnect(undefined)}><p>The dApp will lose access to the approved account and must pair again.</p><div className="actions"><Button className="secondary" onClick={()=>setDisconnect(undefined)}>Cancel</Button><Button onClick={()=>{const topic=disconnect.topic;setDisconnect(undefined);void dapps.disconnect(topic).catch(setError);}}>Disconnect</Button></div></Modal>}
 {scan&&<Scan onValue={setUri} onClose={()=>setScan(false)}/>}
 </>;
}
function ProviderPayments(){
 const {account}=useWallet(),[rows,setRows]=useState<any[]>([]),[error,setError]=useState<unknown>(),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const supported=['igra','kasplex'].includes(account.network);
 async function refresh(){if(supported)setRows(await wallet.call('evm.provider.saved'));}
 useEffect(()=>{let active=true;setRows([]);if(supported)void wallet.call<any[]>('evm.provider.saved').then(v=>{if(active)setRows(v);},e=>{if(active)setError(e);});return()=>{active=false;};},[account.network,account.wallet.id]);
 if(!supported||!rows.length&&!error)return null;
 return <Card><h3>Saved L2 payments</h3><ErrorBox error={error}/>{notice&&<p role="status">{notice}</p>}{rows.map(row=><section className="break" key={row.hash}><Details value={{Status:row.status,'Transaction ID':row.hash,...evmCallDetails(row.request)}}/>{row.status==='pending'&&<div className="actions">{[false,true].map(resend=><Button key={String(resend)} disabled={busy} className="secondary" onClick={()=>{setBusy(true);setError(undefined);void wallet.call('evm.provider.recover',{hash:row.hash,resend}).then(()=>{setNotice('Original transaction checked. Submission is not confirmation.');return refresh();}).catch(setError).finally(()=>setBusy(false));}}>{resend?'Review / resend same bytes':'Check status'}</Button>)}</div>}</section>)}</Card>;
}
