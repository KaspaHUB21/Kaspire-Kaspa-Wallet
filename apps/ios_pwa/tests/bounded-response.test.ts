import test from 'node:test';import assert from 'node:assert/strict';
import {boundedResponseText} from '../../browser_extension/src/shared/boundedResponse';
test('reader rejects declared and streaming oversize before unbounded allocation',async()=>{
 await assert.rejects(boundedResponseText(new Response('x',{headers:{'content-length':'1000'}}),8),/too large/);
 await assert.rejects(boundedResponseText(new Response('123456789'),8),/too large/);
 assert.equal(await boundedResponseText(new Response('é'),2),'é');
 await assert.rejects(boundedResponseText(new Response(new Uint8Array([255]))),/encoded|encoding/i);
});
test('stalled response is bounded in time',async()=>{
 const response=new Response(new ReadableStream({start(){}}));
 await assert.rejects(boundedResponseText(response,100,20),/timed out/);
});
