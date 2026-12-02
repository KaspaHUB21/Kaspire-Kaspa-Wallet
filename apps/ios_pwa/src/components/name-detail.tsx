import {useWallet} from '../app/context';
import {useRead} from '../app/hooks';
import {Button,Card,Copy,Details,ErrorBox,Modal} from './ui';
export function DotkDetail({name,onClose}:{name:string;onClose:()=>void}){
 const {account}=useWallet(),full=name.toLowerCase().endsWith('.k')?name.toLowerCase():name.toLowerCase()+'.k';
 const {data,error,loading,reload}=useRead<Record<string,any>>('api.dotkDetail',{name:full},account.address+full);
 return <Modal title={full} onClose={onClose} presentation="page"><Card><h3>dot.k covenant name</h3><p className="break">{full}</p><Copy value={full}/></Card>
 {loading&&<p role="status">Verifying the current owner with the Kaspa node…</p>}<ErrorBox error={error}/>{!!error&&<Button className="secondary" onClick={reload}>Retry</Button>}
 {data?.verified===true&&<><Card className="success"><h3>Ownership verified</h3><p>Native deed derivation + live node proof</p></Card>{data.address.toLowerCase()!==account.address.toLowerCase()&&<Card><p>The owner has changed since this wallet listing was loaded. Refresh the wallet.</p></Card>}
 <Card><h3>Payment address</h3><p className="mono break">{data.address}</p><Copy value={data.address}/></Card><Card><Details value={{'Deed address (not a payment recipient)':data.deedAddress,'Registry covenant ID':data.registryCovenantId,'Live deed outpoint':data.outpoint}}/></Card></>}
 <p className="muted">Use this .k name in the KAS or asset recipient field. Kaspire verifies its current owner before preparing a payment.</p></Modal>;
}
