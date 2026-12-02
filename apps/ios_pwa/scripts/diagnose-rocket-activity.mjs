import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {chromium,webkit} from 'playwright';
const root=process.env.KASPIRE_TEST_DIST??'/dist';
const csp=fs.readFileSync(process.env.KASPIRE_CSP_FILE,'utf8').match(/add_header Content-Security-Policy "([^"]+)" always;/)?.[1];assert(csp);
const types={'.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.ttf':'font/ttf','.jpg':'image/jpeg','.png':'image/png','.html':'text/html'};
const server=http.createServer((req,res)=>{const p=new URL(req.url,'http://localhost').pathname,file=path.resolve(root,p==='/'?'index.html':p.slice(1));if(!file.startsWith(root+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}res.writeHead(200,{'Content-Type':types[path.extname(file)]??'application/octet-stream','Content-Security-Policy':csp});res.end(fs.readFileSync(file));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://localhost:'+server.address().port;
const engine=process.env.PWA_TEST_ENGINE==='webkit'?webkit:chromium;
let browser;
try{
 browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM,args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
 for(const objectEnvelope of [false,true]){
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.fulfill({status:503,contentType:'application/json',body:'{}'}));
  const page=await context.newPage(),messages=[];page.on('console',m=>{if(m.type()==='error')messages.push(m.text().slice(0,600));});
  await page.goto(origin);await page.getByLabel('Watch a Kaspa address or name',{exact:true}).fill('kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq');await page.getByRole('button',{name:'Open Wallet',exact:true}).tap();
  await page.getByLabel('Wallet password (12–256 characters)',{exact:true}).fill('Disposable activity diagnosis 2026!');await page.getByLabel('Repeat password',{exact:true}).fill('Disposable activity diagnosis 2026!');await page.getByRole('button',{name:'Continue',exact:true}).tap();await page.getByText('Total Balance',{exact:true}).waitFor();
  await page.evaluate(objectEnvelope=>{const original=Worker.prototype.postMessage;Worker.prototype.postMessage=function(m,...rest){if(m.method==='rocket.tokens'||m.method==='rocket.context'){const result=m.method==='rocket.tokens'?[]:{saved:[],activity:objectEnvelope?{activity:[],page:1,total:0}:[]};queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:{id:m.id,result}})));return;}return original.call(this,m,...rest);};},objectEnvelope);
  await page.getByRole('button',{name:'Swap',exact:true}).tap();await page.getByRole('button',{name:/KaspaRocket/}).tap();await page.getByRole('tab',{name:'My activity',exact:true}).tap();
  await page.getByRole('heading',{name:'Completed activity',exact:true}).waitFor();await page.getByText('No swaps found in this history.',{exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'Kaspire could not continue',exact:true}).count(),0);assert(!messages.some(s=>/map.*not a function|not a function.*map/.test(s)),JSON.stringify(messages));
  console.log((engine===webkit?'WebKit':'Chromium')+': '+(objectEnvelope?'Provider object envelope remains usable; former crash is fixed.':'Control: array activity remains usable.'));
  if(process.env.KASPIRE_SCREENSHOT_DIR){fs.mkdirSync(process.env.KASPIRE_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.KASPIRE_SCREENSHOT_DIR,(engine===webkit?'webkit':'chromium')+'-rocket-activity-'+(objectEnvelope?'fixed':'control')+'.png')});}
  await context.close();
 }
}finally{await browser?.close();await new Promise(r=>server.close(r));}
