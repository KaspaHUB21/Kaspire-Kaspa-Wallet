import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
const mode=process.argv[2]??'dist',root=path.resolve(mode==='source'?'src':'dist');
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);
const files=walk(root);
if(mode==='source'){
 await import('./check-core.mjs');
 for(const file of files.filter(f=>/\.(ts|tsx)$/.test(f))){const text=fs.readFileSync(file,'utf8');assert(!/dangerouslySetInnerHTML|eval\s*\(|new Function\s*\(/.test(text),'Unsafe dynamic source '+file);}
}else{
 const meta=JSON.parse(fs.readFileSync('dist/build.json','utf8'));assert.equal(meta.base,'/');
 for(const [url,entry]of Object.entries(meta.assets)){const file=path.resolve('dist',url.slice('/'.length));assert(file.startsWith(root+'/'));const bytes=fs.readFileSync(file);assert.equal(bytes.length,entry.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sha256);}
 assert(files.some(f=>f.endsWith('.wasm')),'Signing WASM is missing');assert(files.some(f=>f.endsWith('dex-engine.js')),'Unsigned DEX engine is missing');
 for(const file of files){assert(!file.endsWith('.map'),'Public source map');if(file.endsWith('.js')){const text=fs.readFileSync(file,'utf8');assert(!/flutter_bootstrap|canvaskit\.wasm|\.\.\/\.\.\/private\//.test(text),'Unexpected private/Flutter dependency');}}
 const manifest=JSON.parse(fs.readFileSync('dist/manifest.webmanifest','utf8'));assert.equal(manifest.id,'/');assert.equal(manifest.scope,'/');assert.equal(manifest.start_url,'/');assert.equal(manifest.name,'Kaspire iOS');assert.equal(manifest.short_name,'Kaspire iOS');
 for(const file of files.filter(f=>/\.(html|css|js)$/.test(f))){const text=fs.readFileSync(file,'utf8');assert(!text.includes('/react/assets/')&&!text.includes('https://kaspire.me/react/'),'Old deployment URL in '+file);}
 console.log('Verified built React package '+meta.buildId+'; '+files.length+' files.');
}
