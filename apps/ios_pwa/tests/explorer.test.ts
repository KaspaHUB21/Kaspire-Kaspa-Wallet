import test from 'node:test';import assert from 'node:assert/strict';
import {explorerReadPath,explorerReadRequest,explorerStorageKey} from '../src/domain/explorer-policy';
import {dotkDisplayName,dotkBareDisplayName} from '../src/domain/dotk-orders';
test('Explorer bridges precisely the public Android sources, never a wallet/signing/provider API',()=>{
 for(const [method,url,prefix]of [
  ['GET','https://kaspatoken.kaslab.space/api/tokens?layer=KRC20','token'],
  ['POST','https://kaspatoken.kaslab.space/api/token/krc20-nacho/holder-activity','token'],
  ['POST','https://kaspatoken.kaslab.space/api/kcc20/token/'+'a'.repeat(64)+'/transaction-owners','token'],
  ['POST','https://kaspanftnexus.com/api/collections/resolve','nexus'],
  ['GET','https://kaspanftnexus.com/api/collections/kasgoths/traits','nexus'],
  ['GET','https://kaspire.kaslab.space/api/explorer/blockdag','node'],
  ['GET','https://kaspire.kaslab.space/api/local-node/transactions/'+'a'.repeat(64)+'?blockHash='+'b'.repeat(64),'node'],
  ['GET','https://kaspire.kaslab.space/api/local-node/addresses/kaspa%3Aabc/balance','node'],
  ['GET','https://insdomains.org/api/reverse?address=0x123','ins']])assert(explorerReadPath(method,url).startsWith('/explorer-read/'+prefix+'/'));
 for(const [method,url]of [
  ['POST','https://kaspatoken.kaslab.space/api/tokens'],['GET','https://kaspatoken.kaslab.space/api/token/foo/sign'],
  ['POST','https://kaspire.kaslab.space/api/local-node/transactions'],['GET','https://kaspire.kaslab.space/api/explorer/blockdag?x=1'],
  ['GET','https://kaspatoken.kaslab.space/api/token/foo/%73ign'],['GET','https://kaspatoken.kaslab.space.evil.test/api/tokens'],
  ['GET','https://user:pass@kaspatoken.kaslab.space/api/tokens'],['GET','http://kaspatoken.kaslab.space/api/tokens'],
  ['GET','https://kaspatoken.kaslab.space:8443/api/tokens'],['GET','https://kaspatoken.kaslab.space/api/tokens#secret'],
  ['GET','https://ios.kaspire.me/assets/wallet.worker.js'],['DELETE','https://kaspatoken.kaslab.space/api/tokens'],
  ['GET','https://kaspanftnexus.com/api/nfts/a/b/sign']])assert.throws(()=>explorerReadPath(method,url));
 const raw={id:'1',url:'https://kaspatoken.kaslab.space/api/tokens',method:'GET',body:null};assert.equal(explorerReadRequest(JSON.stringify(raw)).body,undefined);
 for(const change of [{id:'__proto__'},{id:123},{body:{}},{url:'https://evil.test'}, {method:'wallet.signPskt'}])assert.throws(()=>explorerReadRequest(JSON.stringify({...raw,...change})));
 assert.throws(()=>explorerReadRequest(' '.repeat(65537)));assert.equal(explorerStorageKey('walletconnect.sdk.react.v1'),false);assert.equal(explorerStorageKey('kaspire.react.theme'),false);assert.equal(explorerStorageKey('kaspa-token-explorer-portfolio-v1'),true);
});
test('dot.k labels never duplicate an existing suffix; contract inputs are unchanged',()=>{
 for(const name of ['hub21','kaspire','steppenwolf']){assert.equal(dotkDisplayName(name),name+'.k');assert.equal(dotkDisplayName(name+'.k'),name+'.k');assert.equal(dotkBareDisplayName(name+'.k'),name);}
});
