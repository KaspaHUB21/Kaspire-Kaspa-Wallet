import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {build as bundle} from 'esbuild';
import {adaptRuntime} from './adapt-runtime.mjs';
import {syncExplorerAssets} from './explorer-assets.mjs';
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),repo=path.resolve(app,'../..');
const {version}=JSON.parse(fs.readFileSync(path.join(app,'package.json'),'utf8'));
const hash=b=>createHash('sha256').update(b).digest('hex');
function sourceCommit(){const pinned=process.env.KASPIRE_SOURCE_COMMIT;if(pinned){if(!/^[a-f0-9]{40}$/.test(pinned))throw Error('Invalid source commit identity.');return pinned;}return execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim();}
const runtimeRoot=path.join(app,'vendor');
const run=(cmd,args,cwd=app,extra={})=>execFileSync(cmd,args,{cwd,stdio:'inherit',env:{...process.env,...extra}});
function tool(name,variable){
 const value=process.env[variable]??execFileSync('sh',['-c','command -v "$1"','sh',name],{encoding:'utf8'}).trim();
 if(!value)throw Error('Missing '+name+'; configure '+variable);return value;
}
function write(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);}
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):[path.join(dir,e.name)]);}
function doctor(){
 if(process.versions.node!=='22.23.1')throw Error('Use pinned Node 22.23.1.');
 for(const name of ['Cargo.lock','AGENTS.md','apps/mobile_flutter/lib/src/theme.dart'])if(!fs.existsSync(path.join(repo,name)))throw Error('Missing source '+name);
 for(const name of ['runtime.ts','kaspacomListing.ts','hiddenJournal.ts','biometric.ts'])if(!fs.existsSync(path.join(runtimeRoot,'apps/pwa_runtime/src',name)))throw Error('Missing reviewed PWA runtime source snapshot.');
 for(const [name,env]of [['cargo','CARGO'],['wasm-bindgen','WASM_BINDGEN'],['dart','KASPIRE_DART']])console.log(name+': '+tool(name,env));
 console.log('Source commit: '+sourceCommit());
}
function assets(){
 syncExplorerAssets(app);
 const source=path.join(repo,'apps/mobile_flutter/assets'),dest=path.join(app,'public/assets');
 for(const name of ['branding','browser','themes','vaults','trestly'])fs.cpSync(path.join(source,name),path.join(dest,name),{recursive:true});
 for(const name of ['LICENSE','NOTICE'])fs.copyFileSync(path.join(repo,name),path.join(app,'public',name));
 fs.mkdirSync(path.join(dest,'fonts'),{recursive:true});
 fs.copyFileSync(path.join(app,'src/assets/fonts/Roboto_LICENSE.txt'),path.join(dest,'fonts/Roboto_LICENSE.txt'));
 fs.mkdirSync(path.join(app,'public/runtime'),{recursive:true});
 fs.copyFileSync(path.join(app,'node_modules/@kronsdk/kron-sdk/vendor/kaspa/kaspa_bg.wasm'),path.join(app,'public/runtime/kron_kaspa_bg.wasm'));
 console.log('Official branding, dApp and theme assets copied.');
}
function inventory(){
 const areas=['screens','services','widgets'],entries=[];
 for(const area of areas)for(const file of files(path.join(repo,'apps/mobile_flutter/lib/src',area)).filter(f=>f.endsWith('.dart'))){
  const name=path.basename(file,'.dart'),source=path.relative(repo,file);
  entries.push({id:area+':'+name,description:name.replaceAll('_',' '),androidSources:[source],sourceSha256:hash(fs.readFileSync(file)),networks:[],prerequisites:[],pwaRoute:null,pwaService:null,securityProfile:null,tests:[],implemented:false,automatedVerified:false,deviceVerified:false,platformDifference:null});
 }
 const dir=path.join(repo,'docs/ios-pwa');
 write(path.join(dir,'feature-parity.json'),JSON.stringify({sourceCommit:sourceCommit(),entries},null,2)+'\n');
 write(path.join(dir,'feature-parity.md'),'# React PWA parity inventory\n\nGenerated from current Android source, not from the guide. Statuses stay separate; no physical-device claim.\n\n| ID | Android source | Implemented | Automated | Device |\n|---|---|---|---|---|\n'+entries.map(e=>`| ${e.id} | ${e.androidSources[0]} | no | no | no |`).join('\n')+'\n');
}
async function core(){
 const cargo=tool('cargo','CARGO'),bindgen=tool('wasm-bindgen','WASM_BINDGEN');
 const expected=fs.readFileSync(path.join(repo,'Cargo.lock'),'utf8').match(/name = "wasm-bindgen"\nversion = "([^"]+)"/)?.[1];
 if(!execFileSync(bindgen,['--version'],{encoding:'utf8'}).trim().endsWith(expected))throw Error('wasm-bindgen CLI must match Cargo.lock '+expected);
 const target=path.resolve(process.env.CARGO_TARGET_DIR??path.join(app,'generated/rust-target'));
 run(cargo,['build','--locked','--offline','--release','--lib','-p','kaspa_secure_core','--target','wasm32-unknown-unknown'],repo,{CARGO_TARGET_DIR:target});
 const output=path.join(app,'generated/core');fs.mkdirSync(output,{recursive:true});
 run(bindgen,[path.join(target,'wasm32-unknown-unknown/release/kaspa_secure_core.wasm'),'--target','web','--out-dir',output],repo);
 const wasm=fs.readFileSync(path.join(output,'kaspa_secure_core_bg.wasm'));
 write(path.join(output,'identity.json'),JSON.stringify({wasmSha256:hash(wasm),boundary:1,sourceCommit:sourceCommit()},null,2)+'\n');
}
async function trestlyCore(){
 const cargo=tool('cargo','CARGO'),bindgen=tool('wasm-bindgen','WASM_BINDGEN');
 const expected=fs.readFileSync(path.join(repo,'Cargo.lock'),'utf8').match(/name = "wasm-bindgen"\nversion = "([^"]+)"/)?.[1];
 if(!execFileSync(bindgen,['--version'],{encoding:'utf8'}).trim().endsWith(expected))throw Error('wasm-bindgen CLI must match Cargo.lock '+expected);
 const target=path.resolve(process.env.CARGO_TARGET_DIR??path.join(app,'generated/rust-target'));
 run(cargo,['build','--locked','--offline','--release','--lib','-p','trestly_web_core','--target','wasm32-unknown-unknown'],repo,{CARGO_TARGET_DIR:target});
 const output=path.join(app,'generated/trestly');fs.mkdirSync(output,{recursive:true});
 run(bindgen,[path.join(target,'wasm32-unknown-unknown/release/trestly_web_core.wasm'),'--target','web','--out-dir',output],repo);
 write(path.join(output,'identity.json'),JSON.stringify({wasmSha256:hash(fs.readFileSync(path.join(output,'trestly_web_core_bg.wasm'))),boundary:1,sourceCommit:sourceCommit(),profile:'trestly-mainnet-v2'},null,2)+'\n');
}
function vendor(){
 const root=path.join(app,'generated/vendor');const provenance={};
 for(const name of ['kcc20_standard_template.json','kcc20_reference_10_template.json']){
  const source=path.join(repo,'crates/kaspa_secure_core/src',name);write(path.join(root,'crates/kaspa_secure_core/src',name),fs.readFileSync(source));
 }
 const groups=[['apps/browser_extension/src/background',repo],['apps/browser_extension/src/shared',repo],['apps/pwa_runtime/src',runtimeRoot]];
 for(const [relative,origin]of groups)for(const file of files(path.join(origin,relative)).filter(f=>f.endsWith('.ts'))){
  const name=path.relative(origin,file);let text=fs.readFileSync(file,'utf8');provenance[name]=hash(text);
  // Real storage adapter: journal data is routed to the unlocked encrypted
  // vault, session caches stay in worker memory; no Extension API shim exists.
  if(/\bchrome\./.test(text)&&!name.endsWith('/index.ts')&&!name.endsWith('/core.ts')){
   let relativeAdapter=path.relative(path.dirname(path.join(root,name)),path.join(app,'src/storage/platform')).replaceAll(path.sep,'/');
   if(!relativeAdapter.startsWith('.'))relativeAdapter='./'+relativeAdapter;
   text=`import {platform} from '${relativeAdapter}';\n`+text.replaceAll('chrome.','platform.').replaceAll("typeof chrome",'typeof platform');
  }
  write(path.join(root,name),text);
 }
 write(path.join(root,'apps/browser_extension/src/background/core.ts'),"export {core} from '../../../pwa_runtime/src/core';\n");
 const extensionEntry=fs.readFileSync(path.join(repo,'apps/browser_extension/src/background/index.ts'),'utf8');
 const kronStart=extensionEntry.indexOf('function hexBytes(value: string)'),kronEnd=extensionEntry.indexOf('\nasync function broadcastKron(',kronStart);
 if(kronStart<0||kronEnd<kronStart)throw Error('Review changed native KRON transfer adapter.');
 const kronSource=extensionEntry.slice(kronStart,kronEnd);provenance['native-kron-transfer-builder']=hash(kronSource);
 write(path.join(root,'apps/browser_extension/src/background/reactKronTransfer.ts'),`import {kcc20 as kronKcc20,spend as kronSpend} from '@kronsdk/kron-sdk';
import {loadKaspa as loadKronKaspa} from '@kronsdk/kron-sdk/wasm';
import {core} from './core';import {kronTransferData,spendingData} from './api';
import {platform} from '../../../../../../src/storage/platform';
type PreparedAssetTransfer=Record<string,any>;const extensionVersion='iOS ${version}';\n`+kronSource.replace('async function prepareKronTransfer(','export async function prepareKronTransfer(').replaceAll('chrome.runtime.getURL','platform.runtime.getURL').replaceAll('Kaspire Extension','Kaspire'));
 const apiFile=path.join(root,'apps/browser_extension/src/background/api.ts');
 let apiText=fs.readFileSync(apiFile,'utf8');
 apiText=apiText.replace('Number(balance?.balance ?? 0)','Number(balance?.balance ?? NaN)').replace('Number(value?.balance ?? 0)','Number(value?.balance ?? NaN)');
 const nodeClient=path.relative(path.dirname(apiFile),path.join(app,'src/network/node-client')).replaceAll(path.sep,'/');
 apiText=`import {nodeBase,nodeRequest} from '${nodeClient}';\n`+apiText;
 if(apiText.split('return network === "mainnet" ? MAINNET : TN10;').length!==2)throw Error('Review changed primary REST endpoint adapter.');
 apiText=apiText.replace('return network === "mainnet" ? MAINNET : TN10;','return nodeBase(network,network === "mainnet" ? MAINNET : TN10);');
 apiText=apiText.replaceAll('const endpoint = network === "mainnet" ? MAINNET : TN10;','const endpoint = base(network);').replaceAll('${network === "mainnet" ? MAINNET : TN10}/addresses/','${base(network)}/addresses/');
 if(apiText.split("await fetch(url, { ...init, cache: 'no-store', signal: controller.signal })").length!==2||apiText.split('await fetch(`${base(network)}/transactions`, {').length!==2)throw Error('Review changed REST request/broadcast boundary.');
 apiText=apiText.replace("await fetch(url, { ...init, cache: 'no-store', signal: controller.signal })","await nodeRequest(url, { ...init, cache: 'no-store', signal: controller.signal })").replace('await fetch(`${base(network)}/transactions`, {','await nodeRequest(`${base(network)}/transactions`, {');
 const historyFallback="network==='mainnet'?load('https://api.kaspa.org'):Promise.reject(error)";
 if(apiText.split(historyFallback).length!==2)throw Error('Review changed KAS history fallback policy.');
 apiText=apiText.replace(historyFallback,"network==='mainnet'&&base(network)===MAINNET?load('https://api.kaspa.org'):Promise.reject(error)");
 write(apiFile,apiText);
 // Preserve the vendor's strict endpoint validation and parsing, adapting only
 // its exact fetch boundary to the existing fixed iOS browser transport.
 const sealFile=path.join(root,'apps/browser_extension/src/background/kasseal.ts');
 let seal=fs.readFileSync(sealFile,'utf8');
 if(seal.split('await fetch(url,').length!==2)throw Error('Review changed Kasseal browser transport boundary.');
 const sealTransport=path.relative(path.dirname(sealFile),path.join(app,'src/network/kasseal-browser')).replaceAll(path.sep,'/');
 seal=`import {kassealBrowserFetch} from '${sealTransport}';\n`+seal.replace('await fetch(url,','await kassealBrowserFetch(url,');
 write(sealFile,seal);
 // Agora's internal fee-name lookup must use the same direct KNS resolver as
 // recipient entry. The legacy wallet aggregator fallback can otherwise pass
 // "hub21.kas" to an NFT address reader when the explorer is unavailable.
 const nftFile=path.join(root,'apps/browser_extension/src/background/nftMarket.ts');
 let nft=fs.readFileSync(nftFile,'utf8');
 const nftFee='const feeAddress=await resolveWalletInput("hub21.kas","mainnet"),wasm=await core();';
 if(nft.split(nftFee).length!==2)throw Error('Review changed Agora fee-address resolution.');
 const recipient=path.relative(path.dirname(nftFile),path.join(app,'src/services/recipient')).replaceAll(path.sep,'/');
 nft=`import {resolveRecipient} from '${recipient}';\n`+nft.replace(nftFee,'const wasm=await core(),feeAddress=await resolveRecipient("hub21.kas","mainnet",{resolve:resolveWalletInput,validate:(address,testnet)=>wasm.addressWithPrefix(address,testnet)});');
 const nftPublished='if(record.stage==="complete" && !record.published) await nftPublish(record);';
 if(nft.split(nftPublished).length!==2)throw Error('Review changed Agora publication receipt.');
 nft=nft.replace(nftPublished,'if(record.stage==="complete" && !record.published) { await nftPublish(record); const latest=(await nftSaved(context.address)).find(row=>row.localId===record.localId); if(latest?.published===true && latest.status==="active" && latest.listingTransactionId===record.listingTransactionId)record.published=true; }');
 write(nftFile,nft);
 const dexFile=path.join(root,'apps/browser_extension/src/background/dexEngine.ts');
 let dex=fs.readFileSync(dexFile,'utf8');
 const begin=dex.indexOf('platform.runtime.onMessage.addListener('),end=dex.indexOf('export async function runDexEngine',begin);
 if(begin<0||end<0)throw Error('DEX host adapter source changed.');
 dex=dex.slice(0,begin)+dex.slice(end);
 const planner=path.relative(path.dirname(dexFile),path.join(app,'src/services/planner')).replaceAll(path.sep,'/');
 dex=`import {invokePlanner} from '${planner}';\n`+dex;
 const nativeResponse=path.relative(path.dirname(dexFile),path.join(app,'src/network/native-swap-response')).replaceAll(path.sep,'/');
 const nativeGuard="if(native&&response.ok)JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes),(_,value)=>{if(typeof value==='number'&&(!Number.isFinite(value)||Number.isInteger(value)&&!Number.isSafeInteger(value)))throw Error('Native swap data exceeds exact browser integer range. Nothing was signed.');return value;});";
 if(dex.split(nativeGuard).length!==2||dex.split('const bytes=new Uint8Array(await response.arrayBuffer());').length!==2)throw Error('Review changed native swap response boundary.');
 dex=`import {nativeSwapResponse} from '${nativeResponse}';\n`+dex.replace('const bytes=new Uint8Array(await response.arrayBuffer());','let bytes=new Uint8Array(await response.arrayBuffer());').replace(nativeGuard,'if(native&&response.ok)bytes=nativeSwapResponse(url,bytes);');
 const publishBoundary="  void platform.runtime.sendMessage({kind:'wallet-dex-assets-progress',address:c.address,network:c.network,venue,items}).catch(()=>{});";
 if(dex.split(publishBoundary).length!==2)throw Error('Review changed DEX asset progress adapter.');
 dex=dex.replace(publishBoundary,"  (c as DexContext & {onAssets?:(items:any[])=>void}).onAssets?.(items);\n"+publishBoundary);
 dex=dex.replace("platform.runtime.sendMessage({kind:'dex-engine-invoke',capability,payload:JSON.stringify({venue,action,args,address:context.address,network:context.network})})","invokePlanner(capability,JSON.stringify({venue,action,args,address:context.address,network:context.network}),request=>host(capability,JSON.parse(request)))");
 write(dexFile,dex);
 // Only the generated React-private COPY is adapted. The original Extension
 // source is read-only; its SHA-256 remains 07956b19...46a5521.
 const generatedP2shCopy=path.join(app,'generated/vendor/apps/browser_extension/src/background/p2sh.ts');
 let hidden=fs.readFileSync(generatedP2shCopy,'utf8');
 const retire='    await observe(context, [...request.signers, request.change]); // Durable retirement BEFORE signing.';
 if(!hidden.includes(retire))throw Error('Review changed P2SH retirement implementation.');
 hidden=hidden.replace(retire,'    // The React runtime atomically retires and journals these exact keys inside context.sign, before returning signed bytes.');
 const journal="    if (state.pending) throw Error('A saved payment already exists. No signed bytes may leave the background.');\n    state.pending = { ...signed, request }; await context.save(state); // Durable BEFORE any broadcast.";
 if(!hidden.includes(journal))throw Error('Review changed P2SH signature journal implementation.');
 hidden=hidden.replace(journal,"    if (!state.pending || state.pending.transactionId !== signed.transactionId) throw Error('The runtime did not durably retain this exact P2SH signature.');");
 const broadcastBoundary='  let response: Response | undefined, receipt: any, submissionIssue = \'\';';
 if(hidden.split(broadcastBoundary).length!==2)throw Error('Review changed P2SH broadcast boundary.');
 hidden=hidden.replace(broadcastBoundary,"  await (context as P2shContext & {beforeBroadcast?:(pending:Row)=>Promise<void>}).beforeBroadcast?.(pending);\n"+broadcastBoundary);
 write(generatedP2shCopy,hidden);
 const coreFile=path.join(root,'apps/pwa_runtime/src/core.ts');
 let text=fs.readFileSync(coreFile,'utf8').replace("import init, * as module from 'kaspire-wasm';","import init, * as module from 'kaspire-wasm';\nimport wasmUrl from 'kaspire-wasm-bytes';").replace("new URL('./kaspa_secure_core_bg.wasm',import.meta.url)",'wasmUrl');write(coreFile,text);
 write(path.join(app,'generated/source-provenance.json'),JSON.stringify(provenance,null,2)+'\n');
 adaptRuntime(root);
 const runtimeFile=path.join(root,'apps/pwa_runtime/src/runtime.ts'),runtimeClient=path.relative(path.dirname(runtimeFile),path.join(app,'src/network/node-client')).replaceAll(path.sep,'/');
 let runtime=fs.readFileSync(runtimeFile,'utf8');
 const submitRoot="const submitRoot=testnet?'https://api-tn10.kaspa.org':'https://kaspire.kaslab.space/api';",submitFetch='await fetch(`${submitRoot}/transactions`,{';
 if(runtime.split(submitRoot).length!==2||runtime.split(submitFetch).length!==2)throw Error('Review changed generic saved KAS replay transport.');
 runtime=`import {nodeBase,nodeRequest} from '${runtimeClient}';\n`+runtime.replace(submitRoot,"const submitRoot=nodeBase(testnet?'testnet-10':'mainnet',testnet?'https://api-tn10.kaspa.org':'https://kaspire.kaslab.space/api');").replace(submitFetch,'await nodeRequest(`${submitRoot}/transactions`,{');
 write(runtimeFile,runtime);
}
function planners(){
 const original=path.join(repo,'apps/browser_extension');const work=path.join(app,'generated/planners');
 fs.mkdirSync(work,{recursive:true});fs.cpSync(path.join(original,'dex_engine'),path.join(work,'dex_engine'),{recursive:true});
 const script=fs.readFileSync(path.join(original,'scripts/build-dex-engine.mjs'),'utf8').replace("resolve('../mobile_flutter/lib/src')",JSON.stringify(path.join(repo,'apps/mobile_flutter/lib/src'))).replace("process.env.KASPIRE_DART??'/srv/kaspire/toolchains/flutter/bin/cache/dart-sdk/bin/dart'","process.env.KASPIRE_DART");
 write(path.join(work,'build.mjs'),script);
 run(process.execPath,['build.mjs'],work,{KASPIRE_DART:tool('dart','KASPIRE_DART')});
 fs.mkdirSync(path.join(app,'public/runtime'),{recursive:true});
 fs.copyFileSync(path.join(work,'generated/dex/engine.js'),path.join(app,'public/runtime/dex-engine.js'));
 fs.copyFileSync(path.join(work,'generated/dex/provenance.json'),path.join(app,'public/runtime/dex-provenance.json'));
}
const command=process.argv[2];
if(command==='doctor')doctor();
else if(command==='assets')assets();
else if(command==='inventory')inventory();
else if(command==='core')await core();
else if(command==='trestly-core')await trestlyCore();
else if(command==='planners')planners();
else if(command==='vendor')vendor();
else if(command==='all'){
 doctor();assets();vendor();await core();await trestlyCore();planners();
 run(process.execPath,['scripts/check-core.mjs']);
 run(process.execPath,['node_modules/typescript/bin/tsc','--noEmit']);
 run(process.execPath,['node_modules/vite/bin/vite.js','build','--configLoader','runner']);
 run(process.execPath,['scripts/finalize.mjs']);
}else throw Error('Unknown build command');
