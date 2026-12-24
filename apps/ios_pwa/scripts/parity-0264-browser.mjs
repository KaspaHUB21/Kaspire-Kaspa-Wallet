import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {chromium,webkit} from 'playwright';
const dist=process.env.KASPIRE_TEST_DIST,engine=process.env.PWA_TEST_ENGINE==='webkit'?webkit:chromium;
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml'};
const server=http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname,file=path.resolve(dist,pathname==='/'?'index.html':'.'+pathname);
 if(!file.startsWith(dist+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404).end();return;}
 res.setHeader('content-type',mime[path.extname(file)]??'application/octet-stream');fs.createReadStream(file).pipe(res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://localhost:'+server.address().port;
const address='kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
let browser,writes=0;
const legacy={orderId:'legacy-fixture',ticker:'NFT',tokenId:'1',sellerWalletAddress:'kaspa:'+'p'.repeat(61),
 totalPrice:'2',requiredKaspa:'2.1',status:'LISTED_FOR_SALE',isDecentralized:false};
const pskt={...legacy,orderId:'pskt-fixture',tokenId:'2',isDecentralized:true};
try{
 browser=await engine.launch({executablePath:engine===webkit?process.env.PWA_WEBKIT:process.env.PWA_CHROMIUM,
  args:engine===webkit?[]:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage']});
 const context=await browser.newContext({userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  viewport:{width:393,height:852},hasTouch:true,serviceWorkers:'block'});
 await context.addInitScript(()=>{
  Object.defineProperty(navigator,'standalone',{value:true});
  Object.defineProperty(navigator,'maxTouchPoints',{value:1});
  const W=window.Worker;
  window.Worker=new Proxy(W,{construct(target,args){const w=Reflect.construct(target,args);if(String(args[0]).includes('wallet.worker'))window.parityWorker=w;return w;}});
 });
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname;
  if(u.origin===origin)return route.continue();
  const json=(data,status=200)=>route.fulfill({status,headers:{'access-control-allow-origin':origin,'access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'content-type,authorization'},contentType:'application/json',body:JSON.stringify(data)});
  if(req.method()==='OPTIONS')return json({});
  if(p.includes('broadcast')||req.method()==='POST'&&p==='/market-test-v1/offers'){writes++;return json({},403);}
  if(p==='/market-test-v1/offers')return json({offers:[],nextOffset:null});
  if(p==='/krc721-orders-v2/sell-orders'){
   assert.equal(req.method(),'POST');assert.equal(req.postDataJSON().onlyDecentralize,false);
   return json({orders:[legacy,pskt],totalCount:2});
  }
  if(u.hostname==='api.dotk.name')return json({address,names:['sample'],registryCovenantId:'ee2128c03dfac7f6d74734bb3c879bd999434c47a55945b8a6daae2a1e4a21de'});
  if(p.endsWith('/balance'))return json({balance:1000000000});
  if(p.endsWith('/utxos')||p.includes('full-transactions'))return json([]);
  if(p.endsWith('/info/price'))return json({price:0.03});
  return json({},404);
 });
 const page=await context.newPage();page.setDefaultTimeout(15000);await page.goto(origin);
 await page.getByLabel('Watch a Kaspa address or name',{exact:true}).fill(address);
 await page.getByRole('button',{name:'Open Wallet',exact:true}).tap();
 await page.getByLabel('Wallet password (12–256 characters)',{exact:true}).fill('Disposable parity fixture password only!');
 await page.getByLabel('Repeat password',{exact:true}).fill('Disposable parity fixture password only!');
 await page.getByRole('button',{name:'Continue',exact:true}).tap();
 await page.getByRole('navigation').waitFor();
 await page.locator('.dashboard-actions').getByRole('button',{name:'K-Agora',exact:true}).tap();
 await page.getByRole('button',{name:'dot.k Market',exact:true}).tap();
 await page.getByText('dot.k trading paused',{exact:true}).waitFor();
 await page.getByRole('tab',{name:'My assets',exact:true}).tap();
 await page.getByRole('heading',{name:'sample.k',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'List asset',exact:true}).count(),0);
 const results=await page.evaluate(async address=>{
  const worker=window.parityWorker,suffix=address.split(':')[1];let id=200000;
  const rpc=(method,args)=>new Promise(resolve=>{
   const next=++id;
   const receive=event=>{if(event.data.id!==next)return;worker.removeEventListener('message',receive);resolve(event.data);};
   worker.addEventListener('message',receive);worker.postMessage({id:next,version:1,method,args});
  });
  return Promise.all([
   ...['market.dotk.operation','market.dotk.publish','wallet.prepareDotkMarket','wallet.signDotkMarket'].map(m=>rpc(m,{})),
   rpc('market.dotk.saved',{}),
   rpc('provider.request',{method:'kaspa_actCovenantWyrm',account:suffix,chain:'kaspa:mainnet',origin:'https://unrelated.example',params:[]}),
   rpc('kaspacom.browse',{kind:'krc721',search:'NFT'}),
  ]);
 },address);
 assert(results.slice(0,4).every(r=>/At Supertypo’s request/.test(r.error)));
 assert.deepEqual(results[4].result,[]);
 assert.match(results[5].error,/GothDAG/);
 assert.deepEqual(results[6].result?.orders?.map(row=>row.isDecentralized),[false,true]);
 assert.equal(writes,0);
 await context.close();
 console.log((engine===webkit?'WebKit':'Chromium')+': packaged PWA shows dot.k freeze, reads names, lists both escrow and PSKT NFTs, blocks write RPCs and rejects non-GothDAG Wyrm requests without any broadcast.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
