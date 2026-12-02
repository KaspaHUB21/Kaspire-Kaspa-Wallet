import test from 'node:test';import assert from 'node:assert/strict';
import {validateNodeEndpoint,decodeNodeConfig} from '../src/network/node-config';
import {nodeTarget,forwardNode} from '../src/network/node-transport';
const origin='https://wallet.example',client=origin+'/assets/wallet.worker-test.js',base=origin+'/node-rpc/'+encodeURIComponent('https://node.example/api');
test('custom node configuration and fixed routes fail closed',()=>{
 assert.equal(validateNodeEndpoint('https://node.example/api/'),'https://node.example/api');assert.equal(decodeNodeConfig(null),null);
 for(const value of ['http://node.example','https://user:pass@node.example','https://node.example/?key=secret','https://node.example/#x','https://node.example/react/foo','https://node.example/node-rpc/foo','https://node.example/a\\b'])assert.throws(()=>validateNodeEndpoint(value));
 assert.throws(()=>decodeNodeConfig('{}'));assert.throws(()=>decodeNodeConfig('{'));
 assert.equal(nodeTarget(base+'/info/blockdag',origin,'GET').href,'https://node.example/api/info/blockdag');
 for(const path of ['/wallet/seed','/info/price','/transactions','/info/blockdag?secret=x','/addresses/kaspa:x/utxos'])assert.throws(()=>nodeTarget(base+path,origin,'GET'));
 assert.throws(()=>nodeTarget(base+'/info/blockdag',origin,'POST'));
 assert.equal(nodeTarget(base+'/transactions',origin,'POST').pathname,'/api/transactions');
});
test('the node transport sends exact JSON bytes but no secrets, credentials or redirects',async()=>{
 const raw='{"transaction":{"value":9007199254740993},"allowOrphan":false}';let requests=0;
 const send=(async(url:string,init:RequestInit)=>{requests++;assert.equal(url,'https://node.example/api/transactions');assert.equal(new TextDecoder().decode(init.body as ArrayBuffer),raw);assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');assert.equal(init.referrerPolicy,'no-referrer');assert.deepEqual(init.headers,{accept:'application/json','content-type':'application/json'});return new Response('{"transactionId":"abc"}',{headers:{'content-type':'application/json'}});}) as typeof fetch;
 const response=await forwardNode(new Request(base+'/transactions',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer forbidden',cookie:'secret'},body:raw}),origin,client,send);
 assert.equal(response.status,200);assert.equal(response.headers.get('x-kaspire-node-transport'),'1');assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(requests,1);
 for(const bad of ['',origin+'/other/', 'https://evil.example/'])assert.equal((await forwardNode(new Request(base+'/info/blockdag'),origin,bad,send)).status,502);
 assert.equal((await forwardNode(new Request(base+'/wallet/seed'),origin,client,send)).status,502);assert.equal(requests,1);
 const oversized=(async()=>new Response('x',{headers:{'content-type':'application/json','content-length':String(5*1024*1024)}})) as typeof fetch;
 assert.equal((await forwardNode(new Request(base+'/info/blockdag'),origin,client,oversized)).status,502);
});
