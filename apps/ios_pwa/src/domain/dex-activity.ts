import {formatAmount} from './amount';
type Row=Record<string,unknown>;
const record=(v:unknown):v is Row=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const unavailable='Activity data could not be read. Previously loaded entries are retained. Refresh to retry.';
/** Public history is an envelope on Rocket, and already a list on other venues. */
export function readDexActivity(value:unknown):{rows:Row[]|null;warning?:string}{
 let list=value;
 for(let depth=0;depth<3&&!Array.isArray(list);depth++){
  if(!record(list)||list.error!=null)return {rows:null,warning:unavailable};
  const key=['activity','items','data'].find(k=>Object.hasOwn(list as Row,k));
  if(!key)return {rows:null,warning:unavailable};
  list=list[key];
 }
 if(!Array.isArray(list)||!list.every(record))return {rows:null,warning:unavailable};
 return {rows:list};
}
function text(value:unknown):string|undefined{return typeof value==='string'&&value.trim()?value.trim():undefined;}
function first(row:Row,keys:string[]):string|undefined{for(const key of keys){const v=text(row[key]);if(v)return v;}return undefined;}
function raw(value:unknown,decimals:number,unit:string){
 if(typeof value==='number'&&!Number.isSafeInteger(value)||!['string','number','bigint'].includes(typeof value)||! /^-?\d{1,100}$/.test(String(value)))return 'Unavailable';
 return formatAmount(String(value),decimals)+(unit?' '+unit:'');
}
export function dexActivityTitle(row:Row){return [first(row,['operationLabel','side','type'])??'Swap',first(row,['symbol','tick','ticker','token_ticker','assetSymbol'])].filter(Boolean).join(' ');}
/** Display only documented units. Malformed amounts can never throw during render. */
export function dexActivityDetails(venue:string,row:Row):Record<string,string|undefined>{
 const transactionId=first(row,['transactionId','txid','transaction_id']);
 const receipt=venue==='kron'&&transactionId&&/^[a-f0-9]{64}$/.test(transactionId)&&record(row.rawJson)&&first(row.rawJson,['transactionId'])===transactionId&&(!row.covenantId||record(row.rawJson.token)&&row.rawJson.token.covenantId===row.covenantId)?row.rawJson:undefined;
 const summary=receipt&&record(receipt.summary)?receipt.summary:undefined;
 const ticker=first(row,['symbol','tick','ticker','token_ticker','assetSymbol']);
 const display=typeof row.displayAmount==='string'&&/^-?\d[\d,]*(\.\d+)?$/.test(row.displayAmount)?row.displayAmount:undefined;
 const tokens=display?display+(ticker?' '+ticker:''):venue==='rocket'?raw(row.amount_tokens??row.amountTokens,3,ticker??'tokens'):venue==='kasforge'?raw(row.tokens,0,ticker??'tokens'):'Unavailable';
 return {'Token amount':tokens,'KAS trade amount':raw(row.kasSompi??(venue==='rocket'?row.kas_flow_sompi??row.kasFlowSompi:summary?.grossKasSompi),8,'KAS'),
  'Transaction ID':first(row,['txid','transactionId','tx_id','transaction_id']),
  'Token covenant ID':first(row,['token_id','tokenId','covenantId','kcc20_covenant_id','token']),
  ...(first(row,['status','state'])?{Status:first(row,['status','state'])}:{})};
}
