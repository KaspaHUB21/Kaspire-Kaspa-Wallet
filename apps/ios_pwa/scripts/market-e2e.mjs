import assert from 'node:assert/strict';
import {checkDelistingUI} from './delisting-ui-e2e.mjs';
import {checkKnsAssetsUI} from './kns-assets-ui-e2e.mjs';
import {checkNftAssetsUI} from './nft-assets-ui-e2e.mjs';
export async function checkMarket({page,context,password,address,screenshot}){
 const calls=[];let blockOld;
 const order=(n,krc20=false)=>({orderId:'fixture-'+n,ticker:krc20?'UIFIXTURE':'FIXCOL',...(krc20?{}:{tokenId:String(n)}),status:'LISTED_FOR_SALE',totalPrice:krc20?64.03:2,quantity:krc20?69:1,currentFee:.05,sellerWalletAddress:address,rarityRank:n});
 await context.route('https://kaspire.kaslab.space/kaspacom-market-test-v1/**',async route=>{
  const request=route.request(),url=new URL(request.url());calls.push({path:url.pathname,query:Object.fromEntries(url.searchParams)});
  const end=url.pathname.split('/').at(-1);let body;
  if(end==='catalog')body={items:[{ticker:url.searchParams.get('kind')==='krc20'?'UIFIXTURE':'FIXCOL',price:2,totalHolders:3}],totalCount:1,nextOffset:null};
  else if(end==='traits')body={traitOptions:{Background:['Blue','Gold']}};
  else if(end==='summary')body={floorPrice:2};
  else if(end==='browse'){
   const offset=Number(url.searchParams.get('offset')??0);if(url.searchParams.get('search')==='SLOWOLD'){await new Promise(resolve=>{blockOld=resolve;});body={orders:[{...order(99),ticker:'SLOWOLD'}],totalCount:1};}
   else body=url.searchParams.has('traits')?{orders:[order(1)],totalCount:1}:{orders:Array.from({length:offset?2:10},(_,i)=>order(offset+i+1,url.pathname.includes('/krc20/'))),totalCount:12};
  }else if(end==='challenge'){const data=request.postDataJSON();body={message:'Local marketplace authentication fixture for '+data.address,nonce:'local-fixture'};}
  else if(end==='authenticate')body={token:'local-fixture-session',expiresAt:Date.now()+3600000};
  else if(end==='history'){const role=url.searchParams.get('role');body={orders:[{...order(1),ticker:role==='buyer'?'BOUGHT':role==='sales'?'SOLD':'OWNED',status:role==='seller'?'LISTED_FOR_SALE':'COMPLETED'}],totalCount:1};}
  else if(/^fixture-\d+$/.test(end))body=order(Number(end.slice(8)),url.pathname.includes('/krc20/'));
  else throw Error('Unexpected marketplace fixture request '+url.pathname);
  return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
 });
 await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await page.locator('.dashboard-actions').getByRole('button',{name:'K-Agora',exact:true}).tap();await page.getByRole('button',{name:/KaspaCom Marketplace/}).tap();
 await page.getByRole('button',{name:'View collection',exact:true}).tap();await page.locator('.market-browser .card').filter({hasText:'FIXCOL #1'}).first().waitFor();assert.equal(await page.locator('.market-browser>.card').filter({has:page.getByText('FIXCOL #1',{exact:true})}).getByText('Quantity',{exact:true}).count(),0);
 const filters=page.getByText('Trait filters',{exact:true});await filters.tap();const background=page.getByText('Background',{exact:true}).locator('..').locator('select');await background.selectOption('Gold');await page.waitForFunction(()=>document.querySelectorAll('.market-browser>.card').length<10);
 await page.getByText('Sort offers',{exact:true}).locator('..').locator('select').selectOption('rankLow');await page.getByRole('button',{name:'Clear trait filters',exact:true}).tap();await page.getByRole('button',{name:'Load more',exact:true}).waitFor();await page.getByRole('button',{name:'Load more',exact:true}).tap();
 await page.getByText('FIXCOL #12',{exact:true}).waitFor();assert.equal(await page.getByText('FIXCOL #1',{exact:true}).count(),1);
 assert(calls.some(row=>row.path.endsWith('/browse')&&row.query.traits==='{"Background":"Gold"}'));assert(calls.some(row=>row.query.sort==='rankLow'));assert(calls.some(row=>row.query.offset==='10'));
 await screenshot(page,'market-filtered-pages');await page.getByRole('button',{name:'View order',exact:true}).first().tap();await page.getByRole('dialog').getByRole('heading',{name:'FIXCOL #1',exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Cancel listing',exact:true}).waitFor();await screenshot(page,'kaspacom-order');await page.getByRole('dialog').getByRole('button',{name:'Back',exact:true}).tap();
 // An old slow search must never replace the newest filtered page.
 const search=page.getByLabel('NFT collection ticker',{exact:true});await search.fill('SLOWOLD');await page.getByRole('button',{name:'Search',exact:true}).tap();await page.waitForFunction(()=>document.querySelector('[role=status]')?.textContent?.includes('Loading marketplace'));
 await search.fill('FIXCOL');await page.getByRole('button',{name:'Search',exact:true}).tap();await page.getByText('FIXCOL #1',{exact:true}).waitFor();blockOld?.();await page.waitForTimeout(80);assert.equal(await page.getByText('SLOWOLD #99',{exact:true}).count(),0);
 await page.getByRole('tab',{name:'My orders',exact:true}).tap();
 await page.getByRole('dialog').getByRole('heading',{name:'Authenticate KaspaCom',exact:true}).waitFor();await page.getByLabel('Wallet password',{exact:true}).fill(password);await page.getByRole('button',{name:'Authorize signature',exact:true}).tap();await page.getByText('OWNED #1',{exact:true}).waitFor();
 await page.getByRole('tab',{name:'Purchases',exact:true}).tap();await page.getByText('BOUGHT #1',{exact:true}).waitFor();await page.getByRole('tab',{name:'Sales',exact:true}).tap();await page.getByText('SOLD #1',{exact:true}).waitFor();
 assert.deepEqual(new Set(calls.filter(row=>row.path.endsWith('/history')).map(row=>row.query.role)),new Set(['seller','buyer','sales']));
 await screenshot(page,'market-history');
 // Owned assets are not sale orders: no invented quantity/status placeholders.
 await page.getByRole('tab',{name:'KRC-20',exact:true}).tap();await page.getByRole('tab',{name:'My assets',exact:true}).tap();await page.getByRole('button',{name:'List on KaspaCom',exact:true}).first().tap();
 const listing=page.getByRole('dialog');await listing.getByRole('heading',{name:'List UIFIXTURE',exact:true}).waitFor();await listing.getByText('Available: 1,250 UIFIXTURE',{exact:true}).waitFor();await listing.getByText('Floor Price: 2 KAS / UIFIXTURE',{exact:true}).waitFor();
 assert.equal(await listing.getByText('Unavailable',{exact:true}).count(),0);assert.equal(await listing.getByText('Status',{exact:true}).count(),0);
 await listing.getByLabel('Token amount',{exact:true}).fill('69');await listing.getByLabel('Price per token in KAS',{exact:true}).fill('0,928');assert.equal(await listing.getByLabel('Total price in KAS',{exact:true}).inputValue(),'64.03');assert.equal(await listing.getByLabel('Total price in KAS',{exact:true}).getAttribute('readonly'),'');
 await listing.getByText(/Actual price: 0.92797101 KAS/).waitFor();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await page.waitForTimeout(250);await screenshot(page,'kaspacom-list-krc20');
 await listing.getByLabel('Token amount',{exact:true}).fill('21,5');assert.equal(await listing.getByLabel('Total price in KAS',{exact:true}).inputValue(),'19.95');await listing.getByLabel('Price per token in KAS',{exact:true}).fill('1,000.5');assert(await listing.getByRole('button',{name:'Review listing',exact:true}).isDisabled());
 await listing.getByRole('button',{name:'Cancel',exact:true}).tap();assert(!calls.some(row=>row.path.endsWith('/orders')||row.path.endsWith('/submit')));
 await page.getByRole('tab',{name:'Browse',exact:true}).tap();await page.getByRole('button',{name:'View token',exact:true}).tap();await page.locator('.krc20-market-order').first().waitFor();assert.equal(await page.locator('.krc20-market-order').first().locator('img').getAttribute('src'),'https://kaspire.kaslab.space/api/token-logos/krc20/uifixture');await page.locator('.krc20-market-order').first().getByText('0.92797101 KAS / UIFIXTURE',{exact:true}).waitFor();await page.locator('.krc20-market-order').first().scrollIntoViewIfNeeded();await page.waitForTimeout(250);await screenshot(page,'kaspacom-krc20-orders');
 await page.getByRole('button',{name:'View order',exact:true}).first().tap();await page.getByRole('dialog').getByRole('heading',{name:'UIFIXTURE',exact:true}).waitFor();await page.getByRole('dialog').getByText('0.05 KAS',{exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Cancel listing',exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Back',exact:true}).tap();
 await checkDelistingUI({page,context,password,address,screenshot});
 await checkKnsAssetsUI({page,context,address,screenshot});
 await checkNftAssetsUI({page,context,address,screenshot});
 console.log('Actual package marketplace fixtures: Android-style listing/order dialogs, owned balances, floor prefill, exact comma/point totals, no fake order placeholders, catalogue, filters, paging, stale responses and authenticated history passed.');
 await context.unroute('https://kaspire.kaslab.space/kaspacom-market-test-v1/**');
}
