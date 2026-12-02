import assert from 'node:assert/strict';
export async function checkCosmic(page,screenshot){
 for(const width of [320,390,430,768,1100]){
  await page.setViewportSize({width,height:width===1100?620:844});await page.evaluate(()=>document.fonts.ready);
  await page.waitForFunction(()=>{const n=document.querySelector('.wallet-balance .balance'),v=n?.querySelector('.balance-value');if(!n||!v)return false;const s=getComputedStyle(n);return v.getBoundingClientRect().width<=n.clientWidth-parseFloat(s.paddingRight)-parseFloat(s.paddingLeft)+1;});
  const state=await page.evaluate(()=>{
   const art=document.querySelector('.cosmic-balance-art'),planet=art.querySelector('img'),r=planet.getBoundingClientRect(),card=document.querySelector('.wallet-balance'),button=document.querySelector('.dashboard-actions button');
   return {w:r.width,h:r.height,loaded:planet.complete&&planet.naturalWidth>0,fit:getComputedStyle(planet).objectFit,images:art.querySelectorAll('img').length,pointer:getComputedStyle(art).pointerEvents,background:getComputedStyle(document.body).backgroundImage,root:getComputedStyle(document.querySelector('#root')).backgroundColor,card:getComputedStyle(card).backgroundImage,button:getComputedStyle(button).backgroundImage,nav:getComputedStyle(document.querySelector('.bottom-nav')).backgroundImage,eye:getComputedStyle(card.querySelector('button')).borderWidth,header:getComputedStyle(document.querySelector('.app-header button.icon-action')).borderWidth,overflow:document.documentElement.scrollWidth>innerWidth};
  });
  assert(!state.overflow);assert(state.loaded);assert(Math.abs(state.w-state.h)<.1);assert(state.w<=168.1);assert.equal(state.fit,'contain');assert.equal(state.images,1,'Planet has no overlaid Kaspire logo');assert.equal(state.pointer,'none');
  assert.match(state.background,/cosmic\/nebula\.png/);assert.equal(state.root,'rgba(0, 0, 0, 0)');assert.match(state.card,/surface-nebula\.png/);assert.match(state.button,/surface-nebula\.png/);assert.match(state.nav,/cosmic\/nebula\.png/);assert.equal(state.eye,'0px');assert.notEqual(state.header,'0px');
  assert.equal(await page.getByRole('button',{name:'Manage wallets',exact:true}).count(),1);
  if(width===390||width===1100)await screenshot(page,'cosmic-'+width);
 }
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('button',{name:'Hide balances',exact:true}).tap();assert.match(await page.locator('.balance-value').innerText(),/••••/);await page.getByRole('button',{name:'Show balances',exact:true}).tap();
 console.log('Cosmic: original space artwork, rich neon actions, square unbranded planet, fitted amounts, wallet/privacy controls and navigation passed at 320–1100px.');
}
