import assert from 'node:assert/strict';
import {assertCanonical} from './evm-signature-vectors.mjs';
export async function checkEvmBounds({profile}){
 for(const [network,chain] of [['igra',38833],['kasplex',202555]]){
  const a=await profile(false),state={gas:21000n,price:1n,balance:10n**20n,posts:[],calls:[],mode:'normal',hold:false,entered:false,release:null};
  try{
   await a.context.route(/^https:\/\/(?:rpc\.igralabs\.com:8545|evmrpc\.kasplex\.org)\/?$/,async route=>{
    const q=route.request().postDataJSON();state.calls.push(q);
    if(q.method==='eth_sendRawTransaction'){state.posts.push(q.params[0]);return route.fulfill({status:503,body:'Offline lost acknowledgement'});}
    let gas=state.gas;
    if(q.method==='eth_estimateGas'){
     const tx=q.params[0],priced=tx.gasPrice!==undefined&&BigInt(tx.gasPrice)>0n;
     if(priced&&state.hold){state.entered=true;state.hold=false;await new Promise(r=>state.release=r);}
     if(state.mode==='oscillate')gas=BigInt(tx.value)>state.balance-50000n?80000n:21000n;
     if(priced&&state.mode==='revert')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:q.id,error:{message:'priced execution reverted'}})});
     const allowance=priced?(state.balance-BigInt(tx.value))/BigInt(tx.gasPrice):30000000n;
     if(gas>allowance)return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:q.id,error:{message:'gas required exceeds allowance ('+allowance+')'}})});
    }
    const values={eth_chainId:'0x'+chain.toString(16),eth_gasPrice:'0x'+state.price.toString(16),eth_getBalance:'0x'+state.balance.toString(16),eth_getTransactionCount:'0x0',eth_estimateGas:'0x'+gas.toString(16),eth_getTransactionReceipt:null,eth_getTransactionByHash:null};
    assert(q.method in values,q.method);return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:q.id,result:values[q.method]})});
   });
   await a.rpc('wallet.importPrivateKey',{privateKey:'42'.repeat(32)});await a.rpc('context.set',{network});
   const from=(await a.rpc('wallet.deriveEvmAddress')).address,to='0x'+'22'.repeat(20),args={recipient:to,amount:'1',sendAll:true};
   const provider={chain:'eip155:'+chain,account:from,origin:'https://fixture.invalid',requestId:'bounds:1',method:'eth_sendTransaction'};
   for(const invalid of ['0x1'+'0'.repeat(64),'9'.repeat(65536),'0'.repeat(65536),'-1']){
    const count=state.calls.length;await assert.rejects(a.rpc('provider.request',{...provider,params:[{from,to,value:invalid}]}),/uint256/);
    assert.equal(state.calls.length,count,'Reject dApp integers before RPC or review.');
    await assert.rejects(a.rpc('wallet.prepareEvmTransaction',{request:JSON.stringify({walletAddress:(await a.rpc('context')).address,from,to,recipient:to,valueWei:invalid,nonce:0,gasLimit:21000,gasPriceWei:'1',chainId:chain,data:''})}));
   }
   for(const invalidPrice of [1n<<256n]){state.price=invalidPrice;await assert.rejects(a.rpc('evm.prepare',args),/uint256/);}state.price=1n;
   const eoa=await a.rpc('evm.prepare',args);assert.equal(eoa.review.gasLimit,21000);
   state.gas=80000n;state.calls=[];
   const contract=await a.rpc('evm.prepare',args);assert.equal(contract.review.gasLimit,80000);assert.equal(BigInt(contract.review.valueWei),state.balance-80000n);
   let estimates=state.calls.filter(c=>c.method==='eth_estimateGas');assert.equal(estimates[0].params[0].gasPrice,'0x0');assert.equal(estimates.at(-1).params[0].gasPrice,'0x1');assert.equal(BigInt(estimates.at(-1).params[0].value),BigInt(contract.review.valueWei));
   state.mode='oscillate';const oscillating=await a.rpc('evm.prepare',args);assert.equal(oscillating.review.gasLimit,80000);state.mode='revert';await assert.rejects(a.rpc('evm.prepare',args),/reverted/);state.mode='normal';
   state.hold=true;await a.page.evaluate(args=>{window.bounds=undefined;void window.rpc('evm.prepare',args).then(value=>window.bounds={value},e=>window.bounds={error:e.message});},args);
   for(let n=0;n<200&&!state.entered;n++)await new Promise(r=>setTimeout(r,10));assert(state.entered);
   await a.rpc('context.set',{network:network==='igra'?'kasplex':'igra'});state.release();await a.page.waitForFunction(()=>window.bounds);assert((await a.page.evaluate(()=>window.bounds)).error);await a.rpc('context.set',{network});
   assert.equal(state.posts.length,0);assert.equal(await a.page.evaluate(()=>window.approvals.length),0);
   const ready=await a.rpc('evm.prepare',args);
   await a.page.evaluate(id=>{window.bounds=undefined;void window.rpc('evm.submit',{id}).then(value=>window.bounds={value},e=>window.bounds={error:e.message});},ready.id);
   await a.page.waitForFunction(()=>window.approvals.length);const approval=await a.page.evaluate(()=>window.approvals.shift());
   assert.equal(approval.review.valueWei,ready.review.valueWei);assert.equal(approval.review.gasLimit,80000);assert.equal(state.posts.length,0);
   await a.rpc('approval.answer',{id:approval.id,approved:true,session:true});await a.page.waitForFunction(()=>window.bounds);assert((await a.page.evaluate(()=>window.bounds)).error);assert.equal(state.posts.length,1);
   const fields=assertCanonical(state.posts[0],chain),integer=x=>BigInt('0x'+(x.toString('hex')||'0'));assert.equal(integer(fields[2]),80000n);assert.equal(integer(fields[4]),state.balance-80000n);assert.equal((await a.rpc('transfer.saved')).signed.rawTransaction,state.posts[0]);
   console.log('BOUNDS/MAX '+network+': early dApp/core/RPC integer rejection, EOA/contract/value-dependent MAX, exact priced validation/revert, stale-context rejection, actual reviewed signature and saved original bytes passed.');
  }finally{state.release?.();await a.close();}
 }
}
