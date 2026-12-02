import {formatAmount} from './amount';
type Row=Record<string,any>;
export function dexDecimals(venue:string,token:Row|undefined):number|null{
 const value=token?.decimals??token?.meta?.decimals??(venue==='rocket'?3:['kasseal','kforge','kasforge'].includes(venue)?0:undefined);
 return typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=18?value:null;
}
function raw(value:unknown,decimals:number,unit=''){
 if(typeof value==='number'&&!Number.isSafeInteger(value)||!['string','number','bigint'].includes(typeof value)||! /^-?\d+$/.test(String(value)))return 'Unavailable';
 return formatAmount(String(value),decimals)+(unit?' '+unit:'');
}
export function dexFinished(venue:string,r:Row){
 if(venue==='kforge')return r.state==='confirmed';
 if(venue==='kasforge')return r.finalVerified===true;
 if(venue==='braid')return r.verifiedFinal===true&&['done','refunded','reclaimed'].includes(r.state);
 return r.confirmed===true||Array.isArray(r.receipts)&&Array.isArray(r.signed)&&r.signed.length>0&&r.receipts.length===r.signed.length&&r.next===r.signed.length;
}
export function dexReceiptTitle(venue:string,r:Row){
 if(venue==='kasforge'&&!dexFinished(venue,r)){
  if(r.requestExpired===true&&dexUnsignedDraft(r))return 'Unsigned draft expired';
  if(r.requestExpired===true)return 'Saved order needs recovery';
  if(['prepared','signed'].includes(r.state)||r.status?.status==='preparation-pending')return 'Continue saved order';
 }
 if(venue==='kron'&&r.confirmed===true)return 'Swap completed';
 if(venue==='braid'&&!dexFinished(venue,r)&&r.recoveryAvailable===true)return 'Deposit ready to recover';
 if(venue==='braid'&&!dexFinished(venue,r)&&r.state==='deposited')return 'Waiting for Braid execution';
 if(['cancelled','refunded','reclaimed'].includes(r.state)&&['braid','kasforge'].includes(venue)&&!dexFinished(venue,r))return 'Confirming recovery';
 if(['cancelled','refunded','reclaimed','obsolete'].includes(r.state))return r.state==='reclaimed'?'Funds recovered':r.state==='refunded'?'Swap refunded':r.state==='obsolete'?'Obsolete swap':'Order cancelled';
 if(!dexFinished(venue,r))return 'Confirming swap';
 return ['rocket','kasseal','kron'].includes(venue)?'Swap submitted':'Swap confirmed';
}
export function dexNeedsAttention(venue:string,r:Row){return !dexFinished(venue,r)&&r.state!=='obsolete';}
export function dexUnsignedDraft(r:Row){return ['prepared','signed'].includes(r.state)&&Array.isArray(r.requests)&&r.requests.length>0&&Array.isArray(r.signed)&&r.signed.length===0&&Array.isArray(r.signedWrpc)&&r.signedWrpc.length===0;}
export function dexReceiptActions(venue:string,r:Row):string[]{
 if(dexFinished(venue,r))return [];
 if(venue==='kasforge'&&r.requestExpired===true)return dexUnsignedDraft(r)?['recover']:['status','recover'];
 return ['status','resume',...(['kasforge','braid'].includes(venue)?['recover']:[])];
}
export function dexShouldPoll(venue:string,r:Row){
 if(dexFinished(venue,r)||r.state==='obsolete')return false;
 // A status lookup cannot authorize the remaining preparation/order steps.
 // Keep manual continuation/recovery available instead of endless polling.
 return !(venue==='kasforge'&&(r.requestExpired===true||['prepared','signed'].includes(r.state)||['preparation-pending','recovery-ready'].includes(r.status?.status)));
}
export function dexReceiptMessage(venue:string,r:Row):string|undefined{
 if(venue!=='kasforge')return undefined;
 if(r.requestExpired===true&&dexUnsignedDraft(r))return 'This unsigned draft expired before a transaction was signed. Cancel the saved draft, then get a fresh quote. Recovery history is retained; no new sale is created by cancellation.';
 if(r.requestExpired===true)return 'The saved order expired. Review recovery / cancellation for this same order; do not create another sale.';
 if(r.status?.status==='preparation-pending'||['prepared','signed'].includes(r.state))return 'The saved order is not yet fully submitted. Resume the same saved swap to check its preparations and continue authorization, or review recovery / cancellation. Checking status alone cannot finish these steps.';
 return typeof r.status?.message==='string'?r.status.message:undefined;
}
export function dexReceiptDetails(venue:string,r:Row,tokens:Row[]=[]):Row{
 const sourceNetwork=r.network??r.summary?.network??(venue==='kron'?'mainnet':undefined),network=sourceNetwork==='mainnet'?'Kaspa Mainnet':sourceNetwork==='testnet-10'?'Kaspa Testnet 10':'Unavailable',kas=(v:unknown)=>raw(v,8,'KAS');
 if(venue==='kforge'&&r.verified){const v=r.verified,buy=r.side==='buy';return {
  Status:r.state,Network:network,Direction:(buy?'Buy ':'Sell ')+(r.symbol??''),Market:v.venue==='pool'?'Pool':v.venue==='curve'?'Bonding curve':'Unavailable',
  'Token amount':raw(v.tokens,0,r.symbol),...(buy&&v.buyBudgetSompi!=null?{'KAS trade amount entered':kas(v.buyBudgetSompi),'Not used for tokens (lot rounding)':kas(v.unspentBudgetSompi)}:{}),
  [buy?'Total KAS paid (all-in)':'Net KAS received']:kas(v.walletNet),[buy?'Market cost':'Sale proceeds after protocol fee']:kas(v.marketKas),
  'Protocol fee':kas(v.protocolFee),'Network fee':kas(v.networkFee),[buy?'Token-cell reserve added':'Token-cell reserve returned']:kas(v.cellReserveChange),
  'Token covenant ID':r.tokenId,'Market covenant ID':r.request?.lpCovenantId,'Transaction ID':r.id
 };}
 if(venue==='kasforge'){const v=r.verifiedDetails??{};return {Status:r.status?.status??r.state,Network:network,Direction:r.side+' '+(r.symbol??''),
  ...(v.tokenAmountRaw!=null?{'Verified token amount':raw(v.tokenAmountRaw,0,r.symbol)}:{}),...(v.kasAmountSompi!=null?{'Verified KAS amount':kas(v.kasAmountSompi)}:{}),
  'You pay':r.amount==null?'Unavailable':String(r.amount)+' '+(r.side==='buy'?'KAS':r.symbol??'tokens'),
  'Guaranteed minimum':raw(r.minimumOut,r.side==='buy'?0:8,r.side==='buy'?r.symbol:'KAS'),'Order expiry (DAA score)':r.order?.state?.expiryDaa,
  'Order address':r.order?.address,'Token covenant ID':r.tokenId,'Order transaction ID':r.transactionIds?.at(-1),'Settlement transaction ID':r.settlementId??r.cancelId,
  ...(r.submissionError?{'Last submission error':r.submissionError}:{}),...(r.statusWarning?{'Status check':r.statusWarning}:{})};}
 const s=r.summary;
 if(venue==='kasseal'&&s)return {Status:r.state??(r.confirmed?'Submitted':'Saved'),Network:network,'Token amount':raw(s.tokenAmount,0,r.token?.meta?.ticker),
  [s.side==='buy'?'KAS into market':'Sale proceeds after protocol fee']:kas(s.kasSompi),'Protocol fee (included)':kas(s.protocolFeeSompi),
  ...(s.depositSompi!=null?{'Refundable token-cell deposit':kas(s.depositSompi)}:{}),...(s.depositRefundSompi!=null?{'Token-cell deposit refunded':kas(s.depositRefundSompi)}:{}),
  'Network fee':kas(s.networkFeeSompi),'Net wallet KAS change':kas(s.walletNetSompi),'Transaction ID':r.transactionId};
 if(venue==='rocket'&&s)return {Status:r.state??(dexFinished(venue,r)?'Submitted':'Saved'),Network:network,
  'Token amount':s.amountTokensDisplay??s.amount_tokens_display??raw(s.amountTokens??s.amount_tokens,3,r.token),
  'KAS flow':kas(s.kasFlowSompi),'Treasury fee':kas(s.platformFeeSompi),'Partner fee':kas(s.partnerFeeSompi),'Token covenant ID':s.tokenId??r.tokenId,
  Transactions:r.receipts?.map((row:Row)=>row.transactionId??row.id)};
 if(venue==='kron'&&s)return {Status:r.confirmed===true?'Completed':r.state??'Saved',Network:network,
  'Token amount':dexDecimals(venue,r.token??r)!=null?raw(s.tokenAmount,dexDecimals(venue,r.token??r)!,r.token?.ticker??r.ticker):'Unavailable',
  'Gross KAS trade amount':kas(s.grossKasSompi),[s.side==='buy'?'Trade + protocol fees':'Net KAS returned']:kas(s.netKasSompi),'Creator fee':kas(s.creatorFeeSompi),'Protocol fee':kas(s.platformFeeSompi),...(s.devFundFeeSompi!=null?{'Dev fund fee':kas(s.devFundFeeSompi)}:{}),...(s.lpFeeSompi!=null?{'LP fee (included)':kas(s.lpFeeSompi)}:{}),'Network fee':kas(s.networkFeeSompi),'Transaction ID':r.transactionId};
 if(venue==='braid'&&r.quote){const q=r.quote,quantity=(id:string,value:unknown,fallback:string)=>{if(id==='0'.repeat(64))return kas(value);const token=tokens.find(t=>String(t.id??t.tokenId??t.covenantId??t.meta?.covenantId)===id),units=dexDecimals('braid',token);return units==null?raw(value,0,'base units'):raw(value,units,String(token?.symbol??token?.ticker??fallback));};return {
  Status:r.state,Network:network,'Deposit amount':quantity(q.localFromId,q.localAmount,r.from),'Guaranteed minimum':quantity(q.localToId,q.localFloor,r.to),
  'Input covenant ID':q.localFromId,'Output covenant ID':q.localToId,'Deposit transaction ID':r.transactionId,
  ...(r.status?.reason?{Reason:r.status.reason}:{}),
  ...(r.state==='deposited'&&!r.verifiedFinal?{Progress:'Deposit submitted. Waiting for Braid to execute the route; the swap is not complete.'}:{}),
  ...(r.recoveryAvailable===true&&!r.verifiedFinal?{Recovery:'The on-chain deadline passed. Review recovery to return the saved deposit. No new swap is needed.'}:{}),
  ...(r.statusWarning?{'Status check':r.statusWarning}:{}),
  ...(r.status?.refund?.txid?{'Refund transaction ID':r.status.refund.txid}:{}),
  ...(r.status?.exec?.txid?{'Swap transaction ID':r.status.exec.txid}:{})
 };}
 return {Status:r.state??'Saved','Transaction ID':r.transactionId??r.id,From:r.from,To:r.to,...(r.verifiedDetails??{})};
}
export function dexReviewDetails(venue:string,plan:Row,token?:Row,side?:string):Row{
 const review=plan.review??{},terms=review.tradeSummary??plan.request?.tradeSummary??plan.summary;
 if(venue==='kforge'&&terms?.verified)return dexReceiptDetails(venue,{verified:terms.verified,side:plan.side??side,symbol:plan.symbol??token?.symbol,tokenId:plan.tokenId??token?.id,network:plan.network??terms.network,request:plan.request});
 if(['kasseal','kron','rocket'].includes(venue)&&terms)return dexReceiptDetails(venue,{summary:terms,token,ticker:token?.ticker??token?.symbol,decimals:token?.decimals,network:terms.network,tokenId:token?.id});
 if(venue==='kasforge'){const first=plan.reviews?.at(-1)?.tradeSummary??terms,order=plan.order??first?.order;return {'Direction':(plan.side??side??'Swap')+' '+(plan.symbol??token?.symbol??''),'Token covenant ID':plan.tokenId??token?.id,'Order address':order?.address,'Minimum output (base units)':plan.minimumOut??first?.minimumOut,'Order expiry (DAA)':order?.state?.expiryDaa,'Steps to approve':plan.requests?.length??plan.reviews?.length,'Recovery':'The exact signed order is saved before submission. Completion requires independent verification.'};}
 if(venue==='braid'){const q=plan.quote??{};return {'Input covenant ID':q.localFromId,'Output covenant ID':q.localToId,'Deposit amount (base units)':q.localAmount,'Guaranteed minimum (base units)':q.localFloor,'Partner fee':'1% under the independently verified fee terms','Recovery':'Covenant refund or key-only recovery after the deadline.'};}
 return {'Direction':(side??'Swap')+' '+(token?.symbol??token?.ticker??''),'Token covenant ID':token?.id??token?.covenantId,'Signing':'Inspect the exact transaction details before authorization.'};
}
