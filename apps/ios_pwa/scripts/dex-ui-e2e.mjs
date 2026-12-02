import assert from 'node:assert/strict';
export async function checkDex({page,context,address,screenshot}){
 const sealId='a'.repeat(64),kronId='c'.repeat(64),guza='3cb7bd371ea2014af95f3471d2995ede8ffbde454d3a37e3b566880daf011c5a';
 const token={meta:{covenantId:sealId,ticker:'SEALFIX',name:'Seal fixture',decimals:0},verification:'verified',marketCapSompi:'200000000000',volume24hSompi:'1250000000',supply:{total:'10000'}};
 let holdings=0,pages=0,direct=0;
 const json=(route,value)=>route.fulfill({status:200,headers:{'access-control-allow-origin':'*'},contentType:'application/json',body:JSON.stringify(value)});
 const handler=async route=>{
  const r=route.request(),u=new URL(r.url());
  if(u.hostname==='app.kasseal.com'&&u.pathname.startsWith('/v1/address/')){direct++;return route.abort('blockedbyclient');}
  if(u.pathname.startsWith('/read-v1/kasseal/v1/address/')){assert.equal(r.method(),'GET');holdings++;return json(route,{address,tokens:[token],holdings:[{tokenId:sealId,balance:'10000'}]});}
  if(u.pathname.endsWith('/kasseal-mainnet/tokens'))return json(route,{tokens:[token],nextCursor:null});
  if(u.pathname.endsWith('/kron/tokens'))return json(route,[{covenantId:kronId,ticker:'KRONFIX',symbol:'KRONFIX',name:'Kron fixture',decimals:0,priceKas:.2,volume24hKas:12}]);
  if(u.hostname==='kasvio.network'&&u.pathname==='/api/kcc20/v4/tokens'){
   pages++;return json(route,u.searchParams.has('cursor')?{data:[{covenant_id:kronId,token_units:{status:'verified',decimals:0},current_supply_raw:'10000',current_supply_complete:true,market:{covenant_id:kronId,price_kas:'0.2',volume_24h_kas:'12'}}],pagination:{has_more:false}}:{data:[],pagination:{has_more:true,next_cursor:'page-two'}});
  }
  if(u.pathname.endsWith('/info/price'))return json(route,{price:.03});
  if(u.pathname.endsWith('/balance'))return json(route,{balance:1000000000});
  if(u.hostname==='app.braidswap.com'&&u.pathname.endsWith('/merge-notes'))return json(route,{net:'mainnet',tokenId:u.searchParams.get('token'),notes:[]});
  return route.fallback();
 };
 await context.route('**/*',handler);
 try{
  await page.getByRole('button',{name:/Kasseal DEX/}).tap();
  const sealCard=page.locator('.card').filter({has:page.getByRole('button',{name:/SEALFIX/})});
  await sealCard.getByText('$60 USD',{exact:true}).waitFor();await sealCard.getByText('0.2 KAS',{exact:true}).waitFor();await sealCard.getByText('12.5 KAS',{exact:true}).waitFor();
  await sealCard.getByRole('button',{name:/SEALFIX/}).tap();
  await page.waitForFunction(()=>!document.querySelector('[role=status]'));
  assert.equal(await page.getByText('Load failed',{exact:true}).count(),0);
  await page.getByRole('tab',{name:'Sell',exact:true}).tap();await page.getByText('Wallet token balance: 10,000 SEALFIX',{exact:true}).waitFor();
  assert(holdings>0,'Selecting Kasseal token uses the fixed same-origin public read');assert.equal(direct,0);
  await screenshot(page,'kasseal-trade');
  await page.getByRole('button',{name:'← All DEXs',exact:true}).tap();
  await page.getByRole('button',{name:/Kron DEX/}).tap();
  const kronCard=page.locator('.card').filter({has:page.getByRole('button',{name:/KRONFIX/})});
  await kronCard.getByText('$60 USD',{exact:true}).waitFor();await kronCard.getByText('12 KAS',{exact:true}).waitFor();assert.equal(pages,2);
  await screenshot(page,'kron-market-values');
  await page.getByRole('button',{name:'← All DEXs',exact:true}).tap();
  await page.getByRole('button',{name:/Braid Aggregator/}).tap();
  const pay=page.getByRole('button',{name:'Choose token · You pay',exact:true}),receive=page.getByRole('button',{name:'Choose token · You receive',exact:true});
  await pay.waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('[role=status]'));
  const contrast=await pay.evaluate(button=>{const rgb=color=>color.match(/[\d.]+/g).slice(0,3).map(Number),luma=color=>rgb(color).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0),a=luma(getComputedStyle(button.querySelector('strong')).color),b=luma(getComputedStyle(button).backgroundColor);return(Math.max(a,b)+.05)/(Math.min(a,b)+.05);});assert(contrast>=4.5,'Token selector label must remain readable on the card surface');
  await pay.tap();const dialog=page.getByRole('dialog',{name:'Select token',exact:true});await dialog.waitFor();
  const search=dialog.getByLabel('Search ticker or covenant ID',{exact:true});await search.fill('KRON');
  await dialog.getByRole('button',{name:/KRON/}).tap();await dialog.waitFor({state:'hidden'});assert.match(await pay.innerText(),/KRON/);
  await page.getByLabel('Amount KRON',{exact:true}).fill('1');
  await receive.tap();await dialog.waitFor();await search.fill(guza.slice(0,24));await dialog.getByRole('button',{name:/GUZA/}).tap();await dialog.waitFor({state:'hidden'});assert.match(await receive.innerText(),/GUZA/);
  assert.equal(await page.getByLabel('Amount KRON',{exact:true}).inputValue(),'');
  const receiveCard=page.locator('.card').filter({has:page.getByText('You receive',{exact:true})});await receiveCard.getByText(guza,{exact:true}).waitFor();
  await page.evaluate(()=>Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async text=>{window.__copiedDexId=text;}}));
  await receiveCard.getByRole('button',{name:'Copy covenant ID',exact:true}).tap();assert.equal(await page.evaluate(()=>window.__copiedDexId),guza);
  await pay.tap();await search.fill('not-a-token');await dialog.getByText('No matching tokens.',{exact:true}).waitFor();await dialog.getByRole('button',{name:'Close dialog',exact:true}).tap();
  await screenshot(page,'braid-selectable-pair');
  await page.getByRole('button',{name:'← All DEXs',exact:true}).tap();
  console.log('Built DEX UI: KAS/USD units, Kasseal browser read and balance, paginated KRON cap, real Braid planner catalogue + both searchable token choices + covenant copy passed. No quote, signature or trade was submitted.');
 }finally{await context.unroute('**/*',handler);}
}
