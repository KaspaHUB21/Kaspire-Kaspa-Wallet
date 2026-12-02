import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evmUint256} from '../src/domain/evm-integers';
test('lower-trust quantities are bounded before BigInt conversion',()=>{
 const max=(1n<<256n)-1n;
 for(const v of [0,0n,'0','0001','0x0','0x'+max.toString(16),max.toString(),max])assert(evmUint256(v)>=0n);
 assert.equal(evmUint256(max.toString()),max);
 for(const v of [null,undefined,{},true,-1,1.5,Number.MAX_SAFE_INTEGER+1,-1n,1n<<256n,(1n<<256n).toString(),'0x1'+'0'.repeat(64),'9'.repeat(65536),'0'.repeat(65536),'0x','-1','1e3',' 1 '])assert.throws(()=>evmUint256(v),/uint256/);
});
