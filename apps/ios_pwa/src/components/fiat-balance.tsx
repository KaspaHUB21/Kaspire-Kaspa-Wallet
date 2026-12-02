import {useRead} from '../app/hooks';
import {currencies,fiatEstimate} from '../domain/currencies';
export function FiatBalance({rawSompi,privacy,layer2=false}:{rawSompi:unknown;privacy:boolean;layer2?:boolean}){
 const chosen=localStorage.getItem('kaspire.react.currency')??'USD',currency=currencies[chosen]?chosen:'USD';
 const {data}=useRead<{kasUsd:number;rate:number}>('api.price',{currency},currency);
 const value=layer2?null:fiatEstimate(rawSompi,data?.kasUsd,data?.rate,currency);
 return <p className="fiat-balance" aria-label="Estimated fiat balance">{privacy?'Amounts hidden':value??'Live balance'}</p>;
}
