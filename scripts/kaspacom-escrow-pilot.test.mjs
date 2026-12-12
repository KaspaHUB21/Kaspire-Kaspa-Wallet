import assert from 'node:assert/strict';
import test from 'node:test';
import { createEscrowPilot, escrowInvite } from './kaspacom-escrow-pilot.mjs';

const address=c=>'kaspa:'+c.repeat(61), buyer=address('b'), seller=address('s'), escrow=address('e');
const id='e'.repeat(24),tx='a'.repeat(64);
const row={orderId:id,ticker:'KASPER',tokenId:'92',sellerWalletAddress:seller,
  status:'LISTED_FOR_SALE',isDecentralized:false,totalPrice:75,requiredKaspa:79.938};
const request={ticker:row.ticker,tokenId:row.tokenId,orderId:id,seller,priceSompi:'7500000000',amountSompi:'7993800000'};
function fixture(publicEscrow=false){
  const calls=[];
  const state={time:1200,order:{id,buyerWalletAddress:buyer,walletAddress:escrow},row:{...row},owner:escrow,accepted:null,
    funds:'8000000000',settlement:{success:true,order:{id,status:'COMPLETED',buyerWalletAddress:buyer}}};
  const handle=createEscrowPilot({publicEscrow,secret:Buffer.alloc(32,7),now:()=>state.time,
    api:async(path,body,account,retry)=>{
      calls.push({path,body,account,retry});
      if(path.includes('sell-orders')) return {orders:[state.row]};
      if(path.includes('/buy-lock/'))return {success:true,order:state.order};
      if(path.includes('/after-kas-sent/')){
        if(state.settlement instanceof Error)throw state.settlement;
        return state.settlement;
      }
      if(path.includes('/release-buy-lock/'))return {success:true};
      throw Error('Unexpected fixture request');
    },getJson:async(url)=>url.includes('/transactions/')?state.accepted:url.endsWith('/utxos')?[
      {address:buyer,outpoint:{transactionId:tx,index:0},utxoEntry:{amount:state.funds}},
    ]:{result:{owner:state.owner,tokenId:'92'}}});
  return {state,handle,calls};
}
test('invite is separate and fails closed on empty, incorrect, or malformed values',()=>{
  assert(escrowInvite('a'.repeat(32),'a'.repeat(32)));
  for(const s of [null,'','b'.repeat(32),'ä'.repeat(32)])assert(!escrowInvite(s,'a'.repeat(32)));
});
test('binds exact listing, buyer, escrow owner and price; rejects other-wallet recovery and duplicate locking',async()=>{
  const {handle,calls,state}=fixture();
  await assert.rejects(handle('reserve',{...request,amountSompi:'1'},buyer),/quote changed/);
  assert(calls.every(c=>!c.path.includes('/buy-lock/')));
  const quote=await handle('reserve',request,buyer);
  assert.equal(quote.escrow,escrow);assert.equal(quote.amountSompi,'7993800000');
  assert.equal(calls.find(c=>c.path.includes('/buy-lock/')).account,buyer);
  assert.equal(calls.find(c=>c.path.includes('/buy-lock/')).retry,false);
  await assert.rejects(handle('reserve',request,buyer),/reservation already exists/);
  await assert.rejects(handle('check',{proof:quote.proof},seller),/different wallet/);
  await assert.rejects(handle('check',{proof:quote.proof+'1'},buyer),/reservation/);
  assert.deepEqual(await handle('check',{proof:quote.proof},buyer),{ready:true});
  state.time=quote.until;
  await assert.rejects(handle('check',{proof:quote.proof},buyer),/no longer safe/);
});
test('unknown buyer, mismatched escrow or changed lock price cannot create a payment quote',async()=>{
  for(const [key,value]of [['buyerWalletAddress',undefined],['buyerWalletAddress',seller],['walletAddress',seller],['requiredKaspa',1]]){
    const {state,handle}=fixture();state.order[key]=value;
    await assert.rejects(handle('reserve',request,buyer),/did not confirm/);
  }
});
test('authorized release invalidates the quote before it can authorize paying',async()=>{
  const {handle}=fixture(), {proof}=await handle('reserve',request,buyer);
  assert.deepEqual(await handle('release',{proof},buyer),{released:true});
  await assert.rejects(handle('check',{proof},buyer),/no longer safe/);
});
test('settlement requires the exact accepted output and buyer ownership for delivered state',async()=>{
  const {handle,state,calls}=fixture(),{proof}=await handle('reserve',request,buyer);
  const payment={proof,transactionId:tx};
  assert.deepEqual(await handle('settle',payment,buyer),{state:'awaiting-payment'});
  assert(!calls.some(c=>c.path.includes('/after-kas-sent/')));
  state.accepted={transaction_id:tx,is_accepted:true,outputs:[{script_public_key_address:escrow,amount:1}]};
  await assert.rejects(handle('settle',payment,buyer),/does not match/);
  state.accepted.outputs[0].amount=7993800000;
  assert.deepEqual(await handle('status',payment,buyer),{state:'awaiting-delivery'});
  assert(!calls.some(c=>c.path.includes('/after-kas-sent/')));
  assert.deepEqual(await handle('settle',payment,buyer),{state:'marketplace-complete'});
  state.owner=buyer;
  assert.deepEqual(await handle('settle',payment,buyer),{state:'delivered'});
  assert.equal(calls.filter(c=>c.path.includes('/after-kas-sent/')).length,1);
});
test('a provider outage or another order cannot turn accepted payment into purchase completion',async()=>{
  const {handle,state}=fixture(),{proof}=await handle('reserve',request,buyer);
  const payment={proof,transactionId:tx};
  state.accepted={transaction_id:tx,is_accepted:true,outputs:[{script_public_key_address:escrow,amount:7993800000}]};
  state.settlement=new Error('Upstream temporarily unavailable');
  assert.deepEqual(await handle('settle',payment,buyer),{state:'awaiting-delivery'});
  state.settlement={success:true,order:{id:'f'.repeat(24),status:'COMPLETED',buyerWalletAddress:buyer}};
  assert.deepEqual(await handle('settle',payment,buyer),{state:'awaiting-delivery'});
});
test('public checkout requires funding before locking and validates payment funding inputs',async()=>{
  const {handle,state,calls}=fixture(true);
  state.funds='1';
  await assert.rejects(handle('reserve',request,buyer),/Not enough KAS/);
  assert(!calls.some(c=>c.path.includes('/buy-lock/')));
  state.funds='8000000000';
  const {proof}=await handle('reserve',request,buyer);
  const payment={proof,transactionId:tx};
  state.accepted={transaction_id:tx,block_time:state.time+100,is_accepted:true,
    inputs:[{previous_outpoint_address:seller}],
    outputs:[{script_public_key_address:escrow,amount:7993800000}]};
  await assert.rejects(handle('settle',payment,buyer),/does not match the buyer/);
  state.accepted.inputs=[{previous_outpoint_address:buyer}];
  assert.deepEqual(await handle('settle',payment,buyer),{state:'marketplace-complete'});
});
