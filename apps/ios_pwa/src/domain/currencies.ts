// Mirrors FiatCurrency in Android app_settings.dart. Display estimates only;
// transaction amounts and approvals never use floating-point fiat arithmetic.
export const currencies:Record<string,{symbol:string;label:string}>={
 USD:{symbol:'$',label:'US Dollar'},EUR:{symbol:'€',label:'Euro'},GBP:{symbol:'£',label:'British Pound'},AUD:{symbol:'A$',label:'Australian Dollar'},CAD:{symbol:'C$',label:'Canadian Dollar'},JPY:{symbol:'¥',label:'Japanese Yen'},CNY:{symbol:'CN¥',label:'Chinese Yuan'},INR:{symbol:'₹',label:'Indian Rupee'},BRL:{symbol:'R$',label:'Brazilian Real'},CHF:{symbol:'CHF',label:'Swiss Franc'},KRW:{symbol:'₩',label:'South Korean Won'},SGD:{symbol:'S$',label:'Singapore Dollar'},HKD:{symbol:'HK$',label:'Hong Kong Dollar'},NZD:{symbol:'NZ$',label:'New Zealand Dollar'},MXN:{symbol:'MX$',label:'Mexican Peso'},ZAR:{symbol:'R',label:'South African Rand'},SEK:{symbol:'kr',label:'Swedish Krona'},NOK:{symbol:'kr',label:'Norwegian Krone'},DKK:{symbol:'kr',label:'Danish Krone'},PLN:{symbol:'zł',label:'Polish Zloty'},TRY:{symbol:'₺',label:'Turkish Lira'},IDR:{symbol:'Rp',label:'Indonesian Rupiah'},AED:{symbol:'د.إ',label:'UAE Dirham'},SAR:{symbol:'﷼',label:'Saudi Riyal'},THB:{symbol:'฿',label:'Thai Baht'},MYR:{symbol:'RM',label:'Malaysian Ringgit'},PHP:{symbol:'₱',label:'Philippine Peso'}
};
export function fiatEstimate(rawSompi:unknown,price:unknown,rate:unknown,currency:string){
 if(rawSompi==null||!/^\d+$/.test(String(rawSompi))||typeof rawSompi==='number'&&!Number.isSafeInteger(rawSompi)||typeof price!=='number'||!Number.isFinite(price)||price<0||typeof rate!=='number'||!Number.isFinite(rate)||rate<=0||!currencies[currency])return null;
 const value=Number(rawSompi)/1e8*price*rate;if(!Number.isFinite(value))return null;
 return currencies[currency].symbol+value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' '+currency;
}
