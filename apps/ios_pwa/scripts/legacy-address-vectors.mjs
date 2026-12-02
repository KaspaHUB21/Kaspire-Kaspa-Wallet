import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';
export async function checkLegacyAddresses(core){
 const dir=process.env.KASPIRE_BASELINE_CORE;if(!dir)return;
 const old=await import(pathToFileURL(path.join(dir,'kaspa_secure_core.js')).href);
 await old.default({module_or_path:fs.readFileSync(path.join(dir,'kaspa_secure_core_bg.wasm'))});
 const phrase=Array(11).fill('abandon').concat('about').join(' '),enc=s=>new TextEncoder().encode(s);
 let checked=0;
 for(const passphrase of ['','ASCII Case sensitive  ','é㍍','e\u0301メートル','übergrößé🔐密码123']){
  assert.equal(core.importWallet(enc(phrase),enc(passphrase)),old.importWallet(enc(phrase),enc(passphrase)));
  const secret=passphrase?'mnemonic-passphrase:'+Buffer.from(passphrase).toString('hex')+':'+phrase:'mnemonic:'+phrase;
  assert.equal(core.deriveEvmAddress(enc(secret)),old.deriveEvmAddress(enc(secret)));
  for(const coin of [111111,972])for(const account of [0,1])for(const branch of [0,1])assert.equal(core.deriveAddressRange(enc(secret),coin,account,branch,0,3),old.deriveAddressRange(enc(secret),coin,account,branch,0,3));
  for(const branch of [0,1])assert.equal(core.deriveHiddenKas(enc(secret),branch,0,3),old.deriveHiddenKas(enc(secret),branch,0,3));
  checked++;
 }
 assert.throws(()=>core.generateWalletWithWordCount(enc('é㍍'),24),/ASCII/);
 console.log('ACTUAL old/new WASM: '+checked+' existing passphrase modes including exact Unicode retain all root, EVM, HD account/change and P2SH addresses; only NEW Unicode wallet creation is rejected.');
}
