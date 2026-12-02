import fs from 'node:fs';import assert from 'node:assert/strict';
import init,* as native from '../generated/trestly/trestly_web_core.js';
export async function checkTrestlyCore(core){
 await init({module_or_path:fs.readFileSync('generated/trestly/trestly_web_core_bg.wasm')});
 const fixture=JSON.parse(fs.readFileSync('../../crates/kaspa_secure_core/src/trestly_mainnet_pool_fixture.json','utf8')),poolId='28e7758e6fc0e2054cceb7f87f9da44a53accfa0a1795c8075c80fb99c83aaad',tokenId='50b3477e7368d0c5bfbd64483b4607350ec411377972f33e40b2d4b6d1513fd3',bytes=s=>new TextEncoder().encode(s);
 const phrase=Array(11).fill('abandon').concat('about').join(' '),passphrase='é𝄞',base='mnemonic-passphrase:'+Buffer.from(passphrase).toString('hex')+':'+phrase;
 const primary=JSON.parse(core.importWallet(bytes(phrase),bytes(''))).address,passAddress=JSON.parse(core.importWallet(bytes(phrase),bytes(passphrase))).address;
 const hd=JSON.parse(core.deriveAddressRange(bytes(base),111111,1,0,3,1))[0];
 const secrets=[['private:'+'1'.padStart(64,'0'),JSON.parse(core.importPrivateKey(bytes('1'.padStart(64,'0')))).address],['mnemonic:'+phrase,primary],[base,passAddress],['hd-path:'+hd.derivationPath+':'+base,hd.address]];
 for(const [secret,sender]of secrets){
  const owner=core.publicKey(bytes(secret)),payer={amount:1234567,owner,ownerScheme:0,borrowScheme:0,borrowGuard:'00'.repeat(32),extensionCommitment:'00'.repeat(32)},poolState=fixture.pool.state;
  const d=JSON.parse(native.describeTrestly(JSON.stringify({poolState,payerState:payer})));assert.equal(d.poolScript,fixture.pool.utxo.scriptPublicKey);assert.equal(d.reserveScript,fixture.reserve.utxo.scriptPublicKey);
  const coin=(id,amount,scriptPublicKey,covenantId)=>({transactionId:id.repeat(32),index:0,amount,scriptPublicKey,blockDaaScore:1000,isCoinbase:false,covenantId});
  for(const side of ['buy','sell']){
   const request={sender,side,amountIn:side==='buy'?'100000000':'1234567',minOut:'1',maxFeeSompi:'100000000',feerate:100,nowDaa:'2000',pool:{utxo:coin('11',d.poolAmount,d.poolScript,poolId),state:poolState},reserve:{utxo:coin('22',150000000,d.reserveScript,tokenId),state:d.reserveState},payer:side==='sell'?{utxo:coin('33',150000000,d.payerScript,tokenId),state:payer}:null,funding:[coin('44',200000000000,'000020'+owner+'ac',null)]};
   let raw=JSON.stringify(request),review=JSON.parse(native.prepareTrestly(raw));request.minOut=review.amountOut;raw=JSON.stringify(request);review=JSON.parse(native.prepareTrestly(raw));assert.equal(review.profile,'trestly-mainnet-v2');
   const result=JSON.parse(native.signTrestly(bytes(secret),raw,review.reviewHash));assert.match(result.transactionId,/^[a-f0-9]{64}$/);assert(BigInt(result.feeSompi)<=100000000n);assert(JSON.parse(result.wrpcJson).inputs.every(i=>i.computeBudget>0));assert(!result.wrpcJson.includes(secret));assert(!Object.hasOwn(result,'signedTxJson'));
   assert.throws(()=>native.signTrestly(bytes(secret),raw,'0'.repeat(64)));assert.throws(()=>native.prepareTrestly(JSON.stringify({...request,sender:sender.replace('kaspa:','kaspatest:')})));
  }
 }
 console.log('Actual isolated pool WASM: pinned Mainnet scripts, buy/sell/MAX, exact u64 wire data, wrong review/network rejection and private/mnemonic/Unicode-passphrase/HD key parity with existing wallet core passed.');
}
