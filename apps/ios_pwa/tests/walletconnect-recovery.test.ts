import test from 'node:test';import assert from 'node:assert/strict';
import {createRelayRecovery} from '../src/walletconnect/relay-recovery';
import {journalRequest} from '../src/walletconnect/request-journal';
const defer=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>resolve=r);return {promise,resolve};};
test('foreground recovers a stale-but-connected relay; idle start does not',async()=>{
 let restarts=0,opens=0;const relay={connected:true,restartTransport:async()=>{restarts++;},transportOpen:async()=>{opens++;}},recover=createRelayRecovery();
 await recover(relay);assert.equal(restarts,0);await recover(relay,{force:true});assert.equal(restarts,1);await recover(relay,{force:true});assert.equal(restarts,1);
 relay.connected=false;await recover(relay,{epoch:1});assert.equal(opens,1);
});
test('a slow recovery stays single flight after UI timeout',async()=>{
 const d=defer();let calls=0;const relay={connected:true,restartTransport:()=>{calls++;return d.promise;}},recover=createRelayRecovery({timeoutMs:10,cooldownMs:0});
 const first=recover(relay,{force:true});assert.equal(recover(relay,{force:true}),first);await assert.rejects(first,/taking longer/);
 await assert.rejects(recover(relay,{force:true,epoch:2}),/taking longer/);assert.equal(calls,1);d.resolve();await new Promise(r=>setTimeout(r,0));await recover(relay,{force:true,epoch:2});assert.equal(calls,2);
});
test('relay errors can be retried without replacing session or request',async()=>{
 let n=0;const recover=createRelayRecovery({cooldownMs:0}),relay={connected:true,restartTransport:()=>{if(++n===1)throw Error('offline');}};
 await assert.rejects(recover(relay,{force:true}),/offline/);await recover(relay,{force:true});assert.equal(n,2);
});
test('journal persists processing before signing and reuses exact response',async()=>{
 let text:string|null=null,calls=0;const request={read:async()=>text,write:async(v:string)=>{text=v;},digest:'a',interactive:true,id:1,invoke:async()=>{assert.equal(JSON.parse(text!).stage,'processing');calls++;return 'known-txid';}};
 assert.deepEqual(await journalRequest(request),{id:1,jsonrpc:'2.0',result:'known-txid'});await journalRequest(request);assert.equal(calls,1);
 await assert.rejects(journalRequest({...request,digest:'different'}),/different parameters/);assert.equal(calls,1);
});
test('lock/crash after dispatch never dispatches a second payment',async()=>{
 let text:string|null=null,calls=0,writes=0;const request={read:async()=>text,write:async(v:string)=>{if(++writes>1)throw Error('locked');text=v;},digest:'a',interactive:true,id:2,invoke:async()=>{calls++;return 'signed';}};
 await assert.rejects(journalRequest(request),/locked/);await assert.rejects(journalRequest(request),/No second payment/);assert.equal(calls,1);
});
test('storage failure prevents signing; rejection is saved and not repeated',async()=>{
 let calls=0,text:string|null=null;const request={read:async()=>text,write:async(v:string)=>{text=v;},digest:'a',interactive:true,id:3,invoke:async()=>{calls++;throw Error('Request rejected.');}};
 await assert.rejects(journalRequest({...request,write:async()=>{throw Error('disk full');}}),/disk full/);assert.equal(calls,0);
 assert.equal((await journalRequest(request)).error?.code,4001);await journalRequest(request);assert.equal(calls,1);
});
