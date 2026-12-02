import {useState} from 'react';
import {wallet} from '../security/client';
import {requireBackupFile} from '../security/backup-limits';
import {Button,Field,Form,Modal} from '../components/ui';
import {OnboardingIcon} from '../components/onboarding-icon';
import {RecoveryFlow} from '../components/recovery-flow';
import {Brand} from '../components/brand';
export function Onboarding({exists,onReady,compact=false}:{exists:boolean;onReady:()=>Promise<void>;compact?:boolean}){
 const [mode,setMode]=useState(''),[unlocked,setUnlocked]=useState(false);
 const [watch,setWatch]=useState('');
 function close(){setMode('');}
 async function openWatched(){await wallet.call('wallet.createWatch',{address:watch.trim()});close();await onReady();}
 return <main className={'onboarding'+(compact?' onboarding-compact':'')}>{!compact&&<div className="onboarding-backdrop" aria-hidden="true"/>}<div className="onboarding-content">
 {!compact&&<><Brand className="onboarding-wordmark"/>
 <h1 className="onboarding-title">YOUR KASPA.<br/>YOUR CONTROL.</h1>
 <p className="onboarding-description">The most advanced Kaspa wallet with a strong emphasis on security</p></>}
 <div className="onboarding-actions">
 <Button className="onboarding-action" onClick={()=>setMode('create')}><OnboardingIcon kind="add"/>Create 24-word Wallet</Button>
 <Button className="onboarding-action secondary" onClick={()=>setMode('seed')}><OnboardingIcon kind="key"/>Import 12 / 24 Words</Button>
 <Button className="onboarding-action secondary" onClick={()=>setMode('key')}><OnboardingIcon kind="password"/>Import Private Key</Button>
 <Button className="onboarding-action secondary" onClick={()=>setMode('backup')}><OnboardingIcon kind="restore"/>Restore From Encrypted Backup</Button>
 </div>
 <div className="onboarding-divider"><span/>Or Watch Only<span/></div>
 <div className="onboarding-watch"><Form onSubmit={async()=>{if(unlocked)await openWatched();else setMode('watch');}}>
 <label className="onboarding-watch-field"><textarea aria-label="Watch a Kaspa address or name" placeholder="Watch a Kaspa address or name" rows={2} value={watch} onChange={e=>setWatch(e.target.value)} required maxLength={2048} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}/></label>
 <Button className="onboarding-action onboarding-open">Open Wallet</Button>
 </Form></div>
 {!compact&&<aside className="onboarding-notice"><OnboardingIcon kind="shield"/><p>Wallet secrets are generated and processed locally by the shared Rust/WASM core. Argon2id and AES-256-GCM encrypt browser storage. iOS may delete browser data: keep your recovery phrase and encrypted backup. Browser memory cannot be guaranteed fully wipeable; compromised same-origin code can compromise an unlocked wallet.</p></aside>}
 </div>
 {unlocked&&(mode==='create'||mode==='seed')?<RecoveryFlow mode={mode} onClose={close} onReady={onReady}/>:mode&&<Modal title={mode==='create'?'Create recovery phrase':mode==='seed'?'Import recovery phrase':mode==='key'?'Import private key':mode==='backup'?'Restore encrypted backup':'Watch wallet'} onClose={close} sensitive>
 {!unlocked?<Form onSubmit={async(data,form)=>{const password=String(data.get('password'));if(!exists&&password!==data.get('repeat'))throw Error('Passwords do not match.');try{await wallet.call('wallet.unlock',{password,create:!exists});setUnlocked(true);if(mode==='watch')await openWatched();}finally{form.reset();}}}><p>{exists?'Authenticate to add a wallet.':'Choose a strong password to encrypt this separate React wallet installation.'}</p><Field label="Wallet password (12–256 characters)" name="password" type="password" minLength={12} maxLength={256} required autoComplete={exists?'current-password':'new-password'}/>{!exists&&<Field label="Repeat password" name="repeat" type="password" minLength={12} maxLength={256} required autoComplete="new-password"/>}<Button>Continue</Button></Form>:
 mode==='key'?<Form onSubmit={async(data,form)=>{try{await wallet.call('wallet.importPrivateKey',{privateKey:String(data.get('key')).trim()});close();await onReady();}finally{form.reset();}}}><Field label="Private key (hex)" name="key" type="password" required autoComplete="off"/><Button>Import wallet</Button></Form>:
 mode==='backup'?<Form onSubmit={async(data,form)=>{const file=data.get('backup') as File;requireBackupFile(file);try{await wallet.call('wallet.restoreEncryptedBackup',{backup:await file.text(),password:String(data.get('backupPassword'))});close();await onReady();}finally{form.reset();}}}><Field label="Encrypted backup file" name="backup" type="file" accept=".json,application/json" required/><Field label="Backup password" name="backupPassword" type="password" required autoComplete="off"/><Button>Restore wallet</Button></Form>:
 <Form onSubmit={openWatched}><p className="break">{watch}</p><Button>Open Wallet</Button></Form>}
 <Button type="button" className="secondary" onClick={close}>Cancel</Button></Modal>}
 </main>;
}
