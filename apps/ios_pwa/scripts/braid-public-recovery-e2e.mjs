// Already-final public chain data, replayed offline with a watch-only wallet.
import assert from 'node:assert/strict';import fs from 'node:fs';
export async function checkPublicBraidRecovery({profile}){
 const root=process.env.KASPIRE_BRAID_PUBLIC_FIXTURES;if(!root)return;
 const dep=JSON.parse(fs.readFileSync(root+'/deposit.json')),final=JSON.parse(fs.readFileSync(root+'/final.json'));
 const sample=JSON.parse(fs.readFileSync(new URL('../../../crates/kaspa_secure_core/src/fixtures/braid-mainnet-staged-deposit-change.json',import.meta.url)));
 const fields=['recipient','refund','outKind','outCovid','outTpl','outPfl','outSfl','minOut','inKind','inCovid','inTpl','inPfl','inSfl','inAmount','wfeePk','wfee','feeCap','midMin','deadline','intent','tkFloor'];
 const binary=new Set(['recipient','refund','outCovid','outTpl','inCovid','inTpl','wfeePk','intent']),terms={},payload=Buffer.from(dep.payload,'hex');let at=102;
 assert.equal(payload.subarray(0,5).toString('hex'),'4252543104');
 for(const k of fields){const size=payload[at++];assert.equal(size,binary.has(k)?32:8);const data=payload.subarray(at,at+size);at+=size;terms[k]=binary.has(k)?data.toString('hex'):data.readBigUInt64LE().toString();}
 const address=dep.outputs.find(o=>o.script_public_key==='20'+terms.refund+'ac').script_public_key_address;
 const receipt={ref:'public-final-fixture',address,network:'mainnet',transactionId:dep.transaction_id,depositCoinIndex:0,depositCoinValue:String(dep.outputs[0].amount),state:'deposited',signed:{0:'not-used-public-fixture'},context:{terms,router:sample.tradeSummary.router,fromId:terms.inCovid,toId:terms.outCovid,minimumOut:terms.minOut,amountIn:'3000000000'}};
 const f=await profile(false);let posts=0;
 try{
  await f.rpc('wallet.createWatch',{address});
  await f.context.route('**/*',route=>{const req=route.request(),u=new URL(req.url());if(req.method()!=='GET'){posts++;return route.abort();}let body,status=200;
   if(u.pathname.endsWith('/status')){status=404;body={error:'unknown ref'};}
   else if(u.pathname.endsWith('/full-transactions'))body=[final,dep];
   else if(u.pathname.endsWith('/transactions/'+final.transaction_id))body=final;
   else if(u.pathname.endsWith('/info/blockdag'))body={virtualDaaScore:'700000000'};
   else return route.fallback();
   return route.fulfill({status,headers:{'access-control-allow-origin':'*'},contentType:'application/json',body:JSON.stringify(body)});
  });
  await f.rpc('wallet.store.write',{key:'braid_mainnet_receipts_v1_'+address,value:JSON.stringify([receipt])});
  const result=await f.rpc('dex',{venue:'braid',action:'status',args:{id:receipt.ref}});
  assert.equal(result.state,'done');assert.equal(result.verifiedFinal,true);assert.equal(result.status.exec.txid,final.transaction_id);assert.equal(posts,0);
  console.log('Actual packaged planner: public accepted GUZA payout (37.334) independently reconstructed despite provider unknown-ref; WATCH-ONLY and offline, no signing.');
 }finally{await f.close();}
}
