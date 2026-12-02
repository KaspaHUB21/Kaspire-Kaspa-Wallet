import {Card,Details} from './ui';
import {formatAmount} from '../domain/amount';
import {p2shRetirement} from '../domain/p2sh';
export function P2shReview({review:r}:{review:Record<string,any>}){
 const kas=(value:any)=>formatAmount(String(value),8)+' KAS';
 return <Card><h3>Review payment</h3><Details value={{Recipient:r.recipient,[r.sendAll?'Amount (Max)':'Amount']:kas(r.amountSompi),'Network fee':kas(r.feeSompi),...(BigInt(r.changeSompi)>0n?{'Fresh P2SH change':kas(r.changeSompi),'Change address':r.changeAddress}:{}),Inputs:r.inputCount}}/>{BigInt(r.changeSompi)===0n&&<p>No change output · entire spendable balance minus the network fee.</p>}<p>{p2shRetirement}</p></Card>;
}
