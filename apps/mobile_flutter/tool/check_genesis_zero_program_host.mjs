import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [bundle, sample] = process.argv.slice(2);
const compiler = await readFile(resolve(bundle, 'kaspa_bg.wasm'));
let localReads = 0;
const received = [];
globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.fetch = async (path, options) => {
  received.push(path);
  assert.equal(path, './kaspa_bg.wasm');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  localReads++;
  return new Response(compiler);
};
const bindTx = JSON.parse(await readFile(resolve(sample, 'bind.json'), 'utf8'));
const initTx = JSON.parse(await readFile(resolve(sample, 'init.json'), 'utf8'));
const collectionId = '8ab6bffffbf621ba07b85c6183c120717cf424f76cdff4bb376503476001c47b';
const input = Buffer.from(JSON.stringify({
  bindTx, initTx, bindId: bindTx.transaction_id, initId: initTx.transaction_id, collectionId,
})).toString('base64');
await import(pathToFileURL(resolve(bundle, 'host.mjs')));
assert.equal(globalThis.kzCompilerVerify(input), true);
assert.equal(globalThis.kzCompilerVerify(input), false);
for (let i = 0; i < 80 && globalThis.kzCompilerReply() === null; i++) {
  await new Promise(resolve => setTimeout(resolve, 50));
}
const { mintLanes, ...verified } = JSON.parse(globalThis.kzCompilerReply());
assert.deepEqual(verified, {
  ok: true, collectionId, recordIndex: 3,
  bindId: bindTx.transaction_id, initId: initTx.transaction_id, itemWidth: 8576,
});
assert.ok(Array.isArray(mintLanes) && mintLanes.length > 0 && mintLanes.length <= 64);
assert.ok(mintLanes.every((row, i) => row.lane === i && /^aa20[0-9a-f]{64}87$/.test(row.script)));
assert.equal(localReads, 1);
assert.deepEqual(received, ['./kaspa_bg.wasm']);
console.log('Compiler bridge: only the bundled WASM read; exact public evidence returned; repeat request refused.');
