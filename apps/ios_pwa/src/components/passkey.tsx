import {useRef,useState} from 'react';
import {wallet,type Approval} from '../security/client';
import {PasskeyAuthentication,type PasskeyCredential,type PasskeyStatus} from '../security/passkey';
import {useRead} from '../app/hooks';
import {Button,ErrorBox,Field,Form} from './ui';
import {FaceIdIcon} from './face-id-icon';

export const passkeys=new PasskeyAuthentication(wallet);

export function PasskeyUnlock({onReady,presentation='default'}:{onReady:()=>Promise<void>;presentation?:'default'|'lock'}){
 const status=useRead<PasskeyStatus>('wallet.biometricStatus',{},'locked'),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>();
 const running=useRef(false);
 return <>{status.data?.enabled&&<><Button className={presentation==='lock'?'lock-biometric':'secondary'} disabled={busy} onClick={()=>{
  if(running.current)return;running.current=true;setBusy(true);setError(undefined);
  void passkeys.unlock(status.data!).then(onReady).catch(setError).finally(()=>{running.current=false;setBusy(false);});
 }}>{presentation==='lock'&&<FaceIdIcon/>}{busy?'Verifying on your device…':presentation==='lock'?'Unlock with Face ID':'Unlock with Face ID / passkey'}</Button>{presentation==='lock'&&<div className="lock-divider" aria-hidden="true"><span/>or<span/></div>}</>}<ErrorBox error={error??status.error}/></>;
}

export function PasskeySetup({identity,onChanged}:{identity:string;onChanged:()=>void}){
 const status=useRead<PasskeyStatus>('wallet.biometricStatus',{},identity),[credential,setCredential]=useState<PasskeyCredential>(),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(),[notice,setNotice]=useState('');
 return <><h3>Face ID / passkey</h3><p>Uses the same encrypted WebAuthn PRF flow as the first Kaspire PWA. Your device chooses Face ID, Touch ID or its configured verification method. Your wallet password remains usable.</p><p>This separate React wallet needs its own passkey setup; the existing PWA wallet is not changed.</p><ErrorBox error={error??status.error}/>{notice&&<p role="status">{notice}</p>}
 {!credential?<Button className="secondary" disabled={busy||status.loading} onClick={()=>{
  setError(undefined);setBusy(true);void passkeys.register().then(value=>{setCredential(value);setNotice('Passkey created. Confirm it below to enable encrypted wallet unlock.');}).catch(setError).finally(()=>setBusy(false));
 }}>{busy?'Creating passkey…':status.data?.enabled?'Replace Face ID / passkey':'Set up Face ID / passkey'}</Button>:<Form onSubmit={async(data,form)=>{
  const password=String(data.get('password'));try{
   if(!status.data)throw Error('Wallet status is unavailable. Retry setup.');
   await passkeys.enable(credential,password,status.data.generation);setCredential(undefined);setNotice('Face ID / passkey enabled.');status.reload();onChanged();
  }finally{form.reset();}
 }}><p>Use a second explicit device verification to check encrypted unlock support before saving it.</p><Field name="password" label="Current wallet password" type="password" minLength={12} maxLength={256} required autoComplete="current-password"/><Button>Confirm Face ID / passkey</Button><Button type="button" className="secondary" onClick={()=>{setCredential(undefined);setNotice('Setup cancelled. Wallet settings are unchanged.');}}>Cancel setup</Button></Form>}
 {status.data?.enabled&&<Form onSubmit={async(data,form)=>{try{
  await wallet.call('wallet.disableBiometric',{password:String(data.get('password'))});setCredential(undefined);setNotice('Face ID / passkey disabled for this React wallet.');status.reload();onChanged();
 }finally{form.reset();}}}><Field name="password" label="Password to disable Face ID / passkey" type="password" required autoComplete="current-password"/><Button className="secondary">Disable Face ID / passkey</Button></Form>}</>;
}

export function ApprovalAuthentication(props:{approval:Approval;onAnswered:()=>void;onReject:()=>Promise<void>}){
 return props.approval.authentication==='session'?<SessionTransactionConfirmation {...props}/>:<FreshApprovalAuthentication {...props}/>;
}
function SessionTransactionConfirmation({approval,onAnswered,onReject}:{approval:Approval;onAnswered:()=>void;onReject:()=>Promise<void>}){
 const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(),running=useRef(false);
 return <><p>Your wallet is unlocked. This confirmation applies only to the transaction shown above.</p><ErrorBox error={error}/><div className="actions"><Button type="button" className="secondary" disabled={busy} onClick={()=>void onReject()}>Reject</Button><Button type="button" disabled={busy} onClick={()=>{if(running.current)return;running.current=true;setBusy(true);void wallet.call('approval.answer',{id:approval.id,approved:true,session:true}).then(onAnswered).catch(setError).finally(()=>{running.current=false;setBusy(false);});}}>{busy?'Confirming…':'Confirm transaction'}</Button></div></>;
}
function FreshApprovalAuthentication({approval,onAnswered,onReject}:{approval:Approval;onAnswered:()=>void;onReject:()=>Promise<void>}){
 const status=useRead<PasskeyStatus>('wallet.biometricStatus',{},approval.id),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>();
 const running=useRef(false);
 return <><p>Authorization is bound to this exact review and is valid once.</p><ErrorBox error={error}/>
 {status.data?.enabled&&<Button className="secondary" disabled={busy} onClick={()=>{
  if(running.current)return;running.current=true;setBusy(true);setError(undefined);
  // On cancellation no worker answer was sent: the same review remains open
  // and its ordinary password form is still available.
  void passkeys.approve(status.data!,approval.id).then(onAnswered).catch(setError).finally(()=>{running.current=false;setBusy(false);});
 }}>{busy?'Verifying on your device…':'Authorize with Face ID / passkey'}</Button>}
 <Form onSubmit={async(data,form)=>{if(running.current)throw Error('Finish the open device authentication first.');running.current=true;setBusy(true);try{
  await wallet.answerApproval(approval.id,true,String(data.get('password')));onAnswered();
 }finally{running.current=false;setBusy(false);form.reset();}}}><Field name="password" label="Wallet password" type="password" minLength={12} maxLength={256} required autoComplete="current-password"/><div className="actions"><Button type="button" className="secondary" disabled={busy} onClick={()=>void onReject()}>Reject</Button><Button disabled={busy}>Authorize {approval.operation==='signPersonalMessage'?'signature':'transaction'}</Button></div></Form></>;
}
