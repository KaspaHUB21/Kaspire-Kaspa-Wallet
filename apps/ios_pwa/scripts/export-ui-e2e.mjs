import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
export async function checkExportUI({browser,origin,root,password}){
 const meta=JSON.parse(fs.readFileSync(path.join(root,'build.json'))),workerFile=Object.keys(meta.assets).find(p=>/wallet\.worker-.*\.js$/.test(p));
 const context=await browser.newContext({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',viewport:{width:390,height:844},serviceWorkers:'block'}),page=await context.newPage();page.setDefaultTimeout(20000);
 let posts=0;
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());if(url.origin===origin){if(url.pathname==='/export-fixture')return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><title>Local export fixture</title>'});return route.continue();}
  if(req.method()==='POST'&&['rpc.igralabs.com','evmrpc.kasplex.org'].includes(url.hostname)){
   const q=req.postDataJSON();if(q.method==='eth_sendRawTransaction'){posts++;throw Error('Export test cannot broadcast');}
   const values={eth_chainId:url.hostname==='evmrpc.kasplex.org'?'0x3173b':'0x97b1',eth_getBalance:'0x0'};assert(q.method in values,q.method);
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:q.id,result:values[q.method]})});
  }return route.fulfill({status:503,body:'Offline export fixture'});
 });
 try{
  await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
  await page.goto(origin+'/export-fixture');
  const phrase=Array(11).fill('abandon').concat('about').join(' '),passphrase='  Keep exact Spaces  ';
  const expected=await page.evaluate(async({workerFile,password,phrase,passphrase})=>{
   const w=new Worker(workerFile,{type:'module'}),tasks=new Map();let id=0;
   const rpc=(method,args={})=>new Promise((resolve,reject)=>{const n=++id,t=setTimeout(()=>reject(Error('Export fixture timed out')),30000);tasks.set(n,{resolve,reject,t});w.postMessage({version:1,id:n,method,args});});
   w.onmessage=({data})=>{if(data.event)return;const p=tasks.get(data.id);if(!p)return;tasks.delete(data.id);clearTimeout(p.t);data.error?p.reject(Error(data.error)):p.resolve(data.result);};
   await rpc('initialize');await rpc('wallet.unlock',{password,create:true});await rpc('wallet.importWallet',{phrase,passphrase});const c=await rpc('context');
   const token=await rpc('wallet.authorizeOperation',{operation:'exportPrivateKeys',binding:c.address,password});
   const keys=await rpc('wallet.exportPrivateKeys',{address:c.address,authorizationToken:token});w.terminate();return keys;
  },{workerFile,password,phrase,passphrase});
  await page.clock.install();
  await page.goto(origin+'/#/settings');await page.getByLabel('Enter wallet password',{exact:true}).fill(password);await page.getByRole('button',{name:'Unlock',exact:true}).click();
  await page.getByText('Backups',{exact:true}).click();
  const show=async(kind,passwordValue=password)=>{await page.getByRole('button',{name:kind==='seed'?'Export Recovery Phrase':'Export Private Key',exact:true}).click();await page.getByLabel('Wallet password',{exact:true}).fill(passwordValue);await page.getByRole('button',{name:kind==='seed'?'Show recovery phrase':'Show private keys',exact:true}).click();};
  await show('seed','wrong fixture');assert.equal(await page.locator('.export-secret-content').textContent(),'');await page.getByText('Incorrect password or damaged encrypted wallet.',{exact:true}).waitFor();
  await page.getByLabel('Wallet password',{exact:true}).fill(password);await page.getByRole('button',{name:'Show recovery phrase',exact:true}).click();
  await page.locator('.export-passphrase').waitFor();assert.equal(await page.locator('.export-passphrase').textContent(),passphrase);assert.equal((await page.locator('.export-word-value').allTextContents()).join(' '),phrase);assert.match(await page.getByRole('dialog').innerText(),/Both the recovery words and this exact passphrase/);
  assert.equal(await page.evaluate(()=>!document.dispatchEvent(new Event('copy',{bubbles:true,cancelable:true}))),true);
  await page.clock.fastForward(61000);assert.equal(await page.locator('.export-secret-content').textContent(),'');await page.getByRole('button',{name:'Show recovery phrase',exact:true}).waitFor();await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).click();await page.getByLabel('Network',{exact:true}).selectOption('igra');await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).click();await page.getByText('Backups',{exact:true}).click();
  await show('key');await page.locator('[data-key-kind="evm"]').waitFor();
  assert.equal(await page.locator('[data-key-kind="kaspa"] .export-private-key').textContent(),expected.privateKey);assert.equal(await page.locator('[data-key-kind="evm"] .export-private-key').textContent(),expected.evmPrivateKey);assert((await page.getByRole('dialog').innerText()).includes(expected.evmAddress));
  for(const [kind,label]of [['kaspa','Kaspa'],['evm','EVM']]){const section=page.locator('[data-key-kind="'+kind+'"]');assert.equal(await section.getByRole('button',{name:'Copy '+label+' private key',exact:true}).count(),1);assert.equal(await section.locator('.export-private-key + .export-key-copy').count(),1);}
  for(const width of [320,390,768]){await page.setViewportSize({width,height:844});assert(await page.getByRole('dialog').evaluate(n=>n.scrollWidth<=n.clientWidth));}
  await page.evaluate(()=>{Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async value=>{window.exportClipboard=value;}});});
  await page.getByRole('button',{name:'Copy EVM private key',exact:true}).click();assert.equal(await page.evaluate(()=>window.exportClipboard),expected.evmPrivateKey);await page.getByRole('button',{name:'Clear clipboard',exact:true}).click();assert.equal(await page.evaluate(()=>window.exportClipboard),'');
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));});assert.equal(await page.locator('.export-secret-content').textContent(),'');
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});await page.getByRole('button',{name:'Show private keys',exact:true}).waitFor();
  assert.equal(posts,0);console.log('EXPORT actual UI: exact spaced passphrase + warning, fresh/wrong auth, 60s DOM timeout, two labelled address-bound keys on Igra, 320–768px layout, EVM copy/clear and background wipe passed. No payment.');
 }finally{await context.close();}
}
