import * as evm from '../../generated/vendor/apps/browser_extension/src/background/evm';
import type {Network} from '../security/protocol';
import {evmUint256} from '../domain/evm-integers';
export async function evmTransactionFields(network:Network,from:string,to:string,value:bigint,data:string){
 evmUint256(value);
 const [nonce,gasPrice,gas]=await Promise.all([
  evm.evmRpc(network,'eth_getTransactionCount',[from,'pending']),
  evm.evmRpc(network,'eth_gasPrice',[]),
  evm.evmRpc(network,'eth_estimateGas',[{from,to,value:'0x'+value.toString(16),...(data?{data}:{})}])
 ]);
 return {nonce:evmUint256(nonce),gasPrice:evmUint256(gasPrice),gas:evmUint256(gas)};
}
