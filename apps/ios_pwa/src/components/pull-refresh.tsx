import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Icon} from './icon';
import {refreshWallet} from '../app/refresh';
// Native DOM coordinates only. Never transform the root or move hit targets.
export function PullRefresh({children,header,onRefresh}:{children:ReactNode;header?:ReactNode;onRefresh?:()=>Promise<unknown>}){
 const element=useRef<HTMLElement>(null),[distance,setDistance]=useState(0),[refreshing,setRefreshing]=useState(false);
 const refresh=useRef(onRefresh??refreshWallet);refresh.current=onRefresh??refreshWallet;
 useEffect(()=>{const host=element.current;if(!host)return;let start:number|undefined,last=0,active=true,busy=false;
 const begin=(event:TouchEvent)=>{const target=event.target as Element;start=event.touches.length===1&&host.scrollTop<=0&&!document.querySelector('dialog[open]')&&!target.closest('input,textarea,select,[contenteditable=true]')?event.touches[0].clientY:undefined;last=0;};
 const move=(event:TouchEvent)=>{if(start===undefined)return;if(event.touches.length!==1||host.scrollTop>0){start=undefined;last=0;setDistance(0);return;}last=Math.max(0,Math.min(120,event.touches[0].clientY-start));if(last>12&&event.cancelable)event.preventDefault();setDistance(last);};
 const end=()=>{if(start!==undefined&&last>=72&&!busy){busy=true;setRefreshing(true);void refresh.current().finally(()=>{busy=false;if(active)setRefreshing(false);});}start=undefined;last=0;setDistance(0);};
 const cancel=()=>{start=undefined;last=0;setDistance(0);};
 host.addEventListener('touchstart',begin,{passive:true});host.addEventListener('touchmove',move,{passive:false});host.addEventListener('touchend',end,{passive:true});host.addEventListener('touchcancel',cancel,{passive:true});return()=>{active=false;host.removeEventListener('touchstart',begin);host.removeEventListener('touchmove',move);host.removeEventListener('touchend',end);host.removeEventListener('touchcancel',cancel);};},[]);
 return <main ref={element} className="app-content">{(distance>12||refreshing)&&<div className="pull-indicator" role="status"><Icon kind="refresh"/>{refreshing?'Refreshing…':distance>=72?'Release to refresh':'Pull to refresh'}</div>}{header}<div className="screen-content">{children}</div></main>;
}
