import {mergeMarketRows,type MarketRow as Row} from './market-data';
export function nftHistoryCursor(value:unknown){
 if(value===undefined||value==='')return {version:1,local:0,remote:0 as number|null};
 if(typeof value!=='string'||value.length>200)throw Error('Invalid NFT history cursor.');let cursor:any;
 try{cursor=JSON.parse(value);}catch{throw Error('Invalid NFT history cursor.');}
 if(cursor?.version!==1||!Number.isSafeInteger(cursor.local)||cursor.local<0||cursor.local>10000||cursor.remote!==null&&(!Number.isSafeInteger(cursor.remote)||cursor.remote<0||cursor.remote>10000))throw Error('Invalid NFT history cursor.');return cursor as {version:number;local:number;remote:number|null};
}
export function nftHistoryPage(own:Row[],remote:Row,cursor:ReturnType<typeof nftHistoryCursor>){
 if(!Array.isArray(own)||!Array.isArray(remote?.offers))throw Error('NFT history returned an incomplete page.');
 const sorted=own.slice().sort((a,b)=>Number(b.createdAt??0)-Number(a.createdAt??0)),local=sorted.slice(cursor.local,cursor.local+10),next=remote.nextOffset??null;
 if(next!==null&&(!Number.isSafeInteger(next)||next<=(cursor.remote??-1)||next>10000))throw Error('Invalid NFT history cursor.');
 const records=mergeMarketRows(local,remote.offers),localNext=Math.min(cursor.local+10,sorted.length);
 return {records,nextCursor:localNext<sorted.length||next!==null?JSON.stringify({version:1,local:localNext,remote:next}):null};
}
