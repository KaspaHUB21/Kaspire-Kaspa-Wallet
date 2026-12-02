import {Button,Card,Image} from './ui';
import {Icon} from './icon';
import {formatAmount,parseAmount} from '../domain/amount';
import {listingDecimal,listingUnitPrice,marketImage} from '../domain/market-listing';
type Row=Record<string,any>;
const decimalLabel=(value:unknown)=>{if(value==null)return 'Unavailable';try{const text=listingDecimal(String(value)),places=text.split('.')[1]?.length??0;return formatAmount(parseAmount(text,places),places);}catch{return 'Unavailable';}};
export function Krc20OrderCard({row,busy,onOpen}:{row:Row;busy:boolean;onOpen:()=>void}){
 const ticker=String(row.ticker??row.symbol??''),total=row.totalPrice!=null?String(row.totalPrice):null;
 let unit=row.pricePerToken!=null?decimalLabel(row.pricePerToken):'Unavailable';
 if(unit==='Unavailable'&&total)try{unit=listingUnitPrice(String(row.quantity),total);}catch{/* Never guess a missing quantity or price. */}
 return <Card className="krc20-market-order"><div className="krc20-order-exchange"><div><strong>{decimalLabel(total)}</strong><small>KAS</small></div><Icon kind="chevron"/><Image src={marketImage(row,'krc20')} alt={ticker}/><div className="krc20-order-quantity"><strong>{decimalLabel(row.quantity)}</strong><small>{ticker}</small></div></div><div className="krc20-order-price"><div><small>Price</small><strong>{unit} KAS / {ticker}</strong></div><Button disabled={busy} onClick={onOpen}>View order</Button></div></Card>;
}
