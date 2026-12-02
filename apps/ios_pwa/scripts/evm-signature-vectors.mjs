import assert from 'node:assert/strict';
// Disposable public fixture only. Never connect this key to a funded wallet.
export const igraVector='0xf867538601d1a94a2000825208942222222222222222222222222222222222222222018083012f86a087f6a5ca0a4ed16e5cde799ab9dab7bcb57ecf65f8922c3be823a7453a860d329f2157f6b4827ec6494bf2d0c1c0358628c5794f833f92c38bba728037277cb8';
export function decodeLegacy(raw){
 const bytes=Buffer.from(raw.replace(/^0x/,''),'hex');
 function item(at){const prefix=bytes[at];assert(at<bytes.length);if(prefix<128)return {data:bytes.subarray(at,at+1),next:at+1};let start,length,list=false;
  if(prefix<=183){start=at+1;length=prefix-128;}else if(prefix<=191){const n=prefix-183;start=at+1+n;length=Number(BigInt('0x'+bytes.subarray(at+1,start).toString('hex')));}else if(prefix<=247){list=true;start=at+1;length=prefix-192;}else{list=true;const n=prefix-247;start=at+1+n;length=Number(BigInt('0x'+bytes.subarray(at+1,start).toString('hex')));}
  const end=start+length;assert(end<=bytes.length);if(list){const data=[];for(let p=start;p<end;){const value=item(p);assert(value.next<=end);data.push(value.data);p=value.next;}return {data,next:end};}return {data:bytes.subarray(start,end),next:end};
 }
 const result=item(0);assert.equal(result.next,bytes.length);assert(Array.isArray(result.data));assert.equal(result.data.length,9);return result.data;
}
export function assertCanonical(raw,chain){const fields=decodeLegacy(raw),integer=bytes=>BigInt('0x'+(bytes.toString('hex')||'0'));for(const index of [7,8]){assert(fields[index].length>0&&fields[index].length<=32);assert.notEqual(fields[index][0],0,'Signature scalars must be minimal RLP integers.');}assert([BigInt(chain)*2n+35n,BigInt(chain)*2n+36n].includes(integer(fields[6])));return fields;}
export function checkEvmSignatures(core){
 const base={walletAddress:'kaspa:fixture',from:'0x'+'11'.repeat(20),to:'0x'+'22'.repeat(20),recipient:'0x'+'22'.repeat(20),valueWei:'1',nonce:0,gasLimit:21000,gasPriceWei:'1',chainId:38833,data:''};
 const max=(1n<<256n)-1n;
 for(const field of ['valueWei','gasPriceWei']){
  assert.equal(JSON.parse(core.prepareEvmTransaction(JSON.stringify({...base,[field]:max.toString()})))[field],max.toString());
  for(const invalid of [(max+1n).toString(),'9'.repeat(65536),'0'.repeat(65536),'-1','0x1'])assert.throws(()=>core.prepareEvmTransaction(JSON.stringify({...base,[field]:invalid})));
 }
 const secret=()=>new TextEncoder().encode('private:'+'42'.repeat(32)),from=core.deriveEvmAddress(secret());let count=0;
 for(const chainId of [38833,202555]){let shortR=false,shortS=false;for(let nonce=0;nonce<1024;nonce++){
  const request={walletAddress:'kaspa:fixture',from,to:'0x'+'22'.repeat(20),recipient:'0x'+'22'.repeat(20),valueWei:'1',nonce,gasLimit:21000,gasPriceWei:'2000000000000',chainId,data:'',tokenSymbol:'iKAS',displayAmount:'0.000000000000000001'};
  const raw=JSON.stringify(request),review=JSON.parse(core.prepareEvmTransaction(raw)),signed=JSON.parse(core.signEvmTransaction(secret(),raw,review.reviewHash));
  const fields=assertCanonical(signed.rawTransaction,chainId);shortR||=fields[7].length<32;shortS||=fields[8].length<32;
  assert.equal(signed.reviewHash,review.reviewHash);if(chainId===38833&&nonce===83)assert.equal(signed.rawTransaction,igraVector);
  if(nonce===83){assert.throws(()=>core.signEvmTransaction(secret(),JSON.stringify({...request,valueWei:'2'}),review.reviewHash));assert.throws(()=>core.signEvmTransaction(new TextEncoder().encode('private:'+'43'.repeat(32)),raw,review.reviewHash));assert.throws(()=>core.prepareEvmTransaction(JSON.stringify({...request,chainId:1})));
   const changed={...request,data:'0x095ea7b3'+'0'.repeat(24)+'33'.repeat(20)+'f'.repeat(64)};
   const changedReview=JSON.parse(core.prepareEvmTransaction(JSON.stringify(changed)));
   assert.notEqual(changedReview.reviewHash,review.reviewHash);assert.notEqual(changedReview.unsignedTransactionHash,review.unsignedTransactionHash);
   assert.equal(changedReview.data,changed.data);assert.throws(()=>core.signEvmTransaction(secret(),JSON.stringify(changed),review.reviewHash));
  }
  count++;
 }assert(shortR&&shortS);}
 console.log('Actual WASM EVM signer: '+count+' canonical Igra/Kasplex signatures; exact leading-zero regression and review/sender/chain rejection passed.');
}
