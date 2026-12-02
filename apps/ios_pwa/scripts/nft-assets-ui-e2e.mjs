import assert from 'node:assert/strict';
export async function checkNftAssetsUI({page,context,address,screenshot}){
 const agoraId='a'.repeat(64),comId='b'.repeat(64);
 const nfts=[{tick:'21MCOVEN',tokenId:'21',status:{state:'listed',listingTxId:agoraId}},{tick:'FIXCOL',tokenId:'7',status:{state:'listed',listingTxId:comId}},{tick:'FIXCOL',tokenId:'8',status:{state:'default'}}];
 const offer={ticker:'21MCOVEN',tokenId:'21',seller:address,status:'active',listingTransactionId:agoraId,priceSompi:1234000000,rarityRank:17,traits:{Background:'Blue',Skin:'Pink Duck',Clothes:'Four Coat'},traitRarity:{Background:2.5}};
 const com={orderId:'nft-ui-fixture',ticker:'FIXCOL',tokenId:'7',sellerWalletAddress:address,status:'LISTED_FOR_SALE',psktTransactionId:comId,totalPrice:12.34,currentFee:0.1,rarityRank:3};
 const json=(route,body)=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
 const handler=async route=>{const request=route.request(),url=new URL(request.url()),p=url.pathname;
  if(p.startsWith('/krc721-read-v1/address/'))return json(route,{message:'success',result:nfts,next:null});
  if(p.startsWith('/krc721-read-v1/metadata/'))return json(route,{items:[{tokenId:'21',rarityRank:17},{tokenId:'7',rarityRank:3},{tokenId:'8',rarityRank:43}],ranksAvailable:true});
  if(p.includes('/nfts/21mcoven/21'))return json(route,{result:{owner:address,status:{state:'listed',listingTxId:agoraId}}});
  if(p.includes('/nfts/fixcol/7'))return json(route,{result:{owner:address,status:{state:'listed',listingTxId:comId}}});
  if(p==='/nft-market-test-v1/offers'){assert.equal(request.method(),'GET');const collection=url.searchParams.get('collection');return json(route,{offers:collection==='FIXCOL'?[]:[{...offer,tokenId:'22'},offer],nextOffset:null,collections:['21MCOVEN'],traitOptions:{}});}
  if(p.endsWith('/krc721/history')){assert.equal(request.method(),'GET');return json(route,{orders:[{...com,psktTransactionId:agoraId},com],totalCount:2});}
  if(p.endsWith('/krc721/orders/nft-ui-fixture')){assert.equal(request.method(),'GET');return json(route,com);}
  return route.fallback();
 };
 await context.route('**/*',handler);
 try{
  await page.getByRole('tab',{name:'KRC-721',exact:true}).tap();
  const card=name=>page.locator('.market-browser>.card').filter({has:page.getByText(name,{exact:true})});
  await card('21MCOVEN #21').getByText('#17',{exact:true}).waitFor();await card('FIXCOL #7').getByText('#3',{exact:true}).waitFor();await card('FIXCOL #8').getByText('#43',{exact:true}).waitFor();
  for(const name of ['21MCOVEN #21','FIXCOL #7','FIXCOL #8'])for(const label of ['Balance','Quantity'])assert.equal(await card(name).getByText(label,{exact:true}).count(),0,'No fungible quantity field on an individual NFT');
  await card('21MCOVEN #21').getByRole('button',{name:'Delist NFT',exact:true}).waitFor();assert.equal(await card('21MCOVEN #21').getByRole('button',{name:'List on KaspaCom',exact:true}).count(),0);
  await card('FIXCOL #8').getByRole('button',{name:'List on KaspaCom',exact:true}).tap();await page.getByRole('dialog').getByRole('heading',{name:'List FIXCOL #8',exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).tap();
  await screenshot(page,'nft-owned-rarity-status');
  await card('FIXCOL #7').getByRole('button',{name:'Delist NFT',exact:true}).tap();await page.getByRole('dialog').getByRole('heading',{name:'FIXCOL #7',exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Cancel listing',exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Back',exact:true}).tap();
  await card('21MCOVEN #21').getByRole('button',{name:'Delist NFT',exact:true}).tap();await page.locator('.market-browser>.top-line').getByRole('heading',{name:'NFT Market',exact:true}).waitFor();
  const dialog=page.getByRole('dialog');await dialog.getByRole('heading',{name:'Order details',exact:true}).waitFor();await dialog.getByRole('heading',{name:'21MCOVEN #21',exact:true}).waitFor();await dialog.getByRole('button',{name:'Cancel listing',exact:true}).waitFor();assert.equal(await dialog.getByRole('button',{name:'Review purchase',exact:true}).count(),0);for(const label of ['Balance','Quantity'])assert.equal(await dialog.getByText(label,{exact:true}).count(),0);await screenshot(page,'nft-owned-opens-agora');
  const traits=dialog.locator('.seller-nft-traits');assert.equal(await traits.getAttribute('open'),null);await traits.locator('summary').tap();await traits.getByText('Pink Duck',{exact:true}).waitFor();await traits.getByText('Blue · 2.5%',{exact:true}).waitFor();await traits.getByRole('button',{name:'Copy seller address',exact:true}).waitFor();
  for(const width of [320,390,768]){await page.setViewportSize({width,height:844});assert(await dialog.evaluate(n=>n.scrollWidth<=n.clientWidth),'NFT seller/traits fit narrow page');}await page.setViewportSize({width:390,height:844});await screenshot(page,'nft-seller-traits-expanded');
  await dialog.getByRole('button',{name:'Back',exact:true}).tap();
  console.log('ACTUAL NFT UI: owned rarity ranks visible; listed NFTs cannot relist; exact collection/token/seller/official listing tx routes KaspaCom and Agora correctly; unlisted NFT retains listing form; cross-market navigation opens seller cancellation without signing.');
 }finally{await context.unroute('**/*',handler);}
}
