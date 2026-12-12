import { createHmac, timingSafeEqual } from 'node:crypto';
import { orderId, wallet } from './kaspacom-market-protocol.mjs';

const U64 = 18446744073709551615n;
const txid = /^[a-f0-9]{64}$/;
const tickerPattern = /^[A-Z0-9]{1,10}$/;
const tokenPattern = /^(0|[1-9][0-9]{0,19})$/;
const active = 'LISTED_FOR_SALE';
const checkoutWindow = 45_000;
const node = 'https://kaspire.kaslab.space/api/local-node';
const indexer = 'https://krc721-indexer.kaspa.com/api/v1/krc721/mainnet';

function exactKas(value) {
  const s = String(value ?? '');
  if (!/^\d{1,8}(\.\d{1,8})?$/.test(s)) throw Error('Invalid escrow amount.');
  const [whole, fraction=''] = s.split('.');
  const amount = BigInt(whole + fraction.padEnd(8,'0'));
  if (amount <= 0n || amount > 2870000000000000000n) throw Error('Invalid escrow amount.');
  return amount.toString();
}
function identity(source) {
  const t = source?.ticker, token = String(source?.tokenId ?? '');
  if (!tickerPattern.test(t ?? '') || !tokenPattern.test(token) || BigInt(token) > U64) throw Error('Invalid NFT identity.');
  return {ticker:t, tokenId:token, orderId:orderId(source.orderId)};
}
function validateOffer(source) {
  if (source?.status !== active || source.isDecentralized !== false) throw Error('This legacy escrow offer is no longer active.');
  const price = exactKas(source.totalPrice), amount = exactKas(source.requiredKaspa);
  if (BigInt(amount) < BigInt(price)) throw Error('Escrow total is below the listing price.');
  return {...identity(source), seller:wallet(source.sellerWalletAddress), priceSompi:price, amountSompi:amount};
}
export function escrowInvite(actual, expected) {
  return typeof actual==='string' && typeof expected==='string' && /^[a-z0-9]{32,64}$/.test(expected) &&
    actual.length === expected.length && /^[a-z0-9]+$/.test(actual) && timingSafeEqual(Buffer.from(actual),Buffer.from(expected));
}
export function createEscrowPilot({api, secret, getJson, publicEscrow=false, now = Date.now}) {
  const reserving=new Set(), reservingOrders=new Set(), claims=new Map(), settling=new Map();
  const tag=payload=>createHmac('sha256',secret).update('kaspacom-escrow-pilot-v1\0'+payload).digest('hex');
  const pack=quote=>{const p=Buffer.from(JSON.stringify(quote)).toString('base64url');return `${p}.${tag(p)}`;};
  function unpack(value, buyer) {
    if(typeof value!=='string'||value.length>2048||!/^[-_a-zA-Z0-9]+\.[a-f0-9]{64}$/.test(value))throw Error('Missing escrow reservation.');
    const [p,s]=value.split('.');
    if(!timingSafeEqual(Buffer.from(s),Buffer.from(tag(p))))throw Error('Invalid escrow reservation.');
    const quote=JSON.parse(Buffer.from(p,'base64url').toString());
    if(quote.buyer!==buyer)throw Error('Escrow reservation belongs to a different wallet.');
    return quote;
  }
  async function nftOwner(q) {
    const nft=(await getJson(`${indexer}/nfts/${q.ticker.toLowerCase()}/${q.tokenId}`))?.result;
    if(String(nft?.tokenId)!==q.tokenId) throw Error('The official NFT indexer did not return this token.');
    return wallet(nft.owner);
  }
  async function offer(source) {
    const q=identity(source);
    const response=await api('/krc721-orders-v2/sell-orders?ticker='+q.ticker,{tokenId:q.tokenId,
      pagination:{limit:10,offset:0},sort:{field:'createdAt',direction:'desc'},completedOrders:false,onlyDecentralize:false});
    const matches=(response?.orders??[]).filter(o=>o.orderId===q.orderId&&o.ticker===q.ticker&&String(o.tokenId)===q.tokenId);
    if(matches.length!==1)throw Error('Escrow listing has changed or is no longer available.');
    return validateOffer(matches[0]);
  }
  async function requireFunding(buyer, amount) {
    const cells=await getJson(`${node}/addresses/${encodeURIComponent(buyer)}/utxos`);
    if(!Array.isArray(cells))throw Error('Could not verify available KAS. No reservation was made.');
    const seen=new Set();
    let balance=0n;
    for (const cell of cells) {
      const utxo=cell?.utxoEntry, outpoint=cell?.outpoint;
      if(cell?.address!==buyer||!txid.test(outpoint?.transactionId??'')||
        !Number.isInteger(outpoint?.index)||!/^\d{1,20}$/.test(String(utxo?.amount)))continue;
      const id=outpoint.transactionId+':'+outpoint.index;
      if(seen.has(id))continue;
      seen.add(id);
      balance+=BigInt(utxo.amount);
    }
    if(balance<=BigInt(amount))throw Error('Not enough KAS for the escrow payment and network fee. No reservation was made.');
  }
  return async function handle(action,b,buyer) {
    if(action==='reserve') {
      const desired=identity(b); const key=buyer+':'+desired.orderId;
      const issued=now();
      for(const [k,v] of claims)if(v<=issued)claims.delete(k);
      const activeKeys = [...claims.keys()];
      if(reserving.has(buyer)||claims.has(key)||claims.size>=512||
        (publicEscrow&&(reserving.size>=24||reservingOrders.has(desired.orderId)||
          activeKeys.some(k=>k.startsWith(buyer+':')||k.endsWith(':'+desired.orderId))))) {
        throw Error('A reservation already exists or is still being checked. No KAS was sent.');
      }
      reserving.add(buyer);
      reservingOrders.add(desired.orderId);
      try {
        const q=await offer(desired);
        if(q.seller===buyer)throw Error('Use a different wallet to buy your own escrow listing.');
        if(q.amountSompi!==b.amountSompi||q.priceSompi!==b.priceSompi||q.seller!==b.seller) throw Error('Escrow quote changed. Refresh before reserving.');
        if(publicEscrow)await requireFunding(buyer,q.amountSompi);
        const escrow=await nftOwner(q);
        if(escrow===q.seller||escrow===buyer)throw Error('The NFT is not in verified independent escrow.');
        const openedAt=now();
        claims.set(key,openedAt+checkoutWindow);
        const result=await api('/krc721-orders/buy-lock/'+q.orderId,{},buyer,false);
        const order=result?.order;
        if(result?.success!==true||order?.id!==q.orderId||order.buyerWalletAddress!==buyer||order.walletAddress!==escrow||
          (order.ticker!=null&&order.ticker!==q.ticker)||(order.tokenId!=null&&String(order.tokenId)!==q.tokenId)||
          (order.requiredKaspa!=null&&exactKas(order.requiredKaspa)!==q.amountSompi)||
          (order.totalPrice!=null&&exactKas(order.totalPrice)!==q.priceSompi)) {
          throw Error('KaspaCom did not confirm the reservation for this buyer, NFT and escrow address. No KAS was sent.');
        }
        const expires=order.buyLockExpiresAt??order.lockExpiresAt;
        const remoteTime=typeof expires==='string'?Date.parse(expires):Number(expires);
        const until=Number.isFinite(remoteTime)&&remoteTime>0?Math.min(remoteTime,openedAt+checkoutWindow):openedAt+checkoutWindow;
        if(until<=now())throw Error('The escrow reservation expired. No KAS was sent.');
        const quote={...q,buyer,escrow,until,openedAt};
        claims.set(key,until);
        return {...quote,proof:pack(quote)};
      }finally{reserving.delete(buyer);reservingOrders.delete(desired.orderId);}
    }
    const quote=unpack(b?.proof,buyer);
    const key=buyer+':'+quote.orderId;
    if(action==='check') {
      if(claims.get(key)!==quote.until||quote.until<=now()||await nftOwner(quote)!==quote.escrow||
        claims.get(key)!==quote.until||quote.until<=now())throw Error('The escrow reservation is no longer safe to pay.');
      return {ready:true};
    }
    if(action==='release') {
      if(quote.until<=now() || claims.get(key)!==quote.until)return {released:false};
      claims.set(key,quote.until+1);
      const value=await api('/krc721-orders/release-buy-lock/'+quote.orderId,{},buyer,false);
      if(value?.success===true)claims.delete(key);
      return {released:value?.success===true};
    }
    if(!['settle','status'].includes(action)||!txid.test(b?.transactionId??''))throw Error('Invalid escrow settlement request.');
    const t=await getJson(`${node}/transactions/${b.transactionId}${publicEscrow?'?resolve_previous_outpoints=light':''}`,true);
    if(t==null||t.is_accepted!==true)return {state:'awaiting-payment'};
    if(t.transaction_id!==b.transactionId || !t.outputs?.some(o=>o.script_public_key_address===quote.escrow&&String(o.amount)===quote.amountSompi))throw Error('Accepted transaction does not match the reviewed escrow payment.');
    if(publicEscrow&&(!Array.isArray(t.inputs)||t.inputs.length===0||
      !t.inputs.every(i=>i.previous_outpoint_address===buyer)||
      (quote.openedAt!=null&&(!Number.isSafeInteger(t.block_time)||t.block_time<quote.openedAt-10000)))) {
      throw Error('This payment does not match the buyer and reservation. Do not send another payment.');
    }
    if(await nftOwner(quote)===buyer)return {state:'delivered'};
    if(action==='status')return {state:'awaiting-delivery'};
    if(settling.has(key))return settling.get(key);
    if(settling.size>=32)return {state:'awaiting-delivery'};
    const progress=(async()=>{
      let result;
      try { result=await api('/krc721-orders/after-kas-sent/'+quote.orderId,{},buyer,false); }
      catch { return {state:'awaiting-delivery'}; }
      try { if(await nftOwner(quote)===buyer)return {state:'delivered'}; } catch {}
      return {state:result?.success===true&&result.order?.status==='COMPLETED'&&
        (result.order.id==null||result.order.id===quote.orderId)&&
        (result.order.buyerWalletAddress==null||result.order.buyerWalletAddress===buyer)
        ?'marketplace-complete':'awaiting-delivery'};
    })();
    settling.set(key,progress);
    try {return await progress;} finally {settling.delete(key);}
  };
}
