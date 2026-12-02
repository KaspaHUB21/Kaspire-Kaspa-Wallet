// Build/verify/package only. Live installation is an explicit operations step
// after both browser engines pass, never a side effect of a dependency script.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
function run(args,env={}){execFileSync(process.execPath,args,{stdio:'inherit',timeout:1800000,env:{...process.env,...env}});}
if(!process.env.PWA_WEBKIT||!process.env.KASPIRE_LEGACY_DIST)throw Error('The release gate requires WebKit and the last released package for the same-vault upgrade check.');
run(['scripts/build.mjs','all']);
run(['scripts/verify.mjs','source']);
run(['--import','tsx','--test','--test-concurrency=1',...fs.readdirSync('tests').filter(f=>f.endsWith('.test.ts')).sort().map(f=>'tests/'+f)]);
run(['scripts/verify.mjs','dist']);
for(const engine of ['chromium','webkit']){
 run(['scripts/e2e.mjs'],{PWA_TEST_ENGINE:engine});
 run(['scripts/worker-e2e.mjs'],{PWA_TEST_ENGINE:engine});
}
run(['scripts/package.mjs']);
