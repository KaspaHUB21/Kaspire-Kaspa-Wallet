import { createInterface } from 'node:readline';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir=resolve(process.argv[2]);
globalThis.window=globalThis;
const {bindOpenCollection,installBundledCompiler,verifyRevealBodies}=await import(pathToFileURL(dir+'/programs.mjs'));
const {lanesItems,perMintItems}=await import(pathToFileURL(dir+'/reference.mjs'));
await installBundledCompiler(new Uint8Array(await readFile(dir+'/kaspa_bg.wasm')));
for await (const line of createInterface({input:process.stdin})) {
  try {
    const r=JSON.parse(line);
    let result;
    if(r.operation==='launch'){
      const x=bindOpenCollection(r.launch);
      result={version:x.revealVersion,template:x.templateHash,width:x.width,
        capacity:x.capacity,lanes:x.mintLanes};
    }else if(r.operation==='verify'){
      result=verifyRevealBodies(r.rows);
    }else if(r.operation==='draw'){
      result=lanesItems(r.collection,r.capacity,r.rows);
    }else if(r.operation==='single-draw'){
      result=perMintItems(r.collection,r.capacity,r.hashes);
    }else throw Error('Unsupported test operation');
    console.log(JSON.stringify({ok:true,result}));
  } catch(e) {console.log(JSON.stringify({ok:false,error:String(e.message)}));}
}
