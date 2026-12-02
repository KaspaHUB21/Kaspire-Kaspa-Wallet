import assert from 'node:assert/strict';
export async function checkHub21(page){
 const check=await page.evaluate(()=>{
  const style=s=>getComputedStyle(document.querySelector(s));
  return {balance:style('.wallet-balance').backgroundImage,assets:style('.wallet-assets').backgroundImage,nav:style('.bottom-nav').backgroundImage,action:style('.dashboard-actions button').backgroundImage,header:style('.app-header button.icon-action').borderWidth,eye:style('.wallet-balance button.icon-action').borderWidth,fonts:[...document.querySelectorAll('button,h1,h2,h3')].map(n=>getComputedStyle(n).fontFamily),actionSize:style('.dashboard-actions button').fontSize,ready:document.fonts.check('400 16px KaspireRoboto')};
 });
 assert.match(check.balance,/175, 121, 15/,'Native gold face missing');
 for(const key of ['assets','nav','action']){assert.match(check[key],/119, 118, 109/,'Native silver face missing on '+key);assert.match(check[key],/255, 228, 161/,'Metal rim missing on '+key);assert.match(check[key],/brushed-metal\.png/,'Native brushed metal texture missing on '+key);}
 assert.equal(check.header,'2px');assert.equal(check.eye,'0px');assert(check.ready);
 for(const font of check.fonts)assert(!/NeptuneScript|(?:^|,\s*)serif(?:,|$)/.test(font),'HUB21 must use native Roboto, not Neptune script: '+font);
 assert.equal(check.actionSize,'11px','Theme must not enlarge every button to 26px');
 // Native centre taps and privacy still work through decorative materials.
 await page.getByRole('button',{name:'Hide balances',exact:true}).tap();await page.getByRole('button',{name:'Show balances',exact:true}).tap();
 console.log('HUB21 native silver/gold face/rim colors, Roboto typography, frameless privacy eye and actual centre taps passed.');
}
