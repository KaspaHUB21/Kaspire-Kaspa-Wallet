import {ActivityFeed} from '../../generated/vendor/apps/browser_extension/src/shared/activityFeed';
import {wallet} from '../security/client';
// Public display state only; never persisted. Keep late responses and loaded
// pages across view reopening, scoped to the exact wallet/account/network.
const feeds=new Map<string,ActivityFeed>();
wallet.addEventListener('locked',()=>feeds.clear());
export function accountActivity(key:string){let feed=feeds.get(key);if(!feed){feed=new ActivityFeed();if(feeds.size>=12)feeds.delete(feeds.keys().next().value!);feeds.set(key,feed);}return feed;}
