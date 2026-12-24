import {useEffect,useRef,useState} from 'react';
import {Button,Card,Copy,Details,ErrorBox,Image,Modal,TechnicalDetails} from './ui';
import {formatAmount} from '../domain/amount';
import {Icon} from './icon';
import {marketImage} from '../domain/market-listing';
import {marketReceiptState} from '../domain/market-settlement';
import {escrowMessage} from '../domain/escrow-state';
import {SellerNftTraits} from './seller-nft-traits';
import {TransactionProgress} from './transaction-progress';
type Row=Record<string,any>;
export function OrderSummary({row,kind}:{row:Row;kind:string}){
 const name=String(row.asset??row.ticker??row.symbol??row.terms?.name??row.name??'Asset'),title=kind==='dotk'&&!name.endsWith('.k')?name+'.k':name,seller=row.sellerWalletAddress??row.terms?.seller??row.seller;
 return <><div className="token-hero"><Image nft={kind==='krc721'} src={marketImage(row,kind)} alt={title}/><h2 className="break">{title}{row.tokenId!=null?' #'+row.tokenId:''}</h2></div><Card><Details value={{'Asset type':kind==='dotk'?'dot.k name':kind.toUpperCase(),...(['krc721','kns'].includes(kind)?{}:{Quantity:row.quantity??(kind==='krc20'?'Unavailable':'1')}),'Total price':row.totalPrice!=null?String(row.totalPrice)+' KAS':row.priceSompi!=null?formatAmount(row.priceSompi,8)+' KAS':row.terms?.priceSompi!=null?formatAmount(row.terms.priceSompi,8)+' KAS':'Unavailable',...(row.pricePerToken!=null?{'Price per token':row.pricePerToken+' KAS'}:{}),...(row.currentFee!=null?{'KaspaCom fee':row.currentFee+' KAS'}:{}),...(kind==='krc721'?{Royalty:(row.royaltyFee??0)+' KAS'}:{}),Status:row.status??'Unavailable','Order ID':row.orderId??row.saleId}}/></Card>{kind==='krc721'?<Card><SellerNftTraits row={row}/></Card>:seller&&<Card><h3>Seller</h3><p className="mono break">{seller}</p><Copy value={String(seller)} label="Copy seller address"/></Card>}</>;
}
export function MarketReceipt({row,title,onClose,onCheck}:{row:Row;title:string;onClose:()=>void;onCheck?:(background:boolean)=>Promise<Row>}){
 const state=marketReceiptState(row),callback=useRef(onCheck),inFlight=useRef(false),[checking,setChecking]=useState(false),[error,setError]=useState<unknown>();callback.current=onCheck;
 async function check(background:boolean){if(inFlight.current||!callback.current)return;inFlight.current=true;setChecking(true);try{const result=await callback.current(background);setError(undefined);return result;}catch(e){setError(e);}finally{inFlight.current=false;setChecking(false);}}
 useEffect(()=>{
  if(!onCheck||!state.checking||!(row.localId??state.transactionId))return;let active=true,timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{if(!active)return;const result=document.visibilityState==='visible'?await check(true):undefined;if(active&&(!result||marketReceiptState(result).checking))timer=setTimeout(()=>void poll(),2000);};
  timer=setTimeout(()=>void poll(),1000);return()=>{active=false;clearTimeout(timer);};
 },[row.localId,state.transactionId,!!onCheck,state.checking]);
 return <Modal title={title} presentation="page" onClose={onClose}>
  {state.checking?<TransactionProgress title={row.action==='buy'&&state.syncing?'Finalizing purchase':state.title} transactionId={state.syncing?undefined:state.transactionId} message={row.action==='escrow-buy'?escrowMessage(row):state.syncing?'Confirmed on chain. Updating the KaspaCom order status…':'Checking the exact saved transaction on the network. No second purchase is created.'}/>:<><div className="swap-result-icon"><Icon kind={state.confirmed||state.listed?'check':'refresh'}/></div><h2 className="swap-result-title">{state.title}</h2></>}
  {(!state.checking||state.syncing)&&<Card><Details value={{Status:state.confirmed?'Confirmed':state.listed?'Listed':row.status??row.stage??'Saved',Action:row.action,...(state.syncing?{'KaspaCom status':'Update pending'}:{}),'Transaction ID':state.transactionId,'Order ID':row.orderId}}/></Card>}
  {row.marketSyncError&&state.syncing&&<p className="muted">{row.marketSyncError}</p>}<ErrorBox error={error}/>
  {onCheck&&state.checking&&<Button className="secondary full-action" disabled={checking} onClick={()=>void check(false)}>{checking?'Checking status…':'Check status'}</Button>}
  <TechnicalDetails value={row}/><Button className="full-action" onClick={onClose}>Return to {title}</Button>
 </Modal>;
}
