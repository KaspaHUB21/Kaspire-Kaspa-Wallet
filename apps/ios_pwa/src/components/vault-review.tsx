import type {ReactNode} from 'react';
import {formatAmount} from '../domain/amount';
type Row=Record<string,any>;
export const vaultKind=(kind:string)=>kind==='timeLock'?'Time-Locked Vault':'Dead Man’s Switch';
export const vaultAmount=(raw:unknown)=>formatAmount(String(raw),8)+' KAS';
export function VaultLine({label,children}:{label:string;children:ReactNode}){return <div className="vault-line"><dt>{label}</dt><dd>{children}</dd></div>;}
export function VaultReview({review:r}:{review:Row}){
 const t=r.terms,lock=t.kind==='timeLock';
 return <div className="vault-review"><dl className="vault-facts">
  <VaultLine label="Vault">{t.name}</VaultLine>
  <VaultLine label="Action">{r.action}</VaultLine>
  <VaultLine label="Amount">{vaultAmount(r.amountSompi)}</VaultLine>
  <VaultLine label="Network fee">{vaultAmount(r.feeSompi)}</VaultLine>
  {r.action==='create'&&!lock&&<VaultLine label="Beneficiary discovery notice">{vaultAmount(r.beneficiaryNoticeSompi)}, paid to the beneficiary (not a fee)</VaultLine>}
  <VaultLine label={lock?'Unlock DAA':'Inactivity duration (DAA)'}>{t.limitDaa}</VaultLine>
  <VaultLine label="Owner">{t.owner}</VaultLine>
  {t.beneficiary&&<VaultLine label="Beneficiary">{t.beneficiary}</VaultLine>}
  <VaultLine label="Recipient">{r.recipient}</VaultLine>
  <VaultLine label="Covenant ID">{r.covenantId}</VaultLine>
 </dl>
 {r.action==='heartbeat'&&<p>The full vault balance is preserved. The owner pays the network fee from a separate KAS output.</p>}
 {lock&&<p>There is no early cancellation. The on-chain DAA score, not the estimated date, determines when funds can be released.</p>}
 {t.openingHash&&<p>File-bound v2: opening requires the encrypted opening file, its password and the owner wallet. Loss of file or password permanently prevents opening. The file key becomes public in the final opening transaction; it is unique to this vault.</p>}
 </div>;
}
