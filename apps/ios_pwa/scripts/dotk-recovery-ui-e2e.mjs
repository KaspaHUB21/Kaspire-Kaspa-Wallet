import assert from 'node:assert/strict';
export async function checkDotkRecoveryUI({page,screenshot,address}){
 const theme=await page.locator('html').getAttribute('data-theme');
 await page.evaluate(address=>{
  window.__recoveryOriginal=Worker.prototype.postMessage;window.__recoveryCalls=[];window.__recoveryPublished=false;window.__recoveryPosts=0;window.__recoveryStatus=0;
  window.__recoveryOffer={terms:{name:'recoverfixture',seller:address,feeAddress:address,priceSompi:1500000000},listingTxId:'a'.repeat(64),saleId:'b'.repeat(64)};
  Worker.prototype.postMessage=function(message,...rest){const {method,args}=message;let result,error;
   if(method==='market.dotk.browse')result=window.__recoveryPublished?[window.__recoveryOffer]:[{...window.__recoveryOffer,listingTxId:'c'.repeat(64),saleId:'d'.repeat(64),terms:{...window.__recoveryOffer.terms,name:'buyerfixture',seller:'kaspa:other-fixture'}}];
   else if(method==='market.dotk.saved')result=[window.__recoveryOffer];
   else if(method==='market.dotk.owned')result=[{name:'recoverfixture.k'}];
   else if(method==='market.dotk.status'){window.__recoveryStatus++;result={state:'active'};}
   else if(method==='market.dotk.remember')result=args.offer;
   else if(method==='market.dotk.operation')result={action:'list',kind:'dotk',venue:'dotk',transactionId:window.__recoveryOffer.listingTxId,status:'confirmed',published:false,offer:window.__recoveryOffer};
   else if(method==='market.dotk.publish'){window.__recoveryPosts++;if(window.__recoveryPosts===1)error='Directory publication is pending. Retry Publish after confirmation.';else{window.__recoveryPublished=true;result={published:true};}}
   else if(method==='market.dotk.restore')result=JSON.parse(args.code);
   else return window.__recoveryOriginal.call(this,message,...rest);
   window.__recoveryCalls.push({method,args});setTimeout(()=>this.dispatchEvent(new MessageEvent('message',{data:{id:message.id,result,error}})),method.endsWith('.status')?1500:20);
  };
 },address);
 try{
  await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await page.locator('.dashboard-actions').getByRole('button',{name:'K-Agora',exact:true}).tap();await page.getByRole('button',{name:'dot.k Market',exact:true}).tap();
  await page.getByText('Checking listing',{exact:true}).waitFor();await page.waitForFunction(()=>window.__recoveryStatus===1);await page.getByRole('button',{name:'Search',exact:true}).tap();await page.waitForFunction(()=>window.__recoveryStatus>=2);await page.getByText('Listed',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'View order',exact:true}).isDisabled(),false);
  await page.getByRole('tab',{name:'My assets',exact:true}).tap();await page.getByRole('button',{name:'List asset',exact:true}).tap();await page.getByLabel('Gross price in KAS',{exact:true}).fill('15');await page.getByRole('button',{name:'Review listing',exact:true}).tap();
  const dialog=page.getByRole('dialog');await dialog.getByRole('heading',{name:'Publication needs attention',exact:true}).first().waitFor();await dialog.getByText(/Do not create another listing/).waitFor();assert.equal(await dialog.getByRole('heading',{name:'Transaction confirmed',exact:true}).count(),0);await screenshot(page,'dotk-publication-needs-attention');await dialog.getByRole('button',{name:'Open My listings',exact:true}).tap();
  await page.getByRole('tab',{name:'My listings',exact:true}).waitFor();await page.getByText('Listed',{exact:true}).waitFor();await page.getByRole('button',{name:'Recovery code',exact:true}).tap();await dialog.getByRole('button',{name:'Copy recovery code',exact:true}).waitFor();assert.match(await dialog.innerText(),/It contains no private key/);await dialog.getByRole('button',{name:'Close dialog',exact:true}).tap();
  await page.getByRole('button',{name:'Publish',exact:true}).tap();await page.getByRole('alert').filter({hasText:'Directory publication is pending'}).waitFor();assert.equal(await page.getByRole('button',{name:'Publish',exact:true}).isDisabled(),false);await page.getByRole('button',{name:'Publish',exact:true}).tap();await page.getByRole('button',{name:'Published',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Published',exact:true}).isDisabled(),true);
  for(const t of ['paperwhite','cosmic','hub21','neptune','glacier','emerald','amethyst','sakura','crimson','phoenix','cypherpunk','midnight']){await page.evaluate(t=>document.documentElement.dataset.theme=t,t);for(const width of [320,390,768]){await page.setViewportSize({width,height:844});assert(await page.locator('.screen-content').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Recovery overflow '+t+' '+width);}}
  await page.setViewportSize({width:390,height:844});await screenshot(page,'dotk-published-recovery');
  await page.getByRole('button',{name:'Restore listing recovery code',exact:true}).tap();await dialog.locator('textarea').fill(JSON.stringify(await page.evaluate(()=>window.__recoveryOffer)));await dialog.getByRole('button',{name:'Restore',exact:true}).tap();await page.getByRole('button',{name:'Published',exact:true}).waitFor();
  const calls=await page.evaluate(()=>window.__recoveryCalls);assert.equal(calls.filter(c=>c.method==='market.dotk.operation').length,1);assert.equal(calls.filter(c=>c.method==='market.dotk.publish').length,2);assert(!calls.some(c=>/resume|submit|sign/.test(c.method)));await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();
  console.log('Built dot.k UI: pending-read reload race, Android attention/seller instructions, saved recovery code/restore, failed publication then metadata-only retry, single listing operation, all themes/narrow widths passed.');
 }finally{await page.evaluate(theme=>{Worker.prototype.postMessage=window.__recoveryOriginal;document.documentElement.dataset.theme=theme;},theme);await page.setViewportSize({width:390,height:844});}
}
