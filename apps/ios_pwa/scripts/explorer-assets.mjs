import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
// The iOS release gate compares these bytes against the signed Android APK.
export const androidExplorerFiles={
 'app.js':'b539b0edcb00deac027a81813cc62040b76d54e2b7d3b7892ec28ad2694bdc45',
 'app.css':'0c1a491ca72213a7d1bb6fdb466226d31fd1bb116e5a0a8c575b992f91e0d8eb',
 'bridge.js':'6ae8245fed03825bc5a53d24b6acb9c546c17df6d78401be46e11577e04509e0',
 'index.html':'7970aa15465bc91527e054cf16ca91e6158ff7d1d8886b8715989137cb5e3a45',
 'bricolage-grotesque-latin.woff2':'a79fdb52d4a5c76552452f69202add96e287401fff03d3e8c0e38b4dcb5a99cd',
 'OFL-Bricolage-Grotesque.txt':'4b5a7d8f37f5602621c8a8d7358a6a2e71317e6c231c661e15aef0275d3e07ba',
 'provenance.json':'f1059bfa91800eed39d0ba42770f9d66c30068334a78da5685a818477b95c98c'
};
export function syncExplorerAssets(app){
 const source=path.join(app,'vendor/explorer-android'),dest=path.join(app,'public/assets/explorer');fs.mkdirSync(dest,{recursive:true});
 for(const [name,expected]of Object.entries(androidExplorerFiles)){
  const bytes=fs.readFileSync(path.join(source,name));if(createHash('sha256').update(bytes).digest('hex')!==expected)throw Error('Android Explorer identity changed: '+name);
  fs.writeFileSync(path.join(dest,name),bytes);
 }
 fs.writeFileSync(path.join(dest,'android-identity.json'),JSON.stringify({platform:'Android',version:'0.11.140',explorerSourceHash:androidExplorerFiles['provenance.json'],files:androidExplorerFiles},null,2)+'\n');
}
