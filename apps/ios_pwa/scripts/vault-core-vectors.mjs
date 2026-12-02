// Run in the network-disconnected build jail. Every key here belongs to the
// public disposable fixture. No transaction submission or real wallet access.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import init,* as wasm from '../generated/core/kaspa_secure_core.js';
await init({module_or_path:fs.readFileSync(new URL('../generated/core/kaspa_secure_core_bg.wasm',import.meta.url))});
const vectors=JSON.parse(fs.readFileSync(process.env.KASPIRE_VAULT_FIXTURES??new URL('../generated/vault-fixtures.json',import.meta.url)));
const bytes=(s=vectors.password)=>new TextEncoder().encode(s);
function commitment(raw){
 const tx=JSON.parse(raw);
 for(const i of tx.inputs){
  assert.match(i.signatureScript,/^41[a-f0-9]{128}01/);
  // Normal KAS wallet inputs intentionally randomize the Schnorr nonce;
  // payload, commitments, IDs, and every other witness byte must match.
  if(i.utxo.covenantId===null)i.signatureScript='41'+'00'.repeat(64)+i.signatureScript.slice(130);
 }
 return tx;
}
const protectedRelease=vectors.cases.find(({request:r})=>r.action==='release'&&r.terms.openingHash);
assert(protectedRelease);
for(const c of vectors.cases){
 const raw=JSON.stringify(c.request),local=JSON.parse(wasm.prepareCovenantVault(raw));
 assert.deepEqual(local,c.review);
 const expected=JSON.parse(wasm.describeCovenantVault(JSON.stringify(c.request.terms)));
 for(const [key,value]of Object.entries(expected))assert.deepEqual(value,c.review.record[key],key);
 if(c!==protectedRelease){
  const tx=JSON.parse(wasm.signCovenantVault(bytes(c.secret),raw,local.reviewHash));
  assert.deepEqual(commitment(tx.wrpcJson),commitment(c.signed.wrpcJson));
 }
}
const {request:r,review:s,secret}=protectedRelease,raw=JSON.stringify(r);
const file=JSON.parse(wasm.openVaultRecovery(bytes(),vectors.protectedFile));
assert.equal(file.covenantId,s.covenantId);assert(!('openingSecret'in file));
assert.deepEqual(JSON.parse(wasm.openVaultRecovery(bytes(),vectors.sealed)),vectors.record);
assert.throws(()=>wasm.signCovenantVault(bytes(secret),raw,s.reviewHash),/opening key/);
assert.throws(()=>wasm.unlockVaultOpening(bytes('Invalid disposable file password'),vectors.protectedFile,raw,s.reviewHash));
assert.throws(()=>wasm.unlockVaultOpening(bytes(),vectors.sealed,raw,s.reviewHash));
assert.throws(()=>wasm.unlockVaultOpening(bytes(),vectors.protectedFile,raw,'00'.repeat(32)));
const broken=JSON.parse(vectors.protectedFile);broken.signature=(broken.signature[0]==='0'?'1':'0')+broken.signature.slice(1);
assert.throws(()=>wasm.openVaultRecovery(bytes(),JSON.stringify(broken)));
const grant=wasm.unlockVaultOpening(bytes(),vectors.protectedFile,raw,s.reviewHash);
const signed=JSON.parse(wasm.signProtectedVault(bytes(secret),raw,s.reviewHash,grant));
assert.equal(signed.wrpcJson,protectedRelease.signed.wrpcJson);
assert.throws(()=>wasm.signProtectedVault(bytes(secret),raw,s.reviewHash,grant));
const draft=new wasm.VaultOpeningDraft(),other=new wasm.VaultOpeningDraft();
assert.notEqual(draft.commitment(),other.commitment());other.free();
const cr=vectors.cases.find(({request:r})=>r.action==='create'&&r.terms.openingHash);
const terms={...cr.request.terms,openingHash:draft.commitment()};
const created=JSON.parse(wasm.prepareCovenantVault(JSON.stringify({...cr.request,terms})));
assert.throws(()=>draft.seal(bytes(),JSON.stringify(cr.review.record)));
const envelope=draft.seal(bytes(),JSON.stringify(created.record));draft.free();
const dir=fs.mkdtempSync(path.join(tmpdir(),'kaspire-vault-vector-')),filePath=path.join(dir,'protected.json');
fs.writeFileSync(filePath,envelope,{flag:'wx',mode:0o600});
const native=JSON.parse(execFileSync(process.argv[2],['open',filePath],{encoding:'utf8',timeout:30000}));
assert.deepEqual(native.record,created.record);
assert.equal(createHash('sha256').update(Buffer.from(native.openingSecret,'hex')).digest('hex'),terms.openingHash);
console.log('PASS: all seven native/WASM review hashes, canonical covenant descriptors, transaction IDs and wire data (excluding randomized funding signature bytes); v1 legacy + v2 sealed recovery in both directions; wrong password/file/hash, tampered signature, missing key and consumed grant rejected.');
