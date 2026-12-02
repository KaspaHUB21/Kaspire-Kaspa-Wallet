import {test} from 'node:test';
import assert from 'node:assert/strict';
import {maxEvmTransfer} from '../src/domain/evm-max';
test('MAX re-estimates the exact final value after gas increases',async()=>{
 const values:bigint[]=[];
 const result=await maxEvmTransfer(1000000n,2n,async value=>{values.push(value);return 80000n;});
 assert.deepEqual(values,[958000n,840000n,840000n]);assert.deepEqual(result,{value:840000n,gas:80000n});
});
test('MAX bootstraps without fee allowance, then validates exact value at actual price',async()=>{
 const calls:{value:bigint;priced:boolean}[]=[],balance=1000000n,price=2n;
 const result=await maxEvmTransfer(balance,price,async(value,priced)=>{
  calls.push({value,priced});const allowance=priced?(balance-value)/price:30000000n;
  if(allowance<80000n)throw Error('gas required exceeds allowance');return 80000n;
 });
 assert.deepEqual(result,{value:840000n,gas:80000n});
 assert.deepEqual(calls.at(-1),{value:result.value,priced:true});
 assert(calls.slice(0,-1).every(call=>!call.priced));
});
test('priced execution rejection, oversized gas and unavailable estimates never produce MAX',async()=>{
 await assert.rejects(maxEvmTransfer(1000000n,1n,async(_,priced)=>{if(priced)throw Error('priced execution reverted');return 80000n;}),/reverted/);
 await assert.rejects(maxEvmTransfer(1000000n,1n,async()=>30000001n),/Invalid/);
 await assert.rejects(maxEvmTransfer(1n<<256n,1n,async()=>21000n),/uint256/);
});
test('MAX retains safe cap across value-dependent oscillation',async()=>{
 const values:bigint[]=[];
 const result=await maxEvmTransfer(1000000n,1n,async value=>{values.push(value);return value>950000n?80000n:21000n;});
 assert.equal(result.gas,80000n);assert.equal(values.at(-1),result.value);
});
test('MAX insufficient funds, failed estimates and non-convergence never guess',async()=>{
 await assert.rejects(maxEvmTransfer(21000n,1n,async()=>21000n),/Insufficient/);
 await assert.rejects(maxEvmTransfer(100000n,1n,async()=>0n),/Invalid/);
 await assert.rejects(maxEvmTransfer(100000n,1n,async()=>{throw Error('offline');}),/offline/);
 let gas=21000n,calls=0;
 await assert.rejects(maxEvmTransfer(10n**18n,1n,async()=>{calls++;return ++gas;}),/stabilize/);assert.equal(calls,8);
});
