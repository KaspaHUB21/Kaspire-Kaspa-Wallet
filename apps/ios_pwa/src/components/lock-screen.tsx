import {useEffect,useState} from 'react';
import {wallet} from '../security/client';
import {PasskeyUnlock} from './passkey';
import {Button,ErrorBox,Form} from './ui';
import {Icon} from './icon';

export function LockScreen({onReady,error,onUpdate,starting=false}:{onReady?:()=>Promise<void>;error?:unknown;onUpdate?:()=>Promise<void>;starting?:boolean}){
 const [visible,setVisible]=useState(false);
 useEffect(()=>{document.documentElement.dataset.lockScreen='true';return()=>{delete document.documentElement.dataset.lockScreen;};},[]);
 return <main className="lock-screen" aria-labelledby="wallet-locked-title">
  <div className="lock-shell">
   {onUpdate&&<div className="lock-update-row"><Button className="lock-update" aria-label="Update Kaspire" onClick={()=>void onUpdate()}><Icon kind="update"/>Update available</Button></div>}
   <svg className="lock-wordmark" viewBox="0 60 591 74" width="591" height="74" role="img" aria-label="Kaspire"><image href="/assets/branding/lock-reference-v2.jpg" width="591" height="1280"/></svg>
   <div className="lock-mountain" aria-hidden="true"/>
   <section className="lock-auth">
    <h1 id="wallet-locked-title">Wallet Locked</h1>
    <p className="lock-subtitle">Authenticate to access your wallet</p>
    {starting?<p className="lock-starting" role="status">Starting secure wallet…</p>:<>
     <PasskeyUnlock onReady={onReady!} presentation="lock"/>
     <Form onSubmit={async(data,form)=>{try{
      await wallet.call('wallet.unlock',{password:String(data.get('password'))});
      await onReady!();
     }finally{form.reset();setVisible(false);}}}>
      <label className="lock-pin-field"><Icon kind="lock"/><input aria-label="Enter wallet password" placeholder="Enter wallet password" name="password" type={visible?'text':'password'} required minLength={12} maxLength={256} autoComplete="current-password" autoCapitalize="off" spellCheck={false}/><Button type="button" className="lock-visibility" aria-label={visible?'Hide password':'Show password'} aria-pressed={visible} onClick={()=>setVisible(!visible)}><Icon kind={visible?'eyeOff':'eye'}/></Button></label>
      <Button className="lock-password-unlock">Unlock</Button>
     </Form>
    </>}
    <ErrorBox error={error}/>
   </section>
   <div className="lock-trail" aria-hidden="true"/>
  </div>
 </main>;
}
