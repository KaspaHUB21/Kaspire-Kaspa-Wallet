import {formatAmount,parseAmount} from './amount';

/** A comma from an iOS decimal keyboard is a decimal separator, never grouping. */
export function listingDecimal(value:string):string{
 const text=value.trim().replace(',', '.');
 if(text.length>100||!/^\d+(\.\d+)?$/.test(text))throw Error('Enter a decimal amount using a point or comma, without thousands separators.');
 const [whole,fraction]=text.split('.');return BigInt(whole).toString()+(fraction==null?'':'.'+fraction);
}
export function listingTotal(quantity:string,unitPrice:string):string{
 const decimal=(value:string)=>{const [w,f='']=listingDecimal(value).split('.');return {n:BigInt(w+f),d:f.length};};
 const q=decimal(quantity),p=decimal(unitPrice);if(q.d>18||p.d>8)throw Error('Too many decimal places.');
 const divisor=10n**BigInt(q.d+p.d),cents=(q.n*p.n*100n+divisor/2n)/divisor;
 if(cents<=0n||cents>9000000000n)throw Error('Listing price is outside the marketplace range (minimum 0.01 KAS).');
 return `${cents/100n}.${String(cents%100n).padStart(2,'0')}`;
}
export function listingUnitPrice(quantity:string,total:string):string{
 const text=listingDecimal(quantity),fraction=text.split('.')[1]?.length??0,q=parseAmount(text,fraction);
 if(!q)throw Error('Enter a positive token amount.');
 return formatAmount(parseAmount(listingDecimal(total),8)*10n**BigInt(fraction)/q,8);
}
export function marketImage(row:Record<string,any>,kind:string):string|undefined{
 const ticker=row.ticker??row.symbol;
 return row.imageUrl??row.image_url??row.logoUrl??row.nft?.imageUrl??(ticker?(kind==='krc721'&&row.tokenId!=null?'https://kaspire.kaslab.space/krc721-read-v1/images/'+encodeURIComponent(ticker)+'/'+encodeURIComponent(row.tokenId):kind==='krc20'?'https://kaspire.kaslab.space/api/token-logos/krc20/'+String(ticker).toLowerCase():undefined):undefined);
}
