// Catalogue-only display values. Never feed these into quotes or signing.
import {displayPrice,kassealSpot} from '../services/token-market';
type Row=Record<string,any>;
export type DexMarket={priceKas:number|null;marketCapKas:number|null;volume24hKas:number|null;supply?:number|null};
const sompi=(value:unknown)=>{const n=displayPrice(value);return n==null?null:n/100000000;};
const number=(value:number,digits:number)=>new Intl.NumberFormat('en-US',value>0&&value<10**-digits?{maximumSignificantDigits:6}:{maximumFractionDigits:digits}).format(value);
export function dexMarket(venue:string,t:Row,extra?:DexMarket):DexMarket{
 if(venue==='kasseal')return {priceKas:kassealSpot(t,String(t.meta?.covenantId??'')),marketCapKas:sompi(t.marketCapSompi),volume24hKas:sompi(t.volume24hSompi)};
 const priceKas=extra?.priceKas??displayPrice(t.priceKas??t.meta?.priceKas);
 return {priceKas,marketCapKas:extra?.marketCapKas??displayPrice(t.marketCapKas)??(priceKas!=null&&extra?.supply!=null?priceKas*extra.supply:null),volume24hKas:extra?.volume24hKas??displayPrice(t.volume24hKas??t.volume24h)};
}
export function dexMetrics(venue:string,t:Row,kasUsd:unknown,extra?:DexMarket){
 const values=dexMarket(venue,t,extra),rate=displayPrice(kasUsd),explicit=displayPrice(t.marketCapUsd??t.market_cap_usd),cap=explicit??(rate!=null&&rate>0&&values.marketCapKas!=null?rate*values.marketCapKas:null);
 return {'Market cap':cap==null?'Unavailable':'$'+number(cap,2)+' USD','Price per token':values.priceKas==null?'Unavailable':number(values.priceKas,12)+' KAS','24h volume':values.volume24hKas==null?'Unavailable':number(values.volume24hKas,8)+' KAS'};
}
export function kronNativeMarket(row:Row):DexMarket|null{
 const market=row.market,decimals=row.token_units?.decimals;
 if(!/^[a-f0-9]{64}$/.test(row.covenant_id??'')||market!=null&&market.covenant_id!==row.covenant_id||row.token_units?.status!=='verified'||!Number.isInteger(decimals)||decimals<0||decimals>18)return null;
 const priceKas=displayPrice(market?.price_kas),supply=row.current_supply_complete===true&&/^\d+$/.test(String(row.current_supply_raw))?displayPrice(row.current_supply_raw):null;
 const cap=priceKas!=null&&supply!=null?priceKas*(supply/10**decimals):null;
 return {priceKas,marketCapKas:cap!=null&&Number.isFinite(cap)?cap:null,volume24hKas:displayPrice(market?.volume_24h_kas),supply:supply==null?null:supply/10**decimals};
}
