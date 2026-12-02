import {formatAmount} from '../domain/amount';
export function LockedBalance({asset,privacy=false}:{asset:Record<string,any>;privacy?:boolean}){
 const raw=String(asset.raw_locked_balance??''),decimals=Number(asset.decimals);
 if(!/^[0-9]{1,128}$/.test(raw)||BigInt(raw)===0n||!Number.isInteger(decimals)||decimals<0||decimals>18)return null;
 return <small className="locked-balance">{privacy?'•••••• locked':`+${formatAmount(raw,decimals)} ${asset.symbol} locked`}</small>;
}
