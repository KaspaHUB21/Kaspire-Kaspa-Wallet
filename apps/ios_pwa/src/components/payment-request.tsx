import {useState} from 'react';
import {Button,Card,Copy,ErrorBox,Field,QR} from './ui';
import {Icon} from './icon';
import {paymentRequest} from '../domain/payment';
export function PaymentRequest({address,layer2=false}:{address:string;layer2?:boolean}){
 const [amount,setAmount]=useState(''),[error,setError]=useState<unknown>(),[notice,setNotice]=useState('');
 let uri=address,invalid:unknown;try{if(!layer2)uri=paymentRequest(address,amount);}catch(e){invalid=e;}
 return <div className="payment-request">
 {!invalid&&<div className="receive-qr"><QR value={uri}/></div>}
 {!layer2&&<Field label="Requested amount (optional)" inputMode="decimal" placeholder="0.00" value={amount} maxLength={32} onChange={e=>{setAmount(e.target.value);setNotice('');}}/>}
 <ErrorBox error={invalid}/><Card className="receive-address"><p className="mono break">{address}</p></Card>
 <div className="actions payment-request-actions"><Copy value={uri} label="Copy" disabled={!!invalid}/><Button disabled={!!invalid} onClick={()=>{setError(undefined);setNotice('');if(navigator.share)void navigator.share({title:layer2?'Layer 2 address':'Kaspa payment request',text:uri}).catch(e=>{if(e?.name!=='AbortError')setError(e);});else void navigator.clipboard.writeText(uri).then(()=>setNotice('Payment request copied. Sharing is not available in this browser.'),setError);}}><Icon kind="share"/>Share</Button></div>
 {notice&&<p role="status" className="muted">{notice}</p>}<ErrorBox error={error}/>
 </div>;
}
