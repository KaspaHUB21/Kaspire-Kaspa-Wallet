import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {frontendSources,signingSources} from './source-manifest.mjs';
const root=path.resolve('dist');
const source={frontend:frontendSources(process.cwd()),signing:signingSources(path.resolve('../..')),node:process.versions.node};
fs.writeFileSync(path.join(root,'source-manifest.json'),JSON.stringify(source,null,2)+'\n');
const lock=JSON.parse(fs.readFileSync('package-lock.json'));
fs.writeFileSync(path.join(root,'sbom.json'),JSON.stringify({format:'kaspire-dependency-inventory-v1',packages:Object.entries(lock.packages).map(([name,p])=>({path:name,version:p.version,integrity:p.integrity,license:p.license,dev:p.dev===true}))},null,2)+'\n');
const {version}=JSON.parse(fs.readFileSync('package.json','utf8'));
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
// The app behind the installation gate is lazy-loaded. Cache its complete
// startup JS/CSS graph so existing Home Screen installs can still start offline.
const graphPath=path.join(root,'.vite/manifest.json'),graph=JSON.parse(fs.readFileSync(graphPath,'utf8'));
const walletBoot=new Set(),visited=new Set();
function precacheEntry(name){
 if(visited.has(name))return;
 visited.add(name);
 const chunk=graph[name];if(!chunk?.file)throw Error('Missing wallet startup bundle: '+name);
 for(const file of [chunk.file,...(chunk.css??[])])walletBoot.add('/'+file);
 for(const dependency of chunk.imports??[])precacheEntry(dependency);
}
precacheEntry('index.html');precacheEntry('src/wallet-entry.tsx');
fs.unlinkSync(graphPath);
// Older installed workers cache fixed public URLs. Fresh HTML must request a
// new immutable gate URL so a previous desktop/iOS-17 visit cannot reuse the
// old permissive compatibility script. The new worker also precaches these
// exact files for offline startup; no cache or wallet data is reset here.
const gateFiles=['compat.js','compat.css'].map(name=>{const bytes=fs.readFileSync(path.join(root,name)),extension=path.extname(name),url='/compat-'+sha(bytes).slice(0,16)+extension;fs.writeFileSync(path.join(root,url.slice(1)),bytes);return {name,url};});
let index=fs.readFileSync(path.join(root,'index.html'),'utf8');for(const {name,url}of gateFiles){const from='"/'+name+'"';assertGateReference(index,from);index=index.replace(from,'"'+url+'"');}fs.writeFileSync(path.join(root,'index.html'),index);
function assertGateReference(text,reference){if(text.split(reference).length!==2)throw Error('Expected exactly one compatibility bootstrap reference: '+reference);}
const transport=await build({entryPoints:['src/network/node-transport.ts'],bundle:true,write:false,format:'iife',platform:'browser',target:'safari16',minify:true});
const transportBytes=transport.outputFiles[0].contents,transportPath='/assets/node-transport-'+sha(transportBytes).slice(0,16)+'.js';
fs.writeFileSync(path.join(root,transportPath.slice('/'.length)),transportBytes);
const assets=Object.fromEntries(walk(root).filter(f=>!f.endsWith('.map')).sort().map(file=>['/'+path.relative(root,file),{sha256:sha(fs.readFileSync(file)),bytes:fs.statSync(file).size}]));
const buildId=sha(JSON.stringify(assets));
const core=JSON.parse(fs.readFileSync('generated/core/identity.json','utf8'));
core.sourceTreeSha256=source.signing.sha256;
core.sourceCommitIsComplete=false; // Hash ledger identifies this dirty source snapshot.
core.trestly=JSON.parse(fs.readFileSync('generated/trestly/identity.json','utf8'));
const bootstrap=['/','/index.html',...gateFiles.map(file=>file.url),'/assets/branding/kaspire_app_icon_v4.png','/assets/branding/kaspire_wordmark.png','/manifest.webmanifest',...walletBoot,...Object.keys(assets).filter(p=>/\/wallet\.worker-[^/]+\.js$/.test(p))];
fs.writeFileSync(path.join(root,'build.json'),JSON.stringify({version,buildId,base:'/',core,assets},null,2)+'\n');
fs.writeFileSync(path.join(root,'sw.js'),`// Separate React scope/cache only. No API or wallet data caching.\nimportScripts(${JSON.stringify(transportPath)});\nconst CACHE='kaspire-react-${buildId}',ASSETS=new Set(${JSON.stringify(Object.keys(assets))}),BOOT=${JSON.stringify(bootstrap)};
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(BOOT))));
self.addEventListener('message',event=>{if(event.data?.type==='ACTIVATE_SAFE'&&event.source?.url?.startsWith(self.location.origin+'/'))self.skipWaiting();});
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('kaspire-react-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{const url=new URL(event.request.url);if(event.request.method!=='GET'||url.origin!==self.location.origin||url.search||!url.pathname.startsWith('/'))return;const file=url.pathname==='/'?'/index.html':url.pathname;if(!ASSETS.has(file))return;event.respondWith((async()=>{const cache=await caches.open(CACHE);if(file==='/index.html'){try{return await fetch(event.request,{cache:'no-store'});}catch{return await cache.match('/index.html');}}const hit=await cache.match(file);if(hit)return hit;const response=await fetch(event.request);if(response.ok&&response.type==='basic')await cache.put(file,response.clone());return response;})());});
`);
console.log('Finalized React PWA '+buildId+' ('+Object.keys(assets).length+' static files).');
