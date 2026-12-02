import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
import init,* as core from '../generated/core/kaspa_secure_core.js';
export async function checkDelistingUI({page,context,password,address,screenshot}){
 const root=process.env.KASPIRE_TEST_DIST??'dist',meta=JSON.parse(fs.readFileSync(path.join(root,'build.json'))),wasmUrl=Object.keys(meta.assets).find(name=>/kaspa_secure_core_bg-.*\.wasm$/.test(name)),bytes=fs.readFileSync(root+wasmUrl);
 assert.equal(createHash('sha256').update(bytes).digest('hex'),JSON.parse(fs.readFileSync('generated/core/identity.json')).wasmSha256);await init({module_or_path:bytes});
 const terms={sender:address,seller:address,kind:'krc20',ticker:'UIFIXTURE',action:'describe'},d=JSON.parse(core.prepareKaspacomMarket(JSON.stringify(terms))),listingId='b'.repeat(64);
 function payload(address){const alphabet='qpzry9x8gf2tvdw0s3jn54khce6mua7l';let bits=0,value=0;const bytes=[];for(const c of address.split(':')[1].slice(0,-8)){value=(value<<5)|alphabet.indexOf(c);bits+=5;while(bits>=8){bits-=8;bytes.push((value>>bits)&255);value&=(1<<bits)-1;}}return Buffer.from(bytes.slice(1)).toString('hex');}
 const cells=[{address:d.listingAddress,outpoint:{transactionId:listingId,index:0},utxoEntry:{amount:'200000000',scriptPublicKey:{version:0,scriptPublicKey:'aa20'+payload(d.listingAddress)+'87'},blockDaaScore:'1',isCoinbase:false}}];
 const prepared=JSON.parse(core.prepareKaspacomMarket(JSON.stringify({...terms,action:'cancel',listingTransactionId:listingId,listingUtxosJson:JSON.stringify(cells),priceSompi:6403000000,feeRate:100}))),cancelId=prepared.review.transactionId;
 assert.match(cancelId,/^[a-f0-9]{64}$/);let submitted=0,probes=0,verified=0,updated=false;
 const json=(route,value,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(value)});
 const handler=async route=>{const req=route.request(),url=new URL(req.url()),p=url.pathname;
  if(p.endsWith('/krc20/orders/fixture-1'))return json(route,{orderId:'fixture-1',ticker:'UIFIXTURE',quantity:69,totalPrice:64.03,currentFee:.05,sellerWalletAddress:address,psktTransactionId:listingId,psktSeller:'{}',status:updated?'CANCELLED':'LISTED_FOR_SALE'});
  if(p.endsWith('/krc20/orders/fixture-1/proof'))return json(route,{result:[{tick:'UIFIXTURE',from:address,uTxid:listingId,uAddr:d.listingAddress,uScript:d.redeemScript}]});
  if(p.endsWith('/krc20/orders/fixture-1/verify')){assert(submitted===1&&probes>2);assert.equal(req.postDataJSON().transactionId,cancelId);if(++verified===1)return json(route,{error:'Temporary fixture-only provider failure'},503);updated=true;return json(route,{status:'CANCELLED'});}
  if(p.endsWith('/info/fee-estimate'))return json(route,{priorityBucket:{feerate:1}});
  if(p.endsWith('/utxos'))return json(route,decodeURIComponent(p.split('/').at(-2))===d.listingAddress?cells:[]);
  if(p.endsWith('/transactions')&&req.method()==='POST'){submitted++;assert.equal(submitted,1,'Cancellation must be submitted only once');const tx=req.postDataJSON().transaction??req.postDataJSON();assert(tx.inputs[0].signatureScript);return json(route,{transactionId:cancelId});}
  if(p.endsWith('/transactions/'+cancelId)){const accepted=submitted===1&&++probes>2;return json(route,accepted?{transaction_id:cancelId,is_accepted:true}:{error:'Local confirmation delayed'},accepted?200:404);}
  return route.fallback();
 };
 await context.route('https://kaspire.kaslab.space/**',handler);
 try{
  await page.getByRole('button',{name:'View order',exact:true}).first().tap();await page.getByRole('dialog').getByRole('button',{name:'Cancel listing',exact:true}).tap();
  await page.getByRole('dialog').getByRole('heading',{name:'Cancel KaspaCom listing',exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Continue',exact:true}).tap();
  await page.getByRole('dialog').getByRole('heading',{name:'Review KaspaCom cancellation',exact:true}).waitFor();assert.equal(await page.getByRole('dialog').getByLabel('Wallet password',{exact:true}).count(),0);await page.getByRole('button',{name:'Confirm transaction',exact:true}).tap();
  const receipt=page.getByRole('dialog');await receipt.getByRole('heading',{name:'Listing cancelled',exact:true}).waitFor();await receipt.getByText(cancelId,{exact:true}).waitFor();await receipt.getByText('Update pending',{exact:true}).waitFor();await screenshot(page,'kaspacom-cancel-chain-confirmed');
  await receipt.getByText('Update pending',{exact:true}).waitFor({state:'hidden',timeout:25000});assert(updated);assert.equal(submitted,1);assert(verified>=2);assert.equal(await receipt.getByRole('button',{name:'Check status',exact:true}).count(),0);await screenshot(page,'kaspacom-cancel-complete');
  await receipt.getByRole('button',{name:'Return to KaspaCom Marketplace',exact:true}).tap();await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal(await page.getByRole('heading',{name:/Saved krc20 cancel/}).count(),0);
  console.log('ACTUAL built UI delisting: native cancellation signature, delayed node confirmation, one submission, explicit chain success + transaction ID, provider failure, automatic status-update retry and final success without opening Saved passed.');
 }catch(error){console.error('Local delisting UI status:',await page.locator('[role=alert]').allTextContents(),{submitted,probes,verified,updated});throw error;}finally{await context.unroute('https://kaspire.kaslab.space/**',handler);}
}
