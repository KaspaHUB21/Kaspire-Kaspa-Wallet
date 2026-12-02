// Check actual bindings AND instantiate their actual WASM, before packaging.
import fs from 'node:fs';import assert from 'node:assert/strict';
import init,* as core from '../generated/core/kaspa_secure_core.js';
import {checkEvmSignatures} from './evm-signature-vectors.mjs';
import {checkEvmCompatibility} from './evm-compatibility-vectors.mjs';
import {checkTrestlyCore} from './trestly-core-vectors.mjs';
import {checkP2shCore} from './p2sh-core-vectors.mjs';
import {checkLegacyAddresses} from './legacy-address-vectors.mjs';
const source=fs.readFileSync('../../crates/kaspa_secure_core/src/wasm.rs','utf8');
const names=[...source.matchAll(/wasm_bindgen\(js_name\s*=\s*(\w+)\)/g)].map(match=>match[1]);
for(const name of names)assert.equal(typeof core[name],'function','Missing Rust/WASM binding: '+name);
await init({module_or_path:fs.readFileSync('generated/core/kaspa_secure_core_bg.wasm')});
assert.equal(core.secretBoundaryVersion(),1);
await checkLegacyAddresses(core);
checkEvmSignatures(core);
await checkEvmCompatibility(core);
await checkTrestlyCore(core);
checkP2shCore(core);
const address='kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
for(const kind of ['krc20','krc721','kns']){
 const request={action:'describe',kind,sender:address,seller:address,ticker:'KASBTC',tokenId:'1',assetId:'c'.repeat(64)+'i0'};
 const value=JSON.parse(core.prepareKaspacomMarket(JSON.stringify(request)));
 assert.match(value.listingAddress,/^kaspa:p/);assert.match(value.redeemScript,/^[a-f0-9]+$/);
}
assert.throws(()=>core.prepareKaspacomMarket('{"kind":"krc20"}'));
console.log('Actual core: '+names.length+' source-declared WASM bindings present; KRC20/NFT/KNS KaspaCom descriptors execute, malformed request rejected.');
