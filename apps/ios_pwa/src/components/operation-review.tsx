import {Card,Copy,Details,TechnicalDetails} from './ui';
import {formatAmount} from '../domain/amount';
import {psktTokenDetails} from '../../generated/vendor/apps/browser_extension/src/shared/psktTokenReview';
import {nativeSwapProfile,nativeSwapReview} from '../domain/trestly';
import {P2shReview} from './p2sh-review';
import {evmCallDetails} from '../domain/evm-review';
import {DotkMarketReview,isDotkMarketReview} from './dotk-market-review';
import {VaultReview} from './vault-review';
type Row=Record<string,any>;
function kas(value:unknown){return typeof value==='string'&&/^-?\d+$/.test(value)||typeof value==='number'&&Number.isSafeInteger(value)?formatAmount(String(value),8)+' KAS':'Unavailable';}
export function CoreReview({review}:{review:Row}){
 if(review.kaspireWyrmReview===true)return <><Card><h3>Covenant Wyrm · GothDAG</h3>
 <p>{review.action?'This consumes the current Wyrm state and creates its authorized successor.':'This creates a permanent Mainnet asset. One KAS remains locked in its state cell.'}</p>
 <Details value={{Action:review.action??'Genesis mint',Serial:review.serial,Element:review.element,'Covenant ID':review.covenantId,
 'Template hash':review.templateHash,'Confirmed action DAA':review.actionDaaScore,Recipient:review.recipient,Name:review.name,
 'Feed kind':review.specialFeedKind,Specialization:review.specialization,'Network fee':kas(review.feeSompi)}}/>
 </Card><TechnicalDetails value={review}/></>;
 if(['kaspire-covenant-vault-v1','kaspire-covenant-vault-v2'].includes(review.profile)&&review.terms)return <VaultReview review={review}/>;
 if(review.profile==='dotk-listing-recovery-v1')return <Card><p>{review.message}</p><pre className="dotk-recovery-code">{JSON.stringify(review.offer)}</pre><Copy value={JSON.stringify(review.offer)} label="Copy recovery code"/></Card>;
 if(isDotkMarketReview(review))return <DotkMarketReview review={review}/>;
 if(review.descriptor==='kip22-p2sh-v1')return <P2shReview review={review}/>;
 if(review.profile===nativeSwapProfile)return <><Card><h3>KAS / kUSDT swap</h3><Details value={nativeSwapReview(review)}/>{review.side==='buy'&&<p>The 1.5 KAS token storage is recoverable and is not a fee.</p>}<p>Exact-state swap · pool fee included.</p><p className="mono break">{review.sender}</p></Card><TechnicalDetails value={review}/></>;
 const lines=psktTokenDetails(review);
 return <>{lines.length>0&&<Card><h3>Token amounts</h3>{lines.map((line,i)=><p className="break" key={i}>{line}</p>)}</Card>}<BaseCoreReview review={review}/></>;
}
function BaseCoreReview({review}:{review:Row}){
 const rows:Row={};
 if(Array.isArray(review.outputs)&&Array.isArray(review.inputs))return <PsktReview review={review}/>;
 if(review.tokenSymbol&&review.displayAmount!=null){
  const native=review.chainId===38833?'iKAS':'KAS',contractCall=review.data&&review.data!=='0x';
  if(contractCall&&review.tokenSymbol===native)rows['Native asset']=native;
  else{rows.Asset=review.tokenSymbol;rows.Amount=String(review.displayAmount)+' '+review.tokenSymbol;}
  if(contractCall){rows['Native value (not the token amount)']=formatAmount(String(review.valueWei),18)+' '+native;rows['Contract warning']='A contract call can move tokens even when the native value is zero. Verify the action and raw token units below.';}
  Object.assign(rows,evmCallDetails(review));
  rows.From=review.from;rows.To=review.recipient;
  if(/^\d+$/.test(String(review.gasLimit))&&/^\d+$/.test(String(review.gasPriceWei)))rows['Maximum network fee']=formatAmount(BigInt(review.gasLimit)*BigInt(review.gasPriceWei),18)+' '+(review.chainId===38833?'iKAS':'KAS');
 }
 if(review.ticker&&Number.isSafeInteger(review.amount)&&Number.isInteger(review.decimals))rows['Token amount']=formatAmount(String(review.amount),review.decimals)+' '+review.ticker;
 for(const [field,label]of Object.entries({origin:'Origin',address:'Wallet address',sender:'From',recipient:'To',network:'Network',transactionId:'Transaction ID',inputCount:'Inputs',outputCount:'Outputs',transactionCount:'Transactions',covenantId:'Token covenant ID',ticker:'Token'}))if(review[field]!=null)rows[label]=review[field];
 for(const [field,label]of Object.entries({amountSompi:'Amount',feeSompi:'Network fee',changeSompi:'Wallet change',totalInputSompi:'Input value',maximumDebitSompi:'Maximum debit',lockedKasSompi:'Existing token-cell reserve',lockedKasOutputSompi:'Final token-cell reserve',lockedKasTopUpSompi:'Reserve top-up (not fee)',lockedKasReleasedSompi:'Released reserve'}))if(review[field]!=null)rows[label]=kas(review[field]);
 return <><Card>{Object.keys(rows).length?<Details value={rows}/>:<p>Review the transaction terms below before authorizing. All signing checks remain enforced by the shared Rust core.</p>}{typeof review.message==='string'&&<><h3>Message to sign</h3><p className="break" style={{whiteSpace:'pre-wrap'}}>{review.message}</p></>}{Array.isArray(review.details)&&<ul>{review.details.filter((v:unknown)=>typeof v==='string').map((value:string,i:number)=><li className="break" key={i}>{value}</li>)}</ul>}{review.reviewHash&&<><p className="mono break">{review.reviewHash}</p><Copy value={review.reviewHash} label="Copy review hash"/></>}</Card>{Array.isArray(review.warnings)&&review.warnings.length>0&&<Card><h3>Signing warnings</h3><ul>{review.warnings.filter((v:unknown)=>typeof v==='string').map((value:string,i:number)=><li className="break" key={i}>{value}</li>)}</ul></Card>}<TechnicalDetails value={review}/></>;
}
function PsktReview({review:r}:{review:Row}){
 return <><Card><h3>Transaction effects</h3><Details value={{From:r.sender,Network:r.network??'Kaspa',Profile:r.profile,'Wallet input':kas(r.walletInputSompi),'Wallet output':kas(r.walletOutputSompi),'Wallet net change':kas(r.walletNetSompi),'Network fee':r.finalFeeKnown?kas(r.feeSompi):'Unknown — this is a partial transaction','Funding still required':kas(r.fundingDeficitSompi),'Transaction ID':r.transactionId}}/>
 <p>Wallet totals cover recognized wallet scripts. Unknown covenant rules are not verified by these totals.</p>
 <h3>Signatures</h3>{r.inputs.filter((i:Row)=>i.selected).map((i:Row)=><Details key={i.index} value={{Input:i.index,Mode:i.sighashLabel??i.sighashType,Outpoint:i.outpoint}}/>)}</Card>
 <Card><h3>Outputs</h3>{r.outputs.map((o:Row)=><section className="break" key={o.index}><h4>Output {o.index} · {kas(o.amountSompi)}</h4><p>{o.address??'Script: '+o.scriptPublicKey}</p><p>{o.signatureBound?'BOUND — committed by your signature':'UNBOUND — may change after you sign'}</p>{o.covenantId&&<p>Token covenant: {o.covenantId}</p>}</section>)}</Card>
 {r.warnings?.length>0&&<Card><h3>Signing warnings</h3>{r.warnings.map((w:string,i:number)=><p key={i}>{w}</p>)}</Card>}<TechnicalDetails value={r}/></>;
}
export function TransferReview({prepared}:{prepared:Row}){
 const review=prepared.review??{},o=prepared.operation??{ticker:review.tokenSymbol,sender:review.from,recipient:review.recipient,displayAmount:review.displayAmount};
 return <>{prepared.recovered&&<Card><p>Existing signed asset transfer recovered. Continue with its original commit; no replacement commit will be created.</p></Card>}<Card><Details value={{Asset:o.ticker??review.tokenSymbol??o.kind??'KAS',From:o.sender??review.from,To:o.recipient??review.recipient,...(o.displayAmount??review.displayAmount?{Amount:(o.displayAmount??review.displayAmount)+' '+(o.ticker??review.tokenSymbol??'')}:o.amount!=null&&Number.isInteger(o.decimals)?{Amount:formatAmount(o.amount,o.decimals)+' '+(o.ticker??'')}:{}),...(o.network?{Network:o.network}:{}),...(o.tokenContract?{'Token contract':o.tokenContract}:{}),...(o.tokenId?{'Token ID':o.tokenId}:{}),...(o.covenantId?{'Token covenant ID':o.covenantId}:{})}}/></Card><CoreReview review={review}/></>;
}
