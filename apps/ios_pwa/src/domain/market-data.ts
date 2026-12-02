export type MarketRow=Record<string,any>;
export function marketRows(value:unknown):MarketRow[]{
 const rows=Array.isArray(value)?value:value&&typeof value==='object'?['orders','offers','items','records','nfts'].map(key=>(value as MarketRow)[key]).find(Array.isArray):undefined;
 if(!Array.isArray(rows))throw Error('Marketplace returned an incomplete page. Previously loaded entries are retained.');
 return rows.filter(row=>row&&typeof row==='object'&&!Array.isArray(row));
}
export function marketTraits(value:unknown):Record<string,string>{
 if(value==null)return {};if(typeof value!=='object'||Array.isArray(value))throw Error('Invalid trait filter.');
 const entries=Object.entries(value);if(entries.length>64)throw Error('Too many trait filters.');
 for(const [key,text]of entries)if(!key||key.length>128||typeof text!=='string'||!text||text.length>256)throw Error('Invalid trait filter.');
 return Object.fromEntries(entries) as Record<string,string>;
}
export function traitOptions(value:unknown):Record<string,string[]>{
 if(!value||typeof value!=='object'||Array.isArray(value))return {};
 return Object.fromEntries(Object.entries(value).slice(0,100).flatMap(([key,values])=>key.length<=128&&Array.isArray(values)?[[key,[...new Set(values.filter((v):v is string=>typeof v==='string'&&v.length<=256))].slice(0,500)]]:[]));
}
export function nextMarketPage(value:MarketRow,offset:number,count:number):number|string|null{
 const explicit=value.nextOffset??value.next??value.nextCursor;
 if(explicit!==null&&explicit!==undefined&&explicit!==''){if(typeof explicit==='number'&&Number.isSafeInteger(explicit)&&explicit>=0||typeof explicit==='string'&&explicit.length<=256)return explicit;throw Error('Invalid marketplace cursor.');}
 if('nextOffset'in value||'next'in value||'nextCursor'in value)return null;
 return Number.isSafeInteger(value.totalCount)&&offset+count<value.totalCount?offset+count:null;
}
export function mergeMarketRows(previous:MarketRow[],current:MarketRow[]){
 const merged=[...previous],indexes=new Map<string,number>();
 const key=(r:MarketRow)=>r.orderId?'order:'+r.orderId:r.listingTransactionId?'listing:'+r.listingTransactionId:r.localId?'local:'+r.localId:r.saleId?'sale:'+r.saleId:r.tokenId!=null?(r.ticker??r.tick??r.symbol??'')+':'+r.tokenId:null;
 merged.forEach((r,i)=>{const k=key(r);if(k)indexes.set(k,i);});
 for(const row of current){const k=key(row),index=k?indexes.get(k):undefined;if(index!==undefined)merged[index]={...merged[index],...row};else{if(k)indexes.set(k,merged.length);merged.push(row);}}
 return merged;
}
