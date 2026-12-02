import assert from 'node:assert/strict';
/** Exercise the shipped UI with local worker-response fixtures. No signing or broadcast. */
export async function checkDexQuotes({page,screenshot}){
 await page.evaluate(()=>{
  const original=Worker.prototype.postMessage;window.__quoteWorkerOriginal=original;window.__quoteFixtureCalls=[];
  Worker.prototype.postMessage=function(message,...rest){
   const venue=message.method==='dex'?message.args.venue:message.method.split('.')[0],action=message.method==='dex'?message.args.action:message.method.split('.')[1],args=message.method==='dex'?message.args.args:message.args;
   if(!['rocket','kasseal','kron','kforge','kasforge','braid'].includes(venue))return original.call(this,message,...rest);
   window.__quoteFixtureCalls.push(venue+'.'+action);
   const t={id:'a'.repeat(64),tokenId:'a'.repeat(64),covenantId:'a'.repeat(64),symbol:'QFIX',ticker:'QFIX',decimals:venue==='rocket'||venue==='braid'?3:0,graduated:true,meta:{covenantId:'a'.repeat(64),ticker:'QFIX',decimals:0}},native={id:'0'.repeat(64),symbol:'KAS',decimals:8};
   const side=args.side??window.__quoteSide??'buy';if(action==='quote')window.__quoteSide=side;
   const rocket={direction:side,amount_tokens:'90151',kas_flow_sompi:'2499981529',platform_fee_sompi:'200000000',partner_fee_sompi:'100000000',net_kas_sompi:side==='buy'?'-2799981529':'2199981529',pool_txid:'technical-only',reserve_tokens:'123456789'};
   const seal={side,tokenAmount:'10000',kasSompi:'200000000',protocolFeeSompi:'2000000',depositSompi:'500000000',maxSpendSompi:'710000000'};
   const kron={side,tokenAmount:'10000',grossKasSompi:'200000000',netKasSompi:'199000000',creatorFeeSompi:'500000',platformFeeSompi:'500000'};
   const forge={verified:{tokens:'10000',walletNet:'700000000',networkFee:'1000',marketKas:'200000000',cellReserveChange:'500000000',buyBudgetSompi:'200000000',unspentBudgetSompi:'0'}};
   const q=venue==='rocket'?{id:'local',quote:rocket,token:t}:venue==='kasseal'?{...seal,quoteId:'local'}:venue==='kron'?{...kron,quoteId:'local',token:t}:venue==='kforge'?{id:'local',review:{tradeSummary:forge}}:venue==='kasforge'?{id:'local',side,payKas:25,localAmount:side==='buy'?'25':'10000',receiveTokens:'10000',receiveKas:20,swapFeeKas:.25}: {id:'local',localAmount:'2500000000',amountOut:'90151',localFloor:'89000',walletFee:{unit:'kas',amount:'25000000'},fromToken:native,toToken:t};
   let result;
   if(action==='tokens')result=venue==='braid'?[native,t,{...t,id:'b'.repeat(64),symbol:'OUT'}]:[t];
   else if(action==='context')result={balanceSompi:'100000000000',holdingRaw:'100000000',saved:[],activity:[],assets:[]};
   else if(action==='notes')result={notes:[]};
   else if(action==='quote'){result=q;if(venue==='braid'&&args.from===t.id)result={...q,fromToken:t,toToken:native,localAmount:'10000',amountOut:'2000000000',localFloor:'1980000000'};window.__lastQuoteFixture=result;}
   else if(action==='prepare')result={id:'local',summary:venue==='rocket'?rocket:venue==='kasseal'?seal:venue==='kron'?kron:undefined,quote:venue==='braid'?window.__lastQuoteFixture:undefined,review:{feeSompi:'1000',warnings:['Visible signing warning fixture'],tradeSummary:venue==='kforge'?forge:undefined},rawPlan:venue==='kasforge'?[{tradeSummary:{amount:'2500000000',minimumOut:'9900'}}]:undefined,reviews:venue==='kasforge'?[{feeSompi:'1000',warnings:['Visible signing warning fixture']}]:undefined};
   else throw Error('Unexpected DEX mutation in local UI test: '+action);
   queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:{id:message.id,result}})));
  };
 });
 try{
  for(const [venue,name]of [['rocket','KaspaRocket'],['kasseal','Kasseal DEX'],['kron','Kron DEX'],['kforge','KForge'],['kasforge','KasForge'],['braid','Braid Aggregator']]){
   await page.getByRole('button',{name:new RegExp(name)}).tap();
   if(venue!=='braid')await page.getByRole('button',{name:/QFIX/}).tap();
   await page.waitForFunction(()=>!document.querySelector('[role=status]'));
   for(const side of ['buy','sell']){
    if(side==='sell'&&venue!=='braid')await page.getByRole('tab',{name:'Sell',exact:true}).tap();
    if(side==='sell'&&venue==='braid'){
     for(const [direction,symbol]of [['You pay','OUT'],['You receive','KAS'],['You pay','QFIX']]){
      await page.getByRole('button',{name:'Choose token · '+direction,exact:true}).tap();const picker=page.getByRole('dialog',{name:'Select token',exact:true});await picker.getByLabel('Search ticker or covenant ID',{exact:true}).fill(symbol);await picker.getByRole('button',{name:new RegExp(symbol)}).tap();
     }
    }
    await page.locator('form input').last().fill(side==='buy'?'25':'10');
    await page.getByRole('button',{name:'Get live quote',exact:true}).tap();
    const quote=page.locator('.dex-quote');await quote.waitFor();
    const text=await quote.innerText();assert(!/sompi|Pool_txid|Reserve_tokens|Direction|Uneconomic/i.test(text));assert(text.includes('KAS'));
    if(venue==='rocket'){assert(text.includes('90.151 QFIX'));assert(text.includes(side==='buy'?'27.99981529 KAS':'21.99981529 KAS'));assert(text.includes(side==='buy'?'Total KAS spent':'Net KAS received'));}
    if(venue==='kasseal')assert(text.includes(side==='buy'?'Refundable token-cell deposit':'Token sale proceeds'));
    if(venue==='kron')assert(text.includes(side==='buy'?'Trade + protocol fees':'Net KAS returned'));
    if(venue==='kforge')assert(text.includes(side==='buy'?'Wallet pays (all-in)':'Wallet receives (net)'));
    if(venue==='kasforge')assert(text.includes('Estimate only'));
    if(venue==='braid')assert(text.includes('Guaranteed minimum'));
    await page.setViewportSize({width:320,height:740});assert(await quote.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Quote must fit a narrow phone');await page.setViewportSize({width:390,height:844});
    await quote.scrollIntoViewIfNeeded();await screenshot(page,'quote-'+venue+'-'+side);
    await page.getByRole('button',{name:venue==='kasforge'?'Review Forge order':venue==='braid'?'Review swap deposit':'Review swap',exact:true}).tap();
    const modal=page.getByRole('dialog',{name:'Review '+(venue==='rocket'?'KaspaRocket':venue==='kron'?'KRON':venue==='kasseal'?'Kasseal':venue==='kforge'?'KForge':venue==='kasforge'?'KasForge':'Braid')+' swap',exact:true});
    await modal.getByText('Visible signing warning fixture',{exact:true}).first().waitFor();await modal.getByText('0.00001 KAS',{exact:true}).first().waitFor();
    assert.equal(await modal.locator('details[open]').count(),0,'Raw reviews are collapsed, warnings are not');
    await modal.getByRole('button',{name:'Continue to authorization',exact:true}).waitFor();
    await modal.getByRole('button',{name:'Close dialog',exact:true}).tap();
   }
   await page.getByRole('button',{name:'← All DEXs',exact:true}).tap();
  }
  const calls=await page.evaluate(()=>window.__quoteFixtureCalls);assert(!calls.some(s=>/submit|sign|resume|recover/.test(s)));
  console.log('Built quote UI: all six DEXes, buy/sell, readable exact units, narrow layout, prepared terms, network fees and visible signing warnings passed with local worker-response fixtures. No signing or broadcast.');
 }finally{await page.evaluate(()=>{Worker.prototype.postMessage=window.__quoteWorkerOriginal;delete window.__quoteWorkerOriginal;delete window.__quoteSide;});}
}
