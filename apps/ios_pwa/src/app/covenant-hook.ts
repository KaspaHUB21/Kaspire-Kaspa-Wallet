import {useEffect,useState} from 'react';
import {useWallet} from './context';
import {wallet} from '../security/client';
import {covenantHoldings} from './holdings-cache';
import {covenantSources} from '../domain/holdings-feed';
import {waitForRefresh} from './refresh';
export function useCovenantHoldings(enabled=true){
 const {account}=useWallet(),key=account.wallet.id+':'+account.network+':'+account.address+':'+account.epoch;
 const [feed]=useState(()=>covenantHoldings(key)),[,render]=useState(0);
 const reload=async(refresh=false)=>{if(enabled)await Promise.allSettled(covenantSources.map(source=>feed.load(source,()=>wallet.call('api.category',{category:source,refresh}))));};
 useEffect(()=>{const refresh=(event:Event)=>waitForRefresh(event,reload(true));window.addEventListener('kaspire:refresh',refresh);return()=>window.removeEventListener('kaspire:refresh',refresh);},[feed,enabled]);
 useEffect(()=>{if(!enabled)return;const unsubscribe=feed.subscribe(()=>render(n=>n+1)),progress=(event:Event)=>{const value=(event as CustomEvent).detail;if(value?.key===account.wallet.id+':'+account.network+':'+account.address&&covenantSources.includes(value.source)&&Array.isArray(value.items))feed.progress(value.source,value.items);};wallet.addEventListener('covenant-assets',progress);reload();return()=>{unsubscribe();wallet.removeEventListener('covenant-assets',progress);};},[feed,enabled]);
 const snapshot=feed.snapshot();return {...snapshot,data:snapshot.items,error:[...feed.errors.values()].join(' ')||undefined,reload:()=>void reload(true)};
}
