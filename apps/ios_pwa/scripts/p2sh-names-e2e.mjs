import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {chromium,webkit} from 'playwright';
import init,{deriveDotkDeed} from '../generated/core/kaspa_secure_core.js';
import {p2shCoin} from './p2sh-core-vectors.mjs';

const root=path.resolve(process.env.KASPIRE_TEST_DIST??'dist');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'build.json')));
const csp=fs.readFileSync(process.env.KASPIRE_CSP_FILE,'utf8').match(/add_header Content-Security-Policy "([^"]+)" always;/)?.[1];
assert(csp);
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ttf':'font/ttf','.woff2':'font/woff2'};
await init({module_or_path:fs.readFileSync(new URL('../generated/core/kaspa_secure_core_bg.wasm',import.meta.url))});
const owner='79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const deed=JSON.parse(deriveDotkDeed(JSON.stringify({name:'fixture',ownerType:0,owner})));
const knsOwner='kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
assert.notEqual(deed.address,knsOwner);
const server=http.createServer((req,res)=>{
 const asset=new URL(req.url,'http://localhost').pathname.replace(/^\/$/,'/index.html');
 if(req.method!=='GET'||!Object.hasOwn(manifest.assets,asset)){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'Content-Type':types[path.extname(asset)]??'application/octet-stream','Content-Security-Policy':csp,'Cache-Control':'no-store'});
 res.end(fs.readFileSync(path.join(root,asset)));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://localhost:'+server.address().port,useWebKit=process.env.PWA_TEST_ENGINE==='webkit';
let browser;
try{
 browser=await (useWebKit?webkit:chromium).launch({executablePath:useWebKit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM,args:useWebKit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
 const context=await browser.newContext({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',viewport:{width:320,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
 await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
 let funding,validProof=true,proofReads=0,knsReads=0;
 const writes=[],errors=[],txid='bb'.repeat(32);
 await context.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url()),p=url.pathname;
  if(url.origin===origin)return route.continue();
  const reply=(value,status=200)=>route.fulfill({status,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify(value)});
  if(req.method()!=='GET'&&req.method()!=='HEAD'){writes.push(req.method()+' '+url.origin+p);return reply({},503);}
  if(url.hostname==='api.knsdomains.org'&&p==='/mainnet/api/v1/assets'){
   if(url.searchParams.get('asset')==='fixture.kas')knsReads++;
   return reply({data:{assets:[{asset:'fixture.kas',owner:knsOwner}]}});
  }
  if(url.hostname==='api.dotk.name'&&p==='/v1/names/fixture')return reply({...deed,name:'fixture',ownerType:0,owner});
  if(url.hostname==='kaspire.kaslab.space'&&p.startsWith('/api/local-node/')&&p.endsWith('/'+txid)){
   proofReads++;return reply({transaction_id:txid,is_accepted:validProof,outputs:[{index:0,covenant_id:deed.registryCovenantId,amount:deed.bond,script_public_key:deed.scriptPublicKey,script_public_key_address:deed.deedAddress}]});
  }
  if(p.endsWith('/utxos')){
   const address=decodeURIComponent(p.split('/').at(-2));
   if(address===deed.deedAddress)return reply([{address,outpoint:{transactionId:txid,index:0},utxoEntry:{amount:deed.bond,isCoinbase:false,scriptPublicKey:{version:0,scriptPublicKey:deed.scriptPublicKey}}}]);
   return reply(funding?.address===address?[funding]:[]);
  }
  if(p.endsWith('/full-transactions')||p.endsWith('/transactions'))return reply([]);
  if(p.endsWith('/balance'))return reply({balance:0});
  if(p.endsWith('/fee-estimate'))return reply({priorityBucket:{feerate:100}});
  return reply({},503);
 });
 const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));
 await page.goto(origin+'/');
 await page.getByRole('button',{name:'Import 12 / 24 Words',exact:true}).tap();
 const password='Disposable P2SH fixture only 2026!';
 await page.getByLabel('Wallet password (12–256 characters)',{exact:true}).fill(password);
 await page.getByLabel('Repeat password',{exact:true}).fill(password);
 await page.getByRole('button',{name:'Continue',exact:true}).tap();
 await page.getByRole('radio',{name:'12 WORDS',exact:true}).check();
 for(let i=1;i<=12;i++)await page.getByLabel('Recovery word '+i,{exact:true}).fill(i===12?'about':'abandon');
 await page.getByRole('button',{name:'Import Wallet',exact:true}).tap();
 await page.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).tap();
 await page.getByRole('tab',{name:'P2SH account',exact:true}).tap();
 await page.getByLabel('I understand the P2SH format and want to continue',{exact:true}).tap();
 const panel=page.locator('.p2sh-account'),receive=panel.locator('.receive-address .mono');
 await receive.waitFor();funding=p2shCoin((await receive.innerText()).trim());
 await panel.getByRole('button',{name:'Refresh account',exact:true}).tap();
 await panel.getByText('10 KAS',{exact:true}).waitFor();
 await panel.getByRole('tab',{name:'Send',exact:true}).tap();
 const recipient=panel.getByLabel('Address / KNS / .k name',{exact:true});
 const prepare=panel.getByRole('button',{name:'Review transaction',exact:true});
 const review=panel.locator('.card').filter({has:page.getByRole('heading',{name:'Review payment',exact:true})});
 const sign=panel.getByRole('button',{name:'Authenticate, sign and send',exact:true});
 await panel.getByLabel('Amount',{exact:true}).fill('1.25');
 for(const [input,address] of [[knsOwner,knsOwner],[' Fixture.KAS ',knsOwner],['fixture.k',deed.address]]){
  await recipient.fill(input);await prepare.tap();
  await review.getByText(address,{exact:true}).waitFor();await review.getByText('1.25 KAS',{exact:true}).waitFor();
 }
 assert(knsReads>0);assert(proofReads>0);
 const readsAtReview=proofReads;
 await sign.tap();
 const authorization=page.getByRole('dialog');
 await authorization.getByRole('heading',{name:'Review payment',exact:true}).first().waitFor();
 await authorization.getByText(deed.address,{exact:true}).first().waitFor();
 await authorization.getByRole('button',{name:'Close dialog',exact:true}).tap();
 await panel.getByText('Authorization was cancelled. No new payment was submitted.',{exact:true}).waitFor();
 assert.equal(proofReads,readsAtReview,'Authorization must use the reviewed address without resolving the name again.');
 validProof=false;
 for(const [input,error] of [['fixture.k',/ownership could not be confirmed/],['missing.kas',/KNS domain not found/],[knsOwner.slice(0,-1)+'p',/Invalid Kaspa address/]]){
  await recipient.fill(input);await prepare.tap();
  await panel.getByRole('alert').filter({hasText:error}).waitFor();
  assert.equal(await sign.count(),0);assert.equal(await review.count(),0);
 }
 assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
 console.log('Built P2SH name sends ('+(useWebKit?'WebKit':'Chromium')+'): raw, KNS, verified dot.k, hash-bound authorization/cancel, missing and invalid recipients rejected; no broadcasts.');
}finally{
 await browser?.close();
 await new Promise(resolve=>server.close(resolve));
}
