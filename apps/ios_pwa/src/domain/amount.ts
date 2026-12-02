/** Monetary arithmetic never passes through IEEE-754. */
export function parseAmount(value:string,decimals:number):bigint {
 if(!Number.isInteger(decimals)||decimals<0||decimals>18||value.length>100||!/^(0|[1-9]\d*)(\.\d+)?$/.test(value))throw Error('Enter an amount using a decimal point.');
 const [whole,fraction='']=value.split('.');if(fraction.length>decimals)throw Error(`This asset supports ${decimals} decimal places.`);
 return BigInt(whole+fraction.padEnd(decimals,'0'));
}
export function formatAmount(value:string|bigint,decimals=8):string {
 const raw=BigInt(value),negative=raw<0n,text=(negative?-raw:raw).toString().padStart(decimals+1,'0');
 const whole=(decimals?text.slice(0,-decimals):text).replace(/\B(?=(\d{3})+(?!\d))/g,',');
 const fraction=decimals?text.slice(-decimals).replace(/0+$/,''):'';
 return (negative?'-':'')+whole+(fraction?'.'+fraction:'');
}
export function percent(raw:string,part:25|50|75|100):string{return (BigInt(raw)*BigInt(part)/100n).toString();}
export function exactJson(text:string):unknown{
 if(new TextEncoder().encode(text).length>1_048_576)throw Error('Response is too large.');
 return JSON.parse(text,(key,value:unknown)=>{if(typeof value==='number'&&(!Number.isFinite(value)||Number.isInteger(value)&&!Number.isSafeInteger(value)))throw Error('An amount exceeds the exact numeric range.');return value;});
}
