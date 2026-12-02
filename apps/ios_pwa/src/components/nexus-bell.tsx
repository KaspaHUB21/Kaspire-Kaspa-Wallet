import {useEffect,useState} from 'react';
import {useWallet} from '../app/context';
import {wallet} from '../security/client';
import {Button} from './ui';
import {Icon} from './icon';
export function NexusBell(){
 const {account,navigate}=useWallet(),[unread,setUnread]=useState(0);
 useEffect(()=>{let active=true,running=false;setUnread(0);const poll=async()=>{if(running||document.visibilityState!=='visible')return;running=true;try{const result=await wallet.call('nexus.notifications');if(active&&result.connected===true&&Number.isSafeInteger(result.unread))setUnread(result.unread);}catch{/* Notifications must not affect balance or create an automatic login prompt. */}finally{running=false;}};void poll();const timer=setInterval(()=>void poll(),10000),wake=()=>void poll();document.addEventListener('visibilitychange',wake);wallet.addEventListener('resume',wake);return()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',wake);wallet.removeEventListener('resume',wake);};},[account.wallet.id,account.address,account.epoch]);
 return <Button type="button" className="icon icon-action nexus-bell" aria-label={'Nexus Offers notifications'+(unread?' · '+unread+' unread':'')} onClick={()=>navigate('nexus?view=notifications')}><Icon kind="bell"/>{unread>0&&<span className="notification-badge" aria-hidden="true">{unread>99?'99+':unread}</span>}</Button>;
}
