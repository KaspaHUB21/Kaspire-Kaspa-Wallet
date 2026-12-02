import {test} from 'node:test';import assert from 'node:assert/strict';
import {resolveRecipient} from '../src/services/recipient';
const address='kaspa:'+'q'.repeat(61);
const defaults={resolve:async()=>address,validate:(value:string)=>value};
const response=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status});
test('KNS resolves exact current owner without invoking NFT discovery',async()=>{
 const urls:string[]=[];
 const result=await resolveRecipient(' ALICE.kas ','mainnet',{...defaults,resolve:async()=>{throw Error('NFT discovery must not be used');},request:(async(url:string)=>{urls.push(url);return response({data:{assets:[{asset:'not-alice.kas',owner:'wrong'},{asset:'alice.kas',owner:address}]}});}) as typeof fetch});
 assert.equal(result,address);assert.equal(urls.length,1);assert.match(urls[0],/assets\?asset=alice.kas/);
});
test('KNS fallback is bounded to domain resolution and unavailable is not invalid/zero',async()=>{
 let calls=0;const options={...defaults,request:(async()=>++calls===1?response({},503):response({data:{address}})) as typeof fetch};
 assert.equal(await resolveRecipient('alice.kas','mainnet',options),address);assert.equal(calls,2);
 await assert.rejects(resolveRecipient('alice.kas','mainnet',{...defaults,request:(async()=>response({},503)) as typeof fetch}),/temporarily unavailable/);
 await assert.rejects(resolveRecipient('alice.kas','mainnet',{...defaults,request:(async()=>response({data:{assets:[]}})) as typeof fetch}),/not found/);
});
test('dot.k preserves native deed verification and rejects unverifiable owners',async()=>{
 let resolved='';assert.equal(await resolveRecipient(' Alice.K ','mainnet',{...defaults,resolve:async(input,network)=>{resolved=input+':'+network;return address;}}),address);assert.equal(resolved,'alice.k:mainnet');
 await assert.rejects(resolveRecipient('alice.k','mainnet',{...defaults,resolve:async()=>{throw Error('dot.k ownership could not be confirmed');}}),/ownership could not be confirmed/);
});
test('raw and resolved addresses require a valid Kaspa checksum, never NFT errors',async()=>{
 await assert.rejects(resolveRecipient('not-an-address','mainnet',defaults),/^Error: Invalid Kaspa address\.$/);
 await assert.rejects(resolveRecipient(address,'mainnet',{...defaults,validate:()=>{throw Error('bad checksum');}}),/^Error: Invalid Kaspa address\.$/);
 assert.equal(await resolveRecipient(address.toUpperCase(),'mainnet',defaults),address);
 await assert.rejects(resolveRecipient('alice.kas','testnet-10',defaults),/Invalid Kaspa address/);
});
