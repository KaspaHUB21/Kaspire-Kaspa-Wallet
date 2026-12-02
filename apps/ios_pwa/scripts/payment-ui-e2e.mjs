import assert from 'node:assert/strict';
export async function checkPaymentUI({page,screenshot}){
 const theme=await page.locator('html').getAttribute('data-theme');
 await page.evaluate(()=>{
  window.__paymentOriginal=Worker.prototype.postMessage;window.__paymentCalls=[];window.__paymentSaved=null;window.__paymentReady=false;window.__paymentChecks=0;
  Worker.prototype.postMessage=function(message,...rest){
   const {method,args}=message;let result,error,delay=0;
   if(method==='api.balance')result={balanceSompi:'100000000000'};
   else if(method==='transfer.saved')result=window.__paymentSaved;
   else if(method==='transfer.prepare'){window.__paymentCalls.push({method,args});result={id:'payment-ui',review:{sender:args.recipient,recipient:args.recipient,amountSompi:'99990000000',feeSompi:'10000000',changeSompi:'0'},operation:{kind:'kas'}};}
   else if(method==='transfer.submit'){window.__paymentCalls.push({method,args});window.__paymentSaved={type:'kas',stage:'pending',signed:{transactionId:'d'.repeat(64)}};result={status:'pending',transactionId:'d'.repeat(64)};delay=700;}
   else if(method==='transfer.check'){window.__paymentCalls.push({method,args});window.__paymentChecks++;if(window.__paymentChecks===1)error='Fixture confirmation source offline';else{result={status:window.__paymentReady?'confirmed':'pending',transactionId:'d'.repeat(64)};if(window.__paymentReady)window.__paymentSaved={...window.__paymentSaved,completed:true};}}
   else return window.__paymentOriginal.call(this,message,...rest);
   setTimeout(()=>this.dispatchEvent(new MessageEvent('message',{data:{id:message.id,result,error}})),delay);
  };
 });
 try{
  for(const network of ['mainnet','testnet-10']){
   await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await page.getByLabel('Network',{exact:true}).selectOption(network);
   await page.waitForFunction(n=>document.querySelector('.app-header select')?.value===n,network);
   await page.evaluate(()=>{window.__paymentSaved=null;window.__paymentReady=false;window.__paymentChecks=0;window.__paymentCalls=[];});
   await page.getByRole('navigation').getByRole('button',{name:'Send',exact:true}).tap();
   const max=page.getByRole('button',{name:'Max',exact:true});await max.waitFor();await page.waitForFunction(()=>![...document.querySelectorAll('button')].find(b=>b.textContent==='Max')?.disabled);await max.tap();assert.equal(await page.getByLabel('Amount (Max)',{exact:true}).inputValue(),'1000');
   await page.getByLabel('Address / KNS / .k name',{exact:true}).fill(network==='mainnet'?'kaspa:ui-fixture':'kaspatest:ui-fixture');
   await page.getByRole('button',{name:'Review transaction',exact:true}).tap();await page.getByRole('dialog').getByText('999.9 KAS',{exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Close dialog',exact:true}).tap();assert.equal(await page.getByLabel('Amount (Max)',{exact:true}).inputValue(),'999.9');
   await page.getByRole('button',{name:'Review transaction',exact:true}).tap();await page.getByRole('button',{name:'Continue to authorization',exact:true}).tap();
   await page.getByRole('dialog').getByRole('progressbar',{name:'Processing payment',exact:true}).waitFor();await page.getByRole('dialog').getByRole('progressbar',{name:'Confirming payment',exact:true}).waitFor();
   await page.getByRole('dialog').getByRole('alert').filter({hasText:'Fixture confirmation source offline'}).waitFor();
   assert.equal(await page.getByRole('heading',{name:'Payment confirmed',exact:true}).count(),0);
   for(const t of ['paperwhite','cosmic','hub21','neptune','glacier','emerald','amethyst','sakura','crimson','phoenix','cypherpunk','midnight']){
    await page.locator('html').evaluate((e,v)=>e.dataset.theme=v,t);for(const width of [320,390,768]){await page.setViewportSize({width,height:844});assert(await page.getByRole('dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Confirmation overflow: '+t+' '+width);}
   }
   await page.setViewportSize({width:390,height:844});await screenshot(page,'payment-confirming-'+network);
   await page.evaluate(()=>window.__paymentReady=true);await page.getByRole('dialog').getByRole('heading',{name:'Payment confirmed',exact:true}).first().waitFor();assert.equal(await page.getByRole('dialog').getByRole('progressbar').count(),0);
   const calls=await page.evaluate(()=>window.__paymentCalls);assert.equal(calls.filter(c=>c.method==='transfer.submit').length,1);assert(!calls.some(c=>c.method==='transfer.resume'));assert(calls.filter(c=>c.method==='transfer.check').length>=2);assert(calls.filter(c=>c.method==='transfer.prepare').every(c=>c.args.sendAll===true));
   await page.getByRole('dialog').getByRole('button',{name:'Return to wallet',exact:true}).tap();
  }
  await page.evaluate(()=>{window.__paymentSaved={type:'evm',stage:'submitted',signed:{transactionHash:'0x'+'d'.repeat(64)}};window.__paymentChecks=0;});
  await page.getByLabel('Network',{exact:true}).selectOption('kasplex');await page.waitForFunction(()=>document.querySelector('.app-header select')?.value==='kasplex');await page.getByRole('navigation').getByRole('button',{name:'Send',exact:true}).tap();await page.getByRole('heading',{name:'Saved payment',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Resume saved transaction',exact:true}).isEnabled(),true,'Background observation must not permanently disable saved L2 recovery.');
  console.log('Built KAS Mainnet + TN10 UI: visible MAX and exact reviewed amount, submission/loading, read-only automatic confirmation after an offline source, no resubmission, retained L2 recovery access, all 12 themes at 320–768px passed (UI fixtures; no live payments).');
 }finally{
  await page.evaluate(t=>{Worker.prototype.postMessage=window.__paymentOriginal;document.documentElement.dataset.theme=t;},theme);await page.setViewportSize({width:390,height:844});await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await page.getByLabel('Network',{exact:true}).selectOption('mainnet');
 }
}
