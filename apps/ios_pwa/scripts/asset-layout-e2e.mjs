import assert from 'node:assert/strict';
export async function checkHoldingLayout(page,screenshot,label='holdings'){
 const previous=await page.locator('html').getAttribute('data-theme');
 try{
  for(const theme of ['paperwhite','cosmic','hub21','neptune','glacier','emerald','amethyst','sakura','crimson','phoenix','cypherpunk','midnight']){
   await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
   if(theme==='paperwhite'){
    const toggle=page.locator('.paperwhite-assets-toggle');if(await toggle.isVisible()&&await toggle.getAttribute('aria-expanded')==='false')await toggle.tap();
   }
   for(const width of [320,390,768]){
    await page.setViewportSize({width,height:844});
    const rows=await page.locator('.holding-row:visible').evaluateAll(nodes=>nodes.map(row=>{
     const name=row.querySelector('.asset-name'),value=row.querySelector('.asset-value'),n=name?.getBoundingClientRect(),v=value?.getBoundingClientRect();
     return {overflow:row.scrollWidth>row.clientWidth+1,nameWidth:n?.width,nameStyle:name&&getComputedStyle(name).whiteSpace,valueBelow:!n||!v||v.top>=n.bottom-1};
    }));
    assert(rows.length>0,'Holdings fixture must be visible');
    for(const row of rows){assert(!row.overflow,'Asset overflow '+theme+' '+width);assert(row.nameWidth>70,'Ticker is squeezed '+theme+' '+width);assert.equal(row.nameStyle,'nowrap');assert(row.valueBelow,'Long number overlaps ticker '+theme+' '+width);}
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Page overflow '+theme+' '+width);
   }
   if(['paperwhite','neptune'].includes(theme)){await page.setViewportSize({width:390,height:844});await screenshot(page,label+'-'+theme);}
  }
 }finally{await page.evaluate(t=>document.documentElement.dataset.theme=t,previous);await page.setViewportSize({width:390,height:844});}
}
