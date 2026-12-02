import * as evm from '../../generated/vendor/apps/browser_extension/src/background/evm';
import type {Network} from '../security/protocol';
import {formatAmount} from '../domain/amount';
import {boundedResponseText} from '../../../browser_extension/src/shared/boundedResponse';
type Row=Record<string,any>;
type Options={rpc?:typeof evm.evmRpc;request?:typeof fetch;origin?:string};
const uint=(value:unknown)=>{if(typeof value==='number'&&!Number.isSafeInteger(value)||! /^(?:0|[1-9]\d*)$/.test(String(value??'')))throw Error('L2 source returned an invalid integer.');const n=BigInt(String(value));if(n<0n||n>=(1n<<256n))throw Error('L2 amount exceeds uint256.');return n;};
const hex=(value:unknown)=>{if(typeof value!=='string'||!/^0x[0-9a-fA-F]+$/.test(value))throw Error('L2 node returned an invalid hexadecimal amount.');const n=BigInt(value);if(n<0n||n>=(1n<<256n))throw Error('L2 amount exceeds uint256.');return n;};
const address=(value:string)=>{if(!/^0x[0-9a-fA-F]{40}$/.test(value))throw Error('Invalid L2 address.');return value;};
const erc20=(token:Row)=>token?.type==null||String(token.type).toUpperCase()==='ERC-20';
export function tokenDecimals(value:unknown):number|null{
 if(typeof value!=='number'&&!(typeof value==='string'&&/^(?:0|[1-9]\d*)$/.test(value)))return null;
 const n=Number(value);return Number.isInteger(n)&&n>=0&&n<=18?n:null;
}
const verifiedUnits=new Map<string,number>();
export async function evmTokenDecimals(network:Network,contract:string,options:Options={}):Promise<number>{
 evm.evmConfig(network);address(contract);
 const raw=await (options.rpc??evm.evmRpc)(network,'eth_call',[{to:contract,data:'0x313ce567'},'latest']);
 if(typeof raw!=='string'||!/^0x[0-9a-fA-F]{64}$/.test(raw))throw Error('Token units could not be verified. Refresh balances before sending.');
 const n=BigInt(raw);if(n>18n)throw Error('Token units exceed the exact transfer profile. Raw holdings remain visible.');
 if(verifiedUnits.size>=2000)verifiedUnits.clear();
 verifiedUnits.set(network+':'+contract.toLowerCase(),Number(n));
 return Number(n);
}
async function read(network:Network,owner:string,kind:'token-balances'|'transactions'|'token-transfers',options:Options){
 evm.evmConfig(network);address(owner);
 const url=new URL(`/read-v1/${network}/api/v2/addresses/${owner}/${kind}`,options.origin??location.origin);
 const response=await (options.request??fetch)(url.href,{credentials:'omit',redirect:'error',cache:'no-store',headers:{accept:'application/json'},signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw Error(`${network==='igra'?'Igra':'Kasplex'} explorer is unavailable (HTTP ${response.status}).`);
 const text=await boundedResponseText(response);if(text.length>4*1024*1024)throw Error('L2 explorer response is too large.');try{return JSON.parse(text);}catch{throw Error('L2 explorer returned unreadable data.');}
}
export async function evmBalance(network:Network,owner:string,options:Options={}){
 const config=evm.evmConfig(network);address(owner);const rpc=options.rpc??evm.evmRpc;
 const [chain,balance]=await Promise.all([rpc(network,'eth_chainId',[]),rpc(network,'eth_getBalance',[owner,'latest'])]);
 if(hex(chain)!==BigInt(config.chainId))throw Error('L2 node reports a different network. No balance was accepted.');const raw=hex(balance);
 const display=evm.formatUnits(raw,18),[whole,fraction]=display.split('.');
 return {evm:true,address:owner,balanceRaw:raw.toString(),balance:whole!.replace(/\B(?=(\d{3})+(?!\d))/g,',')+(fraction?'.'+fraction:''),nativeSymbol:config.nativeSymbol};
}
export function evmTokensFrom(value:unknown,wrapped:string){
 if(!Array.isArray(value))throw Error('L2 token data is incomplete.');
 const tokens:Row[]=[];
 for(const row of value){const token=row?.token;if(!erc20(token))continue;const raw=uint(row?.value),decimals=tokenDecimals(token?.decimals),contract=address(String(token?.address_hash??token?.address??''));if(raw===0n)continue;tokens.push({contract,symbol:String(token.symbol??'TOKEN').toUpperCase().slice(0,80),name:String(token.name??'Unknown token').slice(0,256),decimals,canTransfer:decimals!==null,rawBalance:raw.toString(),balance:decimals===null?raw.toString()+' raw units':formatAmount(raw,decimals),trusted:contract.toLowerCase()===wrapped.toLowerCase(),iconUrl:typeof token.icon_url==='string'?token.icon_url:null});}
 return tokens;
}
export async function evmTokens(network:Network,owner:string,options:Options={}){
 const config=evm.evmConfig(network),tokens=evmTokensFrom(await read(network,owner,'token-balances',options),config.wrapped);
 const unresolved:Row[]=[];
 for(const token of tokens){const cached=verifiedUnits.get(network+':'+token.contract.toLowerCase());if(cached!==undefined){token.decimals=cached;token.canTransfer=true;token.balance=formatAmount(token.rawBalance,cached);}else if(token.decimals===null)unresolved.push(token);}
 if(unresolved.length){
  // Bound optional metadata work. Remaining holdings stay visible as RAW, not
  // zero or an invented decimal amount; refreshing advances cached discovery.
  const rpc=options.rpc??evm.evmRpc;
  let correctChain=false;try{correctChain=hex(await rpc(network,'eth_chainId',[]))===BigInt(config.chainId);}catch{/* Units remain unknown. */}
  if(correctChain){const queue=unresolved.slice(0,8);await Promise.all(Array.from({length:Math.min(4,queue.length)},async()=>{for(;;){const token=queue.shift();if(!token)return;try{const decimals=await evmTokenDecimals(network,token.contract,options);token.decimals=decimals;token.canTransfer=true;token.balance=formatAmount(token.rawBalance,decimals);}catch{/* A failed token never hides other holdings or assumes zero. */}}}));}
 }
 // Preserve the native KatBridge trust labels, independently of holdings. A
 // failed optional trust catalogue must never hide a balance or approve a token.
 try{const response=await (options.request??fetch)('https://api.katbridge.com/token-pair',{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(5000)});if(response.ok){const text=await boundedResponseText(response);if(text.length>1024*1024)throw Error('Bridge catalogue too large.');const value=JSON.parse(text),rows=Array.isArray(value)?value:value.result??value.data??[];if(Array.isArray(rows))for(const row of rows){const chain=Number(row.chainId??row.chain_id??row.l2_chain_id),contract=String(row.l2Contract??row.l2_contract??row.contractAddress??row.l2_address??'');if(row.is_active!==false&&chain===config.chainId&&/^0x[0-9a-fA-F]{40}$/.test(contract))for(const token of tokens)if(token.contract.toLowerCase()===contract.toLowerCase())token.trusted=true;}}}catch{/* Wrapped token trust is pinned locally; no other trust is inferred. */}
 return tokens;
}
export async function evmSnapshot(network:Network,owner:string,options:Options={}){
 const [balance,tokens]=await Promise.allSettled([evmBalance(network,owner,options),evmTokens(network,owner,options)]);
 if(balance.status==='rejected')throw balance.reason;
 return {...balance.value,tokens:tokens.status==='fulfilled'?tokens.value:undefined,tokensError:tokens.status==='rejected'?'Token balances are temporarily unavailable. Native balance remains available.':undefined};
}
function historyRows(value:unknown,tokenTransfer:boolean,nativeSymbol:string){
 const rows=(value as Row)?.items;if(!Array.isArray(rows))throw Error('L2 history returned an incomplete page.');
 return rows.slice(0,50).filter((row:Row)=>!tokenTransfer||erc20(row.token)).map((row:Row)=>{const token=row.token??{},decimals=tokenTransfer?tokenDecimals(token.decimals??row.total?.decimals):18;if(decimals===null)throw Error('L2 history token units are unavailable.');const transactionId=row.transaction_hash??row.tx_hash??row.hash;if(!/^0x[0-9a-fA-F]{64}$/.test(transactionId??''))throw Error('L2 history returned an invalid transaction identity.');return {transactionId,from:row.from?.hash??row.from??'',to:row.to?.hash??row.to??'',amount:formatAmount(uint(tokenTransfer?row.total?.value??row.value:row.value),decimals),symbol:tokenTransfer?String(token.symbol??'TOKEN').toUpperCase():nativeSymbol,fee:!tokenTransfer&&row.gas_used!=null&&row.gas_price!=null?formatAmount(uint(row.gas_used)*uint(row.gas_price),18):null,blockTime:Date.parse(row.timestamp??'')||0,status:String(row.result??row.status??(tokenTransfer?'success':'unknown')),isToken:tokenTransfer};});
}
export async function evmHistory(network:Network,owner:string,options:Options={}){
 const config=evm.evmConfig(network),result=await Promise.allSettled([read(network,owner,'transactions',options).then(v=>historyRows(v,false,config.nativeSymbol)),read(network,owner,'token-transfers',options).then(v=>historyRows(v,true,config.nativeSymbol))]);
 if(result.every(r=>r.status==='rejected'))throw Error('L2 history is temporarily unavailable. Loaded entries are retained.');
 return {items:result.flatMap(r=>r.status==='fulfilled'?r.value:[]).sort((a,b)=>b.blockTime-a.blockTime).slice(0,50),warnings:result.flatMap((r,i)=>r.status==='rejected'?[`${i?'Token':'Native'} L2 history is temporarily unavailable.`]:[])};
}
