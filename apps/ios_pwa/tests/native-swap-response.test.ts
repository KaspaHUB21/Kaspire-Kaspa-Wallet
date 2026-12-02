import {test} from 'node:test';import assert from 'node:assert/strict';
import {nativeSwapResponse} from '../src/network/native-swap-response';
const clock='https://kaspire.kaslab.space/api/local-node/info/blockdag',encode=(s:string)=>new TextEncoder().encode(s),decode=(b:Uint8Array)=>new TextDecoder().decode(b);
test('native swap clock ignores large floating-point node difficulty, retaining only the exact DAA score',()=>{
 for(const daa of ['"599783428"','599783428']){
  const raw='{"difficulty":1.5888454622399722e+16,"blockCount":"1083003","virtualDaaScore":'+daa+'}';
  assert.equal(decode(nativeSwapResponse(clock,encode(raw))),'{"virtualDaaScore":'+daa+'}');
 }
});
test('native swap clock never truncates, guesses or substitutes unavailable DAA scores',()=>{
 for(const raw of ['{}','null','[]','{"virtualDaaScore":null}','{"virtualDaaScore":9007199254740993}','{"virtualDaaScore":"9007199254740993"}','{"virtualDaaScore":1.5}','{"virtualDaaScore":-10}','{"virtualDaaScore":true}','{"virtualDaaScore":""}','{"virtualDaaScore":"1e3"}','{"virtualDaaScore":0}'])assert.throws(()=>nativeSwapResponse(clock,encode(raw)),/Invalid exact/);
 assert.throws(()=>nativeSwapResponse(clock,encode('{invalid')));
});
test('native swap amounts, reserves, UTXO proofs and signed-wire receipts keep their exact-number guard',()=>{
 for(const url of ['https://api.trestly.io/api/v1/pool','https://api.trestly.io/api/v1/tokens','https://kaspire.kaslab.space/api/local-node/addresses/kaspa%3Afixture/utxos','https://kaspire.kaslab.space/api/local-node/transactions/'+'a'.repeat(64),clock+'?other=1','https://other.example/api/local-node/info/blockdag']){
  for(const raw of ['{"amount":9007199254740993}','{"state":{"tokenReserve":9007199254740993}}','{"difficulty":1.5888454622399722e+16}'])assert.throws(()=>nativeSwapResponse(url,encode(raw)),/exact browser integer/);
  const bytes=encode('{"amount":"18446744073709551615","fee":100,"wire":"{\\"sequence\\":18446744073709551615}"}');assert.equal(nativeSwapResponse(url,bytes),bytes);
 }
});
