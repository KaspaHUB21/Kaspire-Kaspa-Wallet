// Display-only prices: never used by a builder, review, signer or token balance.
import {krc20Id,assetExplorer} from '../domain/asset-links';
type Row=Record<string,any>;
type Input={id:string;symbol:string;kind:string;standard:string;network:string};
type Get=(url:string)=>Promise<any>;
const explorer='https://kaspatoken.kaslab.space';
export function displayPrice(value:unknown):number|null{
 if(value==null||typeof value==='boolean'||typeof value==='string'&&(!value.trim()||!/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value.trim())))return null;
 if(typeof value!=='number'&&typeof value!=='string')return null;
 const number=Number(value);return Number.isFinite(number)&&number>=0?number:null;
}
export async function displayJson(url:string){
 const response=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000),headers:{accept:'application/json'}});
 if(!response.ok)throw Error(`Market data unavailable (${response.status}).`);
 const text=await response.text();if(new TextEncoder().encode(text).length>1024*1024)throw Error('Market response too large.');return JSON.parse(text);
}
const settled=<T>(value:PromiseSettledResult<T>)=>value.status==='fulfilled'?value.value:undefined;
export function kassealSpot(token:Row,id:string){
 if(token?.meta?.covenantId!==id||token?.meta?.decimals!==0||token?.verification!=='verified')return null;
 const cap=displayPrice(token.marketCapSompi),supply=displayPrice(token.supply?.total);
 // Cap / whole-token supply; never use the 1,000-token lot as one token.
 return cap!=null&&supply!=null&&supply>0?cap/100000000/supply:null;
}
export async function loadTokenMarket(a:Input,kasUsd:()=>Promise<unknown>,get:Get=displayJson){
 const id=a.kind==='krc20'?krc20Id(a.symbol):a.id.toLowerCase(),link=assetExplorer(a.kind,id,a.symbol);
 if(!link)throw Error('Invalid token identity.');
 const empty={tokenId:id,priceKas:null as number|null,priceUsd:null as number|null,explorerUrl:link};
 if(a.network!=='mainnet')return empty;
 const reference=async()=>{try{const value=displayPrice(await kasUsd());return value!=null&&value>0?value:null;}catch{return null;}};
 if(a.kind==='krc20'){
  const [detail,floors,referenceResult]=await Promise.allSettled([get(explorer+'/api/token/'+id),get('https://api.kaspa.com/api/floor-price'),reference()]);
  const data=settled(detail)?.data,valid=data?.id===id;
  const raw=settled(floors),list=Array.isArray(raw)?raw:raw?.data??raw?.items??raw?.result;
  const floor=Array.isArray(list)?list.find((r:Row)=>String(r.ticker??r.tick??r.symbol).toUpperCase()===a.symbol.toUpperCase()):undefined;
  const floorPrice=displayPrice(floor?.floor_price??floor?.price);
  const priceKas=floorPrice!=null&&floorPrice>0?floorPrice:valid?displayPrice(data.price_kas):null,usd=settled(referenceResult);
  const priceUsd=priceKas!=null&&usd!=null?priceKas*usd:valid?displayPrice(data.price_usd):null;
  return {...empty,priceKas,priceUsd,imageUrl:valid?data.image_url:undefined};
 }
 const referenceTask=reference();
 if(a.standard==='kasseal-kcc20'){
  try{const catalogue=await get('https://kaspire.kaslab.space/dex-test-v1/kasseal-mainnet/tokens?'+new URLSearchParams({sort:'mcap-volume',search:id,cursor:''})),tokens=catalogue?.tokens,token=Array.isArray(tokens)?tokens.find((r:Row)=>r.meta?.covenantId===id):undefined,priceKas=token?kassealSpot(token,id):null;
   if(priceKas!=null){const usd=await referenceTask;return {...empty,priceKas,priceUsd:usd!=null?priceKas*usd:null};}
  }catch{/* Display-only explorer fallback; never a signing fallback. */}
 }
 const [detail,referenceResult]=await Promise.allSettled([get(explorer+'/api/kcc20/dex/token/'+id),referenceTask]);
 const market=settled(detail)?.data?.market,valid=market?.covenant_id===id;
 const priceKas=valid?displayPrice(market.price_kas):null,usd=settled(referenceResult);
 const priceUsd=priceKas!=null&&usd!=null?priceKas*usd:valid?displayPrice(market.price_usd):null;
 return {...empty,priceKas,priceUsd,imageUrl:valid?market.image_url:undefined};
}
