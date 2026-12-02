import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
import {androidExplorerFiles} from './explorer-assets.mjs';
export async function checkExplorer({page,context,root,screenshot}){
 for(const [name,hash]of Object.entries(androidExplorerFiles))assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,'assets/explorer',name))).digest('hex'),hash,'Built Android asset changed: '+name);
 const reads=JSON.parse(fs.readFileSync('/fixtures/reads.json')),traits=JSON.parse(fs.readFileSync('/fixtures/traits.json')),dags=JSON.parse(fs.readFileSync('/fixtures/dag.json')),block=JSON.parse(fs.readFileSync('/fixtures/dag-block.json')),blockTx=JSON.parse(fs.readFileSync('/fixtures/block-tx.json'));
 // CDP retargets compatibility mouse events incorrectly in cross-process touch frames; WebKit runs native touch, Chromium runs native mouse. No synthetic React callbacks.
 const activate=locator=>process.env.PWA_TEST_ENGINE==='webkit'?locator.tap():locator.click();
 const requests=[];let slow='',failure='',dagFailure=false,tokenDelay=false;
 const recipient='kaspa:qpggen9gzsld5fcum629302zc3taref6svrucf705kp2uakpds4jg00n2cx7n';
 const kccId='82795baa15d4082978aeac0718dbb2b07b79119e9181a322dbca3620b40a46fe',kasId='e7cf59b3fc9f276a5a2fbd534ac11b9d47725bb1881391179d3a90b9953c4f67';
 const covenant='82f033aed87d6eb39f509b51b1c817a49e0b07c4789b619cab08d4c8fb82d18e',symbol='KASPIREISTHEBESTKASPAWALLET';
 const tokenRow={id:'kcc20:'+covenant+':'+kccId+':'+recipient,transaction_id:kccId,token_id:'kcc20-'+covenant,token_symbol:symbol,
  timestamp:'2026-12-01T18:44:11.693Z',raw_amount:'210000000000',token_decimals:8,wallet_direction:'in',type:'transfer',amount:2100};
 const json=value=>({status:200,body:JSON.stringify(value)});
 const handler=async route=>{
  const req=route.request(),u=new URL(req.url()),match=u.pathname.match(/^\/explorer-read\/(token|nexus|node|ins)(\/.*)$/);assert(match);const pathname=decodeURI(match[2]);requests.push({method:req.method(),path:pathname,query:u.search,body:req.postData(),headers:req.headers()});
  assert(!req.headers().authorization&&!req.headers().cookie,'Explorer must not forward credentials');
  let result=reads.find(r=>{const x=new URL(r.url);return decodeURI(x.pathname)===pathname&&x.search===u.search;})??reads.find(r=>decodeURI(new URL(r.url).pathname)===pathname)??{status:503,body:JSON.stringify({error:'Fixture source unavailable'})};
  if(pathname==='/api/collections/resolve'){const ticker=req.postDataJSON().query.replace(/[^a-z0-9]/gi,'').toUpperCase();result={status:200,body:JSON.stringify({collectionId:ticker.toLowerCase(),ticker,displayName:ticker})};}
  if(pathname.endsWith('/traits'))result={status:200,body:JSON.stringify(traits)};
  if(pathname==='/api/explorer/blockdag'){const d=structuredClone(dags[0]),shift=Date.now()-d.serverTime;d.serverTime+=shift;d.lastBlockAt+=shift;for(const b of d.blocks)b.observedAt+=shift;result=dagFailure?{status:503,body:'Read source unavailable'}:{status:200,body:JSON.stringify(d)};}
  if(pathname===new URL(block.url).pathname)result=block;
  if(pathname==='/api/local-node/transactions/'+blockTx.id)result=u.searchParams.get('blockHash')===blockTx.blockHash?blockTx.withBlock:blockTx.withoutBlock;
  const decoded=decodeURIComponent(pathname);
  if(decoded==='/api/wallet/krc20/'+recipient+'/tx'&&u.searchParams.get('standard')==='kcc20'){
   if(tokenDelay)await new Promise(r=>setTimeout(r,1600));
   const page=u.searchParams.get('cursor')==='50'?[tokenRow,{...tokenRow,transaction_id:'9'.repeat(64),timestamp:'2026-11-30T12:00:00Z'}]:[tokenRow];
   result=json({source_mode:'PARTIAL',data:{transactions:page,next_cursor:u.searchParams.has('cursor')?null:'50'}});
  }
  if(decoded==='/api/local-node/addresses/'+recipient+'/balance')result=json({balance:100000000});
  if(decoded==='/api/local-node/addresses/'+recipient+'/full-transactions')result=json([{transaction_id:kasId,block_time:1796150661437,is_accepted:true,inputs:[],outputs:[{script_public_key_address:recipient,amount:100000000}]}]);
  if(failure&&pathname.includes(failure))result={status:503,body:JSON.stringify({error:'Source temporarily unavailable'})};
  if(slow&&pathname.includes(slow))await new Promise(r=>setTimeout(r,1600));
  await route.fulfill({status:result.status,contentType:'application/json',body:result.body}).catch(()=>{});
 };
 await context.route('**/explorer-read/**',handler);
 const imageFixture=route=>route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="60" height="120" fill="#f80080"/><rect x="60" width="60" height="120" fill="#00a0ff"/></svg>'});
 await context.route('https://kaspanftnexus.com/api/nft-images/**',imageFixture);
 await context.route('https://kaspire.kaslab.space/api/token-logos/krc20/**',imageFixture);
 const theme=await page.locator('html').getAttribute('data-theme');
 try{
  await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await page.locator('.dashboard-actions').getByRole('button',{name:'Explorer',exact:true}).tap();
  const f=page.frameLocator('iframe[title="Kaspire Explorer"]');await f.getByRole('heading',{name:'Explore the Kaspa Network',exact:true}).waitFor({timeout:25000});assert.equal(await page.getByRole('navigation',{name:'Wallet navigation'}).count(),0);
  const frame=page.frames().find(frame=>frame.url().includes('/assets/explorer/host.html'));assert(frame);
  await activate(f.getByRole('button',{name:'Explorer menu',exact:true}));await f.getByRole('navigation',{name:'Explorer navigation',exact:true}).waitFor();await activate(f.getByRole('button',{name:'Explorer menu',exact:true}));
  const nav=async p=>{await frame.evaluate(p=>location.hash='#'+p,p);};
  assert.equal(await page.locator('iframe').getAttribute('sandbox'),'allow-scripts');
  assert.equal(await frame.evaluate(()=>{try{return parent.localStorage.getItem('kaspire.react.theme')}catch{return 'isolated'}}),'isolated');
  assert.equal(await frame.evaluate(()=>{try{parent.document.body;return false}catch{return true}}),true);
  assert.equal(await frame.evaluate(()=>localStorage.getItem('kaspire.react.theme')),null);
  assert.equal(await frame.evaluate(()=>typeof window.kaspa), 'undefined');
  const before=requests.length;await frame.evaluate(()=>window.ExplorerRead.postMessage(JSON.stringify({id:'999999',method:'POST',url:'https://kaspire.kaslab.space/api/local-node/transactions',body:'{}'})));await page.waitForTimeout(100);assert.equal(requests.length,before,'Signing/broadcast target must not reach the proxy');
  for(const mode of ['price','hashrate']){await f.locator('[data-kaspa-chart='+mode+'] [data-chart-line]').waitFor();assert(await f.locator('[data-kaspa-chart='+mode+'] [data-chart-tick]').count()>=3);}
  await f.locator('[data-kaspa-chart=price] [data-chart-plot]').dispatchEvent('pointermove',{pointerType:'mouse',clientX:120,clientY:120});
  const palette={cosmic:['#85e5ef','#020415'],neptune:['#7ef4e7','#031d29'],glacier:['#087f86','#e7f2f7'],hub21:['#ffd779','#100f0b'],emerald:['#35f2a0','#020d08'],amethyst:['#c073ff','#0d0515'],sakura:['#ff4fb3','#1b0714'],crimson:['#ff4e62','#150405'],phoenix:['#ff9d36','#160a02'],cypherpunk:['#39ff14','#000000'],paperwhite:['#181818','#ededed'],midnight:['#49eacb','#050a0d']};
  for(const name of Object.keys(palette)){
   await page.evaluate(([t,p])=>{document.documentElement.dataset.theme=t;document.documentElement.style.setProperty('--accent',p[0]);document.documentElement.style.setProperty('--background',p[1]);},[name,palette[name]]);await frame.waitForFunction(t=>document.documentElement.dataset.kaspireTheme===t,name);
   assert.equal(await page.locator('.explorer-host-header').evaluate(e=>e.getBoundingClientRect().height),56,'Native Android toolbar height: '+name);
   if(name==='cosmic')assert.equal(await frame.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--kaspa-muted').trim()),'190 205 229','Android Cosmic detailText');
   for(const width of [320,390,768]){await page.setViewportSize({width,height:844});await frame.waitForFunction(w=>innerWidth===w,width);assert(await frame.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Explorer home overflow '+name+' '+width);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}
   if(['cosmic','neptune','glacier','hub21','paperwhite'].includes(name)){await page.setViewportSize({width:390,height:844});await frame.waitForFunction(()=>innerWidth===390);await screenshot(page,'explorer-home-'+name);}
  }
  await page.setViewportSize({width:390,height:844});await frame.waitForFunction(()=>innerWidth===390);await activate(f.getByRole('button',{name:'Explorer menu',exact:true}));await f.getByRole('navigation',{name:'Explorer navigation',exact:true}).waitFor();assert.deepEqual(await f.locator('nav a').allTextContents(),['Explore','Live BlockDAG','Favorites','KCC20','KRC20','KRC721','KNS/dotK']);await activate(f.getByRole('link',{name:'KRC20',exact:true}));await f.getByRole('heading',{name:'KRC20 Explorer',exact:true}).waitFor();
  await nav('/token/krc20-kasbtc');await f.getByRole('heading',{name:'KASBTC',exact:true}).waitFor();await activate(f.getByRole('button',{name:/favorite/i}).first());await nav('/favorites');await f.getByText('KASBTC',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Back to Kaspire',exact:true}).tap();await page.locator('.dashboard-actions').getByRole('button',{name:'Explorer',exact:true}).tap();await f.getByRole('heading',{name:'Explore the Kaspa Network',exact:true}).waitFor();
  // Refresh the Playwright frame handle after reopening. All subsequent navigation goes through the real menu/hash router.
  const current=()=>page.frames().find(frame=>frame.url().includes('/assets/explorer/host.html'));
  const go=async p=>{await current().evaluate(p=>location.hash='#'+p,p);};
  await go('/favorites');await f.getByText('KASBTC',{exact:true}).first().waitFor();await activate(f.getByRole('link',{name:'Back to explorer',exact:true}));await f.getByRole('heading',{name:'Explore the Kaspa Network',exact:true}).waitFor();
  for(const p of ['/l2','/combined','/portfolio']){await go(p);await current().waitForFunction(()=>location.hash==='#/');}
  const cid='7a98370c0d6b037c28089d7b77cd8229120804cb416ef592ddb99e23820544e4';await go('/kcc20/'+cid);await f.getByRole('heading',{name:'KRON',exact:true}).waitFor();for(const label of ['Holders','Transactions','Recent DEX Trades']){await activate(f.getByRole('button',{name:label,exact:true}));assert.equal(await f.locator('[data-kcc20-desktop]').count(),0);assert(await current().evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}await screenshot(page,'explorer-kcc20');
  await go('/collection/kasgoths?sort=rarityRank');await f.locator('.nft-card').first().waitFor();assert.deepEqual((await f.locator('.nft-card b').allTextContents()).slice(0,3).map(t=>t.split('#').at(-1)),['21','420','13']);await f.getByText('Rarity rank: Legendary',{exact:true}).first().waitFor();await activate(f.locator('details>summary').first());await f.getByText('Archetype',{exact:true}).waitFor();assert(await f.locator('[data-nft-note].kaspa-panel').count());assert(await f.locator('[data-nft-pagination].kaspa-panel').count());await screenshot(page,'explorer-nft');
  await f.locator('[data-nft-image]').first().evaluate(async image=>{await image.decode();if(!image.naturalWidth)throw Error('NFT preview did not load through the sandbox policy.');});
  const address='kaspa:qraed0llukpgfvnnhsctmrsrm4m9vkeqyvg6ek82vtq7gmh99c8qcz9atrgz6';slow='full-transactions';await go('/wallet/krc20/'+encodeURIComponent(address));await f.getByText('Kaspa balance',{exact:true}).waitFor();assert(!/No transactions on this page/.test(await f.locator('body').innerText()));await f.locator('.chain-row').first().waitFor();slow='';assert.equal(await f.locator('.chain-row').count(),20);await screenshot(page,'explorer-wallet');
  failure='full-transactions';await go('/');await f.getByRole('heading',{name:'Explore the Kaspa Network',exact:true}).waitFor();await go('/wallet/krc20/'+encodeURIComponent(address));await f.getByText(/Kaspa data unavailable/).waitFor();assert(!/No transactions on this page/.test(await f.locator('body').innerText()));failure='';
  tokenDelay=true;await go('/wallet/krc20/'+encodeURIComponent(recipient));
  const kasRow=f.locator('[data-wallet-activity-tx="'+kasId+'"]'),kccRow=f.locator('[data-wallet-activity-tx="'+kccId+'"]');
  await kasRow.getByText('↓ +1 KAS',{exact:true}).waitFor();assert.equal(await kccRow.count(),0,'KAS is available before the slow token source');
  await kccRow.getByText('↓ +2,100 '+symbol,{exact:true}).waitFor();tokenDelay=false;
  assert.equal(await kccRow.getByRole('link',{name:kccId,exact:true}).getAttribute('href'),'#/tx/'+kccId);
  await activate(f.getByRole('button',{name:'Load older KCC20 transfers',exact:true}));await f.locator('[data-wallet-activity-tx="'+ '9'.repeat(64)+'"]').waitFor();assert.equal(await kccRow.count(),1);
  await activate(f.getByRole('button',{name:'KCC20',exact:true}));await kccRow.getByText('↓ +2,100 '+symbol,{exact:true}).waitFor();
  assert.equal(await kasRow.count(),0);
  console.log('Exact 2,100 KCC20 recipient regression: slow independent sources, correct tx link, deduplicated paging and KCC20 tab passed.');
  await go('/blockdag');await f.locator('[data-dag-status]').filter({hasText:'Live'}).waitFor();await f.locator('canvas').waitFor();await activate(f.locator('[data-recent-block]').first());await activate(f.getByRole('link',{name:'Open block details',exact:true}));await f.getByRole('heading',{name:'Kaspa block',exact:true}).waitFor();await activate(f.locator('a[href*="/tx/"]').first());await f.getByRole('heading',{name:'Transaction',exact:true}).waitFor();await page.getByRole('button',{name:'Back',exact:true}).tap();await f.getByRole('heading',{name:'Kaspa block',exact:true}).waitFor();
  await go('/blockdag');await f.locator('[data-dag-status]').filter({hasText:'Live'}).waitFor();dagFailure=true;await f.locator('[data-dag-status]').filter({hasText:'Reconnecting'}).waitFor();assert(await f.locator('canvas').count(),'Real last observed blocks remain on provider failure');dagFailure=false;
  await page.getByRole('button',{name:'Back to Kaspire',exact:true}).tap();await page.locator('.dashboard-actions').getByRole('button',{name:'Explorer',exact:true}).tap();await f.getByRole('heading',{name:'Explore the Kaspa Network',exact:true}).waitFor();await page.getByRole('button',{name:'Back',exact:true}).tap();await page.getByRole('navigation',{name:'Wallet navigation'}).waitFor();
  assert(requests.some(r=>r.method==='POST'&&r.path==='/api/collections/resolve'));assert(requests.every(r=>['GET','POST'].includes(r.method)));assert(requests.every(r=>!r.path.includes('/wallet/igra/')&&!r.path.includes('/wallet/kasplex/')));
  console.log('Built exact Android Explorer: opaque wallet isolation; real bounded read bridge; charts, 12 themes/320–768px, menu, favorites/reopening, KCC20 cards, NFT Legendary/traits, slow/failing wallet history, BlockDAG/block/TX/back and direct exit passed.');
 }finally{await context.unroute('**/explorer-read/**',handler);await context.unroute('https://kaspanftnexus.com/api/nft-images/**',imageFixture);await context.unroute('https://kaspire.kaslab.space/api/token-logos/krc20/**',imageFixture);await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.setViewportSize({width:390,height:844});}
}
