import test from 'node:test';import assert from 'node:assert/strict';
import {pinKusdtToken,KUSDT_COVENANT_ID,KUSDT_TEMPLATE,standardKcc20Token,standardKcc20BorrowedReceive} from '../generated/vendor/apps/browser_extension/src/background/standardKcc20';
import {psktTokenDetails} from '../generated/vendor/apps/browser_extension/src/shared/psktTokenReview';
const token={covenant_id:KUSDT_COVENANT_ID,profile_id:'KCC20PublicMint@c8a0871',recognition:'hash_proven_reference_actor_family',metadata:null,token_units:null};
test('PWA kUSDT discovery and sending pin six decimals without optional indexer metadata',async()=>{
 const pinned=pinKusdtToken(token);assert.equal(pinned.metadata.decimals,6);
 const row=await standardKcc20Token(async()=>({data:token,meta:{network:'mainnet',reference_commit:'c8a087117735a1f87c5c6d115fcddeaf2562c784'}}),KUSDT_COVENANT_ID);
 assert.equal(row.templateHash,KUSDT_TEMPLATE);assert.equal(row.decimals,6);
 assert.throws(()=>pinKusdtToken({...token,token_units:{status:'verified',decimals:8}}),/units differ/);
 assert.equal(await standardKcc20BorrowedReceive(async()=>assert.fail('No recipient borrowing lookup'),KUSDT_COVENANT_ID,'a'.repeat(64),1,{redeemScript:''},KUSDT_TEMPLATE),undefined);
});
test('PWA sign review formats core token proofs exactly and never turns incomplete data into zero',()=>{
 const row={ticker:'kUSDT',covenantId:KUSDT_COVENANT_ID,decimals:6,complete:true,outputsBound:true,walletNetRaw:'-1234567',inputs:[],outputs:[{index:0,amountRaw:'1234567',reserveSompi:'150000000',signatureBound:true,walletOwned:false}]};
 const lines=psktTokenDetails({tokenReviews:[row]}).join('\n');assert.match(lines,/-1\.234567 kUSDT/);assert.match(lines,/1\.5 KAS \(not token amount\)/);
 assert.match(psktTokenDetails({tokenReviews:[{...row,complete:false,walletNetRaw:null}]}).join('\n'),/Unknown does not mean zero/);
 assert.match(psktTokenDetails({tokenReviews:[{...row,outputsBound:false}]}).join('\n'),/NOT FIXED BY THIS SIGNATURE/);
});
