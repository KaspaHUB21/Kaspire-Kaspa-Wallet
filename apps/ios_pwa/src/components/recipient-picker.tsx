import {useState} from 'react';
import {useWallet} from '../app/context';
import {useRead} from '../app/hooks';
import {Button,ErrorBox,Modal} from './ui';
import {Icon} from './icon';
export function RecipientPicker({onSelect}:{onSelect:(address:string)=>void}){
 const {account}=useWallet(),[open,setOpen]=useState(false);
 return <><Button type="button" className="icon icon-action" aria-label="Choose saved recipient" onClick={()=>setOpen(true)}><Icon kind="contacts"/></Button>{open&&<Recipients identity={account.wallet.id} onClose={()=>setOpen(false)} onSelect={address=>{onSelect(address);setOpen(false);}}/>}</>;
}
function Recipients({identity,onClose,onSelect}:{identity:string;onClose:()=>void;onSelect:(address:string)=>void}){
 const {data,error,loading}=useRead<string|null>('wallet.store.read',{key:'contacts.v1'},identity);
 let rows:{id:string;name:string;address:string}[]=[];try{const parsed=JSON.parse(data??'[]');if(Array.isArray(parsed))rows=parsed.filter(row=>typeof row?.address==='string'&&typeof row?.name==='string');}catch{/* Invalid encrypted contact data is not a valid recipient. */}
 return <Modal title="Address book" presentation="page" onClose={onClose}><ErrorBox error={error}/>{loading&&<p role="status">Loading contacts…</p>}{rows.map(row=><Button type="button" className="asset-row" key={row.id} onClick={()=>onSelect(row.address)}><Icon kind="wallet"/><span className="grow"><strong>{row.name}</strong><small className="catalogue-subtitle mono break">{row.address}</small></span><Icon kind="chevron"/></Button>)}{!loading&&!rows.length&&<p>No saved contacts. Add a contact in Settings → Network → Address book.</p>}</Modal>;
}
