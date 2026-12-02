import assert from 'node:assert/strict';
export async function checkNeptune(page){
 for(const width of [320,390,430,768]){
  await page.setViewportSize({width,height:844});await page.evaluate(()=>document.fonts.ready);
  await page.waitForFunction(()=>{const n=document.querySelector('.wallet-balance .balance'),v=n?.querySelector('.balance-value');if(!n||!v)return false;const s=getComputedStyle(n);return v.getBoundingClientRect().width<=n.clientWidth-parseFloat(s.paddingRight)-parseFloat(s.paddingLeft)+1;});
  const shape=await page.evaluate(()=>{
   const card=document.querySelector('.wallet-balance'),orb=document.querySelector('.neptune-orb'),logo=document.querySelector('.neptune-orb-logo'),art=document.querySelector('.neptune-balance-art'),motto=document.querySelector('.neptune-balance-motto'),body=card.getBoundingClientRect(),r=orb.getBoundingClientRect(),l=logo.getBoundingClientRect();
   return {card:body.width,shown:getComputedStyle(art).display!=='none',motto:getComputedStyle(motto).display,orb:{x:r.x,y:r.y,w:r.width,h:r.height},logo:{x:l.x,y:l.y,w:l.width,h:l.height,loaded:logo.complete&&logo.naturalWidth>0},pointer:getComputedStyle(art).pointerEvents,water:getComputedStyle(card).backgroundImage,action:getComputedStyle(document.querySelector('.dashboard-actions button')).backgroundImage,asset:getComputedStyle(document.querySelector('.wallet-assets')).backgroundImage,headerBorder:getComputedStyle(document.querySelector('.app-header button.icon-action')).borderWidth,eyeBorder:getComputedStyle(document.querySelector('.wallet-balance button.icon-action')).borderWidth,nav:getComputedStyle(document.querySelector('.bottom-nav')).backgroundImage,overflow:document.documentElement.scrollWidth>innerWidth};
  });
  assert(!shape.overflow);assert.match(shape.water,/water-glass\.png/);assert(!shape.water.includes('orb.png'),'The old empty background orb must be gone');assert.match(shape.action,/water-glass\.png/);assert.match(shape.nav,/water-glass\.png/);assert.equal(shape.eyeBorder,'0px');assert.notEqual(shape.headerBorder,'0px');assert.equal(shape.pointer,'none');
  if(width===320)assert(!shape.shown,'Hide the orb when it would crowd a narrow balance');else{assert(shape.shown);assert(shape.logo.loaded);assert(Math.abs((shape.logo.x-shape.orb.x)/shape.orb.w-.34)<.02);assert(Math.abs((shape.logo.y-shape.orb.y)/shape.orb.h-.19)<.02);assert(Math.abs(shape.logo.w/shape.orb.w-.42)<.02);}
  if(width>=430)assert.equal(shape.motto,'block');
  const brand=await page.locator('.app-header').evaluate(n=>{const text=n.querySelector('.brand-tagline').getBoundingClientRect(),button=n.querySelector('button[aria-label="Manage wallets"]').getBoundingClientRect();const range=document.createRange();range.selectNodeContents(n.querySelector('.brand-tagline'));return {textRight:range.getBoundingClientRect().right,buttonLeft:button.left};});assert(brand.textRight<=brand.buttonLeft,'Neptune brand tagline must not overlap header controls');
 }
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('button',{name:'Hide balances',exact:true}).tap();await page.getByRole('button',{name:'Show balances',exact:true}).tap();
 assert.equal(await page.locator('.dashboard-actions .has-neptune-variant .icon-neptune').first().evaluate(n=>getComputedStyle(n).display),'inline');
 console.log('Neptune: native water/glass surfaces, orb + correctly centred Kaspire logo, responsive motto, thin frames, filled native-style icons, fitted amounts and real privacy taps passed at 320–768px.');
}
