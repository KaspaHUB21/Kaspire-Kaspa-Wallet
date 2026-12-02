import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function signingSources(repo){
 const paths=['Cargo.toml','Cargo.lock','.cargo/config.toml'],trees=['crates','packages/trestly-kaspa'];
 const walk=relative=>{for(const e of fs.readdirSync(path.join(repo,relative),{withFileTypes:true})){if(e.name==='target')continue;const name=relative+'/'+e.name;if(e.isSymbolicLink())throw Error('Symlink in signing source');if(e.isDirectory())walk(name);else paths.push(name);}};
 for(const tree of trees)walk(tree);
 const files=Object.fromEntries(paths.sort().map(name=>[name,sha(fs.readFileSync(path.join(repo,name)))]));
 return {sha256:sha(JSON.stringify(files)),files};
}
export function frontendSources(app){
 const files={};function walk(relative){for(const e of fs.readdirSync(path.join(app,relative),{withFileTypes:true})){const name=relative+'/'+e.name;if(e.isSymbolicLink())throw Error('Symlink in frontend source');if(e.isDirectory())walk(name);else files[name]=sha(fs.readFileSync(path.join(app,name)));}}
 for(const tree of ['src','vendor','scripts'])walk(tree);
 for(const name of ['package.json','package-lock.json','vite.config.ts','tsconfig.json','index.html','public/compat.js','public/compat.css'])files[name]=sha(fs.readFileSync(path.join(app,name)));
 const vendor=JSON.parse(fs.readFileSync(path.join(app,'generated/source-provenance.json')));return {sha256:sha(JSON.stringify({files,vendor})),files,vendor};
}
