import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
const boxLimit=height=>height*.65;
export async function checkPaperwhite(page,screenshot,context){
 const owner=address=>{const alphabet='qpzry9x8gf2tvdw0s3jn54khce6mua7l',values=[...address.split(':')[1]].slice(0,-8).map(c=>alphabet.indexOf(c));let bits=0,value=0;const bytes=[];for(const n of values){value=(value<<5)|n;bits+=5;while(bits>=8){bits-=8;bytes.push((value>>bits)&255);value&=(1<<bits)-1;}}return Buffer.from(bytes.slice(1)).toString('hex');};
 const handler=route=>{const req=route.request(),url=new URL(req.url()),p=url.pathname;if(req.method()!=='GET')return route.fallback();let body;
  if(p.endsWith('/balance'))body={balance:4564955680000};
  else if(p.endsWith('/utxos')){const address=decodeURIComponent(p.split('/').at(-2));if(!address.startsWith('kaspa:'))return route.fallback();body=[{address,outpoint:{transactionId:'a'.repeat(64),index:0},utxoEntry:{amount:4564955680000,scriptPublicKey:{version:0,scriptPublicKey:'20'+owner(address)+'ac'},blockDaaScore:1,isCoinbase:false}}];}
  else if(p.endsWith('/fee-estimate'))body={priorityBucket:{feerate:100}};
  else if(p.endsWith('/info/price'))body={price:0.025541367};
  else return route.fallback();
  return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
 };
 await context.route('**/*',handler);
 try{
 await page.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).tap();await page.locator('.qr').waitFor();await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await page.getByText('45,649.5568',{exact:false}).first().waitFor();
 for(const width of [320,390,430,768,1100]){
  await page.setViewportSize({width,height:width===1100?620:844});await page.evaluate(()=>{document.querySelector('.app-content').scrollTop=0;return document.fonts.ready;});
  await page.waitForFunction(()=>{const n=document.querySelector('.wallet-balance .balance'),s=getComputedStyle(n);return n.firstElementChild.getBoundingClientRect().width<=n.clientWidth-parseFloat(s.paddingRight)-parseFloat(s.paddingLeft)+1;});
  const layout=await page.evaluate(()=>{
   const card=document.querySelector('.wallet-balance'),mark=document.querySelector('.paperwhite-logo'),nav=document.querySelector('.bottom-nav'),hero=document.querySelector('.paperwhite-landscape-header');
   const landscape=document.querySelector('.paperwhite-landscape-balance'),ink=landscape.getBoundingClientRect(),box=card.getBoundingClientRect();return {landscape:{width:ink.width,height:ink.height,cardWidth:box.width,cardHeight:box.height,bottom:ink.bottom,cardBottom:box.bottom,view:landscape.getAttribute('viewBox'),fit:landscape.getAttribute('preserveAspectRatio'),mask:getComputedStyle(landscape).maskImage||getComputedStyle(landscape).webkitMaskImage},overflow:document.documentElement.scrollWidth>innerWidth,font:getComputedStyle(card).fontFamily,filter:getComputedStyle(document.querySelector('.app-shell')).filter,wordmark:getComputedStyle(document.querySelector('.brand-image')).maskImage||getComputedStyle(document.querySelector('.brand-image')).webkitMaskImage,logo:getComputedStyle(mark).maskImage||getComputedStyle(mark).webkitMaskImage,grain:getComputedStyle(card).backgroundImage,art:hero.querySelector('image').getAttribute('href'),hero:hero.getBoundingClientRect().height,footer:getComputedStyle(document.querySelector('.paperwhite-landscape-footer')).display,nav:nav.getBoundingClientRect().bottom,visibleInventory:getComputedStyle(document.querySelector('.wallet-inventory')).display,headerButtons:[...document.querySelectorAll('.home-header button')].map(b=>b.getBoundingClientRect().width)};
  });
  assert(!layout.overflow);assert.match(layout.font,/Georgia/);assert.match(layout.filter,/grayscale\(1\)/);assert.match(layout.wordmark,/kaspire_wordmark\.png/);assert.match(layout.logo,/kaspire_app_icon_v4\.png/);assert.match(layout.grain,/paper-grain\.svg/);assert.match(layout.art,/paper-art\.png/);assert(layout.hero>=65);assert.equal(layout.footer,'block');assert(layout.nav<=844);assert.equal(layout.visibleInventory,'none');assert(layout.headerButtons.every(w=>w>=32));
  const tap=await page.locator('.bottom-nav button').first().evaluate(e=>getComputedStyle(e).webkitTapHighlightColor);assert.match(tap,/rgba?\(0, 0, 0(?:,|\))/,'Tap feedback must also be monochrome');
  const ink=layout.landscape;assert.equal(ink.view,'180 1135 818 310');assert.equal(ink.fit,'xMaxYMax meet');assert(Math.abs(ink.width/ink.height-818/310)<.04,'Landscape must keep its original proportions');assert(ink.height>=65&&ink.height<boxLimit(ink.cardHeight),'Full mountain fits without enlarging the balance card');assert(ink.width<=ink.cardWidth);assert(ink.bottom<=ink.cardBottom+2);assert.match(ink.mask,/gradient/);
  if(width===320||width===390||width===1100)await screenshot(page,'paperwhite-balance-expanded-'+width);
  if(width===390||width===1100)await screenshot(page,'paperwhite-home-'+width);
 }
 await page.setViewportSize({width:390,height:844});
 const image=PNG.sync.read(await page.screenshot());let colored=0;
 for(let i=0;i<image.data.length;i+=4)if(Math.max(image.data[i],image.data[i+1],image.data[i+2])-Math.min(image.data[i],image.data[i+1],image.data[i+2])>2)colored++;
 assert.equal(colored,0,'Every rendered Paperwhite pixel must be achromatic, including artwork and token images');
 const inventory=page.getByRole('button',{name:'Assets & Names',exact:true});await inventory.tap();assert.equal(await inventory.getAttribute('aria-expanded'),'true');await page.locator('.wallet-assets').waitFor({state:'visible'});await inventory.tap();assert.equal(await inventory.getAttribute('aria-expanded'),'false');
 await page.getByRole('button',{name:'Hide balances',exact:true}).tap();assert.match(await page.locator('.balance-value').innerText(),/••••/);await page.getByRole('button',{name:'Show balances',exact:true}).tap();
 await page.getByRole('navigation').getByRole('button',{name:'Receive',exact:true}).tap();await page.locator('.qr').waitFor();const address=await page.locator('.receive-address .mono').innerText();await screenshot(page,'paperwhite-receive');
 await page.getByRole('navigation').getByRole('button',{name:'Send',exact:true}).tap();await page.getByLabel('Address / KNS / .k name',{exact:true}).fill(address);await page.getByLabel('Amount',{exact:true}).fill('1');await page.getByRole('button',{name:'Review transaction',exact:true}).tap();
 const dialog=page.getByRole('dialog',{name:'Review transfer',exact:true});await dialog.waitFor();assert.match(await dialog.evaluate(e=>getComputedStyle(e).filter),/grayscale\(1\)/);assert.match(await dialog.locator('.card').first().evaluate(e=>getComputedStyle(e).backgroundImage),/paper-grain\.svg/);await screenshot(page,'paperwhite-review');await dialog.getByRole('button',{name:'Close dialog'}).tap();
 await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).tap();await screenshot(page,'paperwhite-settings');await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();
 console.log('Paperwhite balance expansion: full peak/landscape window, original proportions, soft edge masks, unchanged card/text/logo and 320–1100px layouts passed.');
 console.log('Paperwhite actual package: original brand masks, paper grain, both ink landscapes, all rendered pixels achromatic, serif controls, 320–1100px amounts/navigation, assets disclosure, privacy, receive QR and real unsigned native review passed. No signing or payments.');
 }finally{await context.unroute('**/*',handler);}
}
