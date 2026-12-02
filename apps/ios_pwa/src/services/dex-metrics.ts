import {kronNativeMarket,type DexMarket} from '../domain/dex-metrics';
type Row=Record<string,any>;
// One bounded, paginated catalogue scan, not a request per displayed token.
// Progressive updates and cancellation keep quotes/authorization independent.
export async function loadKronMarkets(ids:Set<string>,signal:AbortSignal,publish:(rows:Record<string,DexMarket>)=>void){
 const found:Record<string,DexMarket>={},seen=new Set<string>();let cursor='';
 const timed=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
 for(let page=0;page<12;page++){
  const url=new URL('https://kasvio.network/api/kcc20/v4/tokens');url.searchParams.set('limit','100');if(cursor)url.searchParams.set('cursor',cursor);
  const response=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error',signal:timed,headers:{accept:'application/json'}});
  if(!response.ok)throw Error('KRON display metadata temporarily unavailable.');
  const text=await response.text();if(text.length>4*1024*1024)throw Error('KRON display catalogue is too large.');
  const data=JSON.parse(text);if(!Array.isArray(data.data)||data.data.length>100)throw Error('Invalid KRON display catalogue.');
  for(const row of data.data as Row[]){if(!ids.has(row.covenant_id))continue;const value=kronNativeMarket(row);if(value)found[row.covenant_id]=value;}
  signal.throwIfAborted();publish({...found});
  const next=data.pagination?.next_cursor;
  if(ids.size===Object.keys(found).length||data.pagination?.has_more!==true||typeof next!=='string'||!next||next.length>4096||seen.has(next))return;
  seen.add(next);cursor=next;
 }
}
