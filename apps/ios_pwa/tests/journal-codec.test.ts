import test from 'node:test';import assert from 'node:assert/strict';
import {encodeJournal,decodeJournal,packRecovery,unpackRecovery,journalPlainLimit,journalTransform} from '../vendor/apps/pwa_runtime/src/journalCodec';
test('large covenant recovery remains byte-exact, compact and readable; old plaintext remains supported',async()=>{
 const value={records:{dex:'abcd0123456789'.repeat(600000)},signed:{id:{request:'a'.repeat(100000),result:{signedTxJson:'0011'.repeat(100000)}}}};
 const bytes=new TextEncoder().encode(JSON.stringify(value)),saved=await encodeJournal(bytes);
 assert.equal(saved.encoding,'journal-gzip-v1');assert(saved.bytes.length<100000);assert.deepEqual(await decodeJournal(saved.bytes,saved.encoding),bytes);
 const old=new TextEncoder().encode('{"version":1}');assert.deepEqual(await decodeJournal(old),old);
 const packed:any=await packRecovery(value);assert.equal(packed.encoding,'gzip-v1');assert.deepEqual(await unpackRecovery(packed),value);
 assert.deepEqual(await unpackRecovery({records:{old:'kept'}}),{records:{old:'kept'}});
});
test('corrupt, unsupported and oversized journals fail closed',async()=>{
 await assert.rejects(decodeJournal(new Uint8Array([0,1,2]),'journal-gzip-v1'));
 await assert.rejects(decodeJournal(new Uint8Array([0]),'other'));
 await assert.rejects(encodeJournal(new Uint8Array(journalPlainLimit+1)),/limit/);
 const oversized=new Uint8Array(journalPlainLimit+1),compressed=await journalTransform(oversized);
 await assert.rejects(journalTransform(compressed,true),/limit/);
});
test('wallet secrets are outside the public journal compression context',async()=>{
 const secret='fixture signing material - not real',data={wallets:[{secret}],records:{large:'abcd'.repeat(100000)},signed:{}};
 const encoded=await encodeJournal(new TextEncoder().encode(JSON.stringify(data)));
 assert.equal(encoded.encoding,'journal-gzip-v1');const frame=JSON.parse(new TextDecoder().decode(encoded.bytes));
 assert.equal(frame.base.wallets[0].secret,secret);assert(!JSON.stringify(frame.journal).includes(secret));
 assert.deepEqual(JSON.parse(new TextDecoder().decode(await decodeJournal(encoded.bytes,encoded.encoding))),data);
});
