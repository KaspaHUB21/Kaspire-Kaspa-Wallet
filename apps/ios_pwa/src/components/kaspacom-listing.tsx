import {useEffect,useState} from 'react';
import {Button,ErrorBox,Field,Form,Image,Modal} from './ui';
import {formatAmount,parseAmount} from '../domain/amount';
import {listingDecimal,listingTotal,listingUnitPrice,marketImage} from '../domain/market-listing';
type Row=Record<string,any>;
export function KaspaComListing({asset,kind,busy,loadSummary,onClose,onSubmit}:{asset:Row;kind:string;busy:boolean;loadSummary:(ticker:string)=>Promise<Row>;onClose:()=>void;onSubmit:(args:Row)=>Promise<void>}){
 const ticker=String(asset.asset??asset.ticker??asset.symbol??asset.name??''),token=kind==='krc20';
 const [quantity,setQuantity]=useState(''),[unit,setUnit]=useState(''),[price,setPrice]=useState(''),[floor,setFloor]=useState<string>(),[loading,setLoading]=useState(token),[error,setError]=useState<unknown>();
 const [edited,setEdited]=useState(false);
 useEffect(()=>{if(!token)return;let active=true;void loadSummary(ticker).then(row=>{if(!active)return;try{const value=listingDecimal(String(row.floorPrice));parseAmount(value,8);setFloor(value);setUnit(old=>old||value);}catch{setFloor(undefined);}},()=>{if(active)setFloor(undefined);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[ticker,token]);
 let total='',actual='';if(token){try{total=listingTotal(quantity,unit);actual=listingUnitPrice(quantity,total);}catch{/* Partial input is not a failed order. */}}else{total=price;}
 const available=asset.raw_balance!=null&&Number.isInteger(asset.decimals)?formatAmount(String(asset.raw_balance),asset.decimals):asset.balance!=null?String(asset.balance):null;
 return <Modal title={'List '+ticker+(asset.tokenId!=null?' #'+asset.tokenId:'')} onClose={onClose}><div className="kaspacom-listing">
 {!token&&kind==='krc721'&&<div className="listing-nft-image"><Image nft src={marketImage(asset,kind)} alt={ticker}/></div>}
 {token&&<div className="listing-balance"><p>Available: {available??'Unavailable'} {ticker}</p><p>Floor Price: {loading?'Loading…':floor??'Unavailable'} KAS / {ticker}</p></div>}
 <Form onSubmit={async()=>{setError(undefined);try{const q=token?listingDecimal(quantity):'1',p=listingDecimal(token?unit:price),rounded=token?listingTotal(q,p):p;
  if(token){const raw=parseAmount(q,Number(asset.decimals??8));if(raw<=0n)throw Error('Enter a positive token amount.');if(asset.raw_balance!=null&&raw>BigInt(asset.raw_balance))throw Error('Token amount exceeds the available balance.');}
  if(parseAmount(rounded,8)<1000000n)throw Error('KaspaCom listings require a total price of at least 0.01 KAS.');
  await onSubmit({action:'list',asset,quantity:q,unitPrice:p,totalPrice:rounded});
 }catch(e){setError(e);}}}>
 {token&&<><Field label="Token amount" name="quantity" inputMode="decimal" autoComplete="off" value={quantity} onChange={e=>{setQuantity(e.target.value);setEdited(true);}} required/><Field label="Price per token in KAS" name="price" inputMode="decimal" autoComplete="off" value={unit} onChange={e=>{setUnit(e.target.value);setEdited(true);}} required/></>}
 <Field label="Total price in KAS" name="total" inputMode="decimal" autoComplete="off" value={total} readOnly={token} onChange={token?undefined:e=>setPrice(e.target.value)} required/>
 {token&&<small className="listing-price-note">KaspaCom total is rounded to two decimals.{actual&&<> Actual price: {actual} KAS / {ticker}.</>}</small>}
 {token&&edited&&quantity&&unit&&!total&&<p className="muted">Enter a valid amount and price. The rounded total must be at least 0.01 KAS.</p>}
 <ErrorBox error={error}/><div className="listing-actions"><Button type="button" className="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button className="secondary" disabled={busy||!total}>Review listing</Button></div>
 </Form></div></Modal>;
}
