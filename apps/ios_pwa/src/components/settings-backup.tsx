import {useWallet} from '../app/context';
import {wallet} from '../security/client';
import {requireBackupFile} from '../security/backup-limits';
import {Button,Field,Form,Modal,download} from './ui';
import {SecretExport} from './secret-export';
export type BackupAction='exportEncryptedBackup'|'restoreEncryptedBackup'|'exportPrivateKey'|'exportRecoveryPhrase';
const titles:Record<BackupAction,string>={exportEncryptedBackup:'Export Encrypted Backup',restoreEncryptedBackup:'Restore Encrypted Backup',exportPrivateKey:'Export Private Key',exportRecoveryPhrase:'Export Recovery Phrase'};
export function SettingsBackup({action,onClose,onNotice}:{action:BackupAction;onClose:()=>void;onNotice:(s:string)=>void}){
 const {account,refresh}=useWallet();
 return <Modal title={titles[action]} onClose={onClose} sensitive>
 {action==='restoreEncryptedBackup'?<><p>Adds wallets from an encrypted Kaspire backup. Existing wallets and saved payments are preserved; duplicate or conflicting data is rejected.</p><Form onSubmit={async(data,form)=>{const file=data.get('backup') as File;requireBackupFile(file);try{await wallet.call('wallet.unlock',{password:String(data.get('password'))});await wallet.call('wallet.restoreEncryptedBackup',{backup:await file.text(),password:String(data.get('backupPassword'))});await refresh();onNotice('Encrypted backup restored.');onClose();}finally{form.reset();}}}><Field label="Wallet password" name="password" type="password" minLength={12} maxLength={256} required autoComplete="current-password"/><Field label="Encrypted backup file" name="backup" type="file" accept=".json,application/json" required/><Field label="Backup password" name="backupPassword" type="password" required autoComplete="off"/><Button className="full-action">Restore wallet</Button></Form></>:
 action==='exportEncryptedBackup'?<><p>Includes wallet derivation and local payment recovery metadata. WalletConnect session keys are excluded. Keep the backup password separately.</p><Form onSubmit={async(data,form)=>{if(data.get('backupPassword')!==data.get('repeat'))throw Error('Backup passwords do not match.');try{const token=await wallet.authenticate(action,account.wallet.address,String(data.get('password'))),backup=await wallet.call('wallet.'+action,{password:String(data.get('backupPassword')),authorizationToken:token});download('Kaspire-encrypted-backup.json',JSON.stringify(backup));onNotice('Backup download requested. Verify the saved file in Files.');onClose();}finally{form.reset();}}}><Field label="Wallet password" name="password" type="password" minLength={12} maxLength={256} required autoComplete="current-password"/><Field label="Backup password (12–256 characters)" name="backupPassword" type="password" minLength={12} maxLength={256} required autoComplete="new-password"/><Field label="Repeat backup password" name="repeat" type="password" minLength={12} maxLength={256} required autoComplete="new-password"/><Button className="full-action">Save encrypted backup</Button></Form></>:
 <SecretExport key={action} kind={action==='exportPrivateKey'?'key':'seed'} onDone={onClose}/>}

 </Modal>;
}
