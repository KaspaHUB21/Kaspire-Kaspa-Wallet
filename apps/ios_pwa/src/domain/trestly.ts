import {formatAmount} from './amount';
type Row=Record<string,any>;
export const nativeSwapProfile='trestly-mainnet-v2';
export function nativeSwapReview(review:Row){
 if(review.profile!==nativeSwapProfile||!['buy','sell'].includes(review.side)||!['amountIn','amountOut','maxFeeSompi','tokenValueSompi'].every(k=>/^\d+$/.test(String(review[k]))))throw Error('Invalid native swap review. Refresh the quote.');
 return {'You pay':formatAmount(review.amountIn,review.side==='buy'?8:6)+(review.side==='buy'?' KAS':' kUSDT'),
  'You receive':formatAmount(review.amountOut,review.side==='buy'?6:8)+(review.side==='buy'?' kUSDT':' KAS'),
  'Pool fee':'0.50% · included','Network fee':'up to '+formatAmount(review.maxFeeSompi,8)+' KAS',
  ...(review.side==='buy'?{'Your token storage':formatAmount(review.tokenValueSompi,8)+' KAS · not a fee'}:{})};
}
export function nativeBalance(value:Row){
 if(!value||typeof value.complete!=='boolean'||!/^\d+$/.test(value.verifiedRaw)||!/^\d+$/.test(value.maximumRaw)||!/^(0|[1-9]\d*)(\.\d{1,6})?$/.test(value.maximumAmount)||!Number.isInteger(value.count)||value.count<0||value.count>64)throw Error('kUSDT balance unavailable.');
 const [whole,fraction='']=value.maximumAmount.split('.');
 if(BigInt(whole+fraction.padEnd(6,'0'))!==BigInt(value.maximumRaw)||BigInt(value.maximumRaw)>BigInt(value.verifiedRaw))throw Error('kUSDT balance verification differs.');
 return value;
}
