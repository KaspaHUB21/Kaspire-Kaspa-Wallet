import type {OperationHost} from './operations';
import * as evm from '../../generated/vendor/apps/browser_extension/src/background/evm';
import {evmReceiptStatus} from './evm-payment';
type Row=Record<string,any>;
export async function providerBinding(h:OperationHost,a:Row,from:string){
 const canonical=(value:unknown):string=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const digest=async(value:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(value)))),v=>v.toString(16).padStart(2,'0')).join('');
 if(a.requestId!==undefined&&(typeof a.requestId!=='string'||a.requestId.length>160))throw Error('Invalid dApp request identity.');
 const parameterDigest=await digest([a.chain,a.method,a.params]);
 return {key:await digest([a.requestId??'local:'+parameterDigest,a.chain]),digest:parameterDigest};
}
export async function providerEntries(h:OperationHost,from:string,includeWallet=false){
 const all=Object.values(await h.call('savedSignedOperations')) as Row[],rows:Row[]=[];
 const directRaw=await h.read(`payment.${h.context.network}.${h.context.wallet.id}.${h.context.address}`),direct=directRaw?JSON.parse(directRaw):null;
 for(const entry of all){
  if(entry.operation!=='signEvmTransaction'||entry.walletAddress!==h.context.wallet.address)continue;
  const request=JSON.parse(entry.request),hash=entry.result?.transactionHash;
  if(request.from?.toLowerCase()!==from.toLowerCase()||request.chainId!==evm.evmConfig(h.context.network).chainId)continue;
  // Preserve and expose legacy provider receipts too; never replace them with
  // fresh nonces merely because the old version had no stable request ID.
  const receiptRaw=await h.read('evm.provider.'+String(hash).slice(2)),receipt=receiptRaw?JSON.parse(receiptRaw):null;
  const walletPayment=receipt?.source==='wallet'||!request.providerBinding&&direct?.signed?.transactionHash===hash;
  if(!includeWallet&&walletPayment)continue;
  // Old versions could stop after the generic signature commit, before their
  // supplemental provider/payment record. Orphans must remain recoverable too.
  rows.push({entry,request,hash,walletPayment});
 }
 await h.guard();return rows;
}
export async function providerReceipt(h:OperationHost,row:Row){
 const raw=await h.read('evm.provider.'+row.hash.slice(2)),cached=raw?JSON.parse(raw):null;
 if(cached?.receipt&&evmReceiptStatus(cached.receipt,row.hash)===cached.status)return cached.status;
 const chain=await evm.evmRpc(h.context.network,'eth_chainId');
 if(BigInt(chain)!==BigInt(evm.evmConfig(h.context.network).chainId))throw Error('RPC chain differs from the saved payment.');
 const receipt=await evm.evmRpc(h.context.network,'eth_getTransactionReceipt',[row.hash]);await h.guard();
 const status=evmReceiptStatus(receipt,row.hash);
 if(status)await h.write('evm.provider.'+row.hash.slice(2),JSON.stringify({signed:row.entry.result,request:row.request,status,receipt,...(row.walletPayment?{source:'wallet'}:{})}));
 return status;
}
export async function assertNoPendingProvider(h:OperationHost,from:string){
 for(const row of await providerEntries(h,from,true))if(!await providerReceipt(h,row))throw Error('A saved L2 payment is still pending / unresolved: '+row.hash+'. Check Send or Pair dApp before creating another payment.');
}
export async function recoverProvider(h:OperationHost,row:Row,resend=false){
 if(await providerReceipt(h,row))return row.hash;
 const transaction=await evm.evmRpc(h.context.network,'eth_getTransactionByHash',[row.hash]);await h.guard();
 if(transaction){if(String(transaction.hash).toLowerCase()!==row.hash.toLowerCase())throw Error('Saved payment lookup returned another transaction.');return row.hash;}
 if(!resend)throw Error('The same signed dApp payment is saved: '+row.hash+'. Check / resend it in Pair dApp. No replacement was created.');
 await h.requestApproval('confirm','Resend the same saved L2 payment',{...row.request,transactionHash:row.hash,warning:'Only the original signed bytes will be sent. No new transaction is created.'},'');
 await h.guard();const hash=await evm.evmRpc(h.context.network,'eth_sendRawTransaction',[row.entry.result.rawTransaction]);
 if(String(hash).toLowerCase()!==row.hash.toLowerCase())throw Error('The RPC returned a different transaction hash. Original bytes remain saved.');
 return row.hash;
}
