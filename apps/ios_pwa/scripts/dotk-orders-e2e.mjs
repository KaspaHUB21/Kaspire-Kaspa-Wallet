import assert from 'node:assert/strict';
export async function checkDotkOrdersUI({page,screenshot}){
 await page.evaluate(()=>{
  window.__dotkOriginal=Worker.prototype.postMessage;window.__dotkUnavailable=false;window.__dotkCalls=[];
  const offer=name=>({terms:{name,seller:'kaspa:other-fixture',feeAddress:'kaspa:fee-fixture',priceSompi:1000000000},listingTxId:(name==='steppenwolf'?'b':'a').repeat(64),saleId:(name==='steppenwolf'?'c':'d').repeat(64)});
  Worker.prototype.postMessage=function(message,...rest){let result;const {method,args}=message;
   if(method==='market.dotk.browse')result=[offer('steppenwolf'),offer('livefixture')];
   else if(method==='market.dotk.owned')result=[{name:'hub21.k'},{name:'kaspire.k'},{name:'steppenwolf.k'}];
   else if(method==='market.dotk.status')result={state:window.__dotkUnavailable?'unavailable':args.offer.terms.name==='steppenwolf'?'sold':'active'};
   else if(method==='market.dotk.saved')result=[offer('steppenwolf'),offer('livefixture')];
   else return window.__dotkOriginal.call(this,message,...rest);
   window.__dotkCalls.push({method,args});setTimeout(()=>this.dispatchEvent(new MessageEvent('message',{data:{id:message.id,result}})),method.endsWith('.status')?400:20);
  };
 });
 try{
  await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await page.locator('.dashboard-actions').getByRole('button',{name:'K-Agora',exact:true}).tap();await page.getByRole('button',{name:'dot.k Market',exact:true}).tap();
  await page.getByText('Checking listing',{exact:true}).first().waitFor();await page.getByRole('heading',{name:'livefixture.k',exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('.screen-content')?.textContent.includes('steppenwolf.k'));
  await page.getByRole('tab',{name:'My assets',exact:true}).tap();await page.waitForFunction(()=>document.querySelectorAll('.screen-content h3').length===3);for(const name of ['hub21.k','kaspire.k','steppenwolf.k'])await page.getByRole('heading',{name,exact:true}).first().waitFor();assert(!/\.k\.k/.test(await page.locator('.screen-content').innerText()));
  await page.getByRole('tab',{name:'My listings',exact:true}).tap();assert.equal(await page.getByRole('tab',{name:'My orders',exact:true}).count(),0);const listing=page.locator('.card').filter({has:page.getByRole('heading',{name:'steppenwolf.k',exact:true})});await listing.getByText('Sold',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'View purchase',exact:true}).count(),0);await screenshot(page,'dotk-my-listings');
  await page.evaluate(()=>window.__dotkUnavailable=true);await page.getByRole('tab',{name:'Browse',exact:true}).tap();await page.getByText('Verification unavailable',{exact:true}).first().waitFor();assert.equal(await page.getByText('Listed',{exact:true}).count(),0);assert(await page.getByRole('heading',{name:'steppenwolf.k',exact:true}).count(),'Unknown verification must not erase an offer as sold.');
  const calls=await page.evaluate(()=>window.__dotkCalls);assert(!calls.some(c=>/operation|resume|sign|submit/.test(c.method)));
  console.log('Built dot.k UI: spent listing removed after verification; unavailable ≠ sold/listed; single .k suffix; Android My listings label with own offers only passed.');
 }finally{await page.evaluate(()=>Worker.prototype.postMessage=window.__dotkOriginal);}
}
