import assert from 'node:assert/strict';
export async function checkMarketPurchaseUI({page,screenshot}){
 const theme=await page.locator('html').getAttribute('data-theme');
 await page.evaluate(()=>{
  window.__purchaseOriginal=Worker.prototype.postMessage;window.__purchaseReady=false;window.__purchaseChecks=0;window.__purchaseCalls=[];window.__purchaseKind='nft';
  Worker.prototype.postMessage=function(message,...rest){
   const {method,args}=message;let result,error;
   if(method==='market.nft.browse')result={offers:[{ticker:'BUYFIX',tokenId:'7',seller:'kaspa:other-fixture',priceSompi:'100000000',status:'active',listingTransactionId:'a'.repeat(64)}],collections:[],traitOptions:{},nextOffset:null};
   else if(method==='market.nft.pending')result={pending:false,saved:[]};
   else if(method==='market.dotk.browse')result=[{terms:{name:'buyfixture',seller:'kaspa:other-fixture',priceSompi:'100000000'},listingTxId:'b'.repeat(64),saleId:'c'.repeat(64)}];
   else if(method==='market.dotk.saved')result=[];
   else if(method==='market.dotk.status')result={state:'active'};
   else if(['market.nft.operation','market.dotk.operation'].includes(method)){
    window.__purchaseCalls.push({method,args});window.__purchaseKind=method.includes('.dotk.')?'dotk':'nft';result={action:args.action,transactionId:'e'.repeat(64),status:'pending',published:window.__purchaseKind==='dotk'};
   }else if(method==='wallet.checkSavedPayment'){
    window.__purchaseCalls.push({method,args});window.__purchaseChecks++;if(window.__purchaseChecks===1)error='Fixture marketplace confirmation offline';else result={transactionId:args.transactionId,operation:window.__purchaseKind==='dotk'?'signDotkMarket':'signPskt',confirmed:window.__purchaseReady};
   }else return window.__purchaseOriginal.call(this,message,...rest);
   setTimeout(()=>this.dispatchEvent(new MessageEvent('message',{data:{id:message.id,result,error}})),20);
  };
 });
 try{
  for(const venue of ['nft','dotk']){
   await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await page.locator('.dashboard-actions').getByRole('button',{name:'K-Agora',exact:true}).tap();
   await page.evaluate(()=>{window.__purchaseReady=false;window.__purchaseChecks=0;window.__purchaseCalls=[];});
   await page.getByRole('button',{name:venue==='nft'?'NFT Market':'dot.k Market',exact:true}).tap();await page.getByRole('button',{name:'View order',exact:true}).first().tap();await page.getByRole('dialog').getByRole('button',{name:'Review purchase',exact:true}).tap();
   const receipt=page.getByRole('dialog');await receipt.getByRole('progressbar',{name:'Completing purchase',exact:true}).waitFor();assert.equal(await receipt.getByRole('heading',{name:'Purchase confirmed',exact:true}).count(),0);assert.equal(await receipt.getByRole('heading',{name:'Listing published',exact:true}).count(),0);
   await receipt.getByRole('alert').filter({hasText:'Fixture marketplace confirmation offline'}).waitFor();
   for(const t of ['paperwhite','cosmic','hub21','neptune','glacier','emerald','amethyst','sakura','crimson','phoenix','cypherpunk','midnight']){
    await page.evaluate(t=>document.documentElement.dataset.theme=t,t);for(const width of [320,390,768]){await page.setViewportSize({width,height:844});assert(await receipt.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Purchase overflow '+venue+' '+t+' '+width);}
   }
   await page.setViewportSize({width:390,height:844});await screenshot(page,'purchase-confirming-'+venue);await page.evaluate(()=>window.__purchaseReady=true);await receipt.getByRole('heading',{name:'Purchase confirmed',exact:true}).waitFor();assert.equal(await receipt.getByRole('progressbar').count(),0);
   const calls=await page.evaluate(()=>window.__purchaseCalls);assert.equal(calls.filter(c=>c.method.endsWith('.operation')).length,1);assert(calls.filter(c=>c.method==='wallet.checkSavedPayment').length>=2);assert(!calls.some(c=>/resume|submit|sign/.test(c.method)));
   await receipt.getByRole('button',{name:venue==='nft'?'Return to NFT Market':'Return to dot.k Market',exact:true}).tap();
  }
  console.log('Built Agora NFT + dot.k purchase UI: indeterminate loading, offline/slow exact-journal checks, automatic verified success, no duplicate purchase/sign/submit, all 12 themes and 320–768px passed (UI fixtures only).');
 }finally{await page.evaluate(t=>{Worker.prototype.postMessage=window.__purchaseOriginal;document.documentElement.dataset.theme=t;},theme);await page.setViewportSize({width:390,height:844});}
}
