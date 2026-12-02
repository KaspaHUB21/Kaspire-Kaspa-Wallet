import assert from 'node:assert/strict';
import {checkPaperwhiteNftColors} from './paperwhite-nft-e2e.mjs';
export async function checkNftSend(page,screenshot){
 const selected=()=>page.locator('.nft-send-selection');
 await selected().getByText('Rarity rank #20',{exact:true}).waitFor();
 assert((await selected().locator('img').getAttribute('src')).endsWith('/UIFIXNFT/2'));
 await checkPaperwhiteNftColors(page,screenshot,'selected-send');
 // Enter through the actual Send tab, not only a gallery deep link. Collection
 // rows intentionally lack kind/category, as they do in the real read API.
 await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();
 await page.getByRole('navigation').getByRole('button',{name:'Send',exact:true}).tap();
 await page.getByRole('tab',{name:'ASSETS',exact:true}).tap();await page.getByRole('tab',{name:'KRC-721',exact:true}).tap();
 await page.getByRole('button',{name:/Select asset/}).tap();
 await page.getByRole('dialog').getByRole('button',{name:/UIFIXNFT/}).waitFor();
 await checkPaperwhiteNftColors(page,screenshot,'send-collection');
 await page.getByRole('dialog').getByRole('button',{name:/UIFIXNFT/}).tap();
 let mode='paged',slowRelease;const respond=(route,body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
 const addressPattern='**/krc721-read-v1/address/**';
 const addressRoute=async route=>{
  const url=new URL(route.request().url());if(!url.pathname.endsWith('/uifixnft'))return route.fallback();
  const current=mode;if(current==='slow')await new Promise(resolve=>{slowRelease=resolve;});
  if(current==='failed')return respond(route,{},503);
  return respond(route,{message:'success',result:(url.searchParams.has('offset')?['3']:['1','2']).map(tokenId=>({tick:'UIFIXNFT',tokenId})),next:url.searchParams.has('offset')?null:'page2'});
 };
 const metaPattern='**/krc721-read-v1/metadata/**',metaRoute=route=>{
  const url=new URL(route.request().url());if(mode==='failed')return respond(route,{},503);
  return respond(route,{items:(url.searchParams.get('ids')??'').split(',').map(tokenId=>({tokenId,rarityRank:Number(tokenId)*10})),ranksAvailable:true});
 };
 await page.route(addressPattern,addressRoute);await page.route(metaPattern,metaRoute);
 try{
  await selected().tap();let dialog=page.getByRole('dialog');
  for(const rank of [10,20])await dialog.getByText('Rarity rank #'+rank,{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Load more',exact:true}).tap();await dialog.getByText('Rarity rank #30',{exact:true}).waitFor();
  assert.equal(await dialog.locator('.nft-card').count(),3);
  await dialog.locator('.nft-card').filter({hasText:'UIFIXNFT #3'}).getByRole('button',{name:'Select NFT',exact:true}).tap();
  await selected().getByText('Rarity rank #30',{exact:true}).waitFor();assert((await selected().locator('img').getAttribute('src')).endsWith('/UIFIXNFT/3'));
  assert.equal(await page.getByRole('dialog').count(),0);await checkPaperwhiteNftColors(page,screenshot,'paged-send');
  // A failed reopening must not erase the already selected local rank/image.
  mode='failed';await selected().tap();await page.getByRole('dialog').getByRole('alert').waitFor();
  await page.getByRole('dialog').getByRole('button',{name:'Back',exact:true}).tap();await selected().getByText('Rarity rank #30',{exact:true}).waitFor();
  mode='slow';await selected().tap();await page.waitForFunction(()=>!!document.querySelector('dialog[open] [role=status]'));
  while(!slowRelease)await page.waitForTimeout(25);
  await page.getByRole('dialog').getByRole('button',{name:'Back',exact:true}).tap();await page.getByRole('tab',{name:'KRC-20',exact:true}).tap();slowRelease();
  await page.waitForTimeout(250);assert.equal(await selected().count(),0);assert.equal(await page.getByRole('dialog').count(),0);
  mode='paged';await page.getByRole('tab',{name:'KRC-721',exact:true}).tap();assert.equal(await selected().locator('img').count(),0);assert.equal(await selected().getByText('Rarity rank #30',{exact:true}).count(),0);
  // A bare NFT deep link uses the same local metadata endpoint, then binds the
  // late reply to that exact ticker/id and current wallet context.
  await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();
  await page.evaluate(()=>{location.hash='/send?asset='+encodeURIComponent(JSON.stringify({kind:'krc721',symbol:'UIFIXNFT',tokenId:'2'}));});
  await selected().getByText('Rarity rank #20',{exact:true}).waitFor();
  console.log('Built NFT Send: direct collection colors, selected artwork/local rarity, paging, failed reopening, stale replies and bare-link metadata verified.');
 }finally{slowRelease?.();await page.unroute(addressPattern,addressRoute);await page.unroute(metaPattern,metaRoute);}
}
