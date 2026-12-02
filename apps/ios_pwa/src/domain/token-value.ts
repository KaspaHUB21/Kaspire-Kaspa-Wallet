// Approximate market display only. Neither signing nor token quantities use
// floating-point values; unknown units/prices remain unavailable.
export function tokenValue(raw:unknown,decimals:unknown,price:unknown):number|null{
 if(raw==null||!/^\d+$/.test(String(raw))||typeof raw==='number'&&!Number.isSafeInteger(raw)||typeof decimals!=='number'||!Number.isInteger(decimals)||decimals<0||decimals>18||typeof price!=='number'||!Number.isFinite(price)||price<0)return null;
 const value=Number(raw)/10**decimals*price;return Number.isFinite(value)?value:null;
}
export function priceLabel(value:unknown,unit:string){return typeof value==='number'&&Number.isFinite(value)&&value>=0?value.toLocaleString('en-US',{maximumFractionDigits:8})+' '+unit:'Unavailable';}
