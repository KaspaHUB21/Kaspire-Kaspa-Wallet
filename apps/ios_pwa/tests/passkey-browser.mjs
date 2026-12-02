// Browser-level ceremony/controller regression, NOT a physical Face ID test
// and NOT a complete built-wallet signing test. The authenticator is Chromium's
// virtual CTAP2 PRF authenticator; the RPC endpoint is an assertion-only fixture.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright';

const scratch=process.env.KASPIRE_TEST_SCRATCH;
if(!scratch||!path.isAbsolute(scratch))throw Error('Use an isolated scratch directory.');
const file=path.join(scratch,'passkey-fixture.js');
await build({stdin:{contents:`
 import {PasskeyAuthentication} from './src/security/passkey';
 const calls=[],proofs=[];let config;
 const auth=new PasskeyAuthentication({call:async(method,args)=>{
  if(args.prfKey.length!==32)throw Error('No PRF proof reached the RPC boundary.');
  proofs.push(args.prfKey);calls.push({method,id:args.id,generation:args.generation});return true;
 }});
 const status=()=>({...config,enabled:true,generation:9});
 for(const [id,fn]of Object.entries({
  register:async()=>{config=await auth.register();},
  enable:()=>auth.enable(config,'Disposable local fixture password',9),
  unlock:()=>auth.unlock(status()),
  approve:()=>auth.approve(status(),'fixture-review-1')
 }))document.getElementById(id).onclick=()=>{window.lastError=null;window.done=null;void fn().then(()=>window.done=id,e=>window.lastError=e.message);};
 window.inspect=()=>({calls,wiped:proofs.every(p=>p.every(v=>v===0)),origin:config?.origin});
 window.loaded=true;
 `,resolveDir:process.cwd(),sourcefile:'passkey-fixture.ts',loader:'ts'},outfile:file,bundle:true,platform:'browser',format:'iife',target:'safari16.4',sourcemap:false});
const server=http.createServer((req,res)=>{
 if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(fs.readFileSync(file));return;}
 if(req.url!=='/'){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
 res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><title>Local passkey regression</title><button id="register">Register</button><button id="enable">Verify and enable</button><button id="unlock">Unlock</button><button id="approve">Approve reviewed operation</button><script src="/fixture.js"></script>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
// WebAuthn RP IDs are domain names, not literal IP addresses. localhost is
// secure-context eligible and resolves only inside the loopback-only sandbox.
const origin='http://localhost:'+server.address().port;
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.PWA_CHROMIUM??'/usr/lib/chromium/chromium',args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking']});
 const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 const page=await context.newPage(),cdp=await context.newCDPSession(page);
 await cdp.send('WebAuthn.enable',{enableUI:false});
 const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',ctap2Version:'ctap2_1',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,hasPrf:true,automaticPresenceSimulation:true}});
 await page.goto(origin);await page.waitForFunction(()=>window.loaded===true);
 for(const id of ['register','enable','unlock','approve']){
  await page.locator('#'+id).tap();await page.waitForFunction(id=>window.done===id||!!window.lastError,id);
  assert.equal(await page.evaluate(()=>window.lastError),null,id);
 }
 const state=await page.evaluate(()=>window.inspect());
 assert.deepEqual(state.calls.map(row=>row.method),['wallet.enableBiometric','wallet.unlockBiometric','approval.answerBiometric']);
 assert.equal(state.calls[2].id,'fixture-review-1');assert(state.calls.every(row=>row.generation===9));assert.equal(state.wiped,true);assert.equal(state.origin,origin);
 await cdp.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId});
 console.log('Virtual-browser PRF: registration, separate assertion, unlock and bound review handoff passed; transient proof arrays cleared.');
 console.log('Scope: controller + real Chromium WebAuthn; RPC fixture only, no payment or physical iPhone claim.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
