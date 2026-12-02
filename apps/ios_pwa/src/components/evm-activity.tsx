import {useState} from 'react';
import {useWallet} from '../app/context';
import {useRead} from '../app/hooks';
import {Button,Card,Copy,Details,ErrorBox,Modal} from './ui';
import {Icon} from './icon';
type Row=Record<string,any>;
export function EvmActivity({embedded=false}:{embedded?:boolean}){
 const {account,privacy}=useWallet(),[detail,setDetail]=useState<Row>(),{data,error,loading,reload}=useRead<{items:Row[];warnings:string[]}>('evm.history',{},account.wallet.id+account.network);
 return <><div className="top-line">{!embedded&&<h2>Activity</h2>}<Button className="icon icon-action" onClick={reload} aria-label="Refresh activity"><Icon kind="refresh"/></Button></div><ErrorBox error={error}/>{data?.warnings.map(w=><p role="status" key={w}>{w}</p>)}{loading&&<p role="status">Loading Layer 2 activity…</p>}{data?.items.length===0&&!data.warnings.length&&!loading&&<p>No Layer 2 transactions returned.</p>}
 {(data?.items??[]).map((row,index)=><Card key={row.transactionId+':'+index}><Button className="asset-row" onClick={()=>setDetail(row)}><Icon kind={row.incoming?'receive':'send'}/><span className="grow"><strong>{row.incoming?'Received':'Sent'} {row.assetSymbol}</strong><small className="catalogue-subtitle">{row.blockTime?new Date(row.blockTime).toLocaleString():'Pending'}</small></span><span className="asset-value">{privacy?'••••••':row.displayAmount}</span></Button></Card>)}
 {detail&&<Modal title="Transaction details" onClose={()=>setDetail(undefined)} presentation="page"><Card><Details value={{Direction:detail.incoming?'Received':'Sent',Asset:detail.assetSymbol,Amount:privacy?'••••••':detail.displayAmount,Status:detail.status,Date:detail.blockTime?new Date(detail.blockTime).toLocaleString():'Pending'}}/></Card><Card><Details value={{From:detail.from,To:detail.to,Network:account.network==='igra'?'Igra Network':'Kasplex zkEVM',Fee:privacy?'••••••':detail.fee??'Unavailable'}}/></Card><p className="mono break">{detail.transactionId}</p><Copy value={detail.transactionId} label="Copy transaction ID"/><a href={(account.network==='igra'?'https://explorer.igralabs.com':'https://explorer.kasplex.org')+'/tx/'+detail.transactionId} target="_blank" rel="noopener noreferrer">Check on explorer</a></Modal>}
 </>;
}
