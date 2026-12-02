import {useWallet} from '../app/context';
import {formatAmount} from '../domain/amount';
import {Card,Copy,Details,Modal} from './ui';
import {Icon} from './icon';
type Row=Record<string,any>;
function kas(value:unknown){if(value==null||! /^-?\d+$/.test(String(value))||typeof value==='number'&&!Number.isSafeInteger(value))return 'Unavailable';return formatAmount(String(value),8)+' KAS';}
function Parties({title,value,fallback,privacy}:{title:string;value:unknown;fallback?:string;privacy:boolean}){
 const rows=Array.isArray(value)?value:typeof value==='string'&&value?[{address:value}]:[];
 return <Card><h3 className="detail-section-label">{title}</h3>{rows.length?rows.map((party:Row,index:number)=><div className="transaction-party" key={index}><p className="mono break">{party.address||'Not available'}</p>{party.amountSompi!=null&&<p>{privacy?'••••••':kas(party.amountSompi)}</p>}{party.address&&<Copy value={party.address} label="Copy address"/>}</div>):<p className="mono break">{fallback||'Not available'}</p>}</Card>;
}
export function TransactionDetail({row,onClose}:{row:Row;onClose:()=>void}){
 const {account,privacy}=useWallet(),incoming=row.incoming===true,amount=privacy?'••••••':row.displayAmount??row.amount??(row.amountSompi!=null?kas(row.amountSompi):'Unavailable'),asset=row.assetSymbol??'KAS';
 const date=row.blockTime?new Date(row.blockTime):null,status=row.status??(row.isAccepted===true?'Confirmed':row.isAccepted===false?'Not accepted / pending':'Unavailable');
 return <Modal title="Transaction details" onClose={onClose} presentation="page">
 <div className="transaction-hero"><Icon kind={incoming?'receive':'send'}/><div><p>{row.operationLabel??(incoming?'Received':'Sent')}</p><h2 className="break">{amount} {row.displayAmount||row.amount?asset:''}</h2></div></div>
 <Card><h3 className="detail-section-label">Transfer</h3><Details value={{Direction:row.operationLabel??(incoming?'Received':'Sent'),Asset:(row.assetKind??'KAS')+' · '+asset,Amount:amount,Status:status,Date:date&&!Number.isNaN(date.valueOf())?date.toLocaleString():'Unavailable'}}/>{row.amountIsWalletChange&&<p className="muted">Amount is the wallet's own balance movement, not the pool's transaction total.</p>}</Card>
 <Parties title="From" value={row.from} privacy={privacy} fallback={incoming?row.counterparty:account.address}/><Parties title="To" value={row.to} privacy={privacy} fallback={incoming?account.address:row.counterparty}/>
 <Card><h3 className="detail-section-label">Network</h3><Details value={{...(row.feeSompi!=null?{Fee:privacy?'••••••':kas(row.feeSompi)}:{}),...(row.totalInputSompi!=null?{'Total inputs':privacy?'••••••':kas(row.totalInputSompi)}:{}),...(row.totalOutputSompi!=null?{'Total outputs':privacy?'••••••':kas(row.totalOutputSompi)}:{}),Inputs:row.inputCount,Outputs:row.outputCount,Mass:row.mass,'Block DAA score':row.blockDaaScore,...(row.isCoinbase!=null?{Coinbase:row.isCoinbase?'Yes':'No'}:{})}}/></Card>
 <Card><h3 className="detail-section-label">Transaction ID</h3><p className="mono break">{row.transactionId}</p><Copy value={row.transactionId} label="Copy transaction ID"/>{/^[a-f0-9]{64}$/i.test(row.transactionId)&&<p><a target="_blank" rel="noopener noreferrer" href={'https://explorer.kaspa.org/txs/'+row.transactionId}>Check on explorer</a></p>}</Card>
 {(row.tokenId??row.covenantId)&&<Card><h3 className="detail-section-label">Token / asset ID</h3><p className="mono break">{row.tokenId??row.covenantId}</p><Copy value={String(row.tokenId??row.covenantId)}/></Card>}
 {!privacy&&<details><summary>Technical transaction details</summary><Details value={row}/></details>}
 </Modal>;
}
