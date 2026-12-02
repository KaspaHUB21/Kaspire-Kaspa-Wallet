/** A MAX quote must cover the exact final value, not a one-wei placeholder.
 * Gas only increases, avoiding oscillation between value-dependent branches.
 * Non-convergence is an unsigned error, never a guessed fee or replacement. */
import {evmUint256} from './evm-integers';
export async function maxEvmTransfer(balance:bigint,gasPrice:bigint,estimate:(value:bigint,priced:boolean)=>Promise<bigint>){
 evmUint256(balance);evmUint256(gasPrice);
 if(balance<=0n||gasPrice<0n)throw Error('Insufficient balance for amount and network fee.');
 let gas=21000n;
 for(let attempt=0;attempt<8;attempt++){
  const value=balance-gas*gasPrice;
  if(value<=0n)throw Error('Insufficient balance for amount and network fee.');
  // Bootstrap without a gas price: balance-aware RPC estimators otherwise cap
  // the first call at our initial 21,000-gas fee reserve. Never sign this quote.
  const required=evmUint256(await estimate(value,false));
  if(required<21000n||required>30000000n)throw Error('Invalid L2 gas estimate. Nothing was signed.');
  if(required<=gas){
   // Re-simulate the EXACT final amount at the ACTUAL gas price. This remains
   // mandatory even if contract execution depends on tx.gasprice or value.
   const final=evmUint256(await estimate(value,true));
   if(final<21000n||final>30000000n)throw Error('Invalid L2 gas estimate. Nothing was signed.');
   if(final<=gas)return {value,gas};
   gas=final;continue;
  }
  gas=required;
 }
 throw Error('MAX gas estimate did not stabilize. Refresh or enter a smaller amount. Nothing was signed.');
}
