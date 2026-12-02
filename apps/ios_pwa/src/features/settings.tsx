import {useState} from 'react';
import {wallet} from '../security/client';
import {useWallet} from '../app/context';
import {useRead} from '../app/hooks';
import {themes,applyTheme,type Theme} from '../themes/tokens';
import {Button,Card,Copy,Details,ErrorBox,Field,Form,Modal} from '../components/ui';
import {PasskeySetup} from '../components/passkey';
import {SettingsGroup} from '../components/settings-group';
import {SettingSelect,SettingSwitch,SettingTile} from '../components/settings-controls';
import {SettingsBackup,type BackupAction} from '../components/settings-backup';
import {currencies} from '../domain/currencies';
import {Icon,type IconKind} from '../components/icon';
import {AddressBook} from '../components/address-book';
import {NodeSettings} from '../components/node-settings';
type Row=Record<string,any>;
export default function Settings(){
 const {account,navigate,privacy,setPrivacy,showSubwallets,setShowSubwallets,updates}=useWallet(),[page,setPage]=useState(''),[backup,setBackup]=useState<BackupAction>(),[error,setError]=useState<unknown>(),[notice,setNotice]=useState(''),[checking,setChecking]=useState(false),[checked,setChecked]=useState<number>(),[updateError,setUpdateError]=useState<unknown>();
 const bio=useRead<Row>('wallet.biometricStatus',{},account.wallet.id),endpoint=useRead<Row>('node.get',{},account.wallet.id),journal=useRead<Row>('wallet.savedSignedOperations',{},account.wallet.id,page==='journal');
 const [theme,setTheme]=useState<Theme>((localStorage.getItem('kaspire.react.theme')??'midnight') as Theme),[currency,setCurrency]=useState(localStorage.getItem('kaspire.react.currency')??'USD'),[lockMinutes,setLockMinutes]=useState(wallet.autoLockMinutes);
 async function action(fn:()=>Promise<unknown>){setError(undefined);try{await fn();}catch(e){setError(e);}}
 const back=()=>{setPage('');setError(undefined);};
 const subpages:Record<string,string>={contacts:'Address book',node:'Kaspa Mainnet endpoint',diagnostics:'Network diagnostics',journal:'Saved signing journal',password:'Change password',passkey:'Face ID / passkey'};
 const hasKey=account.wallet.kind!=='watch-only';
 return <div className="settings-screen"><ErrorBox error={error}/>{notice&&<p role="status">{notice}</p>}
 {page?<><div className="top-line settings-subpage-heading"><Button className="icon icon-action" aria-label="Back to Settings" onClick={back}><Icon kind="back"/></Button><h2 className="screen-title">{subpages[page]}</h2></div>
 {page==='contacts'&&<AddressBook/>}{page==='node'&&<NodeSettings/>}{page==='diagnostics'&&<Diagnostics/>}
 {page==='passkey'&&<Card><PasskeySetup key={account.wallet.id+String(bio.data?.enabled)} identity={account.wallet.id} onChanged={bio.reload}/></Card>}
 {page==='password'&&<Card><Form onSubmit={async(data,form)=>{if(data.get('password')!==data.get('repeat'))throw Error('Passwords do not match.');try{await wallet.call('wallet.changePassword',{currentPassword:String(data.get('current')),password:String(data.get('password'))});bio.reload();setNotice('Vault password changed. Old exported backups retain their own passwords.');back();}finally{form.reset();}}}><Field label="Current password" name="current" type="password" required autoComplete="current-password"/><Field label="New password (12–256 characters)" name="password" type="password" minLength={12} maxLength={256} required autoComplete="new-password"/><Field label="Repeat new password" name="repeat" type="password" minLength={12} maxLength={256} required autoComplete="new-password"/><Button className="full-action">Change password</Button></Form></Card>}
 {page==='journal'&&<Card><ErrorBox error={journal.error}/>{journal.loading&&<p role="status">Loading saved signing journal…</p>}{Object.entries(journal.data??{}).map(([id,record]:[string,any])=><details key={id}><summary className="break">{record.operation} · {id.slice(0,14)}…</summary><p className="mono break">{id}</p><Copy value={id}/><Details value={{operation:record.operation,confirmed:record.confirmed??false,created:record.at}}/><Button className="secondary" onClick={()=>void action(async()=>setNotice(JSON.stringify(await wallet.call('wallet.checkSavedPayment',{transactionId:id}))))}>Check status</Button><Button className="secondary" onClick={()=>void action(async()=>setNotice(JSON.stringify(await wallet.call('wallet.resumeSavedPayment',{transactionId:id}))))}>Resume same saved payment</Button></details>)}{journal.data&&!Object.keys(journal.data).length&&<p>No saved signed operations.</p>}</Card>}
 </>:<div className="settings-overview">
 <div className="top-line settings-heading"><h2 className="screen-title">Settings</h2><a href="https://kaslab.space/" target="_blank" rel="noopener noreferrer"><img src="/assets/branding/hub21_wordmark.png" alt="HUB21"/></a></div>
 <SettingsGroup title="Security" subtitle="Locking, authorization and wallet mode" icon="shield">
 <p className="settings-explanation">Unlock once with your password or Face ID / passkey. While this session stays unlocked, each transaction only needs its review confirmation. Closing or locking Kaspire, or the automatic lock timer, ends this session. Key and backup exports still require fresh authentication.</p>
 <SettingSelect label="Automatic wallet lock" icon="lock" value={lockMinutes} onChange={e=>{const value=Number(e.target.value);wallet.autoLockMinutes=value;setLockMinutes(value);localStorage.setItem('kaspire.react.autolock',String(value));}}>{[...new Set([0,5,10,15,lockMinutes])].sort((a,b)=>a-b).map(v=><option key={v} value={v}>{v===0?'Immediately':'After '+v+' minutes'}</option>)}</SettingSelect>
 <SettingTile icon="shield" title="Wallet encryption" detail="Argon2id v19 · AES-256-GCM"/>
 <p className="settings-explanation">Your password derives a 256-bit encryption key locally using Argon2id (64 MiB, 4 iterations, parallelism 1). AES-256-GCM encrypts the browser vault with a fresh nonce on each save. iOS can remove browser data; keep your recovery phrase and encrypted backup.</p>
 <SettingTile icon="key" title="Transaction approval" detail={bio.loading?'Checking…':bio.data?.enabled?'Face ID / passkey or wallet password':'Wallet password · optional Face ID / passkey'}/>
 <Button className="secondary settings-outline-action" onClick={()=>setPage('passkey')}><Icon kind="shield"/>Manage Face ID / passkey</Button>
 <Button className="secondary settings-outline-action" onClick={()=>setPage('password')}><Icon kind="lock"/>Change wallet password</Button>
 <SettingTile icon={hasKey?'key':'eye'} title="Wallet mode" detail={hasKey?'Signing wallet · shared Rust/WASM core':'Watch-only · no signing key'}/>
 <Button className="secondary settings-outline-action" onClick={()=>setPage('journal')}><Icon kind="list"/>Saved signing journal</Button>
 <Button className="secondary settings-outline-action" onClick={()=>void action(()=>wallet.lock())}><Icon kind="lock"/>Lock Kaspire</Button>
 </SettingsGroup>
 <SettingsGroup title="Wallet display" subtitle="Currency, theme, wallets and privacy" icon="palette">
 <SettingSelect label="Currency" icon="currency" value={currency} onChange={e=>{setCurrency(e.target.value);localStorage.setItem('kaspire.react.currency',e.target.value);}}>{Object.entries(currencies).map(([code,c])=><option key={code} value={code}>{c.symbol} {c.label} ({code})</option>)}</SettingSelect>
 <SettingSwitch icon="tree" title="Show subwallets" checked={showSubwallets} onChange={setShowSubwallets}/>
 <SettingSelect label="Kaspire design" icon="palette" value={theme} onChange={e=>{const next=e.target.value as Theme;setTheme(next);applyTheme(next);localStorage.setItem('kaspire.react.theme',next);}}>{Object.keys(themes).map(t=><option key={t} value={t}>{t==='hub21'?'HUB21':t[0].toUpperCase()+t.slice(1)}</option>)}</SettingSelect>
 <SettingSwitch icon={privacy?'eyeOff':'eye'} title="Hide wallet amounts" subtitle="Privacy" checked={privacy} onChange={setPrivacy}/>
 </SettingsGroup>
 <SettingsGroup title="Network" subtitle="Layer 1, dApps and diagnostics" icon="browser" className="settings-network">
 <SettingTile icon="nexus" title="Kaspa Mainnet endpoint" detail={endpoint.data?endpoint.data.endpoint??'https://kaspire.kaslab.space/api':endpoint.loading?'Loading…':'Unavailable'} onClick={()=>setPage('node')}/>
 <SettingTile icon="link" title="dApp sessions" detail="Reown WalletKit · Kaspa Mainnet" onClick={()=>navigate('pair')}/>
 <SettingTile icon="pulse" title="Network diagnostics" detail="Node · indexers · WalletConnect" onClick={()=>setPage('diagnostics')}/>
 </SettingsGroup>
 <Button className="settings-navigation" aria-label="Address book" onClick={()=>setPage('contacts')}><Icon kind="contacts"/><span className="grow"><strong>Address book</strong><small>Saved recipients</small></span><Icon kind="chevron"/></Button>
 <SettingsGroup title="Backups" subtitle="Encrypted backup and recovery exports" icon="backup">
 {([['exportEncryptedBackup','Export Encrypted Backup','lock'],['restoreEncryptedBackup','Restore Encrypted Backup','restore'],['exportPrivateKey','Export Private Key','key'],['exportRecoveryPhrase','Export Recovery Phrase','list']] as [BackupAction,string,IconKind][]).map(([id,label,icon])=><Button key={id} className="secondary settings-outline-action" disabled={id==='exportRecoveryPhrase'?account.wallet.kind!=='mnemonic':id==='restoreEncryptedBackup'?false:!hasKey} onClick={()=>setBackup(id)}><Icon kind={icon}/>{label}</Button>)}
 </SettingsGroup>
 <SettingsGroup title="Kaspire updates" subtitle="PWA build and update checks" icon="update">
 <SettingSwitch icon="refresh" title="Automatic checks at startup" subtitle="The browser may also check for updates independently." checked={updates.automatic} onChange={updates.setAutomatic}/>
 <SettingTile icon={updates.available?'update':'shield'} title={updates.available?'iOS update available':'Installed version status'} detail={checking?'Checking iOS update worker…':checked?'Last checked '+new Date(checked).toLocaleString():'Kaspire iOS '+__PWA_VERSION__+' · Not checked yet'}/>
 <p className="settings-explanation">This PWA updates through its HTTPS Service Worker. Release files are checked during deployment; unlike Android, the PWA does not use a separately signed APK update manifest. Applying an update locks the wallet before reloading.</p>
 <ErrorBox error={updateError}/><Button className="full-action" disabled={checking} onClick={()=>{setChecking(true);setUpdateError(undefined);void updates.check().then(available=>{setChecked(Date.now());setNotice(available?'A iOS update is ready to apply.':'iOS update check completed. No waiting update was found.');},setUpdateError).finally(()=>setChecking(false));}}><Icon kind="refresh"/>Check for updates</Button>
 {updates.available&&<Button className="secondary settings-outline-action" onClick={()=>{setUpdateError(undefined);void updates.activate().catch(setUpdateError);}}><Icon kind="update"/>Update Kaspire</Button>}
 </SettingsGroup>
 <SettingsGroup title="HUB21 Toolbox" subtitle="Explorers and developer tools" icon="toolbox" className="settings-toolbox">
 <div className="setting-tile native-only-tool" aria-disabled="true"><Icon kind="shield"/><span className="grow"><strong>Tangem Rescue</strong><small>Native Android only · Tangem NFC recovery is unavailable in Safari.</small></span></div>
 {([['Token Explorer','https://kaspatoken.kaslab.space/','layers'],['Kaspa Dev Tools','https://devtools.kaslab.space/','code'],['Kasvio','https://kasvio.network/','nexus'],['Discover more','https://kaslab.space/','browser']] as [string,string,IconKind][]).map(([title,url,icon])=><a className="setting-tile setting-tool-link" key={title} href={url} target="_blank" rel="noopener noreferrer"><Icon kind={icon}/><span className="grow"><strong>{title}</strong><small>{new URL(url).host}</small></span><Icon kind="external"/></a>)}
 </SettingsGroup>
 <Button className="full-action settings-manage-wallets" onClick={()=>navigate('wallets')}><Icon kind="wallet"/>Manage / switch wallets</Button>
 <p className="settings-version muted">Kaspire iOS {__PWA_VERSION__} · Layer 1 + L2</p><a className="settings-report" href="https://t.me/kaspirewallet" target="_blank" rel="noopener noreferrer"><Icon kind="telegram"/>Report a bug</a>
 </div>}
 {backup&&<SettingsBackup action={backup} onClose={()=>setBackup(undefined)} onNotice={setNotice}/>}
 </div>;
}
function Diagnostics(){const {account}=useWallet(),{data,error,loading,reload}=useRead<Row[]>('api.diagnostics',{},account.network),[storage,setStorage]=useState<unknown>();return <><p className="muted">Checks the configured Kaspa node and token indexers. No secret or private key is sent. WalletConnect connection and permission controls are available under Connected dApps.</p>{loading&&<p role="status">Checking endpoints…</p>}<ErrorBox error={error}/>{(data??[]).map((check,index)=><Card key={index} className={'diagnostic-card '+(check.ok?'diagnostic-ok':'diagnostic-fail')}><Icon kind={check.ok?'check':'shield'}/><div className="grow"><strong>{check.name}</strong><p className="mono break">{check.url??check.endpoint}</p><p>{check.detail}</p>{check.elapsedMs>0&&<small className="muted">{check.elapsedMs} ms</small>}</div></Card>)}<Button className="full-action" disabled={loading} onClick={reload}><Icon kind="refresh"/>Run again</Button><Card><h3>Browser storage</h3><Button className="secondary" onClick={()=>void navigator.storage.persist().then(async granted=>setStorage({persistent:granted,...await navigator.storage.estimate()}),setStorage)}>Request persistent storage</Button><Details value={storage}/><p>Persistence is not a guarantee against device loss or website-data deletion.</p></Card></>;}
