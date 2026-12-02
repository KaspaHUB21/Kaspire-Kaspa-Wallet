import {wallet} from '../security/client';
import {HoldingsFeed} from '../domain/holdings-feed';
const feeds=new Map<string,HoldingsFeed>();
wallet.addEventListener('locked',()=>feeds.clear());
export function covenantHoldings(key:string){let feed=feeds.get(key);if(!feed){feed=new HoldingsFeed();if(feeds.size>=12)feeds.delete(feeds.keys().next().value!);feeds.set(key,feed);}return feed;}
