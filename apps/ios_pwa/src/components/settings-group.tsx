import {useState,type ReactNode} from 'react';
import {Icon,type IconKind} from './icon';
export function SettingsGroup({title,subtitle,icon,children,className=''}:{title:string;subtitle:string;icon:IconKind;children:ReactNode;className?:string}){
 const [open,setOpen]=useState(false);
 return <details className={'settings-section '+className} onToggle={e=>setOpen(e.currentTarget.open)}><summary><Icon kind={icon}/><span className="grow"><strong>{title}</strong><small>{subtitle}</small></span><Icon kind="chevron"/></summary>{open&&<div className="settings-section-content">{children}</div>}</details>;
}
