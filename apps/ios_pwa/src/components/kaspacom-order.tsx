import {useEffect,useState} from 'react';
import {Button,Details,Image,Modal} from './ui';
import {formatAmount,parseAmount} from '../domain/amount';
import {listingDecimal,listingUnitPrice,marketImage} from '../domain/market-listing';
type Row=Record<string,any>;
export function KaspaComOrder({row,kind,own,busy,loadSummary,onClose,onTransact}:{row:Row;kind:string;own:boolean;busy:boolean;loadSummary:(ticker:string)=>Promise<Row>;onClose:()=>void;onTransact:()=>void}){
 const ticker=String(row.asset??row.ticker??row.symbol??row.name??'Asset'),title=ticker+(row.tokenId!=null?' #'+row.tokenId:'');
 const escrow=kind==='krc721'&&row.isDecentralized===false;
 const [floor,setFloor]=useState<string>();
 useEffect(()=>{if(kind!=='krc20')return;let active=true;void loadSummary(ticker).then(value=>{if(active&&value.floorPrice!=null)setFloor(String(value.floorPrice));},()=>{});return()=>{active=false;};},[ticker,kind]);
 const price=row.totalPrice!=null?String(row.totalPrice):row.priceSompi!=null?formatAmount(row.priceSompi,8).replaceAll(',',''):null;
 let unit=row.pricePerToken!=null?String(row.pricePerToken):null,inverse:string|null=null;
 if(kind==='krc20')try{if(price&&!unit)unit=listingUnitPrice(String(row.quantity),price);const q=listingDecimal(String(row.quantity)),fraction=q.split('.')[1]?.length??0,p=price?parseAmount(listingDecimal(price),8):0n;if(p>0n)inverse=formatAmount(parseAmount(q,fraction)*10n**16n/(10n**BigInt(fraction)*p),8);}catch{/* Missing quote fields are not zero. */}
 return <Modal title={title} onClose={onClose}><div className="kaspacom-order">
 {kind==='krc721'&&<div className="listing-nft-image"><Image nft src={marketImage(row,kind)} alt={title}/></div>}
 {escrow&&<div><strong>Legacy escrow</strong><p>Payment including marketplace charges: {row.requiredKaspa??'Unavailable'} KAS, before network fee. The NFT is delivered after payment; this is not an atomic PSKT swap.</p></div>}
 <Details value={{Price:price==null?'Unavailable':price+' KAS',...(kind==='krc20'?{Quantity:row.quantity??'Unavailable','Floor Price':(floor??'Unavailable')+' KAS / '+ticker,'Price per token':(unit??'Unavailable')+' KAS / '+ticker,'1 KAS':(inverse??'Unavailable')+' '+ticker}:{}),'KaspaCom fee':row.currentFee==null?'Unavailable':row.currentFee+' KAS',...(kind==='krc721'?{Royalty:(row.royaltyFee??0)+' KAS'}:{}),Seller:row.sellerWalletAddress??row.seller??'Unavailable',Status:row.status??'Unavailable'}}/>
 <div className="listing-actions"><Button type="button" className="secondary" onClick={onClose}>Back</Button>{row.status==='LISTED_FOR_SALE'&&(!escrow||!own)&&<Button className="secondary" disabled={busy} onClick={onTransact}>{own?'Cancel listing':escrow?'Review escrow purchase':'Review purchase'}</Button>}</div>
 </div></Modal>;
}
