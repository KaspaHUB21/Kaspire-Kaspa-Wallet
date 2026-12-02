import test from 'node:test';
import assert from 'node:assert/strict';
import {checkEvmPayment,evmReceiptStatus,evmTransferOperation} from '../src/services/evm-payment';
const hash='0x'+'a'.repeat(64),block='0x'+'b'.repeat(64),record={type:'evm',signed:{transactionHash:hash,rawTransaction:'0xfixture'},stage:'submitted',operation:{ticker:'USDT'}};
const receipt=(status='0x1')=>({transactionHash:hash,blockHash:block,blockNumber:'0x3',status});
for(const [network,chain]of [['igra',38833],['kasplex',202555]] as const){
 test(network+' automatically completes immediate and delayed confirmations without signing or rebroadcast',async()=>{
  const calls:string[]=[],rpc=async(_n:unknown,method:string)=>{calls.push(method);return method==='eth_chainId'?'0x'+chain.toString(16):calls.filter(m=>m==='eth_getTransactionReceipt').length<3?null:receipt();};
  const status=await checkEvmPayment(record,network,{rpc:rpc as any,attempts:4,pause:async()=>{}});
  assert.equal(status.result.status,'confirmed');assert.equal(status.record.completed,true);assert.equal(status.record.signed.rawTransaction,record.signed.rawTransaction);assert.equal(calls.length,4);assert(!calls.includes('eth_sendRawTransaction'));
  const reopened=await checkEvmPayment(status.record,network,{rpc:(async()=>{throw Error('No RPC necessary');}) as any});assert.equal(reopened.result.status,'confirmed');
 });
 test(network+' preserves unknown and failed receipt state, and identifies an actual revert',async()=>{
  const rpc=(value:any)=>(async(_n:unknown,m:string)=>m==='eth_chainId'?'0x'+chain.toString(16):value) as any;
  const pending=await checkEvmPayment(record,network,{rpc:rpc(null)});assert.equal(pending.result.status,'pending');assert.equal(pending.record,record);assert.equal(record.stage,'submitted');
  const reverted=await checkEvmPayment(record,network,{rpc:rpc(receipt('0x0'))});assert.equal(reverted.result.status,'reverted');assert.equal(reverted.record.completed,true);
  await assert.rejects(checkEvmPayment(record,network,{rpc:rpc({...receipt(),transactionHash:'0x'+'c'.repeat(64)})}),/Invalid L2 confirmation/);
  await assert.rejects(checkEvmPayment(record,network,{rpc:(async()=>{throw Error('Offline');}) as any}),/Offline/);
  await assert.rejects(checkEvmPayment(record,network,{rpc:(async()=> '0x1') as any}),/chain differs/);
 });
 test(network+' review preserves the chosen token, amount, recipient and contract',()=>{
  const req={from:'0x'+'1'.repeat(40),recipient:'0x'+'2'.repeat(40),to:'0x'+'3'.repeat(40),tokenSymbol:'TEST',displayAmount:'1.234567'};
  const o=evmTransferOperation(req,network,{decimals:6});assert.equal(o.ticker,'TEST');assert.equal(o.displayAmount,'1.234567');assert.equal(o.recipient,req.recipient);assert.equal(o.tokenContract,req.to);assert.equal(o.sender,req.from);
  const native=evmTransferOperation({...req,tokenSymbol:network==='igra'?'iKAS':'KAS'},network);assert.equal(native.ticker,network==='igra'?'iKAS':'KAS');assert.equal(native.tokenContract,undefined);
 });
}
test('A hash alone, malformed receipt or missing execution status cannot claim confirmation',()=>{
 assert.equal(evmReceiptStatus(null,hash),null);
 for(const r of [{transactionHash:hash},{...receipt(),status:undefined},{...receipt(),blockHash:null},{...receipt(),status:'0x2'}])assert.throws(()=>evmReceiptStatus(r,hash),/Invalid L2 confirmation/);
});
