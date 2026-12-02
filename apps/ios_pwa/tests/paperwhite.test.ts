import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {themes} from '../src/themes/tokens';
test('Paperwhite palette is strictly achromatic and retains the eleven existing themes',()=>{
 assert.equal(Object.keys(themes).length,12);for(const c of themes.paperwhite){assert.match(c,/^#[0-9a-f]{6}$/i);assert.equal(c.slice(1,3),c.slice(3,5));assert.equal(c.slice(3,5),c.slice(5,7));}
 assert.equal(themes.neptune[0],'#7ef4e7');assert.equal(themes.cosmic[0],'#85e5ef');
});
test('Paperwhite contains separate decorative art and original brand masks, never raster UI',()=>{
 const art=fs.readFileSync('public/assets/themes/paperwhite/paper-art.png');assert.equal(art.readUInt32BE(16),998);assert.equal(art.readUInt32BE(20),1575);
 const css=fs.readFileSync('src/themes/paperwhite.css','utf8');assert(css.includes('grayscale(1)'));assert(css.includes('kaspire_app_icon_v4.png'));assert(css.includes('Georgia'));assert(css.includes('paper-grain.svg'));assert(!css.includes('drop-shadow'));
 const component=fs.readFileSync('src/components/paperwhite.tsx','utf8');assert(component.includes('aria-hidden="true"'));assert(!/<button|<input/i.test(component));
 const main=fs.readFileSync('src/wallet-entry.tsx','utf8');assert(main.indexOf('./themes/paperwhite.css')<main.indexOf('./themes/lock-screen.css'));
});
test('Paperwhite balance landscape includes the full peak and blends into paper without changing the other artwork windows',()=>{
 const source=fs.readFileSync('src/components/paperwhite.tsx','utf8'),css=fs.readFileSync('src/themes/paperwhite.css','utf8');
 assert(source.includes("'180 1135 818 310'"));assert(source.includes("position==='balance'?'xMaxYMax meet':'xMidYMid slice'"));assert(source.includes("'0 105 998 285'"));assert(source.includes("'0 1150 998 255'"));
 assert(css.includes('aspect-ratio:818/310'));assert(css.includes('mask-composite:intersect'));assert(css.includes('-webkit-mask-composite:source-in'));assert(!css.includes('height:35px;opacity:.85'));
});
