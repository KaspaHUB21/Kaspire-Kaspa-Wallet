import type {OperationHost} from './operations';
import * as api from '../../generated/vendor/apps/browser_extension/src/background/api';
import {confirmedRocketConflict} from '../../generated/vendor/apps/browser_extension/src/background/rocketSwaps';
import {officialNft} from '../../generated/vendor/apps/browser_extension/src/background/krc721Reads';
import {nftOwned} from '../../generated/vendor/apps/browser_extension/src/background/nftMarket';
import {formatAmount,parseAmount} from '../domain/amount';
import {marketRows,marketTraits,nextMarketPage} from '../domain/market-data';
import {listingDecimal,listingTotal} from '../domain/market-listing';
import {kaspacomSignedJson} from '../domain/market-transport';
import {needsMarketSync,marketStatusMatches} from '../domain/market-settlement';
import {knsListingId,knsIsListed,knsOrderMatches} from '../domain/kns-listing';
import {nftOrderMatches} from '../domain/nft-order';
import {EscrowCheckout,escrowView} from './kaspacom-escrow';
export {listingTotal} from '../domain/market-listing';
type Row=Record<string,any>;
const base='https://kaspire.kaslab.space/kaspacom-market-test-v1',node='https://kaspire.kaslab.space/api/local-node';
const exchangeScript='000020079ab96f3b42f1b3667010e6d855172bb8e905e3369fe5ad57b662c4bc365449ac';
const clients=new Map<string,KaspaCom>();
const sompi=(v:unknown)=>{const n=parseAmount(String(v??0),8);if(n>9000000000000000n)throw Error('KaspaCom amount exceeds the supported range.');return Number(n);};
const point=(row:Row)=>{const p=row.previousOutpoint??row;const tx=p.transactionId,index=p.index;if(!/^[a-f0-9]{64}$/.test(tx??'')||!Number.isInteger(index)||index<0)throw Error('Invalid saved purchase input.');return tx+':'+index;};
class KaspaCom {
 private token?:string;private expires=0;private running=false;
 private escrow:EscrowCheckout;
 private writes:Promise<void>=Promise.resolve();
 constructor(private h:OperationHost){this.escrow=new EscrowCheckout(h,record=>this.save(record));}
 private get address(){return this.h.context.address;}
 private get key(){return 'kaspire_kaspacom_recovery_v1:'+this.address;}
 async saved():Promise<Row[]>{const text=await this.h.read(this.key);const rows=text?JSON.parse(text):[];if(!Array.isArray(rows)||rows.length>2000)throw Error('Invalid saved marketplace journal. Nothing was erased.');return rows.map((r:Row)=>needsMarketSync(r)?{...r,status:'confirmed',marketSync:'pending'}:r);}
 private save(record:Row){const task=this.writes.then(async()=>{const rows=await this.saved(),next=rows.filter(r=>r.localId!==record.localId);await this.h.write(this.key,JSON.stringify([...next,record]));});this.writes=task.catch(()=>{});return task;}
 private async json(url:string,options?:RequestInit,missing?:false):Promise<Row>;
 private async json(url:string,options:RequestInit|undefined,missing:boolean):Promise<Row|null>;
 private async json(url:string,options:RequestInit={},missing=false):Promise<Row|null>{
  await this.h.guard();const response=await fetch(url,{...options,redirect:'error',cache:'no-store',signal:options.signal??AbortSignal.timeout(40000)});
  if(response.status===404&&missing)return null;const text=await response.text();if(text.length>4*1024*1024)throw Error('Marketplace response is too large.');
  let value:Row;try{value=JSON.parse(text);}catch{throw Error('KaspaCom temporarily returned an unreadable response.');}
  if(!response.ok){if(response.status===401){this.token=undefined;this.expires=0;}throw Object.assign(Error(value.error??`KaspaCom request failed (${response.status}).`),{category:value.category,upstreamCode:value.upstreamCode});}await this.h.guard();return value;
 }
 async request(path:string,query:Row={},body?:Row,privateRequest=false){
  if(!/^\/(?:catalog|challenge|authenticate|(?:krc20|krc721|kns)\/(?:browse|summary|traits|history|orders(?:\/[a-zA-Z0-9_-]{1,128}(?:\/(?:proof|buy|verify))?)?))$/.test(path))throw Error('Unsupported marketplace path.');
  const q=new URLSearchParams(Object.entries(query).map(([k,v])=>[k,String(v)]));
  return this.json(base+path+(q.size?'?'+q:''),{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(privateRequest&&this.token?{authorization:'Bearer '+this.token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 }
 private async auth(){
  if(this.token&&this.expires>Date.now())return;
  const challenge=await this.request('/challenge',{}, {address:this.address}),message=String(challenge.message??'');if(!message||message.length>10000||!message.includes(this.address))throw Error('Invalid marketplace authentication challenge.');
  const binding=this.address+'\u0000'+message,authorizationToken=await this.h.requestApproval('signPersonalMessage','Authenticate KaspaCom',{address:this.address,origin:base,message},binding);
  const signed=await this.h.call('signPersonalMessage',{address:this.address,message,authorizationToken});
  const response=await this.request('/authenticate',{}, {address:this.address,nonce:challenge.nonce,signature:signed.signature});
  if(typeof response.token!=='string'||response.token.length>4096||!Number.isFinite(response.expiresAt)||response.expiresAt<=Date.now())throw Error('Invalid marketplace session.');this.token=response.token;this.expires=response.expiresAt;
 }
 private terms(kind:string,row:Row,action:string,seller:string){return {action,kind,sender:this.address,seller,ticker:String(row.ticker??row.symbol??'').toUpperCase(),tokenId:String(row.tokenId??''),assetId:kind==='kns'?knsListingId(row):String(row.assetId??row.asset_id??'')};}
 private async node(path:string,missing=false){return this.json(node+path,{},missing);}
 private async accepted(id:string,timeout=40000){if(!/^[a-f0-9]{64}$/.test(id))throw Error('Invalid saved transaction ID.');const tx=await this.json(node+'/transactions/'+id,{signal:AbortSignal.timeout(timeout)},true);return tx?.transaction_id===id&&tx?.is_accepted===true;}
 private async waitAccepted(id:string){
  const deadline=Date.now()+10000;
  for(let attempt=0;attempt<8&&Date.now()<deadline;attempt++){
   await this.h.guard();try{if(await this.accepted(id,2000))return true;}catch{/* An unavailable node is not proof of rejection. */}await this.h.guard();
   if(attempt<7&&Date.now()+800<deadline)await new Promise(resolve=>setTimeout(resolve,800));
  }return false;
 }
 private async confirmed(r:Row,id:string){r.stage='done';r.status='confirmed';r.confirmedTransactionId=id;r.marketSync='pending';await this.save(r);}
 private async syncMarket(r:Row,background=false){
  if(!needsMarketSync(r))return r;
  if(background&&(!this.token||this.expires<=Date.now()))return r;
  await this.auth();
  try{
   let row=await this.request(`/${r.kind}/orders/${r.orderId}`);
   const identity=()=>{const input=JSON.parse(r.signed.signedTxJson).inputs?.[0];if((row.orderId??row.id)!==r.orderId||row.psktTransactionId!==input?.transactionId)throw Error('KaspaCom status is not for this exact saved listing.');};identity();
   if(!marketStatusMatches(r.action,row.status)&&(!r.lastMarketVerifyAt||Date.now()-r.lastMarketVerifyAt>=10000)){
    r.lastMarketVerifyAt=Date.now();await this.save(r);
    await this.request(`/${r.kind}/orders/${r.orderId}/verify`,{}, {transactionId:r.confirmedTransactionId},true);
    row=await this.request(`/${r.kind}/orders/${r.orderId}`);identity();
   }
   if(marketStatusMatches(r.action,row.status)){r.marketSync='complete';r.marketVerifiedAt=Date.now();delete r.marketSyncError;}
   else{r.marketSync='pending';r.marketSyncError='Confirmed on chain. KaspaCom is still updating its order status.';}
  }catch(error){await this.h.guard();r.marketSync='pending';r.marketSyncError='Confirmed on chain. KaspaCom status update is temporarily unavailable. '+String((error as Error).message).slice(0,240);}
  await this.save(r);return r;
 }
 private async broadcast(id:string,raw:string){if(await this.accepted(id))return;const returned=await api.broadcast(raw,'mainnet');if(returned&&returned!==id)throw Error('Node returned a different transaction ID. The saved transaction remains preserved.');}
 private async waitCells(address:string,id:string,own=false){
  if(!own)return api.waitForUtxo(address,id,'mainnet');
  for(let i=0;i<15;i++){const cells=await this.node('/addresses/'+encodeURIComponent(address)+'/utxos');if(Array.isArray(cells)&&cells.some((r:Row)=>r.outpoint?.transactionId===id&&r.outpoint?.index===0))return JSON.stringify(cells);await new Promise(r=>setTimeout(r,1500));}
  throw Error('Listing transaction is saved but not yet spendable. Resume this same listing later.');
 }
 private exchangeFee(row:Row){
  if(row.exchangeQuote!==true)return 0;const quote=JSON.parse(row.psktSeller),output=quote.outputs?.[2];
  if(output?.scriptPublicKey!==exchangeScript||BigInt(output.value)!==BigInt(sompi(row.currentFee)))throw Error('Delegated quote has invalid exchange commission.');return sompi(row.currentFee);
 }
 private async live(kind:string,row:Row){
  if(row.status!=='LISTED_FOR_SALE')throw Error('This listing is no longer available.');
  const seller=String(row.sellerWalletAddress),id=String(row.psktTransactionId),terms=this.terms(kind,row,'describe',seller),descriptor=await this.h.call('prepareKaspacomMarket',{request:JSON.stringify(terms)});
  if(kind==='krc20'){
   const proof=await this.request(`/krc20/orders/${row.orderId}/proof`);
   if(!Array.isArray(proof.result)||!proof.result.some((r:Row)=>r.from===seller&&r.uTxid===id&&String(r.tick).toUpperCase()===terms.ticker&&r.uAddr===descriptor.listingAddress&&r.uScript===descriptor.redeemScript))throw Error('Official KRC20 listing proof differs from its seller or script.');
  }else if(kind==='krc721'){
   const asset=await officialNft(terms.ticker,terms.tokenId);if(asset.owner!==seller||asset.status?.state!=='listed'||asset.status?.listingTxId!==id)throw Error('Official NFT ownership no longer confirms this listing.');
  }else if(kind==='kns'){
   const holdings=await api.walletAssetCategory(seller,'mainnet','domains');if(!holdings.some((r:Row)=>String(r.asset_id??r.assetId)===terms.assetId&&String(r.status??'').toLowerCase()==='listed'))throw Error('KNS ownership no longer confirms this listing.');
  }
  const cells=await this.node('/addresses/'+encodeURIComponent(descriptor.listingAddress)+'/utxos');if(!Array.isArray(cells)||!cells.some((r:Row)=>r.outpoint?.transactionId===id&&r.outpoint?.index===0))throw Error('The exact listing output is not spendable on the Kaspire node.');
  return {...terms,action:'buy',listingTransactionId:id,listingUtxosJson:JSON.stringify(cells),sellerPskt:row.psktSeller,priceSompi:sompi(row.totalPrice),feeSompi:sompi(row.currentFee),exchangeFeeSompi:this.exchangeFee(row),royaltySompi:sompi(row.royaltyFee??0),royaltyAddress:row.royaltyFeeAddress??'',feeRate:(await api.spendingData(this.address,'mainnet')).feeRate};
 }
 private async signOrder(kind:string,row:Row,buy:boolean){
  const request:Row=await this.live(kind,row);if(!buy){if(row.sellerWalletAddress!==this.address)throw Error('Only the seller can cancel.');request.action='cancel';}
  if(buy)request.walletUtxosJson=(await api.spendingData(this.address,'mainnet')).utxosJson;
  const built=await this.h.call('prepareKaspacomMarket',{request:JSON.stringify(request)});
  await this.h.requestApproval('confirm',buy?'Buy on KaspaCom':'Cancel KaspaCom listing',{asset:row.asset??`${row.ticker} ${row.quantity??row.tokenId??''}`,seller:row.sellerWalletAddress,priceSompi:buy?request.priceSompi:0,platformFeeSompi:buy?request.feeSompi:0,exchangeFeeSompi:buy?request.exchangeFeeSompi:0,royaltySompi:buy?request.royaltySompi:0,royaltyAddress:request.royaltyAddress,networkFeeSompi:built.networkFeeSompi},'');
  const latest=await this.request(`/${kind}/orders/${row.orderId}`,buy?{quote:1}:{},undefined,buy);await this.live(kind,latest);
  for(const field of ['psktTransactionId','totalPrice','currentFee','psktSeller','royaltyFee','royaltyFeeAddress'])if(latest[field]!==row[field])throw Error('The purchase quote changed. Review the updated quote.');
  const signed=await this.h.prepareSign('signPskt',built.request,buy?'Review KaspaCom purchase':'Review KaspaCom cancellation');return {...signed,receiptNetworkFeeSompi:built.networkFeeSompi};
 }
 private candidates(r:Row):Row[]{return [r.signed,...(r.supersededSigned??[])].filter(v=>v?.transactionId&&v.signedTxJson);}
 private async reconcile(r:Row,timeout=40000){
  if(r.stage==='done')return true;
  for(const signed of this.candidates(r))if(await this.accepted(signed.transactionId,timeout)){await this.confirmed(r,signed.transactionId);return true;}
  if(r.action==='buy'&&r.signed){
   const tx=JSON.parse(r.signed.signedTxJson),ids=new Set(this.candidates(r).map(s=>s.transactionId));
   const conflict=await confirmedRocketConflict(tx,ids);if(conflict){r.stage='done';r.outcome='invalidated';r.conflictingTransactionId=conflict;await this.save(r);return true;}
  }
  return false;
 }
 private async noPending(){for(const r of await this.saved())if(r.stage!=='done')await this.reconcile(r);if((await this.saved()).some(r=>r.stage!=='done'))throw Error('Check or resume the saved KaspaCom transaction before creating another.');}
 async resume(r:Row,retry=false):Promise<Row>{
  if(r.action==='escrow-buy')return escrowView(await this.escrow.checkPurchase(r));
  if(await this.reconcile(r))return this.syncMarket(r);await this.auth();const kind=r.kind;
  if(r.stage==='settle'){
   const signed=r.signed,id=signed.transactionId;
   if(r.cancellation){await this.broadcast(r.cancellation.transactionId,r.cancellation.submitJson);if(!await this.accepted(r.cancellation.transactionId))return r;r.stage='done';r.outcome='cancelled-locally';await this.save(r);return r;}
   if(r.action==='buy'){
    if(r.lastPurchaseError&&!retry)throw Error('KaspaCom rejected this saved fee layout. Review an updated quote, retry identical bytes after its provider fix, or safely cancel.');
    try{const result=await this.request(`/${kind}/orders/${r.orderId}/buy`,{}, {signedBuyerPskt:kaspacomSignedJson(signed)},true);if(result.success!==true)throw Error('KaspaCom has not confirmed the purchase. Signed bytes are retained.');}
    catch(e){if((e as Row).category==='fee-validation'||(e as Row).upstreamCode===40001){r.lastPurchaseError={category:'fee-validation',message:String((e as Error).message).slice(0,450),at:Date.now()};await this.save(r);}throw e;}
   }else await this.broadcast(id,signed.submitJson);
   if(!await this.waitAccepted(id)){r.status='pending';await this.save(r);return r;}
   await this.confirmed(r,id);return this.syncMarket(r);
  }
  if(r.stage==='commit'){
   await this.broadcast(r.commitTransactionId,r.commitSubmitJson);const cells=await this.waitCells(r.plan.commitAddress,r.commitTransactionId);
   const request={operation:r.operation,commitTransactionId:r.commitTransactionId,commitUtxosJson:cells,feeRate:(await api.spendingData(r.plan.commitAddress,'mainnet')).feeRate};
   const signed=await this.h.prepareSign('signReveal',request,'2 of 3 · Reveal KaspaCom listing',{prepare:'prepareKaspacomReveal',continueListing:true});r.listingTransactionId=signed.transactionId;r.revealSubmitJson=signed.submitJson;r.stage='reveal';await this.save(r);
  }
  if(r.stage==='reveal'){await this.broadcast(r.listingTransactionId,r.revealSubmitJson);r.stage='offer';await this.save(r);}
  if(r.stage==='offer'){
   const terms=this.terms(kind,r,'offer',this.address),descriptor=await this.h.call('prepareKaspacomMarket',{request:JSON.stringify({...terms,action:'describe'})}),cells=await this.waitCells(descriptor.listingAddress,r.listingTransactionId,true);
   const built=await this.h.call('prepareKaspacomMarket',{request:JSON.stringify({...terms,listingTransactionId:r.listingTransactionId,listingUtxosJson:cells,priceSompi:r.priceSompi})});
   const signed=await this.h.prepareSign('signPskt',built.request,'3 of 3 · Confirm KaspaCom listing',{prepare:'prepareKaspacomPskt',continueListing:true});r.sellerPskt=kaspacomSignedJson(signed);r.sellerTransactionId=signed.transactionId;r.stage='publish';await this.save(r);
  }
  if(r.stage==='publish'){
   const body={totalPrice:Number(formatAmount(r.priceSompi,8).replaceAll(',','')),psktSeller:r.sellerPskt,...(kind==='kns'?{assetId:knsListingId(r)}:{ticker:r.ticker}),...(kind==='krc721'?{tokenId:r.tokenId}:{}),...(kind==='krc20'?{quantity:r.quantity}:{})};
   const response=await this.request(`/${kind}/orders`,{},body,true);if(response.status!=='LISTED_FOR_SALE'){r.publicationStatus=response.status;await this.save(r);throw Error('Listing is saved but publication has not been confirmed. Resume the saved listing.');}r.orderId=response.id;r.stage='done';await this.save(r);
  }
  return r;
 }
 async execute(action:string,a:Row):Promise<any>{
  const kind=String(a.kind??'krc721');if(!['krc20','krc721','kns'].includes(kind))throw Error('Unsupported KaspaCom asset.');
  if(action==='browse'){
   const start=Number(a.offset??0);if(!Number.isSafeInteger(start)||start<0)throw Error('Invalid market offset.');
   const complete=new Set((await this.saved()).filter(r=>r.kind===kind&&r.stage==='done'&&['cancel','buy','escrow-buy'].includes(r.action)).map(r=>r.orderId));
   const rows:Row[]=[];let cursor=start,total=start+1;const traits=marketTraits(a.traits);
   while(rows.length<10&&cursor<total&&cursor<start+40){
    const page=kind==='krc721'&&/^[a-z0-9]{1,10}$/i.test(String(a.search??'').trim())
     ?await this.escrow.browse(String(a.search),String(a.sort??'recent'),cursor,traits)
     :await this.request(`/${kind}/browse`,{search:a.search??'',sort:a.sort??'recent',offset:cursor,...(Object.keys(traits).length?{traits:JSON.stringify(traits)}:{})});
    const source=marketRows(page);total=Number.isSafeInteger(page.totalCount)?page.totalCount:cursor+source.length;
    if(!source.length){total=cursor;break;}
    for(const row of source){cursor++;if(!complete.has(row.orderId)&&(row.status==null||row.status==='LISTED_FOR_SALE'))rows.push(row);if(rows.length===10)break;}
   }
   return {orders:rows,nextOffset:cursor<total?cursor:null};
  }
  if(action==='detail')return this.request(`/${kind}/orders/${a.id}`);
  if(action==='saved')return (await this.saved()).map(escrowView);
  if(action==='escrowActivity'){
   let receipts=(await this.saved()).filter(r=>r.action==='escrow-buy');
   if(!this.running){
    this.running=true;
    try{for(const r of receipts.filter(r=>!r.deliveryTransactionId&&r.escrowState!=='awaiting-payment').slice(-3)){
     try{await this.escrow.verifyDelivery(r);}catch{await this.h.guard();}
    }}finally{this.running=false;}
    receipts=(await this.saved()).filter(r=>r.action==='escrow-buy');
   }
   return receipts.filter(r=>r.deliveryTransactionId).map(r=>({transactionId:r.deliveryTransactionId,blockTime:r.deliveredAt,incoming:true,isAccepted:true,
    assetKind:'KRC-721',assetSymbol:r.ticker,displayAmount:'1',tokenId:r.tokenId,counterparty:r.escrowAddress,type:'KaspaCom escrow delivery',
    from:[{address:r.escrowAddress}],to:[{address:this.address}]}));
  }
  if(action==='catalog')return this.request('/catalog',{kind,offset:a.offset??0});
  if(action==='traits')return this.request('/krc721/traits',{ticker:a.ticker});
  if(action==='summary')return this.request('/krc20/summary',{ticker:a.ticker});
  if(action==='owned')return kind==='krc721'?nftOwned(this.address,String(a.cursor??''),String(a.collection??a.search??'').toUpperCase()):api.walletAssetCategory(this.address,'mainnet',kind==='krc20'?'tokens':'domains',a.refresh===true);
  if(action==='check'){
   const r=(await this.saved()).find(r=>r.localId===a.id);if(!r)throw Error('Saved transaction not found.');
   if(this.running)return escrowView(r);this.running=true;
   try{if(r.action==='escrow-buy')return escrowView(await this.escrow.checkPurchase(r,a.background===true));
    if(await this.reconcile(r,4000))return await this.syncMarket(r,a.background===true);return r;}finally{this.running=false;}
  }
  if(action==='listedNftOrder'){
   if(kind!=='krc721')throw Error('Choose a listed NFT.');
   const ticker=String(a.asset?.ticker??a.asset?.tick??'').toUpperCase(),tokenId=String(a.asset?.tokenId??''),owned=await officialNft(ticker,tokenId);await this.h.guard();
   const listingId=owned.status?.listingTxId;
   if(owned.owner!==this.address||owned.status?.state!=='listed'||typeof listingId!=='string'||!/^[a-f0-9]{64}$/.test(listingId))throw Error('This NFT is not currently listed by the selected wallet. Refresh its status.');
   let agoraUnavailable=false;
   try{
    let offset=0;for(let page=0;page<20;page++){
     const query=new URLSearchParams({seller:this.address,collection:ticker,tokenId,offset:String(offset),refresh:'1'});
     const data=await this.json('https://kaspire.kaslab.space/nft-market-test-v1/offers?'+query),rows=marketRows(data);
     const offer=rows.find(row=>nftOrderMatches(row,ticker,tokenId,this.address,listingId,'nft'));if(offer)return {venue:'nft',offer};
     const next=nextMarketPage(data,offset,rows.length);if(next===null)break;if(typeof next!=='number'||next<=offset)throw Error('Invalid Agora order page.');offset=next;
    }
   }catch{await this.h.guard();agoraUnavailable=true;}
   await this.auth();
   let offset=0;for(let page=0;page<20;page++){
    const data=await this.request('/krc721/history',{role:'seller',offset},undefined,true),rows=marketRows(data);
    for(const row of rows)if(nftOrderMatches(row,ticker,tokenId,this.address,listingId,'kaspacom')&&/^[a-zA-Z0-9_-]{1,128}$/.test(row.orderId??'')){
     const fresh=await this.request('/krc721/orders/'+row.orderId);
     if(fresh.orderId===row.orderId&&nftOrderMatches(fresh,ticker,tokenId,this.address,listingId,'kaspacom'))return {venue:'kaspacom',order:fresh};
    }
    const next=nextMarketPage(data,offset,rows.length);if(next===null)break;if(typeof next!=='number'||next<=offset)throw Error('Invalid KaspaCom order page.');offset=next;
   }
   throw Error(agoraUnavailable?'The NFT is listed, but its Agora order lookup is temporarily unavailable. Refresh to retry.':'The NFT is listed, but its matching active order was not found in Agora or KaspaCom. No new listing was created.');
  }
  if(action==='transact'&&kind==='krc721'&&a.row?.isDecentralized===false){
   if(a.buy!==true)throw Error('Legacy escrow cancellation is not available in Kaspire.');
   if(this.running)throw Error('A KaspaCom operation is in progress.');this.running=true;
   try{await this.noPending();return await this.escrow.buy(a.row);}finally{this.running=false;}
  }
  await this.auth();
  if(action==='listedOrder'){
   if(kind!=='kns')throw Error('Choose a listed KNS name.');
   const assetId=knsListingId(a.asset),records=await this.saved();
   const cancelled=new Set(records.filter(r=>r.kind==='kns'&&r.action==='cancel'&&r.stage==='done').map(r=>r.orderId));
   const known=records.filter(r=>{try{return r.kind==='kns'&&r.action==='create'&&r.stage==='done'&&knsListingId(r)===assetId&&typeof r.orderId==='string'&&!cancelled.has(r.orderId);}catch{return false;}}).reverse();
   for(const saved of known){
    if(!/^[a-zA-Z0-9_-]{1,128}$/.test(saved.orderId))continue;
    const row=await this.json(base+'/kns/orders/'+saved.orderId,{},true);await this.h.guard();
    if(row&&knsOrderMatches(row,assetId,this.address)&&row.orderId===saved.orderId)return row;
   }
   // One bounded lookup only when the user opens a listed name. No history
   // request per asset card, and no name-only matching or automatic signing.
   let offset=0;const seen=new Set<number>();
   for(let page=0;page<20;page++){
    if(seen.has(offset))throw Error('KaspaCom repeated its order page. Refresh and try again.');seen.add(offset);
    const data=await this.request('/kns/history',{role:'seller',offset},undefined,true),rows=marketRows(data);
    for(const row of rows)if(knsOrderMatches(row,assetId,this.address)&&!cancelled.has(row.orderId)){
     const fresh=await this.request('/kns/orders/'+row.orderId);
     if(knsOrderMatches(fresh,assetId,this.address)&&fresh.orderId===row.orderId)return fresh;
    }
    const next=nextMarketPage(data,offset,rows.length);if(next===null)break;
    if(typeof next!=='number'||!Number.isSafeInteger(next)||next<=offset)throw Error('KaspaCom returned an invalid order page. Refresh and try again.');offset=next;
   }
   throw Error('This name is listed, but no matching active KaspaCom order was found. Check My orders or the marketplace where it was listed. No new listing was created.');
  }
  if(action==='history'){
   const role=String(a.role??'all'),offset=Number(a.offset??0);if(!['all','seller','buyer','sales'].includes(role)||!Number.isSafeInteger(offset)||offset<0)throw Error('Invalid market history selection.');
   const data=await this.request(`/${kind}/history`,{offset,role},undefined,true),source=marketRows(data),records=await this.saved(),cancelled=new Set(records.filter(r=>r.kind===kind&&r.action==='cancel'&&r.stage==='done').map(r=>r.orderId));
   if(source.length||data.totalCount!==0){const orders=source.filter(row=>!cancelled.has(row.orderId)&&(role==='sales'?row.status==='COMPLETED'&&row.sellerWalletAddress===this.address:role==='seller'?row.status==='LISTED_FOR_SALE':true));return {...data,orders,nextOffset:nextMarketPage(data,offset,source.length)};}
   const ids=[...new Set<string>(records.filter(r=>r.kind===kind&&r.outcome!=='invalidated'&&typeof r.orderId==='string'&&!cancelled.has(r.orderId)&&(role==='all'||(role==='buyer'?r.action==='buy':r.action!=='buy'))).map(r=>r.orderId))];
   const orders:Row[]=[];let cursor=offset;while(orders.length<10&&cursor<ids.length&&cursor<offset+40){const row=await this.request(`/${kind}/orders/${ids[cursor++]}`);if(role==='sales'?row.status==='COMPLETED'&&row.sellerWalletAddress===this.address:role!=='seller'||row.status==='LISTED_FOR_SALE')orders.push(row);}
   return {orders,nextOffset:cursor<ids.length?cursor:null};
  }
  if(this.running)throw Error('A KaspaCom operation is in progress.');this.running=true;
  try{
   if(action==='resume'||action==='retry'){const r=(await this.saved()).find(r=>r.localId===a.id);if(!r)throw Error('Saved transaction not found.');return await this.resume(r,action==='retry');}
   if(action==='transact'){
    await this.noPending();const row=await this.request(`/${kind}/orders/${a.row.orderId}`,a.buy?{quote:1}:{},undefined,!!a.buy),signed=await this.signOrder(kind,row,!!a.buy);
    const r={localId:signed.transactionId,kind,orderId:row.orderId,action:a.buy?'buy':'cancel',stage:'settle',signed,assetDetails:row,quoteVersion:2,createdAt:Date.now()};await this.save(r);return await this.resume(r);
   }
   if(action==='create'){
    if(kind==='kns'&&knsIsListed(a.asset))throw Error('This KNS name is already listed. Open its existing listing to delist it.');
    await this.noPending();const asset=a.asset,quantity=listingDecimal(String(a.quantity??'1')),unitPrice=listingDecimal(String(a.unitPrice)),total=kind==='krc20'?listingTotal(quantity,unitPrice):unitPrice,priceSompi=sompi(total);
    if(a.totalPrice!=null&&sompi(listingDecimal(String(a.totalPrice)))!==priceSompi)throw Error('Listing total differs from the reviewed price.');
    if(priceSompi<1000000)throw Error('KaspaCom listings require a total price of at least 0.01 KAS.');
    // Check the actual local market builder BEFORE funding an inscription.
    // Old saved offer records are retained and resume the same reveal.
    await this.h.call('prepareKaspacomMarket',{request:JSON.stringify(this.terms(kind,asset,'describe',this.address))});
    const rawAmount=kind==='krc20'?parseAmount(quantity,Number(asset.decimals??8)).toString():'',ticker=String(asset.ticker??asset.symbol??'').toUpperCase();
    if(kind==='krc20'){const found=(await api.inscriptionAssets(this.address)).tokens.find((t:Row)=>String(t.symbol).toUpperCase()===ticker);if(!found||BigInt(rawAmount)>BigInt(found.raw_balance))throw Error('Insufficient verified KRC20 balance.');}
    if(kind==='krc721')await api.verifyKrc721Ownership(this.address,ticker,String(asset.tokenId));
    const operation={kind:kind+'-list',sender:this.address,recipient:this.address,ticker,tokenId:String(asset.tokenId??''),assetId:kind==='kns'?knsListingId(asset):String(asset.assetId??asset.asset_id??''),amount:rawAmount,kaspacomPriceSompi:priceSompi};
    const plan=await this.h.call('prepareInscription',{request:JSON.stringify(operation)}),spend=await api.spendingData(this.address,'mainnet'),request={sender:this.address,walletAddress:this.address,recipient:plan.commitAddress,amountSompi:plan.commitAmountSompi,feeRate:spend.feeRate,utxosJson:spend.utxosJson,sendAll:false,kaspacomPriceSompi:priceSompi};
    const signed=await this.h.prepareSign('signTransaction',request,'1 of 3 · Commit KaspaCom listing',{prepare:'prepareKaspacomCommit',operation});const r={...asset,assetId:operation.assetId,localId:signed.transactionId,kind,action:'create',stage:'commit',priceSompi,quantity:Number(quantity),rawAmount,operation,plan,commitTransactionId:signed.transactionId,commitSubmitJson:signed.submitJson,createdAt:Date.now(),ticker};await this.save(r);return await this.resume(r);
   }
   if(action==='reviewSaved'){
    const r=(await this.saved()).find(r=>r.localId===a.id);if(!r||r.action!=='buy'||r.stage!=='settle'||r.cancellation)throw Error('Check the saved purchase first.');if(await this.reconcile(r))return await this.syncMarket(r);
    const row=await this.request(`/${r.kind}/orders/${r.orderId}`,{quote:1},undefined,true),old=JSON.parse(r.signed.signedTxJson),quote=JSON.parse(row.psktSeller);
    if(point(old.inputs[0])!==point(quote.inputs[0]))throw Error('The updated quote is not for the same exact listing.');
    const replacement=await this.signOrder(r.kind,row,true);if(point(JSON.parse(replacement.signedTxJson).inputs[0])!==point(old.inputs[0]))throw Error('Replacement changed the listing.');
    r.supersededSigned=[...(r.supersededSigned??[]),r.signed];r.signed=replacement;r.assetDetails=row;delete r.lastPurchaseError;await this.save(r);return await this.resume(r);
   }
   if(action==='cancelSaved'){
    const r=(await this.saved()).find(r=>r.localId===a.id);if(!r||r.action!=='buy')throw Error('No saved purchase to cancel.');if(await this.reconcile(r))return await this.syncMarket(r);
    const candidates=this.candidates(r),live=JSON.parse((await api.spendingData(this.address,'mainnet')).utxosJson),points=new Set<string>();
    for(const signed of candidates){const tx=JSON.parse(signed.signedTxJson),own=tx.inputs.slice(1).map(point),unspent=live.filter((v:Row)=>own.includes(point(v.outpoint)));if(!unspent.length)throw Error('A saved purchase funding state is unresolved. Signed transactions remain preserved.');unspent.forEach((v:Row)=>points.add(point(v.outpoint)));}
    const funding=live.filter((v:Row)=>points.has(point(v.outpoint))),request={sender:this.address,recipient:this.address,amountSompi:0,sendAll:true,feeRate:(await api.spendingData(this.address,'mainnet')).feeRate,utxosJson:JSON.stringify(funding)};
    r.cancellation=await this.h.prepareSign('signTransaction',request,'Cancel saved purchase safely · return KAS to your wallet');await this.save(r);return await this.resume(r);
   }
   throw Error('Unregistered KaspaCom action.');
  }finally{this.running=false;}
 }
}
export async function kaspacom(h:OperationHost,action:string,args:Row){
 if(h.context.network!=='mainnet')throw Error('KaspaCom requires Kaspa Mainnet.');const key=h.context.wallet.id+':'+h.context.address+':'+h.context.epoch;
 if(clients.size>16)clients.clear();let client=clients.get(key);if(!client){client=new KaspaCom(h);clients.set(key,client);}return client.execute(action,args);
}
