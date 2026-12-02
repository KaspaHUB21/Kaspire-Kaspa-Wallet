import {formatAmount} from './amount';
import {dexDecimals} from './dex-display';
type Row=Record<string,any>;
export type QuotePresentation={rows:Record<string,string>;notices:string[]};
const native='0'.repeat(64);
const ticker=(t?:Row)=>String(t?.symbol??t?.ticker??t?.meta?.ticker??'tokens');
function integer(v:unknown):bigint|null{
 if(typeof v==='number'&&!Number.isSafeInteger(v))return null;
 if(!['string','number','bigint'].includes(typeof v)||! /^-?\d{1,100}$/.test(String(v)))return null;
 return BigInt(String(v));
}
function quantity(v:unknown,d:number|null,unit:string,absolute=false){const n=integer(v);return n===null||d===null?'Unavailable':formatAmount(absolute&&n<0n?-n:n,d)+' '+unit;}
const kas=(v:unknown,absolute=false)=>quantity(v,8,'KAS',absolute);
function decimal(v:unknown,unit:string){
 if(!['string','number'].includes(typeof v))return 'Unavailable';
 const m=String(v).match(/^(\d{1,80})(?:\.(\d{1,18}))?(?:e([+-]?\d{1,2}))?$/);if(!m)return 'Unavailable';
 const digits=m[1]+(m[2]??''),places=(m[2]?.length??0)-Number(m[3]??0);
 return places>18||places< -18?'Unavailable':formatAmount(digits+(places<0?'0'.repeat(-places):''),Math.max(0,places))+' '+unit;
}
function asset(v:unknown,t?:Row){return quantity(v,t?.id===native?8:dexDecimals('braid',t),t?.id===native?'KAS':ticker(t));}
/** Display-only allowlists. Never used to construct or authorize a transaction. */
export function dexQuote(venue:string,value:Row,token?:Row,side='buy',from?:Row,to?:Row):QuotePresentation{
 const q=value.review?.tradeSummary??value.summary??value.quote??value,buy=(q.side??q.direction??side)==='buy',unit=ticker(token??value.token),rows:Record<string,string>={},notices:string[]=[];
 const optional=(label:string,v:unknown,absolute=false)=>{if(v!=null)rows[label]=kas(v,absolute);};
 if(venue==='rocket'){
  rows['Token amount']=quantity(q.amount_tokens??q.amountTokens,3,unit);
  rows[buy?'KAS into swap':'Gross KAS returned']=kas(q.kas_flow_sompi??q.kasFlowSompi,true);
  const flow=integer(q.kas_flow_sompi??q.kasFlowSompi),treasury=integer(q.platform_fee_sompi??q.platformFeeSompi),partner=integer(q.partner_fee_sompi??q.partnerFeeSompi);
  const net=q.net_kas_sompi??q.netKasSompi??(flow!==null&&treasury!==null&&partner!==null?(buy?flow+treasury+partner:flow-treasury-partner):undefined);
  rows[buy?'Total KAS spent':'Net KAS received']=kas(net,true);
  rows['Treasury fee']=kas(q.platform_fee_sompi??q.platformFeeSompi);
  rows['Partner fee']=kas(q.partner_fee_sompi??q.partnerFeeSompi);
  if(q.uneconomic===true)notices.push('This trade is uneconomic after fees. Refresh the quote or change the amount.');
 }else if(venue==='kasseal'){
  rows['Token amount']=quantity(q.tokenAmount,0,unit);
  if(q.stage==='preparation'){
   rows.Preparation=q.operation==='split'?'Split token cell':'Merge token cells';
   optional('Network fee',q.networkFeeSompi);optional('Change in spendable KAS',q.walletNetSompi);
   notices.push('Preparation only: your tokens stay in your wallet. No sale is sent. After the split or merge, refresh and review the sale separately.');
  }else{
   rows[buy?'Trade including protocol fee':'Token sale proceeds (after protocol fee)']=kas(q.kasSompi);
   rows[buy?'Protocol fee (included)':'Protocol fee (already deducted)']=kas(q.protocolFeeSompi);
   if(buy){optional('Refundable token-cell deposit',q.depositSompi);optional('Maximum all-in cost',q.maxSpendSompi);}
   else{optional('Your token-cell deposit returned',q.depositRefundSompi);optional('Net KAS from this sale (deposit included)',q.walletNetSompi,true);}
   if(q.minimumReceive!=null)rows['Minimum received']=quantity(q.minimumReceive,buy?0:8,buy?unit:'KAS');
   optional('Network fee',q.networkFeeSompi);
   if(!buy&&q.walletNetSompi==null)notices.push('The exact deposit refund, network fee and net sale proceeds are calculated in Review swap. Existing wallet funding and change are not sale income.');
  }
 }else if(venue==='kron'){
  rows['Token amount']=quantity(q.tokenAmount,dexDecimals('kron',value.token??token),unit);
  rows[buy?'KAS into swap':'Gross KAS returned']=kas(q.grossKasSompi);
  rows[buy?'Trade + protocol fees':'Net KAS returned']=kas(q.netKasSompi);
  rows['Creator fee']=kas(q.creatorFeeSompi);rows['Protocol fee']=kas(q.platformFeeSompi);
  if(integer(q.devFundFeeSompi)!==0n)optional('Dev fund fee',q.devFundFeeSompi);
  if(integer(q.lpFeeSompi)!==0n)optional('LP fee (included)',q.lpFeeSompi);
  optional('Network fee',q.networkFeeSompi);optional('Wallet KAS change (not sale proceeds)',q.walletKasChangeSompi);
 }else if(venue==='kforge'){
  const v=q.verified??{};
  rows['Token amount']=quantity(v.tokens,0,unit);
  if(buy&&v.buyBudgetSompi!=null){rows['KAS trade amount entered']=kas(v.buyBudgetSompi);rows['KAS used for the trade']=kas(v.marketKas);if(integer(v.unspentBudgetSompi)!==0n)optional('Not used for tokens (lot rounding)',v.unspentBudgetSompi);}
  rows[buy?'Wallet pays (all-in)':'Wallet receives (net)']=kas(v.walletNet);
  rows['Network fee']=kas(v.networkFee);rows[buy?'Token-cell reserve added':'Token-cell reserve released']=kas(v.cellReserveChange);
  notices.push('KForge contracts are third-party contracts and have not been independently audited.');
 }else if(venue==='kasforge'){
  notices.push('Estimate only · no order has been submitted');
  rows.Route=(token??value.token)?.graduated?'Pool':'Bonding curve';
  if(buy){rows['KAS trade amount']=decimal(value.payKas??value.localAmount,'KAS');rows['Estimated tokens']=quantity(value.receiveTokens,0,unit);}
  else{rows['Token amount']=quantity(value.localAmount,0,unit);rows['Estimated proceeds']=decimal(value.receiveKas,'KAS');}
  for(const [field,label]of Object.entries({swapFeeKas:'Protocol fee',settleTipKas:'Settlement tip',tokenDepositKas:'Token deposit'}))if(value[field]!=null)rows[label]=decimal(value[field],'KAS');
 }else if(venue==='braid'){
  const b=value.quote??value,f=from??value.fromToken,t=to??value.toToken;
  rows['You pay']=asset(b.localAmount,f);rows['Estimated received']=asset(b.amountOut,t);rows['Guaranteed minimum · 1% slippage']=asset(b.localFloor,t);
  const fee=b.walletFee;
  if(fee){rows['Kaspire fee (1%)']=fee.unit==='token'?asset(fee.amount,f):kas(fee.amount);if(fee.unit==='token')optional('Fee token-cell reserve (within 1% share)',fee.carrier);if(integer(fee.amount)===0n)notices.push('Kaspire fee waived: '+String(fee.reason??'below the executable fee minimum')+'.');}
  notices.push('Braid and network fees are separate.');
  const names:Record<string,string>={kr:'KaspaRocket',krc:'KaspaRocket Launchpad',krcurve:'KaspaRocket Launchpad',ksc:'Kasseal Launchpad',kasseal:'Kasseal',kron:'KRON',braid:'Braid'};
  const legs=Array.isArray(b.txs)?b.txs.flatMap((tx:Row)=>Array.isArray(tx.legs)?tx.legs:[]):Array.isArray(b.legs)?b.legs:Array.isArray(b.route)?b.route:[];
  const label=(v:unknown)=>typeof v==='string'&&v.trim()&&v.trim().toLowerCase()!=='null'?v.trim():null;
  const route=legs.map((leg:Row)=>{const name=names[label(leg.venue)?.toLowerCase()??'']??label(leg.venue)??'Swap route',a=label(leg.from),z=label(leg.to),tick=label(leg.tick)??'Token',side=label(leg.side)?.toLowerCase();return a&&z?`${name}: ${a} → ${z}`:side==='buy'||side==='sell'?`${name}: ${side==='buy'?'KAS → '+tick:tick+' → KAS'}`:`${name}: Route details unavailable`;});
  if(route.length)rows.Route=route.join(' · ');
  if(f?.id!==native&&t?.id===native)notices.push('KAS output includes the returned router coin/token-note carrier. This is not all trading profit.');
  if(b.staged===true)notices.push('Two-step swap via KAS. If the second step fails, you receive intermediate KAS, not the original tokens. The 1% partner fee is based on the gross sale value before the DEX fee.');
 }
 if(['rocket','kron'].includes(venue)&&q.networkFeeSompi==null)notices.push('Network fee is calculated in Review swap.');
 return {rows,notices};
}
/** Prepared terms take priority over an earlier indicative quote. */
export function dexPrepared(venue:string,plan:Row,quote:Row,token?:Row,side='buy',from?:Row,to?:Row):QuotePresentation{
 if(venue==='kasforge'){
  const terms=plan.reviews?.at(-1)?.tradeSummary??plan.rawPlan?.at(-1)?.tradeSummary??{},order=terms.order??plan.summary?.order??plan.order;
  const result={rows:{'You pay':quantity(terms.amount,side==='buy'?8:0,side==='buy'?'KAS':ticker(token)),
   'Guaranteed minimum':quantity(terms.minimumOut,side==='buy'?0:8,side==='buy'?ticker(token):'KAS'),
   'Steps to approve':String(plan.reviews?.length??'Unavailable'),...(order?.address?{'Order address':String(order.address)}:{})},
   notices:['The exact signed order is saved before submission. Completion requires independent verification. Use the saved order to check status or recover unfilled funds.']};
  return withNetworkFees(result,plan);
 }
 const result=dexQuote(venue,venue==='braid'?{...plan,quote:plan.quote??quote}:plan,token,side,from,to);
 if(venue==='braid')result.notices.push('Funds are deposited into a router covenant. An unfilled swap is refundable, with key-only recovery after the deadline.');
 return withNetworkFees(result,plan);
}
function withNetworkFees(result:QuotePresentation,plan:Row):QuotePresentation{
 const reviews=plan.reviews??(plan.review?[plan.review]:[]),fees=reviews.map((r:Row)=>integer(r.feeSompi));
 if(fees.length){result.rows[fees.length===1?'Network fee':'Total network fee']=fees.every((v:bigint|null)=>v!==null)?kas(fees.reduce((a:bigint,b:bigint)=>a+b,0n)):'Unavailable';result.notices=result.notices.filter(n=>n!=='Network fee is calculated in Review swap.');}
 return result;
}
export function dexSigningWarnings(plan:Row):string[]{return [...new Set([plan.review,...(plan.reviews??[])].flatMap(r=>Array.isArray(r?.warnings)?r.warnings.filter((v:unknown)=>typeof v==='string'):[]))] as string[];}
