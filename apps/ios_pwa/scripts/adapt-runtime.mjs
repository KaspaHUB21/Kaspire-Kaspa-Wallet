// Narrow, fail-closed adaptation of the reviewed PWA runtime. The original
// source fingerprints are kept separately; none of the original apps is edited.
import fs from 'node:fs';
import path from 'node:path';
export function adaptRuntime(root){
 const file=path.join(root,'apps/pwa_runtime/src/runtime.ts');let text=fs.readFileSync(file,'utf8');
 function once(before,after){if(text.split(before).length!==2)throw Error('Reviewed runtime changed; inspect adaptation: '+before.slice(0,85));text=text.replace(before,after);}
 text="import {UnlockedSession,requireSessionReview} from './sessionTransactions';\n"+text;
 once('  private failed=0;', '  private transactionSession=new UnlockedSession();\n  private failed=0;');
 once('listingContinuation?:true}>();','listingContinuation?:true;sessionTransaction?:true}>();');
 once('    return grant;','    if(grant.sessionTransaction&&this.transactionSession.expired()){this.lock();throw Error(\'Wallet session expired. Unlock Kaspire again.\');}\n    return grant;');
 once("      this.consume(String(args.authorizationToken),'signHiddenKas',String(args.reviewHash));", "      const grant=this.consume(String(args.authorizationToken),'signHiddenKas',String(args.reviewHash));");
 once('      const signed={...parsed(core.signHiddenKas(wallet.secret,request,args.reviewHash)),request:data};', "      if(grant.sessionTransaction&&this.transactionSession.expired()){this.lock();throw Error('Wallet session expired. Unlock Kaspire again.');}\n      const signed={...parsed(core.signHiddenKas(wallet.secret,request,args.reviewHash)),request:data};");
 once("      if(epoch!==this.epoch||wallet.id!==this.selected().id)throw Error('Wallet context changed. Nothing was signed.');", "      if(grant.sessionTransaction&&this.transactionSession.expired()){this.lock();throw Error('Wallet session expired. Unlock Kaspire again.');}\n      if(epoch!==this.epoch||wallet.id!==this.selected().id)throw Error('Wallet context changed. Nothing was signed.');");
 once('    this.epoch++; this.payload=undefined;', '    this.transactionSession.clear();\n    this.epoch++; this.payload=undefined;');
 once('    return true;\n  }\n  private async owned(address:string)', '    this.transactionSession.unlocked();\n    return true;\n  }\n  private async owned(address:string)');
 once("    if (method==='authorizeOperation'||method==='authorizeOperationBiometric') {",`    if(method==='configureSessionLock'){
      if(this.payload&&this.transactionSession.expired())this.lock();
      this.transactionSession.configure(args.minutes);return true;
    }
    if(method==='touchUnlockedSession'){
      if(!this.payload)return false;
      if(!this.transactionSession.touch()){this.lock();return false;}
      return true;
    }
    if(method==='authorizeSessionTransaction'){
      void this.unlocked;
      if(this.transactionSession.expired()){this.lock();throw Error('Wallet session expired. Unlock Kaspire again.');}
      const wallet=this.selected();if(wallet.kind==='watch-only')throw Error('Watch-only wallets cannot sign.');
      const operation=String(args.operation),binding=String(args.binding),review=this.reviews.get(binding);
      requireSessionReview(operation,binding,review,wallet.id,this.epoch);
      const token=hex(this.random(32));
      this.approvals.set(token,{operation,binding,wallet:wallet.id,epoch:this.epoch,expires:Date.now()+60000,listing:review?.listing,sessionTransaction:true});
      return token;
    }
    if (method==='authorizeOperation'||method==='authorizeOperationBiometric') {`);
 text=text.replaceAll("'kaspire-ios-vault-v1'","'kaspire-react-vault-v1'").replaceAll('memoryKiB:32768','memoryKiB:65536').replaceAll('iterations:3','iterations:4');
 once('core.deriveBackupKey(password,hex(salt))','core.deriveBackupKeyV3(password,hex(salt))');
 text=text.replace('as Uint8Array;','as Uint8Array<ArrayBuffer>;');
 once('e.memoryKiB!==32768 || e.iterations!==3','e.memoryKiB!==65536 || e.iterations!==4');
 once('!Array.isArray(e.salt) || e.salt.length!==32', '!Array.isArray(e.wrapIv) || e.wrapIv.length!==12 || !Array.isArray(e.wrappedKey) || e.wrappedKey.length!==48 ||\n      !Array.isArray(e.salt) || e.salt.length!==32');
 once('[...e.salt,...e.iv,...e.ciphertext]','[...e.salt,...e.wrapIv,...e.wrappedKey,...e.iv,...e.ciphertext]');
 once('key=await this.derive(password,new Uint8Array(stored.envelope.salt));',`const wrapping=await this.derive(password,new Uint8Array(stored.envelope.salt));
        const rawKey=new Uint8Array(await this.cryptoApi.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(stored.envelope.wrapIv),additionalData:encoder.encode('kaspire-react-dek-v1')},wrapping,new Uint8Array(stored.envelope.wrappedKey)));
        try { key=await this.cryptoApi.subtle.importKey('raw',rawKey,'AES-GCM',false,['encrypt','decrypt']); } finally {rawKey.fill(0);}`);
 once('  private async encrypt(data:Payload,key:CryptoKey,envelope:Envelope) {',`  private async newCipher(password:string) {
    const salt=this.random(32),wrapIv=this.random(12),raw=this.random(32);
    try {
      const wrapping=await this.derive(password,salt);
      const wrappedKey=[...new Uint8Array(await this.cryptoApi.subtle.encrypt({name:'AES-GCM',iv:wrapIv,additionalData:encoder.encode('kaspire-react-dek-v1')},wrapping,raw))];
      const key=await this.cryptoApi.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
      const envelope:Envelope={format:'kaspire-react-vault-v1',kdf:'argon2id-v19',memoryKiB:65536,iterations:4,parallelism:1,salt:[...salt],wrapIv:[...wrapIv],wrappedKey,iv:[],ciphertext:[]};
      return {key,envelope};
    } finally {raw.fill(0);}
  }
  private async encrypt(data:Payload,key:CryptoKey,envelope:Envelope) {`);
 once('const salt=this.random(32), key=await this.derive(password,salt);','const {key,envelope}=await this.newCipher(password);');
 once("this.envelope={format:'kaspire-react-vault-v1',kdf:'argon2id-v19',memoryKiB:65536,iterations:4,parallelism:1,salt:[...salt],iv:[],ciphertext:[]};",'this.envelope=envelope;');
 once('const epoch=this.epoch,next=structuredClone(this.unlocked),salt=this.random(32),key=await this.derive(password,salt);','const epoch=this.epoch,next=structuredClone(this.unlocked),{key,envelope:template}=await this.newCipher(password);');
 once("      const template:Envelope={format:'kaspire-react-vault-v1',kdf:'argon2id-v19',memoryKiB:65536,iterations:4,parallelism:1,salt:[...salt],iv:[],ciphertext:[]};\n",'');
 once("core.generateWalletWithWordCount('',24)","core.generateWalletWithWordCount(String(args.passphrase??''),args.wordCount===12?12:24)");
 once('positions=[0,7,15,23]','positions=words.length===12?[0,5,9,11]:[0,7,15,23]');
 once("    if (method==='beginCreate') {", "    if (method==='cancelCreate') { this.pending=undefined;return null; }\n    if (method==='beginCreate') {");
 once('const pending=this.pending; this.pending=undefined;','const pending=this.pending;');
 once("return this.addWallet(pending.material,pending.secret,'mnemonic');",`let material=pending.material,secret=pending.secret;
      if(args.passphrase!==undefined){
        if(typeof args.passphrase!=='string'||args.passphrase.length>1024)throw Error('Invalid BIP-39 passphrase.');
        if(Array.from(args.passphrase).some(c=>c.charCodeAt(0)>127))throw Error('New wallets require an ASCII BIP-39 passphrase. Existing Unicode wallets can still be imported unchanged.');
        material=parsed((await this.loadCore()).importWallet(String(pending.material.mnemonic),args.passphrase));
        secret=args.passphrase?\`mnemonic-passphrase:\${hex(encoder.encode(args.passphrase))}:\${material.mnemonic}\`:\`mnemonic:\${material.mnemonic}\`;
      }
      const result=await this.addWallet(material,secret,'mnemonic');this.pending=undefined;return result;`);
 once("if(data.kind!=='krc20'||!['describe','offer','cancel','buy'].includes(data.action))throw Error('Only KRC20 listings, purchases and cancellation are available in KaspaCom on this iOS build.');", "if(!['krc20','krc721','kns'].includes(data.kind)||!['describe','offer','cancel','buy'].includes(data.action))throw Error('Unsupported KaspaCom asset or action.');");
 once('secret:`mnemonic:${material.mnemonic}`',"secret:args.passphrase?`mnemonic-passphrase:${hex(encoder.encode(String(args.passphrase)))}:${material.mnemonic}`:`mnemonic:${material.mnemonic}`");
 once("kind:'mnemonic'|'private-key'", "kind:'mnemonic'|'private-key'|'watch-only'");
 once("    if (method==='importPrivateKey') {",`    if (method==='createWatch') {
      const address=(await this.loadCore()).addressWithPrefix(String(args.address),false);
      return this.addWallet({address,derivationPath:'watch'},'','watch-only');
    }
    if (method==='importPrivateKey') {`);
 once('    const grant=this.approvals.get(token);',"    if(this.selected().kind==='watch-only'&&operation!=='deleteWallet')throw Error('Watch-only wallets cannot sign or export keys.');\n    const grant=this.approvals.get(token);");
 text=text.replaceAll("key!=='walletconnect.store.v1'","!key.startsWith('walletconnect.')&&!key.startsWith('wc.response.')").replace("if(key==='walletconnect.store.v1')continue;","if(key.startsWith('walletconnect.')||key.startsWith('wc.response.'))continue;");
 once("    if(method==='hiddenKasState')return this.hidden();",`    if(method==='hiddenKasState')return this.hidden();
    if(method==='updateHiddenKasState'){
      const old=this.hidden(),next=hiddenState(parsed(String(args.state)));
      if(next.receiveCount<old.receiveCount||next.changeCount<old.changeCount||old.exposed.some(k=>!next.exposed.includes(k))||JSON.stringify(next.pending)!==JSON.stringify(old.pending))throw Error('P2SH exposure or pending journal cannot be rolled back.');
      await this.saveHidden(next);return next;
    }
    if(method==='validateHiddenKasUtxos'){
      const address=parsed(String(args.address)),expected=(await this.call('deriveHiddenKas',{branch:address.branch,start:address.index,count:1}))[0];
      if(expected.address!==address.address||expected.keyHash!==address.keyHash)throw Error('P2SH address differs from local derivation.');
      return (await this.loadCore()).validateHiddenKasUtxos(this.selected().secret,JSON.stringify(address),String(args.rows));
    }
    if(method==='verifyHiddenKasRecovery')return (await this.loadCore()).verifyHiddenKasRecovery(this.selected().secret,String(args.saved));`);
 // Clear the pending receipt and mark its generic recovery entry confirmed in
 // the SAME encrypted commit, only after runtime's own-node proof checks.
 once('      delete s.pending;await this.saveHidden(s);return null;',`      delete s.pending;
      const next=structuredClone(this.unlocked),selected=next.wallets.find(w=>w.id===wallet)!;
      selected.recovery={...selected.recovery,hiddenKas:s};
      if(next.signed[id])next.signed[id]={...next.signed[id],confirmed:true};
      await this.write(next,true);return null;`);
 // Namespaced new storage only. Legacy vaults are never opened implicitly.
 fs.writeFileSync(file,text);
 const store=path.join(root,'apps/pwa_runtime/src/store.ts');let s=fs.readFileSync(store,'utf8');
 s=s.replaceAll("'kaspire-ios-vault-v1'","'kaspire-react-vault-v1'").replaceAll('memoryKiB: 32768; iterations: 3','memoryKiB: 65536; iterations: 4').replace('salt: number[]; iv:', 'salt: number[]; wrapIv:number[]; wrappedKey:number[]; iv:').replace("'kaspire-ios-v1'","'kaspire-react-v1'");
 fs.writeFileSync(store,s);
}
