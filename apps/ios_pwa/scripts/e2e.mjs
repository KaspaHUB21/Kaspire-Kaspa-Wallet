import {checkHub21} from './hub21-e2e.mjs';
import {checkNeptune} from './neptune-e2e.mjs';
import {checkCosmic} from './cosmic-e2e.mjs';
import {checkPaperwhite} from './paperwhite-e2e.mjs';
import {checkPaperwhiteNftColors} from './paperwhite-nft-e2e.mjs';
import {checkNftSend} from './nft-send-e2e.mjs';
import {checkSavedDexFixesUI} from './dex-saved-fixes-ui-e2e.mjs';
import {checkLockScreen} from './lock-screen-e2e.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {chromium,webkit} from 'playwright';
import jsQR from 'jsqr';
import {checkMarket} from './market-e2e.mjs';
import {checkSettings} from './settings-e2e.mjs';
import {checkExportUI} from './export-ui-e2e.mjs';
import {checkHdWallets} from './hd-e2e.mjs';
import {pullToRefresh} from './pull-e2e.mjs';
import {checkPaymentUI} from './payment-ui-e2e.mjs';
import {checkHoldingLayout} from './asset-layout-e2e.mjs';
import {checkMarketPurchaseUI} from './market-purchase-ui-e2e.mjs';
import {checkExplorer} from './explorer-e2e.mjs';
import {checkDotkOrdersUI} from './dotk-orders-e2e.mjs';
import {checkNexus} from './nexus-e2e.mjs';
import {checkDex} from './dex-ui-e2e.mjs';
import {checkDexQuotes} from './dex-quote-e2e.mjs';
import {checkDexActivity} from './dex-activity-e2e.mjs';
import {checkTrestlyUI} from './trestly-ui-e2e.mjs';
import {p2shCoin} from './p2sh-core-vectors.mjs';
const root=path.resolve(process.env.KASPIRE_TEST_DIST??'dist');
const csp=process.env.KASPIRE_CSP_FILE?fs.readFileSync(process.env.KASPIRE_CSP_FILE,'utf8').match(/add_header Content-Security-Policy "([^"]+)" always;/)?.[1]:undefined;
const explorerCsp=process.env.KASPIRE_EXPLORER_CSP_FILE?fs.readFileSync(process.env.KASPIRE_EXPLORER_CSP_FILE,'utf8').match(/add_header Content-Security-Policy "([^"]+)" always;/)?.[1]:undefined;
if(process.env.KASPIRE_CSP_FILE&&!csp)throw Error('The deployment CSP fixture is missing.');
const types={'.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ttf':'font/ttf','.woff2':'font/woff2','.html':'text/html'};
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost'),relative=url.pathname==='/'?'index.html':url.pathname.slice('/'.length),file=path.resolve(root,relative);
 if(req.method!=='GET'||!url.pathname.startsWith('/')||!file.startsWith(root+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
 const isExplorer=url.pathname.startsWith('/assets/explorer/'),policy=isExplorer?explorerCsp?.replaceAll('https://ios.kaspire.me','http://'+req.headers.host):csp;
 res.writeHead(200,{'Content-Type':types[path.extname(file)]??'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...(isExplorer?{'Access-Control-Allow-Origin':'*'}:{}),...(policy?{'Content-Security-Policy':policy}:{})});res.end(fs.readFileSync(file));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://localhost:'+server.address().port,password='Disposable local test password 2026!';
const engine=process.env.PWA_TEST_ENGINE==='webkit'?webkit:chromium;
async function screenshot(page,name){const dir=process.env.KASPIRE_SCREENSHOT_DIR;if(!dir)return;fs.mkdirSync(dir,{recursive:true});await page.screenshot({path:path.join(dir,(engine===webkit?'webkit':'chromium')+'-'+name+'.png'),fullPage:true});}
async function homeLayout(page){for(const width of [320,390,768]){await page.setViewportSize({width,height:844});const layout=await page.evaluate(()=>{const main=document.querySelector('.app-content'),header=document.querySelector('.app-header'),nav=document.querySelector('.bottom-nav');main.scrollTop=0;const before=header.getBoundingClientRect().top,navBefore=nav.getBoundingClientRect().top;main.scrollTop=80;const result={scrolled:main.scrollTop,delta:before-header.getBoundingClientRect().top,navDelta:navBefore-nav.getBoundingClientRect().top,padding:getComputedStyle(main).paddingTop,innerPadding:getComputedStyle(document.querySelector('.screen-content')).paddingTop,overflow:document.documentElement.scrollWidth>innerWidth};main.scrollTop=0;return result;});assert(layout.scrolled>0);assert.equal(layout.delta,layout.scrolled,'Header must share Home scrolling');assert.equal(layout.navDelta,0);assert.equal(layout.padding,'0px');assert.equal(layout.innerPadding,width>=700?'24px':'20px');assert(!layout.overflow);}await page.setViewportSize({width:390,height:844});}
async function qrText(page){const pixels=await page.locator('.qr').first().evaluate(async image=>{await image.decode();const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);return {data:Array.from(ctx.getImageData(0,0,canvas.width,canvas.height).data),width:canvas.width,height:canvas.height};});const value=jsQR(new Uint8ClampedArray(pixels.data),pixels.width,pixels.height);assert(value,'Actual rendered QR must decode.');return value.data;}
let browser,page;
try{
 browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM??'/usr/lib/chromium/chromium',args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
 const context=await browser.newContext({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
 await checkExportUI({browser,origin,root,password});
 const failures=[];let externalWrites=0,blockedPayments=0,fundingAddress='',p2shReadFixture=false,p2shFunding=[];
 function owner(address){const alphabet='qpzry9x8gf2tvdw0s3jn54khce6mua7l',values=[...address.split(':')[1]].slice(0,-8).map(c=>alphabet.indexOf(c));let bits=0,value=0;const bytes=[];for(const n of values){value=(value<<5)|n;bits+=5;while(bits>=8){bits-=8;bytes.push((value>>bits)&255);value&=(1<<bits)-1;}}assert.equal(bytes[0],0);assert.equal(bytes.length,33);return Buffer.from(bytes.slice(1)).toString('hex');}
 await context.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());if(url.origin===origin)return route.continue();
  if(req.method()!=='GET'&&req.method()!=='HEAD'){if(req.method()==='POST'&&/\/transactions$/.test(url.pathname))blockedPayments++;else externalWrites++;}
  if(p2shReadFixture&&req.method()==='GET'&&/\/(?:utxos|full-transactions)$/.test(url.pathname))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(url.pathname.endsWith('/utxos')?p2shFunding.filter(row=>row.address===decodeURIComponent(url.pathname.split('/').at(-2))):[])});
  if(fundingAddress&&req.method()==='GET'){
   const own=decodeURIComponent(url.pathname.split('/').at(-2)??'').toLowerCase()===fundingAddress.toLowerCase();
   if(url.pathname.endsWith('/utxos'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(own?[{address:fundingAddress,outpoint:{transactionId:'a'.repeat(64),index:0},utxoEntry:{amount:200000000000,scriptPublicKey:{version:0,scriptPublicKey:'20'+owner(fundingAddress)+'ac'},blockDaaScore:1,isCoinbase:false}}]:[])});
   if(url.pathname.endsWith('/balance'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({balance:own?200000000000:0})});
   if(url.pathname.endsWith('/fee-estimate'))return route.fulfill({status:200,contentType:'application/json',body:'{"priorityBucket":{"feerate":100}}'});
  }
  return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Intentional local offline-provider fixture'})});
 });
 await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>failures.push(error.message));
 const started=Date.now();await page.goto(origin+'/');
 assert.equal(await page.title(),'Kaspire iOS');
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.webmanifest')));assert.equal(manifest.name,'Kaspire iOS');assert.equal(manifest.short_name,'Kaspire iOS');
 await page.getByRole('button',{name:'Create 24-word Wallet',exact:true}).waitFor();
 await page.evaluate(()=>document.fonts.ready);
 const welcome=await page.locator('.onboarding-title').evaluate(node=>{const s=getComputedStyle(node);return {size:s.fontSize,weight:s.fontWeight,text:node.textContent};});
 assert.equal(welcome.size,'42px');assert.equal(welcome.weight,'900');assert.equal(welcome.text,'YOUR KASPA.YOUR CONTROL.');
 assert.equal(await page.getByRole('button',{name:'Create 12-word wallet',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'Install on iOS',exact:true}).count(),0,'Standalone PWA must not offer a second installation.');
 const buttonGeometry=await page.getByRole('button',{name:'Create 24-word Wallet',exact:true}).evaluate(node=>{const s=getComputedStyle(node);return {height:node.getBoundingClientRect().height,radius:s.borderRadius};});
 assert.equal(buttonGeometry.height,58);assert.equal(buttonGeometry.radius,'18px');
 for(const width of [320,390,768]){await page.setViewportSize({width,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'No horizontal overflow at '+width);}
 await page.setViewportSize({width:390,height:844});
 await screenshot(page,'welcome');
 console.log('Built package ready for native DOM taps in '+(Date.now()-started)+' ms ('+(engine===webkit?'Linux WebKit':'Chromium')+').');
 // Visual-centre taps, not scripted React callbacks.
 for(let i=0;i<3;i++){
  await page.getByRole('button',{name:'Create 24-word Wallet',exact:true}).tap();
  await page.getByRole('dialog').waitFor();if(i===0)await screenshot(page,'create-dialog');await page.getByRole('button',{name:'Cancel',exact:true}).tap();await page.getByRole('dialog').waitFor({state:'hidden'});
 }
 await page.getByRole('button',{name:'Create 24-word Wallet',exact:true}).tap();
 await page.getByLabel('Wallet password (12–256 characters)',{exact:true}).fill(password);await page.getByLabel('Repeat password',{exact:true}).fill(password);await page.getByRole('button',{name:'Continue',exact:true}).tap();
 await page.getByRole('button',{name:'Create Wallet',exact:true}).waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('.recovery-flow footer button:last-child')?.disabled);
 const words=await page.locator('.recovery-grid input').evaluateAll(inputs=>inputs.map(i=>i.value)),phrase=words.join(' '),seedPassphrase='Case sensitive UI test 2026 ';
 assert.equal(words.length,24);assert(words.every(w=>/^[a-z]+$/.test(w)));assert.equal(await page.locator('.recovery-grid input:read-only').count(),24);
 for(const width of [320,390,768]){await page.setViewportSize({width,height:844});assert.equal(await page.locator('.recovery-flow').evaluate(n=>n.scrollWidth<=n.clientWidth),true);assert.equal(await page.locator('.recovery-grid').evaluate(n=>getComputedStyle(n).gridTemplateColumns.split(' ').length),2);}
 await page.setViewportSize({width:390,height:844});await screenshot(page,'create-words');
 await page.getByLabel('Use an optional BIP-39 passphrase',{exact:true}).check();await page.getByLabel('BIP-39 passphrase',{exact:true}).fill(seedPassphrase);await page.getByLabel('Confirm passphrase exactly',{exact:true}).fill('different');await page.getByLabel('I stored this passphrase separately from the recovery words',{exact:true}).check();
 await page.getByLabel('Show passphrase',{exact:true}).check();assert.equal(await page.getByLabel('BIP-39 passphrase',{exact:true}).getAttribute('type'),'text');await page.getByLabel('Show passphrase',{exact:true}).uncheck();
 await page.getByRole('button',{name:'Create Wallet',exact:true}).tap();await page.getByText('Passphrases do not match exactly.',{exact:true}).waitFor();
 await page.getByLabel('Confirm passphrase exactly',{exact:true}).fill(seedPassphrase);await page.getByRole('button',{name:'Create Wallet',exact:true}).tap();
 await page.getByRole('heading',{name:'VERIFY YOUR BACKUP',exact:true}).waitFor();assert.equal(await page.locator('.recovery-grid input').count(),4);
 for(const field of await page.locator('.recovery-grid input').all()){const n=Number((await field.getAttribute('name')).slice(4));await field.fill(words[n]);}
 const firstVerify=page.locator('.recovery-grid input').first(),firstNumber=Number((await firstVerify.getAttribute('name')).slice(4));await firstVerify.fill(words[firstNumber]==='abandon'?'ability':'abandon');
 await page.getByRole('button',{name:'Verify & Create',exact:true}).tap();await page.getByText(/Recovery words do not match/).waitFor();await firstVerify.fill(words[firstNumber]);
 await page.getByRole('button',{name:'Verify & Create',exact:true}).tap();await page.getByText('Total Balance',{exact:true}).waitFor();
 await screenshot(page,'wallet');
 assert.equal(await page.getByRole('button',{name:'Refresh balance',exact:true}).count(),0);
 const scrolling=await page.evaluate(()=>{const main=document.querySelector('.app-content'),header=document.querySelector('.app-header'),nav=document.querySelector('.bottom-nav');const before=header.getBoundingClientRect().top,navBefore=nav.getBoundingClientRect().top;main.scrollTop=80;const after=header.getBoundingClientRect().top,navAfter=nav.getBoundingClientRect().top;main.scrollTop=0;return {delta:before-after,navDelta:navBefore-navAfter};});assert(scrolling.delta>=79,'Header must scroll with Home');assert.equal(scrolling.navDelta,0,'Bottom navigation must remain visible');
 for(const width of [320,390,768]){
  await page.setViewportSize({width,height:844});
  const geometry=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,buttons:[...document.querySelectorAll('.home-header .icon-action,.wallet-balance .icon-action')].map(b=>({border:getComputedStyle(b).borderTopWidth,shadow:getComputedStyle(b).boxShadow})),centres:[...document.querySelectorAll('.bottom-nav button')].map(b=>{const i=b.querySelector('.nav-icon').getBoundingClientRect(),t=b.querySelector('.nav-label').getBoundingClientRect();return Math.abs(i.x+i.width/2-t.x-t.width/2);})}));
  assert(!geometry.overflow,'Header must fit at '+width);assert(geometry.buttons.every(b=>b.border==='0px'&&b.shadow==='none'));assert(geometry.centres.every(delta=>delta<1),'Nav icon and label centres must match');
 }
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('button',{name:'Manage wallets',exact:true}).tap();await page.getByRole('heading',{name:'Signing Wallets',exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'Settings',exact:true}).count(),0);assert.equal(await page.locator('.wallet-manager-card').count(),1);assert.equal(await page.locator('.wallet-subwallet-row').count(),0,'A fresh seed wallet must not list its primary address twice.');assert.match(await page.locator('.wallet-address-copy').textContent(),/^kaspa:…[a-z0-9]{6}$/);
 await page.evaluate(()=>Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async text=>{window.__copiedWalletAddress=text;}}));await page.locator('.wallet-address-copy').tap();await page.getByText('Copied',{exact:true}).waitFor();assert.match(await page.evaluate(()=>window.__copiedWalletAddress),/^kaspa:[a-z0-9]{61}$/);
 await page.locator('.wallet-manager-actions').getByRole('button',{name:/^Rename /}).tap();await page.getByLabel('Wallet name',{exact:true}).fill('Parity wallet');await page.getByRole('button',{name:'Save name',exact:true}).tap();await page.getByRole('dialog').waitFor({state:'hidden'});await page.getByRole('button',{name:'Selected wallet Parity wallet',exact:true}).waitFor();
 await page.getByRole('button',{name:'Accounts and addresses for Parity wallet',exact:true}).tap();await page.getByRole('dialog').waitFor();await checkHdWallets({page,password});await page.getByRole('dialog').waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Remove Parity wallet',exact:true}).tap();await page.getByLabel('Type REMOVE',{exact:true}).waitFor();await page.getByLabel('Wallet password',{exact:true}).waitFor();await page.getByRole('button',{name:'Close dialog',exact:true}).tap();await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal(await page.getByRole('button',{name:'Remove Parity wallet',exact:true}).evaluate(b=>getComputedStyle(b).outlineStyle),'none');await screenshot(page,'wallet-manager');
 await page.keyboard.press('Tab');await page.getByRole('button',{name:'Remove Parity wallet',exact:true}).focus();assert.equal(await page.getByRole('button',{name:'Remove Parity wallet',exact:true}).evaluate(b=>getComputedStyle(b).outlineStyle),'solid','Keyboard focus must remain visible.');
 await page.getByRole('button',{name:'Selected wallet Parity wallet',exact:true}).tap();await page.getByText('Total Balance',{exact:true}).waitFor();
 console.log('Built home geometry, frameless icons, centred navigation and direct compact wallet management/copy/rename/account/delete controls passed.');
 // Visibility precedes passive React effects on WebKit. Dispatch synthetic
 // touch events only after the returned dashboard's listeners have committed.
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const pull=await page.evaluate(async()=>{const main=document.querySelector('.app-content');main.scrollTop=0;let refreshed=0;const listener=()=>refreshed++;window.addEventListener('kaspire:refresh',listener);const touch=(name,y)=>{const event=new Event(name,{bubbles:true,cancelable:true});Object.defineProperty(event,'touches',{value:name==='touchend'?[]:[{clientY:y}]});main.dispatchEvent(event);};touch('touchstart',10);touch('touchmove',100);await new Promise(resolve=>setTimeout(resolve,0));const before=document.querySelector('.wallet-balance').getBoundingClientRect().top;touch('touchend',100);await new Promise(resolve=>setTimeout(resolve,0));const after=document.querySelector('.wallet-balance').getBoundingClientRect().top;window.removeEventListener('kaspire:refresh',listener);return {refreshed,rootTransform:getComputedStyle(document.getElementById('root')).transform,stable:before===after};});assert.equal(pull.refreshed,1);assert.equal(pull.rootTransform,'none');assert(pull.stable,'Pull indicator must not shift hit targets.');
 assert.equal(await page.locator('.recovery-flow').count(),0);
 console.log('Real packaged core: 24 numbered creation words, optional exact passphrase, failed backup-check retry and encrypted wallet creation passed.');
 const storage=await page.evaluate(async()=>{
  const request=indexedDB.open('kaspire-react-v1',1),db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=reject;});
  return await new Promise((resolve,reject)=>{const tx=db.transaction('records','readonly'),r=tx.objectStore('records').getAll();tx.oncomplete=()=>{resolve(JSON.stringify(r.result));db.close();};tx.onerror=reject;});
 });
 assert(!storage.includes(phrase));assert(!storage.includes(password));assert(!storage.includes(seedPassphrase));assert(!storage.includes('UI Treasury'),'HD names must remain inside encrypted records.');assert(storage.includes('kaspire-react-vault-v1'));assert(storage.includes('argon2id-v19'));assert(storage.includes('wrappedKey'));
 await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).tap();await page.getByText('Security',{exact:true}).tap();await page.getByRole('button',{name:'Lock Kaspire',exact:true}).tap();
 await page.getByRole('button',{name:'Unlock',exact:true}).waitFor();
 await checkLockScreen(page,screenshot);
 await page.setViewportSize({width:844,height:390});await page.getByLabel('Enter wallet password',{exact:true}).fill(password);await page.getByRole('button',{name:'Unlock',exact:true}).tap();await page.getByRole('navigation').waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.dataset.lockScreen),undefined);
 await page.setViewportSize({width:390,height:844});await page.reload();await page.getByRole('button',{name:'Unlock',exact:true}).waitFor();
 await page.getByLabel('Enter wallet password',{exact:true}).fill(password);await page.getByRole('button',{name:'Unlock',exact:true}).tap();await page.getByRole('navigation').waitFor();
 console.log('Encrypted reload, password unlock and centre taps after viewport change passed.');
 await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).tap();
 await checkSettings({page,password,phrase,screenshot});
 await page.getByText('Wallet display',{exact:true}).tap();
 for(const theme of ['paperwhite','cosmic','hub21','neptune','glacier','emerald','amethyst','sakura','crimson','phoenix','cypherpunk','midnight']){await page.getByText('Kaspire design',{exact:true}).locator('..').locator('select').selectOption(theme);assert.equal(await page.locator('html').getAttribute('data-theme'),theme);await page.evaluate(()=>document.fonts.ready);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'No theme overflow: '+theme);await screenshot(page,'theme-'+theme);await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();if(theme==='paperwhite')await checkPaperwhite(page,screenshot,context);else await homeLayout(page);if(theme==='hub21')await checkHub21(page);if(theme==='neptune')await checkNeptune(page);if(theme==='cosmic')await checkCosmic(page,screenshot);await screenshot(page,'home-'+theme);await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).tap();await page.getByText('Wallet display',{exact:true}).tap();}
 await page.getByText('Wallet display',{exact:true}).tap();
 if(engine===chromium){
  const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable',{enableUI:false});
  await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',ctap2Version:'ctap2_1',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,hasPrf:true,automaticPresenceSimulation:true}});
  await page.getByText('Security',{exact:true}).tap();await page.getByRole('button',{name:'Manage Face ID / passkey',exact:true}).tap();await page.getByRole('button',{name:'Set up Face ID / passkey',exact:true}).tap();
  await page.getByRole('button',{name:'Confirm Face ID / passkey',exact:true}).waitFor();await page.getByLabel('Current wallet password',{exact:true}).fill(password);await page.getByRole('button',{name:'Confirm Face ID / passkey',exact:true}).tap();
  await page.getByRole('button',{name:'Disable Face ID / passkey',exact:true}).waitFor();
  await page.getByRole('button',{name:'Back to Settings',exact:true}).tap();await page.getByText('Security',{exact:true}).tap();await page.getByRole('button',{name:'Lock Kaspire',exact:true}).tap();await page.getByRole('button',{name:'Unlock with Face ID',exact:true}).waitFor();await screenshot(page,'locked-face-id');await page.getByRole('button',{name:'Unlock with Face ID',exact:true}).tap();await page.getByRole('navigation').waitFor();
  console.log('Actual packaged vault + real browser virtual-PRF enrollment and biometric unlock passed (not physical Apple Face ID).');
 }
 await page.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).tap();await page.locator('.qr').waitFor();
 await screenshot(page,'receive');
 const address=await page.locator('.mono').first().innerText();assert(address.startsWith('kaspa:'));
 await page.getByLabel('Requested amount (optional)',{exact:true}).fill('1.23456789');await page.waitForTimeout(150);assert.equal(await qrText(page),address+'?amount=1.23456789');
 await page.evaluate(()=>Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{window.__publicShareFixture=data;}}));await page.getByRole('button',{name:'Share',exact:true}).tap();assert.equal(await page.evaluate(()=>window.__publicShareFixture.text),address+'?amount=1.23456789');
 await page.getByLabel('Requested amount (optional)',{exact:true}).fill('1.000000001');assert.equal(await page.getByRole('button',{name:'Share',exact:true}).isDisabled(),true);assert.equal(await page.locator('.qr').count(),0);
 await page.getByLabel('Requested amount (optional)',{exact:true}).fill('');await page.locator('.qr').waitFor();assert.equal(await qrText(page),address);
 await page.getByRole('button',{name:'Generate new receive address',exact:true}).tap();await page.waitForFunction(original=>{const text=document.querySelector('.receive-address .mono')?.textContent;return text?.startsWith('kaspa:')&&text!==original;},address);
 await page.getByRole('button',{name:/Receive address/}).first().tap();await page.getByRole('button',{name:/^Primary address/}).tap();await page.waitForFunction(original=>document.querySelector('.receive-address .mono')?.textContent===original,address);
 console.log('Actual QR decode, eight-decimal request/share, invalid-amount blocking, HD rotation and primary-address selection passed.');
 p2shReadFixture=true;await page.getByRole('tab',{name:'P2SH account',exact:true}).tap();assert.equal(await page.locator('.qr').count(),0);await page.getByLabel('I understand the P2SH format and want to continue',{exact:true}).tap();await page.locator('.qr').waitFor();const hiddenAddress=await qrText(page);assert(hiddenAddress.startsWith('kaspa:p'));
 await page.getByRole('button',{name:'Generate fresh receive address',exact:true}).tap();await page.waitForFunction(previous=>{const node=document.querySelector('.receive-address .mono');return node?.textContent?.startsWith('kaspa:p')&&node.textContent!==previous;},hiddenAddress);assert.notEqual(await qrText(page),hiddenAddress);assert.equal(externalWrites,0);await screenshot(page,'p2sh-receive');
 await page.getByRole('button',{name:'Save encrypted recovery backup',exact:true}).tap();await page.getByRole('dialog').getByLabel('Backup password (12–256 characters)',{exact:true}).waitFor();await page.getByRole('button',{name:'Close dialog',exact:true}).tap();
 await page.locator('.p2sh-account').getByRole('tab',{name:'Send',exact:true}).tap();await page.getByRole('button',{name:'Max',exact:true}).tap();assert.equal(await page.getByLabel('Amount (Max)',{exact:true}).getAttribute('readonly'),'');await page.getByText('The network fee is deducted automatically. Review shows the exact amount; no change output is created.',{exact:true}).waitFor();
 fundingAddress=address;p2shFunding=[p2shCoin(hiddenAddress)];await page.getByRole('button',{name:'Refresh account',exact:true}).tap();await page.getByText('Available: 10 KAS',{exact:true}).waitFor();await page.getByLabel('Address / KNS / .k name',{exact:true}).fill(address);await page.getByRole('button',{name:'Review transaction',exact:true}).tap();await page.getByRole('heading',{name:'Review payment',exact:true}).waitFor();await page.getByText('No change output · entire spendable balance minus the network fee.',{exact:true}).waitFor();await screenshot(page,'p2sh-max-review');
 await page.locator('.p2sh-account').getByRole('button',{name:'Cancel',exact:true}).tap();await page.getByLabel('Amount',{exact:true}).fill('1,25');await page.getByRole('button',{name:'Review transaction',exact:true}).tap();await page.getByRole('heading',{name:'Review payment',exact:true}).waitFor();await page.getByText('1.25 KAS',{exact:true}).waitFor();await page.getByRole('button',{name:'Authenticate, sign and send',exact:true}).tap();await page.getByRole('dialog').getByRole('heading',{name:'Review payment',exact:true}).first().waitFor();await page.getByRole('dialog').getByText('Signing reveals input public keys and permanently retires those addresses. All currently available account outputs are spent together.',{exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Close dialog',exact:true}).tap();await page.getByText('Authorization was cancelled. No new payment was submitted.',{exact:true}).waitFor();assert.equal(blockedPayments,0);assert.equal(externalWrites,0);await page.getByRole('button',{name:'Refresh account',exact:true}).tap();await page.getByText('Available: 10 KAS',{exact:true}).waitFor();
 const p2shTheme=await page.locator('html').getAttribute('data-theme');for(const theme of ['paperwhite','cosmic','hub21','neptune','glacier','emerald','amethyst','sakura','crimson','phoenix','cypherpunk','midnight']){await page.evaluate(theme=>document.documentElement.setAttribute('data-theme',theme),theme);for(const width of [320,390,768]){await page.setViewportSize({width,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'P2SH send must fit '+theme+' '+width);}if(['paperwhite','cosmic','hub21','neptune'].includes(theme))await screenshot(page,'p2sh-send-'+theme);}await page.evaluate(theme=>document.documentElement.setAttribute('data-theme',theme),p2shTheme);await page.setViewportSize({width:390,height:844});
 await page.locator('.p2sh-account').getByRole('tab',{name:'Activity',exact:true}).tap();await page.getByText('No confirmed activity found.',{exact:true}).waitFor();await page.locator('.p2sh-account').getByRole('tab',{name:'Receive',exact:true}).tap();await page.locator('.qr').waitFor();
 await page.getByRole('tab',{name:'Receive KAS',exact:true}).tap();await page.getByRole('tab',{name:'P2SH account',exact:true}).tap();assert.equal(await page.locator('.qr').count(),0,'Reopening requires informed acceptance, never displays a stale address');await page.getByLabel('I understand the P2SH format and want to continue',{exact:true}).waitFor();await page.getByRole('tab',{name:'Receive KAS',exact:true}).tap();p2shReadFixture=false;
 console.log('Built P2SH UI: explicit consent/reopening, exact Android recovery texts, direct encrypted backup, receive/Send MAX/activity and all 12 themes at 320–768px passed.');
 console.log('Actual P2SH derivation, encrypted receive state, fresh-address rotation and shared QR UI passed with synthetic empty node data; no P2SH payment was signed.');
 const engineVector=await page.evaluate(async address=>{
  const meta=await (await fetch('/build.json')).json(),file=Object.keys(meta.assets).find(file=>/\/planner\.worker-[^/]+\.js$/.test(file));
  if(!file)throw Error('Unsigned planner worker is absent from the actual package.');
  const worker=new Worker(file,{type:'module'});
  try{return await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Unsigned planner self-test timed out.')),15000);worker.onmessage=event=>{clearTimeout(timer);event.data.error?reject(Error(event.data.error)):resolve(JSON.parse(event.data.result));};worker.onerror=()=>reject(Error('Unsigned planner startup failed.'));worker.postMessage({id:1,capability:'local-public-vector',payload:JSON.stringify({venue:'braid',action:'selfTest',address,network:'mainnet',args:{}})});});}
  finally{worker.terminate();}
 },address);
 assert.equal(engineVector.ok,true);assert.equal(engineVector.value.address,address);assert.equal(engineVector.value.owner,owner(address));assert.equal(engineVector.value.wideState,'9223372036854775807');
 console.log('Actual packaged unsigned DEX worker: 40-bit address checksum and uint64/BigInt vectors passed.');
 fundingAddress=address;
 await page.getByRole('navigation').getByRole('button',{name:'Send',exact:true}).tap();
 await page.getByLabel('Address / KNS / .k name',{exact:true}).fill(address);await page.getByLabel('Amount',{exact:true}).fill('1');await page.getByRole('button',{name:'Review transaction',exact:true}).tap();
 await page.getByRole('button',{name:'Continue to authorization',exact:true}).tap();
 assert.equal(await page.getByRole('dialog').getByLabel('Wallet password',{exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Authorize with Face ID / passkey',exact:true}).count(),0);await page.getByRole('button',{name:'Confirm transaction',exact:true}).tap();
 await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
 await page.waitForTimeout(700);
 await page.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).tap();await page.getByRole('navigation').getByRole('button',{name:'Send',exact:true}).tap();
 await page.getByRole('heading',{name:'Saved payment',exact:true}).waitFor();assert(blockedPayments>=1);assert.equal(externalWrites,0);
 console.log('Real Rust KAS review + exact one-shot unlocked-session confirmation without password/passkey + encrypted signed-byte recovery passed. Broadcast attempts were intercepted and rejected locally; no payment left the sandbox.');
 await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));await page.getByRole('heading',{name:'Wallet Locked',exact:true}).waitFor();await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));await page.getByRole('heading',{name:'Wallet Locked',exact:true}).waitFor();assert.equal(await page.getByRole('navigation').count(),0);console.log('Built pagehide/BFCache lifecycle: the unlocked signing session ends and cannot return from page cache without another unlock.');
 // Add the same real dummy wallet through individual BIP39 import fields in a
 // second fresh browser profile, without any hidden test-only wallet bridge.
 console.log('Closing the first disposable fixture profile before independent import…');await context.close();console.log('First fixture profile closed.');
 const second=await browser.newContext({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
 await second.addInitScript(()=>{Object.defineProperty(navigator,'standalone',{value:true});if(!localStorage.getItem('kaspire.react.theme'))localStorage.setItem('kaspire.react.theme','cosmic');});
 console.log('Starting independent packaged BIP39 import profile…');
 const publicRequests=[];let l2ExplorerFailure=false,l2UnknownFixture=false,l2UnitsAvailable=false,krcLocked="2100000000";
 await second.addInitScript(()=>{window.__assetReads=[];const original=Worker.prototype.postMessage;Worker.prototype.postMessage=function(message,...rest){if(message.method==='api.category')window.__assetReads.push({...message.args});return original.call(this,message,...rest);};});
 await second.route('**/*',route=>{const request=route.request(),url=new URL(request.url());
  if(url.pathname.startsWith('/read-v1/')){publicRequests.push({method:request.method(),url:url.href});return route.fulfill({status:l2ExplorerFailure?503:200,contentType:'application/json',body:l2ExplorerFailure?'{}':JSON.stringify(url.pathname.endsWith('token-balances')?[{value:'123000000',token:{address_hash:'0x'+'2'.repeat(40),symbol:'L2FIX',name:'L2 fixture token',decimals:6}},{value:'1287733668533493754464268',token:{address_hash:'0x'+'5'.repeat(40),symbol:'BMT',name:'Long amount fixture',decimals:18}},...(l2UnknownFixture?[{value:'1234567',token:{address_hash:'0x'+'3'.repeat(40),symbol:'UNITFIX',type:'ERC-20',decimals:null}},{value:'1',token:{address_hash:'0x'+'4'.repeat(40),symbol:'NFTEXCLUDE',type:'ERC-721',decimals:null}}]:[])]:{items:[]})});}
  if(url.origin===origin)return route.continue();publicRequests.push({method:request.method(),url:url.href});
  if(['evmrpc.kasplex.org','rpc.igralabs.com'].includes(url.hostname)&&request.method()==='POST'){const body=request.postDataJSON();if(body.method==='eth_call'&&body.params[0].to==='0x'+'3'.repeat(40)&&!l2UnitsAvailable)return route.fulfill({status:503,body:'fixture units offline'});const values={eth_chainId:url.hostname==='evmrpc.kasplex.org'?'0x3173b':'0x97b1',eth_getBalance:'0x22b1c8c1227a0000',eth_getTransactionCount:'0x1',eth_gasPrice:'0x3b9aca00',eth_estimateGas:'0x5208',eth_call:'0x'+'6'.padStart(64,'0')};assert(body.method in values,'Read-only L2 fixture only');return route.fulfill({status:200,headers:{'access-control-allow-origin':'*'},contentType:'application/json',body:JSON.stringify({jsonrpc:'2.0',id:body.id,result:values[body.method]})});}
  if(request.method()==='GET'){
   if(url.hostname==='api.kasplex.org'&&url.pathname.endsWith('/tokenlist'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({result:[{tick:'UIFIXTURE',balance:'125000000000',locked:krcLocked,dec:'8'}]})});
   if(url.pathname.startsWith('/krc721-read-v1/address/'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({message:'success',result:[{tick:'UIFIXNFT',tokenId:'1'},{tick:'UIFIXNFT',tokenId:'2'}],next:null})});
   if(url.pathname.startsWith('/krc721-read-v1/metadata/'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({items:[{tokenId:'1',rarityRank:10},{tokenId:'2',rarityRank:20}],ranksAvailable:true})});
   if(url.pathname.startsWith('/krc721-read-v1/images/')||url.pathname==='/api/token-logos/krc20/uifixture')return route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#3ce8cb"/><text x="40" y="70" font-size="24">UI</text></svg>'});
   if(url.pathname==='/api/token/krc20-uifixture')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data:{id:'krc20-uifixture',price_kas:2,price_usd:.1}})});
  }
  return route.fulfill({status:503,body:'{}',contentType:'application/json'});});
 const imported=await second.newPage();imported.setDefaultTimeout(20000);await imported.goto(origin+'/');
 await imported.getByRole('button',{name:'Import 12 / 24 Words',exact:true}).tap();
 await imported.getByLabel('Wallet password (12–256 characters)',{exact:true}).fill(password);await imported.getByLabel('Repeat password',{exact:true}).fill(password);await imported.getByRole('button',{name:'Continue',exact:true}).tap();
 await imported.getByRole('heading',{name:'IMPORT WALLET',exact:true}).waitFor();assert.equal(await imported.locator('.recovery-grid input:visible').count(),0);assert.equal(await imported.getByRole('button',{name:'Import Wallet',exact:true}).isDisabled(),true);await screenshot(imported,'import-length');
 await imported.getByRole('radio',{name:'12 WORDS',exact:true}).check();assert.equal(await imported.locator('.recovery-grid input:visible').count(),12);
 const wordOne=imported.getByLabel('Recovery word 1',{exact:true});await wordOne.fill('zzzz');await imported.waitForFunction(()=>document.querySelector('[name=word0]')?.getAttribute('aria-invalid')==='true');await screenshot(imported,'import-invalid');
 await wordOne.fill('ab');await imported.waitForTimeout(150);assert.equal(await imported.getByRole('option',{name:'abandon',exact:true}).count(),0);
 await wordOne.fill('aba');await imported.getByRole('option',{name:'abandon',exact:true}).tap();assert.equal(await wordOne.inputValue(),'abandon');assert.equal(await wordOne.getAttribute('aria-invalid'),'false');
 await imported.getByLabel('Recovery word 2',{exact:true}).fill('abou');await imported.getByRole('option',{name:'about',exact:true}).tap();
 await imported.getByRole('radio',{name:'24 WORDS',exact:true}).check();assert.equal(await imported.locator('.recovery-grid input:visible').count(),24);assert.equal(await wordOne.inputValue(),'abandon');
 await wordOne.evaluate((input,text)=>{const clipboardData=new DataTransfer();clipboardData.setData('text/plain',text);input.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}));},phrase);
 assert.deepEqual(await imported.locator('.recovery-grid input').evaluateAll(inputs=>inputs.map(i=>i.value)),words);
 await imported.getByLabel('Use an optional BIP-39 passphrase',{exact:true}).check();await imported.getByLabel('BIP-39 passphrase',{exact:true}).fill('discard me');await imported.getByLabel('Use an optional BIP-39 passphrase',{exact:true}).uncheck();assert.equal(await imported.getByLabel('BIP-39 passphrase',{exact:true}).count(),0);
 await imported.getByLabel('Use an optional BIP-39 passphrase',{exact:true}).check();assert.equal(await imported.getByLabel('BIP-39 passphrase',{exact:true}).inputValue(),'');await imported.getByLabel('BIP-39 passphrase',{exact:true}).fill(seedPassphrase);await imported.getByLabel('Confirm passphrase exactly',{exact:true}).fill(seedPassphrase);await imported.getByLabel('I stored this passphrase separately from the recovery words',{exact:true}).check();
 await imported.getByRole('button',{name:'Import Wallet',exact:true}).tap();await imported.getByRole('navigation').waitFor();await imported.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).tap();await imported.locator('.qr').waitFor();
 assert.equal(await imported.locator('.mono').first().innerText(),address);
 console.log('Real 24-field import with the same case/space-sensitive passphrase reproduced the created address; 12/24 radios, 3/4-letter suggestions, red errors, paste and passphrase clearing passed.');
 await imported.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).tap();await imported.getByRole('button',{name:'Manage / switch wallets',exact:true}).tap();await imported.getByRole('button',{name:'Add wallet',exact:true}).tap();await imported.getByRole('button',{name:'Import 12 / 24 Words',exact:true}).tap();await imported.getByLabel('Wallet password (12–256 characters)',{exact:true}).fill(password);await imported.getByRole('button',{name:'Continue',exact:true}).tap();await imported.getByRole('radio',{name:'12 WORDS',exact:true}).check();
 const twelve=[...Array(11).fill('abandon'),'about'];for(let i=0;i<12;i++)await imported.getByLabel('Recovery word '+(i+1),{exact:true}).fill(twelve[i]);await imported.getByRole('button',{name:'Import Wallet',exact:true}).tap();await imported.locator('.onboarding').waitFor({state:'hidden'});await imported.getByRole('button',{name:'Back to wallet',exact:true}).tap();await imported.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).tap();await imported.locator('.qr').waitFor();const twelveAddress=await imported.locator('.mono').first().innerText();assert(twelveAddress.startsWith('kaspa:'));assert.notEqual(twelveAddress,address);
 console.log('Real 12-field import without a passphrase also passed through the packaged core.');
 await imported.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).tap();await imported.getByText('Backups',{exact:true}).tap();await imported.getByRole('button',{name:'Export Recovery Phrase',exact:true}).tap();await imported.getByLabel('Wallet password',{exact:true}).fill(password);await imported.getByRole('button',{name:'Show recovery phrase',exact:true}).tap();await imported.locator('.export-seed-grid li').first().waitFor();assert.equal(await imported.locator('.export-seed-grid li').count(),12);assert((await imported.locator('.export-word-value').allTextContents()).join(' ')===twelve.join(' '));await imported.getByRole('button',{name:'Done',exact:true}).tap();
 await imported.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();
 assert.equal(await imported.locator('.wallet-assets').getByRole('button',{name:'Refresh',exact:true}).count(),0);
 await imported.waitForFunction(()=>!document.querySelector('.asset-group [role=status]'),null,{timeout:60000});
 await imported.evaluate(()=>{window.__assetReads=[];});await pullToRefresh(imported);
 await imported.waitForFunction(()=>['krc20','krc721','kns','dotk','kcc20','kforge','kasforge'].every(category=>window.__assetReads.some(args=>args.category===category&&args.refresh===true)));
 await imported.locator('.pull-indicator').waitFor({state:'hidden',timeout:90000});
 console.log('Built asset pull-to-refresh: no per-group Refresh buttons; all five categories and all three covenant sources receive a forced reload, including closed groups.');
 const krcGroup=imported.locator('.asset-group').filter({has:imported.locator('summary strong',{hasText:'KRC-20 Tokens'})});await krcGroup.locator('summary').tap();await krcGroup.getByText('+21 UIFIXTURE locked',{exact:true}).waitFor();krcLocked='9000000000';await pullToRefresh(imported);await krcGroup.getByText('+90 UIFIXTURE locked',{exact:true}).waitFor();await krcGroup.getByRole('button',{name:/UIFIXTURE/}).tap();await imported.getByRole('dialog').getByText('+90 UIFIXTURE locked',{exact:true}).waitFor();await imported.getByRole('dialog').getByText('1,250 UIFIXTURE',{exact:true}).waitFor();await imported.getByRole('dialog').getByText('2,500 KAS',{exact:true}).waitFor();assert.equal(await imported.getByRole('dialog').getByRole('link',{name:'Check on explorer'}).getAttribute('href'),'https://kaspatoken.kaslab.space/token/krc20-uifixture');assert.equal(await imported.getByRole('dialog').getByRole('button',{name:'Copy asset ID',exact:true}).count(),0);await checkPaperwhiteNftColors(imported,screenshot,'token-logo',false);await screenshot(imported,'token-detail');await imported.getByRole('dialog').getByRole('button',{name:'Back',exact:true}).tap();
 const nftGroup=imported.locator('.asset-group').filter({has:imported.locator('summary strong',{hasText:'KRC-721 Collections'})});await nftGroup.locator('summary').tap();await nftGroup.getByRole('button',{name:/UIFIXNFT/}).tap();await imported.locator('.nft-inventory .nft-card').first().waitFor();assert.equal(await imported.locator('.nft-inventory .nft-card').count(),2);assert.equal(await imported.locator('.nft-inventory').evaluate(n=>getComputedStyle(n).gridTemplateColumns.split(' ').length),2);await checkPaperwhiteNftColors(imported,screenshot,'inventory');await screenshot(imported,'nft-inventory');await imported.locator('.nft-card').filter({hasText:'UIFIXNFT #1'}).getByRole('button',{name:'List NFT',exact:true}).tap();await imported.getByRole('heading',{name:'Create listing',exact:true}).waitFor();await imported.getByRole('dialog').getByText('UIFIXNFT #1',{exact:true}).waitFor();assert(await imported.getByLabel('Total price KAS',{exact:true}).isVisible());await checkPaperwhiteNftColors(imported,screenshot,'listing');await imported.getByRole('dialog').getByRole('button',{name:'Close dialog',exact:true}).tap();await imported.getByRole('button',{name:'Back to wallet',exact:true}).tap();const reopenedNfts=imported.locator('.asset-group').filter({has:imported.locator('summary strong',{hasText:'KRC-721 Collections'})});await reopenedNfts.locator('summary').tap();await reopenedNfts.getByRole('button',{name:/UIFIXNFT/}).tap();await imported.locator('.nft-inventory .nft-card').first().waitFor();await imported.getByRole('button',{name:'Send Asset',exact:true}).first().tap();await imported.getByRole('button',{name:/UIFIXNFT #1/}).tap();await checkPaperwhiteNftColors(imported,screenshot,'send-picker');await imported.getByRole('dialog').locator('.nft-card').filter({hasText:'UIFIXNFT #2'}).getByRole('button',{name:'Select NFT',exact:true}).tap();await imported.getByRole('button',{name:/UIFIXNFT #2/}).waitFor();assert.equal(await imported.getByRole('dialog').count(),0,'Selecting an NFT must not accidentally submit the send form.');
 console.log('Positive provider fixtures: exact KRC20 balance/valuation, two-column NFT inventory and actual owned-NFT chooser passed.');
 await checkNftSend(imported,screenshot);
 await checkPaymentUI({page:imported,screenshot});
 console.log('Checking network-specific receive and history…');
 // Network-specific receive addresses are generated by the actual Rust core,
 // not prefix replacement. Decode each new QR rather than trusting its label.
 await imported.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await imported.getByLabel('Network',{exact:true}).selectOption('testnet-10');await imported.waitForFunction(()=>document.querySelector('.app-header select')?.value==='testnet-10');
 await imported.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).tap();await imported.locator('.qr').waitFor();assert((await qrText(imported)).startsWith('kaspatest:'));console.log('TN10 primary QR decoded.');
 const tnAddress=await qrText(imported);await imported.getByRole('button',{name:'Generate new receive address',exact:true}).tap();await imported.waitForFunction(previous=>{const node=document.querySelector('.receive-address .mono');return node?.textContent?.startsWith('kaspatest:')&&node.textContent!==previous;},tnAddress);assert((await qrText(imported)).startsWith('kaspatest:'));console.log('TN10 rotated QR decoded.');
 await imported.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await imported.getByLabel('Network',{exact:true}).selectOption('igra');await imported.waitForFunction(()=>document.querySelectorAll('.dashboard-actions button').length===3);
 assert.equal(await imported.locator('.dashboard-actions button').count(),3);assert.equal(await imported.locator('.dashboard-actions').getByRole('button',{name:'Swap',exact:true}).count(),0);
 await imported.waitForFunction(()=>document.querySelector('.wallet-balance .balance')?.textContent==='2.5 iKAS');await imported.getByRole('button',{name:/L2FIX/}).waitFor();await screenshot(imported,'igra-positive');
 await imported.getByRole('button',{name:/BMT/}).waitFor();await checkHoldingLayout(imported,screenshot,'long-l2-holdings');assert.match(await imported.getByRole('button',{name:/BMT/}).innerText(),/1,287,733\.668533493754464268/);
 async function checkL2Review(){
  const layoutTheme=await imported.locator('html').getAttribute('data-theme');
  for(const theme of ['paperwhite','cosmic','hub21','neptune','glacier','emerald','amethyst','sakura','crimson','phoenix','cypherpunk','midnight']){
   await imported.evaluate(t=>document.documentElement.dataset.theme=t,theme);
   if(theme==='paperwhite'&&await imported.locator('.paperwhite-assets-toggle').getAttribute('aria-expanded')==='false')await imported.locator('.paperwhite-assets-toggle').tap();
   for(const width of [320,390,768]){await imported.setViewportSize({width,height:844});const row=imported.locator('.holding-row').filter({has:imported.getByText('BMT',{exact:true})});await row.waitFor();assert.equal(await row.locator('.asset-value').innerText(),'1,287,733.668533493754464268');assert(await row.evaluate(e=>{const name=e.querySelector('.asset-name'),value=e.querySelector('.asset-value');return e.scrollWidth<=e.clientWidth+1&&name.getBoundingClientRect().width>65&&value.getBoundingClientRect().top>=name.getBoundingClientRect().bottom&&getComputedStyle(name).whiteSpace==='nowrap';}),'Long asset layout: '+theme+' '+width);assert(await imported.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));}
  }
  await imported.evaluate(t=>document.documentElement.dataset.theme=t,layoutTheme);await imported.setViewportSize({width:390,height:844});
  await imported.getByRole('navigation').getByRole('button',{name:'Send',exact:true}).tap();await imported.getByLabel('Layer 2 recipient (0x…)',{exact:true}).fill('0x'+'1'.repeat(40));await imported.getByLabel('Amount',{exact:true}).fill('1');
  async function reviewAsset(symbol){
   await imported.getByRole('button',{name:'Review transfer',exact:true}).tap();const dialog=imported.getByRole('dialog');await dialog.waitFor();await dialog.getByRole('button',{name:'Continue to authorization',exact:true}).waitFor();
   const labels=await dialog.locator('dt').filter({hasText:/^Asset$/}).evaluateAll(nodes=>nodes.map(n=>n.nextElementSibling.textContent));
   assert(labels.length>0);assert(labels.every(value=>value===symbol),'Every visible and technical asset label must match the selected asset.');
   assert((await dialog.innerText()).includes('1 '+symbol));await dialog.getByRole('button',{name:'Close dialog',exact:true}).tap();
  }
  const network=await imported.getByLabel('Network',{exact:true}).inputValue();await reviewAsset(network==='igra'?'iKAS':'KAS');
  await imported.getByRole('button',{name:'Max',exact:true}).tap();assert.equal(await imported.getByLabel('Amount (Max)',{exact:true}).inputValue(),'2.5');
  await imported.getByRole('button',{name:'Review transfer',exact:true}).tap();await imported.getByRole('dialog').getByText('2.499979',{exact:false}).first().waitFor();
  await imported.getByRole('dialog').getByRole('button',{name:'Close dialog',exact:true}).tap();assert.equal(await imported.getByLabel('Amount (Max)',{exact:true}).inputValue(),'2.499979');await imported.getByLabel('Amount (Max)',{exact:true}).fill('1');
  await imported.locator('.asset-picker').tap();await imported.getByRole('dialog').getByRole('button',{name:/L2FIX/}).tap();await reviewAsset('L2FIX');
  l2UnknownFixture=true;l2UnitsAvailable=false;await imported.getByRole('button',{name:'Refresh token balances',exact:true}).tap();
  // Wait for the actual reader before inspecting the picker, not UI mocks.
  await imported.locator('.asset-picker').tap();const picker=imported.getByRole('dialog');await picker.getByRole('button',{name:/UNITFIX/}).waitFor();
  assert((await picker.getByRole('button',{name:/UNITFIX/}).innerText()).includes('1234567 raw units'));assert.equal(await picker.getByRole('button',{name:/NFTEXCLUDE/}).count(),0);
  await picker.getByRole('button',{name:/UNITFIX/}).tap();assert(await imported.getByRole('button',{name:'Review transfer',exact:true}).isDisabled());assert(await imported.getByRole('button',{name:'Max',exact:true}).isDisabled());
  await imported.getByText('Token units are unavailable. Raw holdings are preserved. Refresh balances before sending.',{exact:true}).waitFor();
  l2UnitsAvailable=true;await imported.getByRole('button',{name:'Refresh token balances',exact:true}).tap();await imported.getByText('1.234567 UNITFIX',{exact:true}).waitFor();
  await imported.getByRole('button',{name:'Max',exact:true}).tap();assert.equal(await imported.getByLabel('Amount',{exact:true}).inputValue(),'1.234567');await imported.getByLabel('Amount',{exact:true}).fill('1');await reviewAsset('UNITFIX');
  l2UnknownFixture=false;
  await imported.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();
 }
 await checkL2Review();
 await imported.getByLabel('Network',{exact:true}).selectOption('kasplex');await imported.waitForFunction(()=>document.querySelector('.wallet-balance .balance')?.textContent==='2.5 KAS');await imported.getByRole('button',{name:/L2FIX/}).waitFor();await screenshot(imported,'kasplex-positive');await checkL2Review();await imported.getByRole('button',{name:/L2FIX/}).waitFor();
 l2ExplorerFailure=true;await pullToRefresh(imported);await imported.getByText(/explorer is unavailable/).waitFor();assert.match(await imported.locator('.wallet-balance .balance').innerText(),/2\.5 KAS/);assert.equal(await imported.getByRole('button',{name:/L2FIX/}).count(),1,'Last loaded tokens are retained after explorer failure.');
 console.log('Both L2 networks: positive native/token balances, actual unsigned Rust transfer reviews, fixed same-origin reads and retained balances/tokens after explorer failure passed.');
 l2ExplorerFailure=false;await imported.getByLabel('Network',{exact:true}).selectOption('igra');await imported.waitForFunction(()=>document.querySelector('.wallet-balance .balance')?.textContent==='2.5 iKAS');
 await imported.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).tap();await imported.locator('.qr').waitFor();assert.match(await qrText(imported),/^0x[a-fA-F0-9]{40}$/);assert.equal(await imported.getByLabel('Requested amount (optional)',{exact:true}).count(),0);await screenshot(imported,'igra-receive');
 await imported.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();const historyStart=publicRequests.length;await imported.locator('.wallet-activity>summary').tap();await imported.getByText('Loading Layer 2 activity…',{exact:true}).waitFor({state:'hidden'});assert(!publicRequests.slice(historyStart).some(r=>/\/api\/local-node\//.test(r.url)),'Layer 2 history must not query Layer 1 history.');
 await imported.getByLabel('Network',{exact:true}).selectOption('mainnet');await imported.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).tap();await imported.getByText('Network',{exact:true}).tap();await imported.getByRole('button',{name:'Address book',exact:true}).tap();
 await imported.getByRole('button',{name:'Add contact',exact:true}).tap();await imported.getByLabel('Contact name',{exact:true}).fill('My fixture contact');await imported.getByLabel('Address / name',{exact:true}).fill(twelveAddress);await imported.getByRole('button',{name:'Save contact',exact:true}).tap();await imported.getByText('My fixture contact',{exact:true}).waitFor();
 await second.route('https://api.knsdomains.org/mainnet/api/v1/assets?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data:{assets:[{asset:'ui-contact.kas',owner:twelveAddress}]}})}));
 await imported.getByRole('button',{name:'Add contact',exact:true}).tap();await imported.getByLabel('Contact name',{exact:true}).fill('KNS fixture contact');await imported.getByLabel('Address / name',{exact:true}).fill('not-an-address');await imported.getByRole('button',{name:'Save contact',exact:true}).tap();await imported.getByText('Invalid Kaspa address.',{exact:true}).waitFor();await imported.getByLabel('Address / name',{exact:true}).fill('UI-CONTACT.KAS');await imported.getByRole('button',{name:'Save contact',exact:true}).tap();await imported.getByText('KNS fixture contact',{exact:true}).waitFor();await imported.locator('.card').filter({has:imported.getByText('KNS fixture contact',{exact:true})}).getByText(twelveAddress,{exact:true}).waitFor();
 await imported.getByRole('navigation').getByRole('button',{name:'Send',exact:true}).tap();await imported.getByRole('button',{name:'Choose saved recipient',exact:true}).tap();await imported.getByRole('button',{name:/My fixture contact/}).tap();assert.equal(await imported.getByLabel('Address / KNS / .k name',{exact:true}).inputValue(),twelveAddress);await screenshot(imported,'send');
 assert.equal(await imported.locator('.recipient-field').getByRole('button',{name:'Choose saved recipient',exact:true}).count(),1);assert.equal(await imported.locator('.recipient-field').getByRole('button',{name:'Scan recipient QR code',exact:true}).count(),1);assert.equal(await imported.locator('.send-facts .detail-row').first().evaluate(n=>getComputedStyle(n).borderBottomWidth),'0px');
 await imported.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await imported.getByRole('button',{name:'Nexus Offers notifications',exact:true}).tap();await imported.getByRole('tab',{name:'Alerts',exact:true}).waitFor();assert.equal(await imported.getByRole('tab',{name:'Alerts',exact:true}).getAttribute('aria-selected'),'true');
 await imported.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await imported.locator('.dashboard-actions').getByRole('button',{name:'Swap',exact:true}).tap();await imported.getByText('Choose a DEX',{exact:true}).waitFor();assert.equal(await imported.locator('.catalogue-card').count(),7);await screenshot(imported,'dex-picker');
 await checkDex({page:imported,context:second,address:twelveAddress,screenshot});
 await checkDexQuotes({page:imported,screenshot});
 await checkSavedDexFixesUI({page:imported,screenshot});
 await checkTrestlyUI({page:imported,screenshot});
 await checkDexActivity({page:imported,context:second,screenshot});
 await imported.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await imported.locator('.dashboard-actions').getByRole('button',{name:'K-Agora',exact:true}).tap();await imported.getByText('Kaspire Markets & Offers',{exact:true}).waitFor();await screenshot(imported,'agora');await imported.getByRole('button',{name:/KaspaCom Marketplace/}).tap();await imported.getByRole('tab',{name:'KRC-20',exact:true}).tap();await screenshot(imported,'kaspacom');
 await imported.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).tap();await screenshot(imported,'settings');
 console.log('TN10 QR rotation, Igra 0x receive + three-action dashboard, L2-only history, real saved-contact selection and six-venue/marketplace UI passed.');
 await checkMarket({page:imported,context:second,password,address:twelveAddress,screenshot});
 await checkMarketPurchaseUI({page:imported,screenshot});
 await checkDotkOrdersUI({page:imported,screenshot});
 await checkExplorer({page:imported,context:second,root,screenshot});
 await checkNexus({page:imported,context:second,password,address:twelveAddress});
 const watchAddress='kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
 await second.route('https://kaspatoken.kaslab.space/api/wallet/krc20/ui-fixture.kas',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data:{address:watchAddress}})}));
 await imported.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).tap();await imported.getByRole('button',{name:'Manage / switch wallets',exact:true}).tap();await imported.getByRole('button',{name:'Add wallet',exact:true}).tap();
 await imported.getByLabel('Watch a Kaspa address or name',{exact:true}).fill('ui-fixture.kas');await imported.getByRole('button',{name:'Open Wallet',exact:true}).tap();
 await imported.getByLabel('Wallet password (12–256 characters)',{exact:true}).fill(password);await imported.getByRole('button',{name:'Continue',exact:true}).tap();
 await imported.locator('.onboarding').waitFor({state:'hidden'});await imported.getByRole('button',{name:'Back to wallet',exact:true}).tap();await imported.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).tap();await imported.locator('.qr').waitFor();assert.equal(await imported.locator('.mono').first().innerText(),watchAddress);
 console.log('Inline watch-only name → public resolver fixture → real encrypted watch wallet → receive address passed, with authentication retained.');
 await imported.getByRole('tab',{name:'P2SH account',exact:true}).tap();await imported.getByRole('heading',{name:'Seed-based HD wallet required',exact:true}).waitFor();assert.equal(await imported.locator('.p2sh-account input[type=checkbox]').count(),0);assert.equal(await imported.locator('.p2sh-account .qr').count(),0);await imported.getByText('P2SH requires a seed-based HD wallet. An imported private key cannot generate this account. Create or restore an HD wallet using a recovery phrase (seed), then open P2SH again. Your existing private-key wallet remains unchanged.',{exact:true}).waitFor();console.log('Built unsupported-wallet Receive entry stays visible and shows the exact Android HD requirement without derivation or signing.');
 assert.deepEqual(failures,[]);assert.equal(externalWrites,0,'Only the intentionally blocked local transaction fixture may attempt a POST.');
 await second.close();await context.close();
}catch(error){console.error('Original local test failure:',error);if(page&&!page.isClosed())try{console.error('Local fixture alerts:',(await page.locator('[role=alert]').allTextContents()).map(s=>s.slice(0,800)));}catch{/* Preserve the original failure if the browser was closed. */}throw error;}
finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
