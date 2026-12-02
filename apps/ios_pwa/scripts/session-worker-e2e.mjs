import assert from 'node:assert/strict';
function payload(address){const alphabet='qpzry9x8gf2tvdw0s3jn54khce6mua7l';let bits=0,value=0;const bytes=[];for(const c of address.split(':')[1].slice(0,-8)){value=(value<<5)|alphabet.indexOf(c);bits+=5;while(bits>=8){bits-=8;bytes.push((value>>bits)&255);value&=(1<<bits)-1;}}assert.equal(bytes[0],0);return Buffer.from(bytes.slice(1)).toString('hex');}
export async function checkSessionWorker({profile,phrase,password}){
 const f=await profile(false),{page,context,rpc}=f;
 try{
  await rpc('wallet.importWallet',{phrase});const root=await rpc('context'),accepted=new Set(),posts=[];let coin=1;
  const json=(route,value,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(value)});
  await context.route('https://kaspire.kaslab.space/**',async route=>{
   const request=route.request(),url=new URL(request.url()),p=url.pathname;
   if(request.method()==='POST'){
    assert.equal(p,'/api/transactions');const saved=await rpc('wallet.savedSignedOperations'),id=Object.keys(saved).at(-1);assert(id,'Signed bytes must be durable before submission');posts.push(request.postData());accepted.add(id);return json(route,{transactionId:id});
   }
   if(p.includes('/transactions/')){const id=p.split('/').at(-1);return json(route,accepted.has(id)?{transaction_id:id,is_accepted:true}:{},accepted.has(id)?200:404);}
   if(p.endsWith('/utxos')){const a=decodeURIComponent(p.split('/').at(-2));return json(route,a===root.address?[{address:a,outpoint:{transactionId:coin.toString(16).padStart(2,'0').repeat(32),index:0},utxoEntry:{amount:'200000000000',blockDaaScore:'1',isCoinbase:false,scriptPublicKey:{version:0,scriptPublicKey:'20'+payload(a)+'ac'}}}]:[]);}
   if(p.endsWith('/fee-estimate'))return json(route,{priorityBucket:{feerate:100}});
   if(p.endsWith('/blockdag'))return json(route,{virtualDaaScore:1000});
   return json(route,{},404);
  });
  const prepare=(amount='1')=>rpc('transfer.prepare',{kind:'kas',recipient:root.address,amount});
  const begin=async prepared=>{await page.evaluate(id=>{window.sessionOutcome=undefined;window.sessionTask=window.rpc('transfer.submit',{id}).then(value=>({value}),error=>({error:error.message})).then(result=>window.sessionOutcome=result);},prepared.id);await page.waitForFunction(()=>window.approvals.length||window.sessionOutcome);const a=await page.evaluate(()=>window.approvals.shift());assert(a,JSON.stringify(await page.evaluate(()=>window.sessionOutcome)));assert.equal(a.authentication,'session');assert.equal(a.operation,'signTransaction');return a;};
  const answer=async(a,approved=true)=>{await rpc('approval.answer',{id:a.id,approved,...(approved?{session:true}:{})});await page.waitForFunction(()=>window.sessionOutcome);return page.evaluate(()=>window.sessionOutcome);};
  let a=await begin(await prepare());assert.equal(posts.length,0);assert.equal(Object.keys(await rpc('wallet.savedSignedOperations')).length,0);assert((await answer(a,false)).error);assert.equal(posts.length,0);
  for(const amount of ['1','2']){a=await begin(await prepare(amount));const result=await answer(a);assert(!result.error,result.error);assert.equal((await rpc('transfer.check')).status,'confirmed');coin++;}
  assert.equal(posts.length,2,'Two transactions after ONE vault unlock, with no per-transaction credentials');
  await assert.rejects(rpc('wallet.authorizeSessionTransaction',{operation:'exportPrivateKey',binding:root.address}),/Unregistered/);
  // Message signatures are outside the requested transaction-only policy.
  await page.evaluate(({address,account})=>{window.messageOutcome=undefined;window.messageTask=window.rpc('provider.request',{chain:'kaspa:mainnet',account,method:'kaspa_signPersonal',params:{message:'Public session boundary fixture'},origin:'https://fixture.invalid'}).then(value=>({value}),error=>({error:error.message})).then(v=>window.messageOutcome=v);},{address:root.address,account:root.address.split(':')[1]});
  await page.waitForFunction(()=>window.approvals.length);const message=await page.evaluate(()=>window.approvals.shift());assert.equal(message.operation,'signPersonalMessage');assert.notEqual(message.authentication,'session');await rpc('approval.answer',{id:message.id,approved:true,session:true});await page.waitForFunction(()=>window.messageOutcome);assert.match((await page.evaluate(()=>window.messageOutcome)).error,/Session approval/);assert.equal(posts.length,2);
  a=await begin(await prepare('3'));await rpc('wallet.lock');await rpc('wallet.unlock',{password});await assert.rejects(rpc('approval.answer',{id:a.id,approved:true,session:true}),/no longer valid/);await page.waitForFunction(()=>window.sessionOutcome);assert.equal(posts.length,2);
  // Changing wallet/network cancels the old exact review, but a fresh review in
  // the still-unlocked vault does not require another credential prompt.
  a=await begin(await prepare('3'));await rpc('context.set',{network:'testnet-10'});await assert.rejects(rpc('approval.answer',{id:a.id,approved:true,session:true}),/no longer valid/);await rpc('context.set',{network:'mainnet'});
  a=await begin(await prepare('3'));assert(!(await answer(a)).error);assert.equal((await rpc('transfer.check')).status,'confirmed');coin++;
  await rpc('wallet.store.write',{key:'contacts.v1',value:JSON.stringify([{id:'session-fixture',name:'Own fixture',address:root.address}])});await rpc('policy.recipients.set',{enabled:true});a=await begin(await prepare('4'));await rpc('wallet.store.write',{key:'contacts.v1',value:'[]'});assert.match((await answer(a)).error,/not in your address book/);assert.equal(posts.length,3,'Session reuse must not bypass a policy change during review');await rpc('policy.recipients.set',{enabled:false});
  await rpc('session.configure',{minutes:1});a=await begin(await prepare('4'));
  console.log('Session fixture: waiting for the real one-minute worker idle boundary (no synthetic clock or production test bridge).');
  await page.waitForTimeout(61050);assert.equal(await rpc('session.touch'),false,'Expired activity cannot revive the unlocked session');assert.equal((await rpc('wallet.status')).locked,true);await assert.rejects(rpc('approval.answer',{id:a.id,approved:true,session:true}),/no longer valid/);assert.equal(posts.length,3);
  await rpc('wallet.unlock',{password});a=await begin(await prepare('4'));assert(!(await answer(a)).error);assert.equal(posts.length,4);assert.equal((await rpc('transfer.check')).status,'confirmed');
  const before=await rpc('wallet.savedSignedOperations');await rpc('wallet.lock');await rpc('wallet.unlock',{password});assert.deepEqual(await rpc('wallet.savedSignedOperations'),before);
  console.log('ACTUAL session transaction worker: multiple exact-review confirmations without credentials after one unlock, explicit reject, no silent signing, message/export denial, stale review rejection after lock/network change, real idle expiry cannot be revived by touch, fresh unlock and durable recovery passed. No live payments.');
 }finally{await f.close();}
}
