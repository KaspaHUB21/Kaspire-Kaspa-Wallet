import test from 'node:test';
import assert from 'node:assert/strict';
import {evmBalance,evmHistory,evmSnapshot,evmTokensFrom,evmTokens,tokenDecimals,evmTokenDecimals} from '../src/services/evm-read';
const owner='0x'+'1'.repeat(40),contract='0x'+'2'.repeat(40);
const rpc=(network:string,method:string)=>Promise.resolve(method==='eth_chainId'?(network==='igra'?'0x97b1':'0x3173b'):'0x1bc16d674ec80000');
const options={origin:'https://ios.kaspire.me',rpc:rpc as any};
test('L2 native balances validate chain and preserve positive and genuine zero',async()=>{
 const balance=await evmBalance('kasplex',owner,options);assert.equal(balance.balance,'2');assert.equal(balance.balanceRaw,'2000000000000000000');assert.equal(balance.nativeSymbol,'KAS');
 const zero=await evmBalance('igra',owner,{...options,rpc:((n:string,m:string)=>Promise.resolve(m==='eth_chainId'?'0x97b1':'0x0')) as any});assert.equal(zero.balance,'0');assert.equal(zero.nativeSymbol,'iKAS');
});
test('L2 unknown balance and wrong chain are not accepted as zero',async()=>{
 await assert.rejects(evmBalance('igra',owner,{...options,rpc:(async()=>undefined) as any}),/invalid hexadecimal/);
 await assert.rejects(evmBalance('igra',owner,{...options,rpc:(async()=> '0x3173b') as any}),/different network/);
 await assert.rejects(evmBalance('igra','kaspa:invalid',options),/Invalid L2 address/);
});
test('L2 explorer failure does not erase native balance or mean empty holdings',async()=>{
 const result=await evmSnapshot('igra',owner,{...options,request:(async()=>new Response('',{status:503})) as any});assert.equal(result.balance,'2');assert.equal(result.tokens,undefined);assert.match(result.tokensError??'',/temporarily unavailable/);
});
test('L2 reads use only the fixed same-origin explorer route, and preserve exact token units',async()=>{
 const urls:string[]=[];const result=await evmSnapshot('kasplex',owner,{...options,request:(async(url:string)=>{urls.push(url);return new Response(JSON.stringify(url.includes('token-pair')?[]:[{value:'1234567890123456789',token:{address_hash:contract,decimals:'18',symbol:'ABC'}}]));}) as any});assert.equal(urls[0],`https://ios.kaspire.me/read-v1/kasplex/api/v2/addresses/${owner}/token-balances`);assert.equal(result.tokens?.[0].rawBalance,'1234567890123456789');assert.equal(result.tokens?.[0].balance,'1.234567890123456789');assert.equal(result.tokens?.[0].trusted,false);
});
test('L2 malformed token balances are unavailable, never a false empty list',()=>{
 assert.throws(()=>evmTokensFrom({},contract),/incomplete/);const unknown=evmTokensFrom([{value:'1',token:{address_hash:contract}}],contract)[0];assert.equal(unknown.decimals,null);assert.equal(unknown.canTransfer,false);assert.equal(unknown.balance,'1 raw units');assert.throws(()=>evmTokensFrom([{value:9007199254740992,token:{address_hash:contract,decimals:18}}],contract),/invalid integer/);assert.deepEqual(evmTokensFrom([],contract),[]);
});
test('null, empty, boolean and malformed decimals never become zero; real zero remains valid',()=>{
 for(const value of [null,undefined,'',false,true,' 0','0x6',-1,1.2,19])assert.equal(tokenDecimals(value),null);
 for(const value of [0,'0',6,'6',18])assert.equal(tokenDecimals(value),Number(value));
 const rows=evmTokensFrom([{value:'1',token:{address_hash:contract,type:'ERC-721',decimals:null}},{value:'2',token:{address_hash:contract,type:'ERC-1155',decimals:0}}],contract);assert.deepEqual(rows,[]);
});
test('missing units resolve from the correct-chain contract; failed units preserve raw and valid siblings',async()=>{
 const missing='0x'+'4'.repeat(40),bad='0x'+'5'.repeat(40),calls:string[]=[];
 const result=await evmTokens('igra',owner,{origin:options.origin,rpc:(async(n:string,m:string,p:any[])=>{calls.push(m);if(m==='eth_chainId')return '0x97b1';if(p[0].to===bad)throw Error('offline');return '0x'+'6'.padStart(64,'0');}) as any,request:(async(url:string)=>new Response(JSON.stringify(url.includes('token-pair')?[]:[{value:'1234567',token:{address_hash:missing,decimals:null}},{value:'7',token:{address_hash:bad,decimals:''}},{value:'12',token:{address_hash:contract,decimals:0}}]))) as any});
 assert.equal(result[0].balance,'1.234567');assert.equal(result[0].canTransfer,true);assert.equal(result[1].balance,'7 raw units');assert.equal(result[1].canTransfer,false);assert.equal(result[2].balance,'12');assert(calls.includes('eth_call'));
 await assert.rejects(evmTokenDecimals('igra',contract,{rpc:(async()=> '0x06') as any}),/could not be verified/);
 await assert.rejects(evmTokenDecimals('igra',contract,{rpc:(async()=> '0x'+'ff'.padStart(64,'0')) as any}),/exceed/);
});
test('L2 partial activity retains successful native rows and reports unavailable token source',async()=>{
 const result=await evmHistory('igra',owner,{...options,request:(async(url:string)=>url.endsWith('token-transfers')?new Response('',{status:503}):new Response(JSON.stringify({items:[{hash:'0x'+'a'.repeat(64),from:{hash:owner},to:{hash:contract},value:'1000000000000000000',gas_used:'21000',gas_price:'1000000000',timestamp:'2026-11-11T12:00:00Z',status:'ok'}]}))) as any});assert.equal(result.items.length,1);assert.equal(result.items[0].amount,'1');assert.equal(result.items[0].isToken,false);assert.equal(result.warnings.length,1);
});
