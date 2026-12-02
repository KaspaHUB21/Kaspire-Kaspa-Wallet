import {wallet} from '../security/client';
import {confirmedMarketPayment,marketTransactionId} from '../domain/market-confirmation';
/** Checks the exact durable signature. Never calls resume, sign, or submit. */
export async function checkMarketPayment(row:Record<string,any>){
 const proof=await wallet.call<Record<string,any>>('wallet.checkSavedPayment',{transactionId:marketTransactionId(row)});
 return confirmedMarketPayment(row,proof);
}
