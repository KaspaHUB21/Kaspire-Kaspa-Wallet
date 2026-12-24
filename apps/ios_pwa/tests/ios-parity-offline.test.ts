import test from 'node:test';
import assert from 'node:assert/strict';
import {EscrowCheckout,escrowQuote,verifyEscrowReservation} from '../src/services/kaspacom-escrow';
import {wyrmRequest} from '../src/services/wyrms';
import {marketReceiptState} from '../src/domain/market-settlement';
import type {OperationHost} from '../src/services/operations';

type Row=Record<string,any>;
const kas=(letter:string)=>'kaspa:'+letter.repeat(61);
const buyer=kas('q'),seller=kas('r'),escrow=kas('p');
const tx='a'.repeat(64),delivery='b'.repeat(64),commit='c'.repeat(64),covenant='d'.repeat(64),cellTx='e'.repeat(64);
const offer={isDecentralized:false,status:'LISTED_FOR_SALE',ticker:'NFT',tokenId:'2',orderId:'market-1',sellerWalletAddress:seller,totalPrice:'400',requiredKaspa:'410.25'};
const funding={utxosJson:'[]',feeRate:1};

function host(overrides:Partial<OperationHost>={}){
 const store=new Map<string,string>(),logs:string[]=[];
 const h={context:{wallet:{id:'fixture',kind:'private'},address:buyer,network:'mainnet',row:{},epoch:0},
  guard:async()=>{},read:async(k:string)=>store.get(k)??null,write:async(k:string,v:string|null)=>{v===null?store.delete(k):store.set(k,v);},
  publish:()=>{},core:async()=>({addressWithPrefix:(a:string)=>a}),requestApproval:async()=>{logs.push('approve');return 'local-grant';},
  call:async(method:string,args:Row)=>method==='signPersonalMessage'?{signature:'fixture-signature'}:
   {amountSompi:JSON.parse(args.request).amountSompi,feeSompi:10,serial:8},
  prepareSign:async(method:string,_:Row,_title:string,options:Row)=>{await options?.beforeSign?.();logs.push(method);return {transactionId:tx,submitJson:'signed-fixture',wrpcJson:'covenant-fixture'};},
  ...overrides} as unknown as OperationHost;
 return {h,store,logs};
}

test('escrow validates terms, journals before an ambiguous broadcast and never pays again while checking delivery',async()=>{
 const {h,logs}=host();const saved:Row[]=[];let broadcasts=0,phase='marketplace-complete',now=9000;
 const quote=escrowQuote(offer,buyer),nonce='n'.repeat(43),calls:string[]=[];
 const current={...quote,buyer,escrow,proof:'test-proof',until:60000};
 assert.throws(()=>verifyEscrowReservation(quote,{...current,amountSompi:'1'},buyer,now),/does not match/);
 const load=async(url:string,options:RequestInit)=>{
  const path=new URL(url).pathname;calls.push(path);
  if(path.endsWith('/challenge'))return Response.json({nonce,message:'Kaspire KaspaCom Marketplace\nDomain: kaspire.kaslab.space\nWallet: '+buyer+'\nNonce: '+nonce+'\nFixture only'});
  if(path.endsWith('/authenticate'))return Response.json({token:'fixture',expiresAt:60000});
  if(path.endsWith('/reserve')){assert.deepEqual(JSON.parse(String(options.body)),quote);return Response.json(current);}
  if(path.endsWith('/check'))return Response.json({ready:true});
  if(path.endsWith('/settle')||path.endsWith('/status')){assert.equal(JSON.parse(String(options.body)).transactionId,tx);return Response.json({state:phase});}
  if(path.includes('/history/'))return Response.json({message:'success',result:phase==='delivered'?
   [{owner:escrow,opScoreMod:'1',txIdRev:'f'.repeat(64)},{owner:buyer,opScoreMod:'2',txIdRev:delivery}]:[]});
  if(path.endsWith(tx))return Response.json({is_accepted:true,transaction_id:tx,accepting_block_time:100,
   outputs:[{script_public_key_address:escrow,amount:quote.amountSompi}]});
  if(path.endsWith(delivery))return Response.json({is_accepted:true,transaction_id:delivery,accepting_block_time:101});
  throw Error('Unexpected fixture request '+url);
 };
 const checkout=new EscrowCheckout(h,async record=>{saved.push(structuredClone(record));},{
  fetch:load,now:()=>now,pause:async ms=>{now+=ms;},spending:async()=>funding as any,
  broadcast:async signed=>{assert.equal(saved[0].transactionId,signed.transactionId);broadcasts++;throw Error('response lost');},
 });
 const receipt=await checkout.buy(offer);
 assert.equal(receipt.escrowState,'marketplace-complete');assert.equal(receipt.proof,undefined);
 assert.equal(marketReceiptState(receipt).checking,true);assert.equal(calls.filter(path=>path.endsWith('/check')).length,2);
 phase='delivered';const checked=await checkout.checkPurchase(saved.at(-1)!);
 assert.equal(checked.deliveryTransactionId,delivery);assert.equal(marketReceiptState(checked).confirmed,true);
 assert.equal(broadcasts,1);assert.equal(logs.filter(m=>m==='signTransaction').length,1);
});

