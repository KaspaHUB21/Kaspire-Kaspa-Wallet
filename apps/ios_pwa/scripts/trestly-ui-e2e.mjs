import assert from 'node:assert/strict';
export async function checkTrestlyUI({page,screenshot}){
 const originalTheme=await page.locator('html').getAttribute('data-theme');
 await page.evaluate(()=>{
  window.__nativeOriginal=Worker.prototype.postMessage;window.__nativeMode='complete';window.__nativePending=null;window.__nativeLast=null;window.__nativeSide='buy';
  const review=()=>({profile:'trestly-mainnet-v2',sender:'kaspa:public-fixture',side:window.__nativeSide,amountIn:window.__nativeSide==='buy'?'100000000':'1234567',amountOut:window.__nativeSide==='buy'?'1234567':'100000000',maxFeeSompi:'30000000',tokenValueSompi:'150000000',reviewHash:'b'.repeat(64)});
  Worker.prototype.postMessage=function(message,...rest){
   if(message.method!=='dex'||message.args.venue!=='trestly')return window.__nativeOriginal.call(this,message,...rest);
   const {action,args}=message.args;let result,error,delay=0;
   if(action==='context')result={pending:window.__nativePending,last:window.__nativeLast};
   else if(action==='balance'){
    delay=window.__nativeMode==='slow'?600:0;
    if(window.__nativeMode==='failed')error='Fixture balance unavailable';
    else result={verifiedRaw:'2234567',maximumRaw:'1234567',maximumAmount:'1.234567',complete:window.__nativeMode!=='partial',count:2};
   }else if(action==='quote'){window.__nativeSide=args.side;window.__nativeAmount=args.amount;result={id:'native-ui',review:review()};}
   else if(action==='prepare')result={id:'native-ui',review:review()};
   else if(action==='resume'){window.__nativePending=null;window.__nativeLast={status:'confirmed',transactionId:'a'.repeat(64),review:review(),feeSompi:'1000'};result=window.__nativeLast;}
   else throw Error('Unexpected native UI mutation: '+action);
   setTimeout(()=>this.dispatchEvent(new MessageEvent('message',{data:{id:message.id,result,error}})),delay);
  };
 });
 try{
  const entry=page.getByRole('button',{name:/KAS \/ kUSDT.*Trestly KasPool/});await entry.waitFor();assert.match(await page.locator('.catalogue-card').first().innerText(),/KAS \/ kUSDT/);
  await entry.tap();await page.getByRole('tab',{name:'Buy kUSDT',exact:true}).waitFor();
  await page.getByLabel('You pay KAS',{exact:true}).fill('1');await page.getByRole('button',{name:'Get live quote',exact:true}).tap();await page.getByText('1.234567 kUSDT',{exact:true}).waitFor();await page.getByText('1.5 KAS · not a fee',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Review swap',exact:true}).tap();const dialog=page.getByRole('dialog',{name:'Review KAS / kUSDT swap'});await dialog.getByRole('button',{name:'Confirm swap',exact:true}).waitFor();assert.equal(await dialog.locator('details[open]').count(),0);await dialog.getByRole('button',{name:'Close dialog'}).tap();
  await page.evaluate(()=>window.__nativeMode='slow');await page.getByRole('tab',{name:'Sell kUSDT',exact:true}).tap();await page.getByText('Checking kUSDT balance…',{exact:true}).waitFor();assert(await page.getByRole('button',{name:'MAX',exact:true}).isDisabled());await page.getByText('Available: 2.234567 kUSDT',{exact:true}).waitFor();await page.getByRole('button',{name:'MAX',exact:true}).tap();assert.equal(await page.getByLabel('You pay kUSDT',{exact:true}).inputValue(),'1.234567');
  await page.getByRole('button',{name:'Get live quote',exact:true}).tap();await page.getByText('1.234567 kUSDT',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__nativeAmount),'1.234567');assert.equal(await page.getByText('Your token storage',{exact:true}).count(),0);
  for(const theme of ['cosmic','hub21','neptune','glacier','emerald','amethyst','sakura','crimson','phoenix','cypherpunk','midnight']){
   await page.locator('html').evaluate((e,t)=>e.dataset.theme=t,theme);
   for(const width of [320,390,768]){await page.setViewportSize({width,height:740});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Native swap overflow: '+theme+' '+width);assert(await page.locator('.native-swap-input').evaluate(e=>e.scrollWidth<=e.clientWidth+1));}
  }
  await page.setViewportSize({width:390,height:844});await screenshot(page,'native-kusdt-sell-max');
  for(const mode of ['partial','failed']){await page.evaluate(mode=>window.__nativeMode=mode,mode);await page.getByRole('button',{name:'Refresh balance',exact:true}).tap();if(mode==='partial')await page.getByText('Verified available: 2.234567 kUSDT',{exact:true}).waitFor();else await page.getByText('Last verified: 2.234567 kUSDT',{exact:true}).waitFor();assert(await page.getByRole('button',{name:'MAX',exact:true}).isDisabled());}
  await page.evaluate(()=>{window.__nativeMode='complete';window.__nativePending={transactionId:'a'.repeat(64)};});await page.getByRole('button',{name:'Refresh KAS / kUSDT',exact:true}).tap();await page.getByText('Saved swap · check status',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Get live quote',exact:true}).count(),0);await page.getByRole('button',{name:'Check / resend saved swap',exact:true}).tap();await page.getByText('Swap confirmed',{exact:true}).waitFor();await page.getByRole('button',{name:'← All DEXs',exact:true}).tap();
  console.log('Built native KAS/kUSDT UI: first entry, buy/sell, fees/storage, exact MAX, slow/partial/failed balance, saved resume, all 11 themes and 320/390/768px passed. UI fixtures only; signing tested separately in actual worker.');
 }finally{await page.evaluate(theme=>{Worker.prototype.postMessage=window.__nativeOriginal;document.documentElement.dataset.theme=theme;},originalTheme);await page.setViewportSize({width:390,height:844});}
}
