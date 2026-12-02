import assert from 'node:assert/strict';
export async function checkNexus({page,context,password,address}){
 let challenges=0,verifications=0,offers=0,privateGets=0,expired=false;
 const route='https://kaspire.kaslab.space/nexus-test-v1/**',id='c'+'a'.repeat(24),nft={collectionId:'FIXCOL',tokenId:'1',currentOwnerWallet:'kaspa:fixture-other'};
 await context.route(route,async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname.split('/nexus-test-v1/')[1];let body;
  if(path==='auth/internal-challenge'){
   challenges++;const issuedAt=new Date().toISOString(),expiresAt=new Date(Date.now()+300000).toISOString(),nonce='a'.repeat(43);
   body={nonce,expiresAt,message:`Kaspire Internal NFT Offers\n\nDomain: kaspire.kaslab.space\nPurpose: internal-private-offers-v1\nWallet: ${address}\nNonce: ${nonce}\nIssued at: ${issuedAt}\nExpires at: ${expiresAt}\n\nAuthenticate this wallet for private offers and notifications inside Kaspire only.\nThis signature does not create a transaction or spend funds.`};
  }else if(path==='auth/internal-verify'){verifications++;const signed=request.postDataJSON();assert(signed.signature);assert(signed.publicKey);expired=false;body={walletAddress:address,token:'local-fixture-only'};}
  else if(path==='offers/active')body=[nft];
  else if(path==='nft/FIXCOL/1')body={...nft,nft};
  else if(path.startsWith('dashboard/')){privateGets++;assert.equal(request.headers().authorization,'Bearer local-fixture-only');if(expired)return route.fulfill({status:401,contentType:'application/json',body:'{"error":"Fixture session expired"}'});body=path==='dashboard/sent'&&offers?[{...nft,nftCache:nft,id,status:'OPEN',currentAmountSompi:'100000000',expiresAt:new Date(Date.now()+3600000).toISOString()}]:[];}
  else if(path==='offers'&&request.method()==='POST'){offers++;assert.equal(request.headers().authorization,'Bearer local-fixture-only');body={id};}
  else if(path==='offers/'+id+'/cancel'){assert.equal(request.headers().authorization,'Bearer local-fixture-only');body={id,status:'CANCELLED'};}
  else throw Error('Unexpected Nexus fixture '+path);
  return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
 });
 const enter=async()=>{await page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).tap();await page.getByRole('button',{name:/^Nexus Offers notifications/}).tap();await page.getByRole('heading',{name:'Nexus Offers',level:2,exact:true}).waitFor();};
 const approve=async()=>{await page.getByRole('dialog').getByRole('heading',{name:'Authenticate Nexus private offers',exact:true}).waitFor();const verified=page.waitForResponse(response=>response.url().endsWith('/nexus-test-v1/auth/internal-verify')&&response.status()===200),loaded=page.waitForResponse(response=>response.url().includes('/nexus-test-v1/dashboard/')&&response.status()===200);await page.getByRole('dialog').getByRole('button',{name:'Continue',exact:true}).tap();await verified;await loaded;await page.getByRole('dialog').waitFor({state:'hidden'});};
 await enter();await approve();await page.getByRole('button',{name:'Authenticate private offers',exact:true}).waitFor({state:'hidden'});assert.equal(challenges,1);assert.equal(verifications,1);
 await page.getByRole('tab',{name:'Browse',exact:true}).tap();await page.getByRole('button',{name:'View details',exact:true}).tap();await page.getByRole('button',{name:'Make private offer',exact:true}).tap();await page.getByLabel('Offer KAS',{exact:true}).fill('1');await page.getByLabel('This is a non-binding offer. No funds are locked.',{exact:true}).check();await page.getByRole('button',{name:'Submit private offer',exact:true}).tap();await page.getByRole('dialog').waitFor({state:'hidden'});await page.getByRole('button',{name:'View offer actions',exact:true}).waitFor();assert.equal(challenges,1,'Creating offers must reuse unlocked-session login');
 await page.getByRole('button',{name:'View offer actions',exact:true}).tap();await page.getByRole('button',{name:'cancel',exact:true}).tap();await page.getByRole('button',{name:'Confirm',exact:true}).tap();await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal(challenges,1,'Offer actions must not reauthenticate');
 await enter();await page.getByRole('tab',{name:'Received',exact:true}).tap();await page.waitForTimeout(80);assert.equal(challenges,1,'Navigation must keep the login');assert.equal(await page.getByRole('button',{name:'Authenticate private offers',exact:true}).count(),0);assert(privateGets>0);
 await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).tap();await page.getByText('Security',{exact:true}).tap();await page.getByRole('button',{name:'Lock Kaspire',exact:true}).tap();await page.getByRole('button',{name:'Unlock',exact:true}).waitFor();await page.getByLabel('Enter wallet password',{exact:true}).fill(password);await page.getByRole('button',{name:'Unlock',exact:true}).tap();await page.getByRole('navigation').waitFor();await enter();await approve();assert.equal(challenges,2);assert.equal(verifications,2);
 expired=true;await page.getByRole('tab',{name:'Received',exact:true}).tap();await page.getByText('Fixture session expired',{exact:true}).waitFor();await page.getByRole('button',{name:'Authenticate private offers',exact:true}).waitFor();await page.getByRole('button',{name:'Authenticate private offers',exact:true}).tap();await approve();await page.getByRole('button',{name:'Authenticate private offers',exact:true}).waitFor({state:'hidden'});assert.equal(challenges,3);
 console.log('Packaged Nexus: one login per unlocked wallet, no stale login button, offer/action/navigation reuse, lock reset and expired-session recovery passed.');
 await context.unroute(route);
}
