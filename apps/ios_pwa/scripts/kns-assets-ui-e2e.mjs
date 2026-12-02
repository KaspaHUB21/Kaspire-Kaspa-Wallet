import assert from 'node:assert/strict';
export async function checkKnsAssetsUI({page,context,address,screenshot}){
 const assetId='c'.repeat(64)+'i0',freeId='e'.repeat(64)+'i0',externalId='f'.repeat(64)+'i0',history=[];let unavailable=false;
 const names=[{asset:'listed-fixture.kas',assetId,status:'listed'},{asset:'free-fixture.kas',assetId:freeId,status:'default'},{asset:'external-fixture.kas',assetId:externalId,status:'listed'}];
 const row={orderId:'kns-ui-fixture',name:'listed-fixture.kas',assetId,status:'LISTED_FOR_SALE',sellerWalletAddress:address,totalPrice:12.34,currentFee:0.1};
 const json=(route,body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
 const domains=route=>json(route,{data:{assets:names,pagination:{totalPages:1}}});
 const endpoint=async route=>{const request=route.request(),url=new URL(request.url());
  assert.equal(request.method(),'GET','Opening a KNS listing must not sign, fund or publish anything');
  if(url.pathname.endsWith('/kns/history')){const offset=Number(url.searchParams.get('offset'));history.push(offset);if(unavailable)return json(route,{error:'KNS order lookup fixture unavailable'},503);return json(route,{orders:offset===0?[{...row,assetId:'d'.repeat(64)+'i0'},{...row,sellerWalletAddress:'another-wallet'}]:[row],totalCount:3});}
  if(url.pathname.endsWith('/kns/orders/kns-ui-fixture'))return json(route,row);
  return route.fallback();
 };
 await context.route('https://api.knsdomains.org/mainnet/api/v1/assets?*',domains);
 await context.route('https://kaspire.kaslab.space/kaspacom-market-test-v1/kns/**',endpoint);
 try{
  await page.getByRole('tab',{name:'KNS',exact:true}).tap();await page.getByRole('tab',{name:'My assets',exact:true}).tap();
  const card=name=>page.locator('.market-browser>.card').filter({has:page.getByText(name,{exact:true})});
  await card('listed-fixture.kas').getByRole('button',{name:'Delist on KaspaCom',exact:true}).waitFor();
  for(const name of ['listed-fixture.kas','free-fixture.kas','external-fixture.kas']){assert.equal(await card(name).getByText('Balance',{exact:true}).count(),0);assert.equal(await card(name).getByText('Unavailable',{exact:true}).count(),0);}
  assert.equal(await card('listed-fixture.kas').getByRole('button',{name:'List on KaspaCom',exact:true}).count(),0);
  await card('free-fixture.kas').getByRole('button',{name:'List on KaspaCom',exact:true}).waitFor();await screenshot(page,'kns-owned-status-actions');
  await card('listed-fixture.kas').getByRole('button',{name:'Delist on KaspaCom',exact:true}).tap();
  const detail=page.getByRole('dialog');await detail.getByRole('heading',{name:'listed-fixture.kas',exact:true}).waitFor();await detail.getByRole('button',{name:'Cancel listing',exact:true}).waitFor();
  assert.equal(await detail.getByText('Quantity',{exact:true}).count(),0);assert.equal(await detail.getByText('Balance',{exact:true}).count(),0);assert.deepEqual(history,[0,2]);
  await screenshot(page,'kns-delist-existing-order');await detail.getByRole('button',{name:'Back',exact:true}).tap();
  await card('free-fixture.kas').getByRole('button',{name:'List on KaspaCom',exact:true}).tap();await page.getByRole('dialog').getByRole('heading',{name:'List free-fixture.kas',exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).tap();
  await card('external-fixture.kas').getByRole('button',{name:'Delist on KaspaCom',exact:true}).tap();await page.getByRole('alert').filter({hasText:'no matching active KaspaCom order'}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);
  unavailable=true;await card('listed-fixture.kas').getByRole('button',{name:'Delist on KaspaCom',exact:true}).tap();await page.getByRole('alert').filter({hasText:'KNS order lookup fixture unavailable'}).waitFor();await card('listed-fixture.kas').getByRole('button',{name:'Delist on KaspaCom',exact:true}).waitFor();assert.equal(await card('listed-fixture.kas').getByRole('button',{name:'List on KaspaCom',exact:true}).count(),0);
  console.log('ACTUAL KNS UI: no balance/quantity placeholders; listed name opens exact own order with Cancel listing; unlisted name opens listing form; paged lookup rejects same-name/foreign-owner orders; missing/external/offline orders never open a new listing or submit a payment.');
 }catch(error){console.error('Local KNS UI fixture state:',await page.locator('.market-browser').innerText());throw error;}finally{await context.unroute('https://api.knsdomains.org/mainnet/api/v1/assets?*',domains);await context.unroute('https://kaspire.kaslab.space/kaspacom-market-test-v1/kns/**',endpoint);}
}
