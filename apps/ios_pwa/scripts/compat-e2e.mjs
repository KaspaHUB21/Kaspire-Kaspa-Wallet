// Actual released HTML/bootstrap in offline browser contexts. UA/touch values
// model the device routing only; they do not emulate a physical iOS version.
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {chromium,webkit} from 'playwright';
const root=path.resolve(process.env.KASPIRE_TEST_DIST??'dist'),csp=fs.readFileSync(process.env.KASPIRE_CSP_FILE,'utf8').match(/add_header Content-Security-Policy "([^"]+)" always;/)[1];
const baseline=path.resolve(process.env.KASPIRE_LEGACY_DIST);let legacy=false;
const types={'.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.html':'text/html','.ttf':'font/ttf','.webmanifest':'application/manifest+json'};
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost'),relative=u.pathname==='/'?'index.html':'.'+u.pathname,base=legacy?baseline:root;let file=path.resolve(base,relative);if(!file.startsWith(base+'/')){res.writeHead(404);res.end();return;}if(!legacy&&!fs.existsSync(file))file=path.resolve(baseline,relative);if((!file.startsWith(root+'/')&&!file.startsWith(baseline+'/'))||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}res.writeHead(200,{'content-type':types[path.extname(file)]??'application/octet-stream','content-security-policy':csp,'cache-control':'no-store','referrer-policy':'no-referrer','service-worker-allowed':'/'});res.end(fs.readFileSync(file));});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://localhost:'+server.address().port,engine=process.env.PWA_TEST_ENGINE==='webkit'?webkit:chromium;
const phone=v=>`Mozilla/5.0 (iPhone; CPU iPhone OS ${v.replaceAll('.','_')} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Mobile/15E148 Safari/604.1`;
const mac=v=>`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Safari/605.1.15`;
const cases=[['iphone17',phone('17.7'),1,false],['iphone16',phone('16.4'),1,false],['ipad17',phone('17.7').replace('iPhone; CPU iPhone OS','iPad; CPU OS'),5,false],['ipad-desktop17',mac('17.6'),5,false],['android','Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36',5,false],['mac',mac('26.1'),0,false],['windows','Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36',0,false],['linux','Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36',0,false],['iphone18',phone('18.0'),1,true],['iphone26',phone('26.1'),1,true],['ipad18',phone('18.0').replace('iPhone; CPU iPhone OS','iPad; CPU OS'),5,true],['ipad-desktop18',mac('18.0'),5,true]];
const matrix=cases.flatMap(row=>row[3]?[ [...row,'browser'],[...row,'standalone'] ]:[[...row,row[0]==='iphone17'?'standalone':'browser']]);
matrix.push(['iphone18',phone('18.0'),1,true,'display-mode']);
const video='https://www.youtube.com/shorts/TWS_jPBGPqo';
let browser;
try{
 browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM,args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
 for(const [name,userAgent,touch,supported,mode]of matrix){
  const launch=supported&&mode!=='browser';
  const context=await browser.newContext({userAgent,viewport:{width:390,height:844},hasTouch:touch>0,isMobile:touch>0,serviceWorkers:'block'});const errors=[],requests=[];
  await context.route('**/*',route=>{const u=new URL(route.request().url());requests.push(u.href);return u.origin===origin?route.continue():route.fulfill({status:503,contentType:'application/json',body:'{"error":"Offline fixture only"}'});});
  await context.addInitScript(({touch,mode})=>{
   Object.defineProperty(navigator,'maxTouchPoints',{value:touch});
   Object.defineProperty(navigator,'standalone',{value:mode==='standalone'});
   if(mode==='display-mode'){const native=window.matchMedia.bind(window);window.matchMedia=query=>query==='(display-mode: standalone)'?{matches:true}:native(query);}
   window.__compatOpens=0;const original=indexedDB.open.bind(indexedDB);indexedDB.open=function(...args){window.__compatOpens++;return original(...args);};
   window.__compatWorkers=0;window.Worker=new Proxy(window.Worker,{construct(target,args){window.__compatWorkers++;return Reflect.construct(target,args);}});
  },{touch,mode});
  const page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/?uri=wc%3Aprivate-fixture%402%3Fsecret%3Dnever-forward');
  assert.equal(await page.evaluate(()=>window.KaspireCompatible),supported);
  assert.equal(await page.evaluate(()=>window.KaspireWalletLaunch),launch);
  if(launch){
   await page.getByRole('button',{name:'Open Wallet',exact:true}).waitFor();
   assert.equal(await page.locator('.compat-screen').count(),0);
   assert.equal(await page.getByRole('heading',{name:'Install on iOS',exact:true}).count(),0);
   assert(requests.some(url=>/wallet-entry-.*\.js$/.test(url)),'Only standalone requests the wallet entry');
  }
  else if(supported){
   const main=page.getByRole('main',{name:'Kaspire installation'});await main.waitFor();
   const logo=main.locator('.compat-logo'),wordmark=main.locator('.compat-wordmark'),title=main.getByRole('heading',{name:'Install on iOS',exact:true}),steps=main.getByRole('list'),link=main.getByRole('link',{name:'Watch the installation tutorial on YouTube',exact:true});
   for(const image of [logo,wordmark])await image.evaluate(img=>img.decode());
   assert.equal(await steps.getByRole('listitem').count(),4);assert.match(await steps.innerText(),/Add to Home Screen/);
   assert.equal(await link.getAttribute('href'),video);assert.equal(await link.getAttribute('target'),'_blank');assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
   for(const [width,height]of [[320,568],[390,844],[768,1024]]){
    await page.setViewportSize({width,height});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const boxes=await Promise.all([logo,wordmark,title,steps,link].map(item=>item.boundingBox()));
    assert(boxes.every(box=>box));for(const box of boxes.slice(0,3))assert(Math.abs(box.x+box.width/2-width/2)<1,'Centered branding and title at '+width);
    for(let i=1;i<boxes.length;i++)assert(boxes[i-1].y+boxes[i-1].height<=boxes[i].y,'Logo, wordmark, heading, steps then video');
   }
   if(name==='iphone18'){
    await page.setViewportSize({width:390,height:844});
    const dir=process.env.KASPIRE_SCREENSHOT_DIR??'/tmp/compat-screens';fs.mkdirSync(dir,{recursive:true});
    await page.screenshot({path:path.join(dir,(engine===webkit?'webkit':'chromium')+'-install-ios.png'),fullPage:true});
    assert(!requests.includes(video),'No contact with YouTube before an explicit tap');
    const videoRequest=context.waitForEvent('request',{predicate:req=>req.url()===video});
    await link.tap();await videoRequest;
    await main.waitFor();assert.equal(page.url(),origin+'/');
   }
  }
  else{
   const main=page.getByRole('main',{name:'Kaspire device requirements'});await main.waitFor();assert.equal(await page.evaluate(()=>window.KaspireCompatible),false);await main.locator('.compat-logo').evaluate(img=>img.decode());await main.locator('.compat-wordmark').evaluate(img=>img.decode());assert.match(await main.innerText(),/iOS 18 \/ iPadOS 18 or later/);const link=main.getByRole('link',{name:'Android app & browser extension',exact:true});assert.equal(await link.getAttribute('href'),'https://kaspire.kaslab.space/#download');assert.equal(await link.getAttribute('referrerpolicy'),'no-referrer');
   assert.equal(await page.getByRole('navigation').count(),0);assert.equal(await page.getByRole('button',{name:'Open Wallet',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.__compatOpens),0,'Blocked visitor must not open wallet storage');
   assert(!requests.some(url=>/wallet\.worker-|\.wasm(?:$|\?)/.test(url)),'Blocked visitor must not load a signer');assert(!requests.some(url=>!url.startsWith(origin+'/')),'Blocked visitor must not contact public providers');
   if(['iphone17','android','mac'].includes(name)){
    for(const [width,height]of [[320,568],[390,844],[768,1024],[1440,900]]){await page.setViewportSize({width,height});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));const [logo,wordmark,message,download]=await Promise.all(['.compat-logo','.compat-wordmark','.compat-message','.compat-download'].map(selector=>main.locator(selector).boundingBox()));assert(logo&&wordmark&&message&&download);assert(Math.abs(logo.x+logo.width/2-width/2)<1,'Logo centered '+name+' '+width);assert(Math.abs(wordmark.x+wordmark.width/2-width/2)<1,'Wordmark centered '+name+' '+width);assert(logo.y+logo.height<=wordmark.y&&wordmark.y+wordmark.height<=message.y&&message.y+message.height<=download.y,'Branding/message/link order');}
    await page.setViewportSize({width:name==='mac'?1440:390,height:name==='mac'?900:844});const dir=process.env.KASPIRE_SCREENSHOT_DIR??'/tmp/compat-screens';fs.mkdirSync(dir,{recursive:true});await page.screenshot({path:path.join(dir,(engine===webkit?'webkit':'chromium')+'-compat-'+name+'.png'),fullPage:true});
   }
   // Existing local data survives a rejected visit/reload. The gate never
   // opens IndexedDB, clears website data or rewrites an encrypted record.
   await page.evaluate(()=>localStorage.setItem('compat.disposable-sentinel','preserve'));await page.reload();await main.waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('compat.disposable-sentinel')),'preserve');assert.equal(await page.evaluate(()=>window.__compatOpens),0);
  }
  assert.equal(new URL(page.url()).search,'','Pairing URI must not remain in the address bar');
  if(!launch){assert.equal(await page.getByRole('button',{name:'Open Wallet',exact:true}).count(),0);assert.equal(await page.getByRole('navigation').count(),0);assert.deepEqual(await page.evaluate(()=>[window.__compatWorkers,window.__compatOpens]),[0,0]);assert(!requests.some(url=>/wallet-entry-|wallet\.worker-|\.wasm(?:$|\?)/.test(url)));}
  assert.deepEqual(errors,[],name+' '+mode);await context.close();console.log('Built platform gate '+name+' '+mode+': '+(launch?'wallet only':supported?'installation guide only':'device notice only')+' passed.');
 }
 if(engine===chromium){
  // Upgrade the ACTUAL old Service Worker/cache, not a mocked registration.
  // An existing Home Screen installation must keep its wallet even when the
  // previous service worker still controls the first online visit.
  legacy=true;const context=await browser.newContext({userAgent:phone('18.0'),viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'allow'});await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));const page=await context.newPage();page.setDefaultTimeout(20000);
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.fulfill({status:503,body:'Offline fixture'}));
  const password='Disposable upgrade fixture password only!';
  await page.goto(origin);
  await page.getByLabel('Watch a Kaspa address or name',{exact:true}).fill('kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq');
  await page.getByRole('button',{name:'Open Wallet',exact:true}).tap();
  await page.getByLabel('Wallet password (12–256 characters)',{exact:true}).fill(password);
  await page.getByLabel('Repeat password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Continue',exact:true}).tap();
  await page.getByRole('navigation').waitFor();
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));localStorage.setItem('compat.upgrade-sentinel','preserve');});
  const baselineId=JSON.parse(fs.readFileSync(path.join(baseline,'build.json'))).buildId;
  assert((await page.evaluate(()=>caches.keys())).includes('kaspire-react-'+baselineId),'Fixture must be controlled by the previous public service worker');
  legacy=false;await page.reload();await page.getByRole('heading',{name:'Wallet Locked',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.KaspireWalletLaunch),true);assert.equal(await page.evaluate(()=>localStorage.getItem('compat.upgrade-sentinel')),'preserve');
  assert(await page.evaluate(()=>[...document.scripts].some(script=>/\/compat-[a-f0-9]{16}\.js$/.test(script.src))),'New HTML uses immutable compatibility URL instead of stale fixed cache');
  await page.evaluate(async()=>{window.__compatReg=await navigator.serviceWorker.getRegistration('/');await window.__compatReg.update();});await page.waitForFunction(()=>window.__compatReg.waiting);
  await page.evaluate(()=>{window.__compatActivated=false;navigator.serviceWorker.addEventListener('controllerchange',()=>window.__compatActivated=true,{once:true});window.__compatReg.waiting.postMessage({type:'ACTIVATE_SAFE'});});await page.waitForFunction(()=>window.__compatActivated);
  await context.setOffline(true);await page.reload();await page.getByRole('heading',{name:'Wallet Locked',exact:true}).waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('compat.upgrade-sentinel')),'preserve');
  await context.setOffline(false);await page.getByLabel('Enter wallet password',{exact:true}).fill(password);await page.getByRole('button',{name:'Unlock',exact:true}).tap();await page.getByRole('navigation').waitFor();
  await context.close();console.log('ACTUAL prior Service Worker upgrade: existing Home Screen wallet still unlocks; the new wallet entry also reaches the lock screen offline.');
 }
 console.log('Actual package platform matrix, centered original branding, iPad desktop mode, 320–1440px layouts, literal download link and untouched storage passed: '+(engine===webkit?'WebKit':'Chromium')+'.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
