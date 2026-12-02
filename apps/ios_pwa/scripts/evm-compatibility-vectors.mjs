import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';
export async function checkEvmCompatibility(core){
 const dir=process.env.KASPIRE_PREVIOUS_CORE;if(!dir)return;
 const old=await import(pathToFileURL(path.join(dir,'kaspa_secure_core.js')).href);await old.default({module_or_path:fs.readFileSync(path.join(dir,'kaspa_secure_core_bg.wasm'))});
 const enc=s=>new TextEncoder().encode(s),secret='private:'+'42'.repeat(32),from=core.deriveEvmAddress(enc(secret)),max=(1n<<256n)-1n;
 let value=max;
 for(let n=0;n<128;n++){
  value=n===0?max:n===1?0n:(value*6364136223846793005n+1442695040888963407n)&max;
  for(const chainId of [38833,202555]){
   const request=JSON.stringify({walletAddress:'kaspa:fixture',from,to:'0x'+'22'.repeat(20),recipient:'0x'+'22'.repeat(20),valueWei:value.toString(),nonce:n,gasLimit:21000,gasPriceWei:(value||1n).toString(),chainId,data:'',tokenSymbol:'fixture',displayAmount:'fixture'});
   const review=core.prepareEvmTransaction(request);assert.equal(review,old.prepareEvmTransaction(request));
   const hash=JSON.parse(review).reviewHash;assert.equal(core.signEvmTransaction(enc(secret),request,hash),old.signEvmTransaction(enc(secret),request,hash));
  }
 }
 console.log('ACTUAL previous/current WASM: 256 uint256 boundary/random fixtures retain identical reviews, RLP, signatures and transaction hashes on Igra/Kasplex.');
}
