import {Card} from './ui';

/** A submission acknowledgement is not a completed payment. */
export function TransactionProgress({title='Confirming payment',message,transactionId}:{title?:string;message?:string;transactionId?:string}){
 return <Card className="transaction-progress"><div role="status" aria-live="polite"><progress aria-label={title}/><h3>{title}</h3><p>{message??'Checking the saved transaction on the network. No new payment is created.'}</p></div>{transactionId&&<p className="mono break">{transactionId}</p>}</Card>;
}
