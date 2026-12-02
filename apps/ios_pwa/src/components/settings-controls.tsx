import type {ReactNode} from 'react';
import {Icon,type IconKind} from './icon';
export function SettingTile({icon,title,detail,onClick,disabled=false,trailing}:{icon:IconKind;title:string;detail?:string;onClick?:()=>void;disabled?:boolean;trailing?:IconKind}){
 const content=<><Icon kind={icon}/><span className="grow"><strong>{title}</strong>{detail&&<small>{detail}</small>}</span>{trailing&&<Icon kind={trailing}/>}</>;
 return onClick?<button type="button" className="setting-tile" onClick={onClick} disabled={disabled}>{content}</button>:<div className="setting-tile">{content}</div>;
}
export function SettingSwitch({icon,title,subtitle,checked,onChange}:{icon:IconKind;title:string;subtitle?:string;checked:boolean;onChange:(v:boolean)=>void}){return <label className="setting-switch"><Icon kind={icon}/><span className="grow"><strong>{title}</strong>{subtitle&&<small>{subtitle}</small>}</span><input type="checkbox" role="switch" aria-label={title} checked={checked} onChange={e=>onChange(e.target.checked)}/><span className="switch-track" aria-hidden="true"/></label>;}
export function SettingSelect({icon,label,children,...props}:React.SelectHTMLAttributes<HTMLSelectElement>&{icon:IconKind;label:string;children:ReactNode}){return <label className="field setting-select"><span>{label}</span><Icon kind={icon}/><select aria-label={label} {...props}>{children}</select><Icon kind="chevron"/></label>;}
