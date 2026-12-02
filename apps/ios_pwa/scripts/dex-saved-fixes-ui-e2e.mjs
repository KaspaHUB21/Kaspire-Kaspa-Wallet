import assert from 'node:assert/strict';
export async function checkSavedDexFixesUI({page,screenshot}){
 const prior=await page.locator('html').getAttribute('data-theme');
 await page.evaluate(()=>{
  window.__savedOriginal=Worker.prototype.postMessage;window.__savedCalls=[];window.__savedFail=true;
  const cid='c'.repeat(64),tx='a'.repeat(64),token={covenantId:cid,id:cid,symbol:'KRON',ticker:'KRON',decimals:0};
  const expired={buildId:'saved-forge',state:'prepared',requestExpired:true,requests:[{}],signed:[],signedWrpc:[],network:'mainnet',symbol:'SWHALE',side:'sell',amount:'103542',transactionIds:['d'.repeat(64)],order:{state:{expiryDaa:598986007}}};
  const kron={transactionId:tx,address:'kaspa:fixture',network:'mainnet',confirmed:true,state:'confirmed',signedTxJson:'{"inputs":[]}',token,summary:{side:'buy',tokenAmount:'3308',grossKasSompi:'2500000000',netKasSompi:'2540000000',creatorFeeSompi:'20000000',platformFeeSompi:'20000000',networkFeeSompi:'37320000'}};
  Worker.prototype.postMessage=function(message,...rest){
   const venue=message.method==='dex'?message.args.venue:message.method.split('.')[0],action=message.method==='dex'?message.args.action:message.method.split('.')[1];
   if(!['kasforge','kron'].includes(venue))return window.__savedOriginal.call(this,message,...rest);
   window.__savedCalls.push(venue+'.'+action);let result,error,delay=0;
   if(action==='tokens')result=[token];
   else if(action==='context')result=venue==='kasforge'?{saved:[expired],activity:[]}:{saved:[],activity:[{type:'kron-swap',operationLabel:'KRON Buy',assetSymbol:'KRON',transactionId:tx,covenantId:cid,displayAmount:'3,308',rawJson:kron}]};
   else if(venue==='kasforge'&&action==='recover'){delay=600;if(window.__savedFail)error='Fixture cancellation temporarily unavailable';else result={...expired,state:'cancelled',finalVerified:true};}
   else if(venue==='kron'&&action==='status')result=kron;
   else throw Error('Unexpected saved DEX action: '+venue+'.'+action);
   setTimeout(()=>this.dispatchEvent(new MessageEvent('message',{data:{id:message.id,result,error}})),delay);
  };
  document.documentElement.dataset.theme='paperwhite';
 });
 try{
  await page.getByRole('button',{name:/KasForge/}).tap();await page.getByRole('button',{name:/Check \/ resume saved swap/}).tap();
  let modal=page.getByRole('dialog');await modal.getByRole('heading',{name:'Unsigned draft expired',exact:true}).waitFor();
  assert.equal(await modal.getByRole('button',{name:'Resume same saved swap',exact:true}).count(),0);
  for(const width of [320,390,768]){await page.setViewportSize({width,height:844});const button=modal.getByRole('button',{name:'Cancel unsigned draft',exact:true});await button.scrollIntoViewIfNeeded();assert(await button.isVisible());assert(await button.evaluate(e=>{const r=e.getBoundingClientRect();return r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight;}));}
  await page.setViewportSize({width:390,height:844});await modal.getByRole('button',{name:'Cancel unsigned draft',exact:true}).tap();await modal.getByRole('status').waitFor();assert(await modal.getByRole('button',{name:'Cancel unsigned draft',exact:true}).isDisabled());await modal.getByRole('alert').filter({hasText:'Fixture cancellation temporarily unavailable'}).waitFor();
  // No auto status loop competes with the user on an expired unsigned draft.
  await page.waitForTimeout(4200);assert.equal((await page.evaluate(()=>window.__savedCalls)).filter(c=>c==='kasforge.status').length,0);
  await screenshot(page,'forge-expired-visible-recovery-error');
  await page.evaluate(()=>window.__savedFail=false);await modal.getByRole('button',{name:'Cancel unsigned draft',exact:true}).tap();await modal.getByRole('heading',{name:'Order cancelled',exact:true}).waitFor();await modal.getByRole('button',{name:'Return to KasForge DEX',exact:true}).tap();await page.getByRole('button',{name:'← All DEXs',exact:true}).tap();
  await page.getByRole('button',{name:/Kron DEX/}).tap();await page.getByRole('tab',{name:'My activity',exact:true}).tap();await page.getByText('25 KAS',{exact:true}).waitFor();await page.getByRole('button',{name:'KRON Buy KRON',exact:true}).tap();
  modal=page.getByRole('dialog');await modal.getByText('Completed',{exact:true}).waitFor();await modal.getByText('Kaspa Mainnet',{exact:true}).waitFor();await modal.getByText('3,308 KRON',{exact:true}).waitFor();assert(!/Unavailable/.test(await modal.locator('.card').first().innerText()));
  await screenshot(page,'kron-completed-exact-metadata');await modal.getByRole('button',{name:'Open swap status',exact:true}).tap();await page.getByRole('dialog').getByRole('heading',{name:'Swap completed',exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Return to KRON DEX',exact:true}).tap();await page.getByRole('button',{name:'← All DEXs',exact:true}).tap();
  const calls=await page.evaluate(()=>window.__savedCalls);assert(!calls.some(c=>c.endsWith('.submit')||c.endsWith('.resume')));console.log('Built saved DEX UI: expired unsigned Forge draft, visible cancellation/progress/error controls at 320–768px, no competing poll, KRON completed status and exact network/token/history KAS passed.');
 }finally{await page.evaluate(theme=>{Worker.prototype.postMessage=window.__savedOriginal;document.documentElement.dataset.theme=theme;},prior);await page.setViewportSize({width:390,height:844});}
}
