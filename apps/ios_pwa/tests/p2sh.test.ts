import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {p2shIntro,p2shSeparate,p2shRecovery,p2shExposure,p2shAccept,p2shHdRequired,p2shDecimal,p2shError} from '../src/domain/p2sh';
import {parseAmount} from '../src/domain/amount';
test('P2SH warnings and consent use the exact Android wording, not a post-quantum signing claim',()=>{
 const android=fs.readFileSync('../mobile_flutter/lib/src/screens/hidden_kas_screen.dart','utf8');
 for(const text of [p2shIntro,p2shSeparate,p2shRecovery,p2shExposure,p2shAccept])assert(android.includes(text),text);
 assert.match(p2shHdRequired,/imported private key cannot generate/);assert.match(p2shIntro,/Signing reveals that key/);
});
test('P2SH locale amounts remain exact and reject grouping/exponents rather than becoming a different amount',()=>{
 assert.equal(parseAmount(p2shDecimal('1,23456789'),8),123456789n);assert.equal(parseAmount(p2shDecimal(' 0.00010001 '),8),10001n);
 for(const input of ['1,000,000','1.000,50','1e8','0,000000001'])assert.throws(()=>parseAmount(p2shDecimal(input),8));
 assert.equal(p2shError(Error('requires a root mnemonic wallet')),p2shHdRequired);
});
test('P2SH generated adapter retains atomic retirement and encrypted signature-before-broadcast boundary',()=>{
 const build=fs.readFileSync('scripts/build.mjs','utf8'),runtime=fs.readFileSync('vendor/apps/pwa_runtime/src/runtime.ts','utf8');
 assert(build.includes('runtime atomically retires and journals'));assert(build.includes('runtime did not durably retain this exact P2SH signature'));
 assert(runtime.indexOf('await this.saveHidden(retired)')<runtime.indexOf('core.signHiddenKas(wallet.secret'));
 const ui=fs.readFileSync('src/features/p2sh.tsx','utf8');assert(ui.includes('600000'));assert(ui.includes('p2shState'));assert(ui.includes('Save encrypted recovery backup'));
});
