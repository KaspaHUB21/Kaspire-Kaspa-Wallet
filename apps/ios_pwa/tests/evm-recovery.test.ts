import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evmRecoveryRows} from '../vendor/apps/pwa_runtime/src/evmRecovery';
const hash='0x'+'ab'.repeat(32),wallet='public-owner',request={walletAddress:wallet,from:'0x'+'11'.repeat(20),chainId:38833};
const entry=(extra={})=>({operation:'signEvmTransaction',walletAddress:wallet,request:JSON.stringify({...request,...extra}),result:{transactionHash:hash,rawTransaction:'0xaabb'}});
const receipt={transactionHash:hash,blockHash:'0x'+'cd'.repeat(32),blockNumber:'0x1',status:'0x1'};
test('shared journal retains ordinary and dApp signatures before UI records exist',()=>{
 const rows=evmRecoveryRows({a:entry(),b:entry({providerBinding:{key:'a'.repeat(64),digest:'b'.repeat(64)}})}, {},wallet);
 assert.equal(rows.length,2);assert(rows.every(r=>!r.completed));assert.equal(rows[0].signed.rawTransaction,'0xaabb');
});
test('only an exact mined receipt resolves either kind of journal entry',()=>{
 assert.equal(evmRecoveryRows({a:entry()},{['evm.provider.'+hash.slice(2)]:JSON.stringify({status:'confirmed'})},wallet)[0].completed,false);
 const records={['payment.igra.local-id.public-owner']:JSON.stringify({type:'evm',signed:{transactionHash:hash},completed:true,stage:'confirmed',receipt})};
 assert.equal(evmRecoveryRows({a:entry()},records,wallet)[0].completed,true);
 assert.throws(()=>evmRecoveryRows({a:entry()},{['evm.provider.'+hash.slice(2)]:JSON.stringify({status:'confirmed',receipt:{...receipt,transactionHash:'0x'+'00'.repeat(32)}})},wallet),/receipt/);
});
test('exports all EVM payment kinds without foreign wallet entries or changed bytes',()=>{
 const rows=evmRecoveryRows({a:entry(),foreign:{...entry(),walletAddress:'another-wallet'}},{},wallet);
 assert.equal(rows.length,1);assert.deepEqual(rows[0].request,request);assert.equal(rows[0].completed,false);
});