test('Wyrm retries reuse the original commit, recheck its exact output and reject the wrong origin',async()=>{
 let ready=false,broadcasts=0,transitions=0,commitReads=0,changed=false;
 const cell={transactionId:cellTx,covenantId:covenant,index:0,valueSompi:100000000,scriptPublicKey:'0000aabb',outputAddress:escrow,state:{}};
 const io={
  own:async(path:string)=>{
   if(path.endsWith(cellTx))return {transaction_id:cellTx,is_accepted:true,outputs:[{index:0,covenant_id:covenant,amount:100000000,script_public_key:'aabb',script_public_key_address:escrow}]};
   if(decodeURIComponent(path).includes(escrow))return [{outpoint:{transactionId:cellTx,index:0},utxoEntry:{amount:100000000,isCoinbase:false,scriptPublicKey:{scriptPublicKey:'aabb'}}}];
   if(!ready)return [];
   commitReads++;
   return [{address:buyer,outpoint:{transactionId:commit,index:0},utxoEntry:{amount:100000000,isCoinbase:false,
    blockDaaScore:changed&&commitReads%2===0?102:101,scriptPublicKey:{version:0,scriptPublicKey:'bbaa'}}}];
  },
  spending:async()=>funding as any,payment:async()=>{broadcasts++;throw Error('response lost');},
  covenant:async()=>{transitions++;return tx;},pause:async()=>{},
 };
 const {h,logs,store}=host({prepareSign:async(method,_,_title,options)=>{
  await options?.beforeSign?.();logs.push(method);return {transactionId:method==='signTransaction'?commit:tx,covenantId:covenant,feeSompi:10};
 }});
 const request={cell,action:'warm'};
 await assert.rejects(wyrmRequest(h,'kaspa_actCovenantWyrm',request,'https://different.example',io),/GothDAG/);
 await assert.rejects(wyrmRequest(h,'kaspa_actCovenantWyrm',request,'https://gothdag.kaslab.space',io),/No replacement/);
 assert.equal([...store.values()].some(value=>value.includes(commit)),true);
 ready=true;changed=true;
 await assert.rejects(wyrmRequest(h,'kaspa_actCovenantWyrm',request,'https://gothdag.kaslab.space',io),/commit changed/);
 changed=false;
 const result=await wyrmRequest(h,'kaspa_actCovenantWyrm',request,'https://gothdag.kaslab.space',io);
 assert.equal(result.commitTransactionId,commit);assert.equal(result.transactionId,tx);
 assert.deepEqual(logs,['signTransaction','signWyrmTransition']);assert.equal(broadcasts,1);assert.equal(transitions,1);
});
