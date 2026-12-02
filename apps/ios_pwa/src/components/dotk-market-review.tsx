import {Card,Details} from './ui';
import {formatAmount} from '../domain/amount';
type Row=Record<string,any>;
export const dotkSaleWarning='The sale reserve is not a fee. Listing locks the name on-chain. A sale and a cancellation can race; only one can succeed. Never send payments directly to the deed or sale address.';
function kas(value:unknown){return typeof value==='string'&&/^\d+$/.test(value)||typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?formatAmount(String(value),8)+' KAS':'Unavailable';}
export function isDotkMarketReview(review:Row){return ['list','buy','cancel'].includes(review.action)&&typeof review.name==='string'&&'sellerNetSompi' in review&&'saleReserveSompi' in review&&'deedBondSompi' in review;}
export function DotkMarketReview({review}:{review:Row}){
 let raw=String(review.transactionJson??'');try{raw=JSON.stringify(JSON.parse(raw),null,2);}catch{/* Keep unavailable/malformed data visible without inventing transaction fields. */}
 return <><Card className="dotk-market-review"><h3 className="break">{review.name.endsWith('.k')?review.name:review.name+'.k'}</h3><Details value={{
  'Gross sale price':kas(review.priceSompi),
  'Seller proceeds on purchase':kas(review.sellerNetSompi),
  'Marketplace fee on purchase (2.1%)':kas(review.marketplaceFeeSompi),
  'Sale reserve (returned to seller)':kas(review.saleReserveSompi),
  'Existing name bond (stays with name)':kas(review.deedBondSompi),
  'Network fee for this transaction':kas(review.feeSompi),
  'Your KAS change':kas(review.changeSompi),
  'Signing account':review.sender??'Unavailable',Seller:review.seller??'Unavailable',
  'Fee recipient — pinned from hub21.kas':review.feeAddress??'Unavailable',
  'Sale covenant ID':review.covenantId??'Unavailable','Effective mass':review.mass??'Unavailable','Native review hash':review.reviewHash??'Unavailable'
 }}/></Card><Card><p>{dotkSaleWarning}</p></Card><Card className="dotk-market-review"><details><summary>Raw transaction JSON (unsigned)</summary><pre className="break">{raw||'Unavailable'}</pre></details></Card></>;
}
