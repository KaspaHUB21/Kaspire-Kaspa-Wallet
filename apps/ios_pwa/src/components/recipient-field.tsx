import type {InputHTMLAttributes} from 'react';
import {RecipientPicker} from './recipient-picker';
import {Button} from './ui';
import {Icon} from './icon';
export function RecipientField({value,onChange,onScan,layer2=false,scanLabel='Scan recipient QR code',label=layer2?'Layer 2 recipient (0x…)':'Address / KNS / .k name'}:{value:string;onChange:(value:string)=>void;onScan:()=>void;layer2?:boolean;label?:string;scanLabel?:string}){
 return <div className="field recipient-field"><label className="floating-input grow"><span>{label}</span><input aria-label={label} value={value} onChange={e=>onChange(e.target.value)} placeholder={label} required autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}/></label>{!layer2&&<RecipientPicker onSelect={onChange}/>}<Button type="button" className="icon icon-action" aria-label={scanLabel} onClick={onScan}><Icon kind="qr"/></Button></div>;
}
export function FloatingField({label,...props}:InputHTMLAttributes<HTMLInputElement>&{label:string}){return <label className="field floating-input"><span>{label}</span><input aria-label={label} placeholder={label} {...props}/></label>;}
