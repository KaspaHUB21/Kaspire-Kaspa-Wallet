import assert from 'node:assert/strict';
/** Actual shipped wallet worker and HTTP envelope; no RPC shortcut and no trade. */
export async function checkDexActivity({page,context,screenshot}){
 let mode='activity',reads=0;const txid='d'.repeat(64),cid='a'.repeat(64);
 const row={side:'buy',ticker:'GUZA',amount_tokens:'90151',kas_flow_sompi:'2499981529',txid,token_id:cid};
 const json=(route,value,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(value)});
 const handler=route=>{const u=new URL(route.request().url());if(!u.pathname.startsWith('/api/kasparocket/'))return route.fallback();assert.equal(route.request().method(),'GET','Activity regression must not send a trade');
  if(u.pathname.endsWith('/protocol'))return json(route,{network:'mainnet',token:{decimals:3}});
  if(u.pathname.endsWith('/api/tokens'))return json(route,[]);
  if(u.pathname.endsWith('/api/analytics'))return json(route,{tokens:[]});
  if(u.pathname.includes('/api/activity/')){reads++;return mode==='offline'?json(route,{error:'offline'},503):json(route,mode==='invalid'?{activity:{}}:mode==='empty'?{activity:[]}:mode==='items'?{items:[row]}:mode==='data'?{data:[row]}:{activity:[row],page:1,total:1});}
  return route.fallback();};
 await context.route('**/*',handler);
 try{
  await page.getByRole('button',{name:/KaspaRocket/}).tap();
  const activity=page.getByRole('tab',{name:'My activity',exact:true}),swaps=page.getByRole('tab',{name:'DEX swaps',exact:true});
  const refresh=async()=>{const before=reads;await swaps.tap();await activity.tap();await page.waitForFunction(()=>!document.querySelector('[role=status]'));assert(reads>before);};
  await activity.tap();await page.getByRole('button',{name:'buy GUZA',exact:true}).waitFor();await page.getByText('90.151 GUZA',{exact:true}).waitFor();await page.getByText('24.99981529 KAS',{exact:true}).waitFor();
  await page.getByRole('button',{name:'buy GUZA',exact:true}).tap();const dialog=page.getByRole('dialog',{name:'KaspaRocket swap details',exact:true});await dialog.getByText(txid,{exact:true}).first().waitFor();await dialog.getByRole('button',{name:'Back',exact:true}).tap();
  for(const next of ['items','data']){mode=next;await refresh();await page.getByRole('button',{name:'buy GUZA',exact:true}).waitFor();}
  mode='invalid';await refresh();await page.getByRole('alert').filter({hasText:'Activity data could not be read'}).waitFor();await page.getByRole('button',{name:'buy GUZA',exact:true}).waitFor();assert.equal(await page.getByText('No swaps found in this history.',{exact:true}).count(),0);
  mode='offline';await refresh();await page.getByRole('alert').filter({hasText:'KaspaRocket history is temporarily unavailable'}).waitFor();await page.getByRole('button',{name:'buy GUZA',exact:true}).waitFor();
  mode='activity';await refresh();await page.getByRole('button',{name:'buy GUZA',exact:true}).waitFor();assert.equal(await page.getByRole('alert').count(),0);
  await screenshot(page,'rocket-activity-fixed');
  mode='empty';await refresh();await page.getByText('No swaps found in this history.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'buy GUZA',exact:true}).count(),0);
  assert.equal(await page.getByRole('heading',{name:'Kaspire could not continue',exact:true}).count(),0);
  await page.getByRole('button',{name:'← All DEXs',exact:true}).tap();mode='activity';await page.getByRole('button',{name:/KaspaRocket/}).tap();await activity.tap();await page.getByRole('button',{name:'buy GUZA',exact:true}).waitFor();
  await page.getByRole('button',{name:'← All DEXs',exact:true}).tap();
  console.log('Actual built Rocket activity: provider HTTP activity/items/data envelopes through the real worker, token/KAS units, opened details, malformed/offline retention, retry, genuine empty response and reopening all passed. No signing or trade.');
 }finally{await context.unroute('**/*',handler);}
}
