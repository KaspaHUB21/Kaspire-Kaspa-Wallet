import fs from 'node:fs';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';
execFileSync(process.execPath,['scripts/verify.mjs','dist'],{stdio:'inherit'});
fs.mkdirSync('artifacts',{recursive:true});
const {version}=JSON.parse(fs.readFileSync('package.json','utf8'));
const name=`Kaspire-React-PWA-${version}.tar.gz`;
execFileSync('tar',['--sort=name','--owner=0','--group=0','--numeric-owner','-czf','artifacts/'+name,'-C','dist','.'],{stdio:'inherit'});
fs.writeFileSync('artifacts/'+name+'.sha256',createHash('sha256').update(fs.readFileSync('artifacts/'+name)).digest('hex')+'  '+name+'\n');
