import assert from 'node:assert/strict';
import {igraVector,assertCanonical} from './evm-signature-vectors.mjs';
export async function checkEvmWorker({profile,password}){
 for(const [network,chain]of [['igra',38833],['kasplex',202555]]){
  const local=await profile(false),{context,page,rpc}=local;let wrongChain=false,acceptSubmission=false,receiptMode='none',submittedHash,receiptReads=0;const captured=[];
  try{
   await rpc('wallet.importPrivateKey',{privateKey:'42'.repeat(32)});await rpc('context.set',{network});
   await context.route(/^https:\/\/(?:rpc\.igralabs\.com:8545|evmrpc\.kasplex\.org)\/?$/,async route=>{
    const body=route.request().postDataJSON();
    if(body.method==='eth_sendRawTransaction'){captured.push(body.params[0]);if(!acceptSubmission)return route.fulfill({status:503,contentType:'application/json',body:'{"error":"Offline fixture rejects every payment"}'});submittedHash=(await rpc('transfer.saved')).signed.transactionHash;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({jsonrpc:'2.0',id:body.id,result:submittedHash})});}
    if(body.method==='eth_getTransactionReceipt')receiptReads++;
    const receipt=submittedHash&&receiptMode!=='none'&&(receiptMode!=='delayed'||receiptReads>=3)?{transactionHash:submittedHash,blockHash:'0x'+'ab'.repeat(32),blockNumber:'0x10',status:receiptMode==='revert'?'0x0':'0x1'}:null;
    const values={eth_chainId:'0x'+(wrongChain?1:chain).toString(16),eth_getTransactionReceipt:receipt,eth_getTransactionCount:'0x53',eth_getBalance:'0x56bc75e2d63100000',eth_gasPrice:'0x1d1a94a2000',eth_estimateGas:'0x5208',eth_call:'0x'+'6'.padStart(64,'0')};
    assert(body.method in values,'Only bounded read fixtures are permitted.');return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({jsonrpc:'2.0',id:body.id,result:values[body.method]})});
   });
   const args={recipient:'0x'+'22'.repeat(20),amount:'0.000000000000000001'};
   wrongChain=true;await assert.rejects(rpc('evm.prepare',args),/chain differs/);wrongChain=false;assert.equal(captured.length,0);
   async function submit(prepared,answer){
    const before=captured.length;
    await page.evaluate(id=>{window.evmSubmission=window.rpc('evm.submit',{id}).then(value=>({value}),error=>({error:error.message}));},prepared.id);
    await page.waitForFunction(()=>window.approvals.length>0);const approval=await page.evaluate(()=>window.approvals.shift());assert.equal(approval.operation,'signEvmTransaction');assert.equal(approval.review.chainId,chain);
    assert.equal(captured.length,before,'Nothing may leave before approval.');await rpc('approval.answer',{id:approval.id,...answer});return page.evaluate(()=>window.evmSubmission);
   }
   const denied=await submit(await rpc('evm.prepare',args),{approved:false});assert(denied.error);assert.equal(captured.length,0);assert.equal(await rpc('transfer.saved'),null);
   const unauthorized=await submit(await rpc('evm.prepare',args),{approved:true,password:'wrong fixture password'});assert(unauthorized.error);assert.equal(captured.length,0);assert.equal(await rpc('transfer.saved'),null);
   const result=await submit(await rpc('evm.prepare',args),{approved:true,session:true});assert(result.error);assert.equal(captured.length,1);
   const fields=assertCanonical(captured[0],chain);assert.equal(fields[0].toString('hex'),'53');assert.equal(fields[3].toString('hex'),'22'.repeat(20));assert.equal(fields[4].toString('hex'),'01');assert.equal(fields[5].length,0);
   if(network==='igra')assert.equal(captured[0],igraVector);
   const saved=await rpc('transfer.saved');assert.equal(saved.type,'evm');assert.equal(saved.signed.rawTransaction,captured[0]);
   await rpc('wallet.lock');await rpc('wallet.unlock',{password});assert.equal((await rpc('transfer.saved')).signed.rawTransaction,captured[0],'Exact signed bytes must survive lock/unlock.');
   submittedHash=saved.signed.transactionHash;receiptMode='success';assert.equal((await rpc('transfer.saved')).completed,true,'Reopening the send screen must reconcile an already mined payment without a manual check.');assert.equal(captured.length,1);
   acceptSubmission=true;receiptMode='delayed';submittedHash=undefined;receiptReads=0;
   const tokenArgs={...args,amount:'1.234567',token:{contract:'0x'+'33'.repeat(20),symbol:'L2FIX',decimals:6}},token=await rpc('evm.prepare',tokenArgs);
   assert.equal(token.operation.ticker,'L2FIX');assert.equal(token.operation.displayAmount,'1.234567');assert.equal(token.operation.tokenContract,tokenArgs.token.contract);assert.equal(token.review.tokenSymbol,'L2FIX');
   const sent=await submit(token,{approved:true,password});assert.equal(sent.value?.status,'confirmed');assert.equal((await rpc('transfer.saved')).completed,true);assert.equal(captured.length,2,'Automatic confirmation may not submit twice.');assertCanonical(captured[1],chain);
   receiptMode='revert';submittedHash=undefined;const reverted=await submit(await rpc('evm.prepare',args),{approved:true,password});assert.equal(reverted.value?.status,'reverted');assert.equal((await rpc('transfer.saved')).stage,'reverted');
   assert.equal((await page.evaluate(()=>window.approvals.length)),0,'Status updates must not request another authorization.');
   console.log('Packaged '+network+' worker: approval denial, wrong password/chain, canonical signer, encrypted recovery, automatic already-mined/delayed/reverted receipt reconciliation and correct token review passed. All RPC traffic is a local fixture.');
  }finally{await local.close();}
 }
}
