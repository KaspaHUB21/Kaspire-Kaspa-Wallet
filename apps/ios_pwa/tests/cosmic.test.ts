import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {themes} from '../src/themes/tokens';
test('Cosmic palette matches released Android and preserves existing themes',()=>{
 assert.deepEqual(themes.cosmic,['#85e5ef','#e084ff','#020415','#080b21f0','#8c52c0','#b4bed5']);
 assert.equal(Object.keys(themes).length,12);assert.equal(themes.midnight[0],'#49eacb');assert.equal(themes.neptune[0],'#7ef4e7');
});
test('Cosmic uses exact Android artwork and a separate unbranded proportional planet',()=>{
 const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
 for(const file of ['nebula.png','surface-nebula.png','planet-cutout.png']){
  const asset=fs.readFileSync('public/assets/themes/cosmic/'+file),android=fs.readFileSync('../mobile_flutter/assets/themes/cosmic/'+file);
  assert.equal(sha(asset),sha(android));
  if(file==='planet-cutout.png'){assert.equal(asset.readUInt32BE(16),asset.readUInt32BE(20));assert.equal(asset[25],6);}
 }
 const css=fs.readFileSync('src/themes/cosmic.css','utf8');assert.match(css,/aspect-ratio:1/);assert.match(css,/object-fit:contain/);assert(!css.includes('balance-space.png'));assert(!css.includes('kaspire_app_icon'));
 const main=fs.readFileSync('src/wallet-entry.tsx','utf8');assert(main.indexOf('./themes/cosmic.css')<main.indexOf('./themes/lock-screen.css'),'Lock screen retains final priority');
});
