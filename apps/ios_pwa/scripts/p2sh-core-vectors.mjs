import assert from 'node:assert/strict';
export function p2shPayload(address){const alphabet='qpzry9x8gf2tvdw0s3jn54khce6mua7l',values=[...address.split(':')[1]].slice(0,-8).map(c=>alphabet.indexOf(c));let bits=0,value=0;const bytes=[];for(const n of values){value=(value<<5)|n;bits+=5;while(bits>=8){bits-=8;bytes.push((value>>bits)&255);value&=(1<<bits)-1;}}assert.equal(bytes[0],8);return Buffer.from(bytes.slice(1)).toString('hex');}
export function p2shCoin(address,index=1){return {address,outpoint:{transactionId:index.toString(16).padStart(2,'0').repeat(32),index:0},utxoEntry:{amount:'1000000000',blockDaaScore:'5000',isCoinbase:false,scriptPublicKey:{version:0,scriptPublicKey:'aa20'+p2shPayload(address)+'87'}}};}
export function checkP2shCore(core){
 const secret=()=>new TextEncoder().encode('mnemonic:'+Array(11).fill('abandon').concat('about').join(' '));
 const derive=(branch,start,count)=>JSON.parse(core.deriveHiddenKas(secret(),branch,start,count)),signers=derive(0,0,2),change=derive(1,0,1)[0],rows=signers.map((a,i)=>p2shCoin(a.address,i+1));
 assert.notEqual(signers[0].address,signers[1].address);assert.notEqual(change.address,signers[0].address);for(const a of signers){assert.match(a.address,/^kaspa:p/);assert(!('publicKey' in a));assert.equal(core.validateHiddenKasUtxos(secret(),JSON.stringify(a),JSON.stringify(rows.filter(r=>r.address===a.address))),'1000000000');}
 const recipient='kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
 for(const sendAll of [false,true]){const request={descriptor:'kip22-p2sh-v1',recipient,amountSompi:sendAll?'0':'100000000',...(sendAll?{sendAll:true}:{}),feeRate:100,signers,change,utxosJson:JSON.stringify(rows)},raw=JSON.stringify(request),review=JSON.parse(core.prepareHiddenKas(secret(),raw)),signed=JSON.parse(core.signHiddenKas(secret(),raw,review.reviewHash));
  assert.equal(BigInt(review.amountSompi)+BigInt(review.changeSompi)+BigInt(review.feeSompi),2000000000n);if(sendAll)assert.equal(review.changeSompi,0);assert.equal(review.inputCount,2);assert.equal(signed.reviewHash,review.reviewHash);core.verifyHiddenKasRecovery(secret(),JSON.stringify({...signed,request}));
  assert.throws(()=>core.signHiddenKas(secret(),JSON.stringify({...request,recipient:change.address}),review.reviewHash));assert.throws(()=>core.verifyHiddenKasRecovery(secret(),JSON.stringify({...signed,submitJson:'{}',request})));
 }
 assert.throws(()=>core.deriveHiddenKas(new TextEncoder().encode('private:'+'42'.repeat(32)),0,0,1));
 console.log('Actual unchanged Rust P2SH WASM: KIP-22 branches, independently verified P2SH UTXOs, fixed/MAX all-input fee/change reviews, signature/recovery and changed-term/private-key rejection passed.');
}
