import {evmConfig,evmRpc} from '../../generated/vendor/apps/browser_extension/src/background/evm';
import type {Network} from '../security/protocol';
type Row=Record<string,any>;
type Options={rpc?:typeof evmRpc;attempts?:number;pause?:()=>Promise<void>;guard?:()=>Promise<void>};
// A sendRawTransaction response proves submission, not execution. Only a mined
// receipt for these exact signed bytes may complete the encrypted journal.
export function evmReceiptStatus(receipt:unknown,hash:string):'confirmed'|'reverted'|null{
 if(receipt==null)return null;
 const r=receipt as Row;
 if(typeof r!=='object'||typeof r.transactionHash!=='string'||r.transactionHash.toLowerCase()!==hash.toLowerCase()||
    !/^0x[0-9a-fA-F]{64}$/.test(r.blockHash??'')||!/^0x[0-9a-fA-F]+$/.test(r.blockNumber??'')||
    !/^0x0*[01]$/.test(r.status??''))throw Error('Invalid L2 confirmation. The saved transaction remains preserved.');
 return BigInt(r.status)===1n?'confirmed':'reverted';
}
export async function checkEvmPayment(record:Row,network:Network,options:Options={}){
 const config=evmConfig(network),rpc=options.rpc??evmRpc,hash=String(record.signed?.transactionHash??'');
 if(!/^0x[0-9a-fA-F]{64}$/.test(hash))throw Error('Invalid saved L2 transaction.');
 const result=(status:string)=>({transactionId:hash,status,operation:record.operation});
 if(record.completed&&['confirmed','reverted'].includes(record.stage))return {record,result:result(record.stage)};
 const chain=await rpc(network,'eth_chainId',[]);await options.guard?.();
 if(typeof chain!=='string'||!/^0x[0-9a-fA-F]+$/.test(chain)||BigInt(chain)!==BigInt(config.chainId))throw Error('L2 RPC chain differs from the selected network.');
 for(let i=0;i<(options.attempts??1);i++){
  const receipt=await rpc(network,'eth_getTransactionReceipt',[hash]);await options.guard?.();
  const status=evmReceiptStatus(receipt,hash);
  if(status)return {record:{...record,completed:true,stage:status,receipt,confirmedAt:Date.now()},result:result(status)};
  if(i+1<(options.attempts??1))await (options.pause??(()=>new Promise(resolve=>setTimeout(resolve,1500))))();
 }
 return {record,result:result('pending')};
}
export function evmTransferOperation(request:Row,network:Network,token?:Row){
 return {kind:'evm',sender:request.from,recipient:request.recipient,ticker:request.tokenSymbol,displayAmount:request.displayAmount,
  network:evmConfig(network).name,...(token?{tokenContract:request.to,decimals:Number(token.decimals)}:{})};
}
