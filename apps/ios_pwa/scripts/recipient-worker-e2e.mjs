import assert from 'node:assert/strict';
export async function checkRecipientWorker({profile}){
 const f=await profile(false);let mode='found',knsReads=0,compatReads=0,posts=0;
 try{
  await f.rpc('wallet.importPrivateKey',{privateKey:'56'.repeat(32)});const account=await f.rpc('context'),address=account.address;
  const alphabet='qpzry9x8gf2tvdw0s3jn54khce6mua7l';let value=0,bits=0;const bytes=[];for(const c of address.split(':')[1].slice(0,-8)){value=(value<<5)|alphabet.indexOf(c);bits+=5;while(bits>=8){bits-=8;bytes.push((value>>bits)&255);value&=(1<<bits)-1;}}const owner=Buffer.from(bytes.slice(1)).toString('hex');assert.equal(owner.length,64);
  await f.context.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url()),json=(data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
   if(url.hostname==='api.knsdomains.org'&&url.pathname.endsWith('/assets')){knsReads++;assert.equal(url.searchParams.get('asset'),'giggsy11.kas');if(mode==='offline'||mode==='fallback')return json({},503);return json({data:{assets:mode==='missing'?[]:[{asset:'other.kas',owner:'wrong'},{asset:'giggsy11.kas',owner:mode==='checksum'?address.slice(0,-1)+(address.endsWith('q')?'p':'q'):address}]}});}
   if(url.pathname.endsWith('/api/wallet/krc20/giggsy11.kas')){compatReads++;return mode==='fallback'?json({data:{address}}):json({},503);}
   if(url.pathname.endsWith('/utxos'))return json(decodeURIComponent(url.pathname.split('/').at(-2))===address?[{address,outpoint:{transactionId:'a'.repeat(64),index:0},utxoEntry:{amount:200000000000,scriptPublicKey:{version:0,scriptPublicKey:'20'+owner+'ac'},blockDaaScore:1,isCoinbase:false}}]:[]);
   if(url.pathname.endsWith('/fee-estimate'))return json({priorityBucket:{feerate:1}});
   if(request.method()==='POST'){posts++;return json({},503);}
   return route.fallback();
  });
  const prepare=()=>f.rpc('transfer.prepare',{kind:'kas',recipient:' Giggsy11.KAS ',amount:'1'});
  const first=await prepare();assert.equal(first.review.recipient,address);assert.equal(first.operation.recipient,address);assert.equal(knsReads,1);assert.equal(compatReads,0);assert.equal(posts,0);assert.equal((await f.page.evaluate(()=>window.approvals)).length,0);
  mode='checksum';await assert.rejects(prepare(),/Invalid Kaspa address/);mode='missing';await assert.rejects(prepare(),/not found/);
  mode='offline';await assert.rejects(prepare(),/temporarily unavailable/);mode='fallback';assert.equal((await prepare()).review.recipient,address);
  await f.rpc('context.set',{network:'testnet-10'});const count=knsReads;await assert.rejects(prepare(),/Invalid Kaspa address/);assert.equal(knsReads,count);assert.equal(posts,0);assert.deepEqual(await f.rpc('wallet.savedSignedOperations'),{});
  console.log('ACTUAL worker/Rust KAS → KNS: normalized exact-name resolution, correct reviewed recipient, no NFT fallback, invalid checksum/missing name/offline rejection, bounded compatibility fallback and TN10 denial passed. No approval, signature or broadcast.');
 }finally{await f.close();}
}
