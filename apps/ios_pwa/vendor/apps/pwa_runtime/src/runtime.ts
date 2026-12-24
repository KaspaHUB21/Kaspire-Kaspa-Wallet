import type {AtomicStore, Envelope} from './store';
import {encodeJournal,decodeJournal,packRecovery,unpackRecovery,journalSealedLimit} from './journalCodec';
import {createPortableBackup,decryptPortableBackup} from '../../browser_extension/src/background/vault';
import {emptyHidden,hiddenState,observeHidden,descriptor,type HiddenState} from './hiddenJournal';
import {verifyPreparedMarket} from '../../browser_extension/src/background/dotkMarket';
import {listingStep,canContinueListing,advanceListing,type ListingStep,type ListingScope} from './kaspacomListing';
import {backupFileLimit,backupCiphertextLimit} from './backupLimits';
import {encryptedVaultFile,sameVault,vaultId,vaultOpeningFiles} from './vaultFiles';
import {restoredPaymentKey} from './recoveryKeys';
import {evmRecoveryRows} from './evmRecovery';
import {recoveryExport} from './recoveryExport';
import {decodeSecretUtf8} from './secretText';
import {inscriptionSignatureTarget} from './inscriptionRecovery';

type Core = Record<string, (...args: any[]) => any>;
type HdAddress = {address:string;derivationPath:string;coinType:number;account:number;change:number;index:number;used?:boolean;explicit?:boolean;receiveRotation?:boolean};
type Wallet = {id:string;name:string;kind:'mnemonic'|'private-key';address:string;secret:string;addresses:HdAddress[];recovery?:Record<string,unknown>};
type Payload = {version:1;active:string;wallets:Wallet[];records:Record<string,string>;signed:Record<string,unknown>};
const encoder = new TextEncoder(), decoder = new TextDecoder();
const aad = encoder.encode('kaspire-ios-vault-v1');
const journalAad=(e:Envelope)=>e.encoding?encoder.encode('kaspire-ios-vault-v1'+':'+e.encoding):aad;
const hex = (bytes:Uint8Array) => [...bytes].map(n=>n.toString(16).padStart(2,'0')).join('');
const parsed = (text:string) => JSON.parse(text, (_,value) => {
  if (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) throw Error('Amount exceeds the exact browser range. No transaction was signed.');
  return value;
});
const preparations:Record<string,[string,string]> = {
  prepareTransaction:['prepareTransaction','signTransaction'],
  prepareEvmTransaction:['prepareEvmTransaction','signEvmTransaction'],
  prepareKcc20Transfer:['prepareKcc20Transfer','signKcc20Transfer'],
  prepareKcc20Plan:['prepareKcc20Plan','signKcc20Plan'],
  prepareInscription:['prepareInscription',''],
  prepareReveal:['prepareReveal','signReveal'],
  preparePskt:['preparePskt','signPskt'],
  prepareTrestly:['prepareTrestly','signTrestly'],
  prepareDotkMarket:['prepareDotkMarket','signDotkMarket'],
  prepareCovenantVault:['prepareCovenantVault','signCovenantVault'],
  prepareWyrmGenesis:['prepareWyrmGenesis','signWyrmGenesis'],
  prepareWyrmTransition:['prepareWyrmTransition','signWyrmTransition'],
  preparePolicyTransaction:['preparePolicyTransaction','signPolicyTransaction'],
};

/// Private state is owned only by the dedicated worker. No Chrome API or
/// injected dApp provider is used. Same-origin compromise remains a residual risk.
export class WalletRuntime {
  private payload?:Payload;
  private key?:CryptoKey;
  private envelope?:Envelope;
  private epoch=0;
  private pending?:{material:any;secret:string;answers:string[]};
  private reviews=new Map<string,{operation:string;request:string;wallet:string;epoch:number;at:number;listing?:ListingStep}>();
  private approvals=new Map<string,{operation:string;binding:string;wallet:string;epoch:number;expires:number;listing?:ListingStep;listingContinuation?:true}>();
  private listingScope?:ListingScope;
  private failed=0;
  private retryAt=0;
  private nexusUnlocked=false;
  constructor(private storage:AtomicStore, private loadCore:()=>Promise<Core>, private cryptoApi:Crypto=crypto) {}
  private random(size:number) {
    if (!this.cryptoApi?.getRandomValues || !this.cryptoApi.subtle) throw Error('A secure browser cryptography provider is required.');
    return this.cryptoApi.getRandomValues(new Uint8Array(size));
  }
  private get unlocked() {
    if (!this.payload || !this.key) throw Error('Unlock Kaspire first.');
    return this.payload;
  }
  private selected() {
    const data=this.unlocked, wallet=data.wallets.find(w=>w.id===data.active);
    if (!wallet) throw Error('No signing wallet is selected.');
    return wallet;
  }
  private summary(data:Payload) {
    return data.wallets.map(({secret,recovery,...wallet})=>({...wallet,active:wallet.id===data.active}));
  }
  private async derive(password:string,salt:Uint8Array) {
    const core=await this.loadCore();
    const bytes=core.deriveBackupKey(password,hex(salt)) as Uint8Array;
    try { return await this.cryptoApi.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt']); }
    finally { bytes.fill(0); }
  }
  private checkEnvelope(e:Envelope) {
    if (e?.format!=='kaspire-ios-vault-v1' || e.kdf!=='argon2id-v19' ||
      e.memoryKiB!==32768 || e.iterations!==3 || e.parallelism!==1 ||
      !Array.isArray(e.salt) || e.salt.length!==32 || !Array.isArray(e.iv) || e.iv.length!==12 ||
      (e.encoding!==undefined&&e.encoding!=='journal-gzip-v1') ||
      !Array.isArray(e.ciphertext) || e.ciphertext.length<16 || e.ciphertext.length>journalSealedLimit ||
      [...e.salt,...e.iv,...e.ciphertext].some(n=>!Number.isInteger(n)||n<0||n>255)) throw Error('Unsupported or damaged encrypted wallet. Nothing was erased.');
  }
  private async encrypt(data:Payload,key:CryptoKey,envelope:Envelope) {
    const iv=this.random(12), plaintext=encoder.encode(JSON.stringify(data));
    let encoded:Awaited<ReturnType<typeof encodeJournal>>|undefined;
    try {
      encoded=await encodeJournal(plaintext);
      if(encoded.bytes.length>journalSealedLimit-16)throw Error('Recovery journal exceeds the safe storage limit. Existing data remains preserved.');
      const next={...envelope,encoding:encoded.encoding};
      const result=await this.cryptoApi.subtle.encrypt({name:'AES-GCM',iv,additionalData:journalAad(next)},key,encoded.bytes);
      return {...next,iv:[...iv],ciphertext:[...new Uint8Array(result)]};
    } finally { plaintext.fill(0);encoded?.bytes.fill(0); }
  }
  private async write(next:Payload, allowLocked=false) {
    const key=this.key, envelope=this.envelope, epoch=this.epoch;
    if (!key||!envelope) throw Error('Unlock Kaspire first.');
    const sealed=await this.encrypt(next,key,envelope);
    if (!allowLocked && epoch!==this.epoch) throw Error('Session changed before storage. No new operation was submitted.');
    await this.storage.commit(sealed,this.summary(next));
    if (epoch===this.epoch) { this.envelope=sealed; this.payload=next; }
  }
  lock() {
    this.epoch++; this.payload=undefined; this.key=undefined; this.pending=undefined;
    this.reviews.clear(); this.approvals.clear();this.listingScope=undefined;this.nexusUnlocked=false;
  }
  private async unlock(password:string, create=false) {
    if (Date.now()<this.retryAt) throw Error('Too many incorrect attempts. Wait one minute and try again.');
    const epoch=this.epoch, stored=await this.storage.read();
    if (stored.envelope) {
      this.checkEnvelope(stored.envelope);
      let data:Payload,key:CryptoKey;
      try {
        if(password.length<12||password.length>256)throw Error('Invalid password length');
        key=await this.derive(password,new Uint8Array(stored.envelope.salt));
        const sealed=new Uint8Array(await this.cryptoApi.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(stored.envelope.iv),additionalData:journalAad(stored.envelope)},key,new Uint8Array(stored.envelope.ciphertext)));
        let plaintext:Uint8Array|undefined;
        try { plaintext=await decodeJournal(sealed,stored.envelope.encoding);data=parsed(decoder.decode(plaintext)); } finally { sealed.fill(0);plaintext?.fill(0); }
        if (data.version!==1||!Array.isArray(data.wallets)||!data.records||!data.signed) throw Error('Invalid wallet');
      } catch {
        if (++this.failed>=5) { this.retryAt=Date.now()+60000; this.failed=0; }
        throw Error('Incorrect password or damaged encrypted wallet.');
      }
      if (epoch!==this.epoch) throw Error('Wallet was locked while unlocking. Try again.');
      this.payload=data; this.key=key; this.envelope=stored.envelope; this.failed=0;
    } else {
      if (!create) throw Error('No encrypted wallet exists.');
      if (password.length<12||password.length>256) throw Error('Use a password with 12–256 characters.');
      const salt=this.random(32), key=await this.derive(password,salt);
      if (epoch!==this.epoch) throw Error('Setup was interrupted. Try again.');
      this.key=key;
      this.envelope={format:'kaspire-ios-vault-v1',kdf:'argon2id-v19',memoryKiB:32768,iterations:3,parallelism:1,salt:[...salt],iv:[],ciphertext:[]};
      this.payload={version:1,active:'',wallets:[],records:{},signed:{}};
    }
    return true;
  }
  private async owned(address:string) {
    const wallet=this.selected(), core=await this.loadCore();
    const normalized=core.addressWithPrefix(address,false);
    const row=wallet.addresses.find(a=>a.address===normalized);
    if (!row) throw Error('The selected wallet does not control this address.');
    return {wallet,row};
  }
  private biometricBytes(value:any,length:number){
    if(!Array.isArray(value)||value.length!==length||value.some(n=>!Number.isInteger(n)||n<0||n>255))throw Error('Invalid Face ID key material.');
    return new Uint8Array(value);
  }
  private async biometricKey(args:any){
    const raw=this.biometricBytes(args.prfKey,32);
    try{const base=await this.cryptoApi.subtle.importKey('raw',raw,'HKDF',false,['deriveKey']);
      return await this.cryptoApi.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:this.biometricBytes(args.prfSalt,32),info:encoder.encode('kaspire-ios-faceid-v1')},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    }finally{raw.fill(0);args.prfKey?.fill(0);}
  }
  private biometricAad(record:any){
    if(record?.version!==1||typeof record.origin!=='string'||!/^https:\/\/[^/]+$/.test(record.origin)&&!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(record.origin)
      ||!/^[-_a-zA-Z0-9]{16,1400}$/.test(record.credentialId??''))throw Error('Invalid Face ID configuration.');
    if(typeof location!=='undefined'&&record.origin!==location.origin)throw Error('Face ID origin differs.');
    return encoder.encode(JSON.stringify(['kaspire-ios-faceid-v1',record.origin,record.credentialId,record.vaultSalt]));
  }
  private async unlockBiometric(args:any){
    const epoch=this.epoch,stored=await this.storage.read(),record=await this.storage.readBiometric?.();
    if(args.generation!==epoch)throw Error('Wallet context changed during Face ID. Try again.');
    if(!record||!stored.envelope||record.credentialId!==args.credentialId||record.origin!==args.origin
      ||JSON.stringify(record.prfSalt)!==JSON.stringify(args.prfSalt)||JSON.stringify(record.vaultSalt)!==JSON.stringify(stored.envelope.salt))throw Error('Face ID is not enabled for this wallet. Use your password.');
    const key=await this.biometricKey(args),iv=this.biometricBytes(record.iv,12);
    if(!Array.isArray(record.ciphertext)||record.ciphertext.length<28||record.ciphertext.length>2048)throw Error('Invalid encrypted Face ID credential.');
    const plaintext=new Uint8Array(await this.cryptoApi.subtle.decrypt({name:'AES-GCM',iv,additionalData:this.biometricAad(record)},key,new Uint8Array(record.ciphertext)));
    try{if(epoch!==this.epoch)throw Error('Wallet locked during Face ID.');return await this.unlock(decodeSecretUtf8(plaintext));}
    finally{plaintext.fill(0);}
  }
  private secret(wallet:Wallet,row?:HdAddress) {
    return row&&wallet.kind==='mnemonic' ? `hd-path:${row.derivationPath}:${wallet.secret}` : wallet.secret;
  }
  private consume(token:string,operation:string,binding:string) {
    const grant=this.approvals.get(token); this.approvals.delete(token);
    if (!grant||grant.operation!==operation||grant.binding!==binding||grant.expires<Date.now()||
      grant.epoch!==this.epoch||grant.wallet!==this.selected().id) throw Error('Authorization expired or differs from the reviewed operation.');
    return grant;
  }
  private markListingReview(result:any,step:ListingStep|undefined){
    const review=this.reviews.get(result.reviewHash);
    if(review)review.listing=step;
    return result;
  }
  async call(method:string,args:Record<string,any>={}) : Promise<any> {
    if (method==='lock'||method==='lockWindowsSession') { this.lock(); return null; }
    if (method==='status') return {exists:!!(await this.storage.read()).envelope,locked:!this.payload,generation:this.epoch};
    if (method==='contextChanged') {this.epoch++;this.reviews.clear();this.approvals.clear();return null;}
    if (method==='unlock') return this.unlock(String(args.password??''),args.create===true);
    if(method==='biometricStatus'){
      const record=await this.storage.readBiometric?.(),stored=await this.storage.read();
      return record&&JSON.stringify(record.vaultSalt)===JSON.stringify(stored.envelope?.salt)
        ?{enabled:true,credentialId:record.credentialId,prfSalt:record.prfSalt,origin:record.origin,generation:this.epoch}:{enabled:false,generation:this.epoch};
    }
    if(method==='enableBiometric'){
      if(args.generation!==this.epoch)throw Error('Wallet context changed during Face ID setup. Try again.');
      await this.unlock(String(args.password??''));
      if(!this.storage.writeBiometric)throw Error('Face ID storage is unavailable.');
      const epoch=this.epoch,record={version:1,credentialId:args.credentialId,prfSalt:[...this.biometricBytes(args.prfSalt,32)],origin:args.origin,vaultSalt:this.envelope!.salt,iv:[...this.random(12)]};
      const key=await this.biometricKey(args),plaintext=encoder.encode(String(args.password));
      try{const ciphertext=[...new Uint8Array(await this.cryptoApi.subtle.encrypt({name:'AES-GCM',iv:new Uint8Array(record.iv),additionalData:this.biometricAad(record)},key,plaintext))];
        if(epoch!==this.epoch)throw Error('Wallet locked during Face ID setup.');
        await this.storage.writeBiometric({...record,ciphertext},record.vaultSalt);return true;
      }finally{plaintext.fill(0);}
    }
    if(method==='disableBiometric'){
      await this.unlock(String(args.password??''));
      if(!this.storage.writeBiometric)throw Error('Face ID storage is unavailable.');
      await this.storage.writeBiometric(null,this.envelope!.salt);return true;
    }
    if(method==='unlockBiometric')return this.unlockBiometric(args);
    if(method==='changePassword'){
      await this.unlock(String(args.currentPassword??''));
      const password=String(args.password??'');if(password.length<12||password.length>256)throw Error('Use a password with 12–256 characters.');
      const epoch=this.epoch,next=structuredClone(this.unlocked),salt=this.random(32),key=await this.derive(password,salt);
      const template:Envelope={format:'kaspire-ios-vault-v1',kdf:'argon2id-v19',memoryKiB:32768,iterations:3,parallelism:1,salt:[...salt],iv:[],ciphertext:[]};
      const sealed=await this.encrypt(next,key,template);
      if(epoch!==this.epoch)throw Error('Password change interrupted. The previous password remains valid.');
      await this.storage.commit(sealed,this.summary(next));
      if(epoch===this.epoch){this.key=key;this.envelope=sealed;this.payload=next;}
      this.epoch++;this.reviews.clear();this.approvals.clear();return true;
    }
    if (method==='hasPin') return !!(await this.storage.read()).envelope;
    if(method==='hasNativeWallet'&&!args.address)return (await this.call('listWallets')).length>0;
    if (method==='listWallets') return this.payload ? this.summary(this.payload) : ((await this.storage.read()).summary??[]);
    if (method==='getNativeAddress') {
      const rows=await this.call('listWallets'); return rows.find((w:any)=>w.active)?.address??null;
    }
    if (method==='hasNativeWalletFor'||method==='hasNativeWallet') {
      const rows=await this.call('listWallets'), core=await this.loadCore();
      const address=core.addressWithPrefix(String(args.address),false);
      return rows.some((w:any)=>w.addresses.some((a:any)=>a.address===address));
    }
    if (method==='isHardwareBacked') return false;
    if (method==='setInternalNexusUnlocked') {
      if (args.enabled) void this.unlocked;
      this.nexusUnlocked=args.enabled===true;
      return null;
    }
    if (method==='initializeVault') { await this.storage.read(); return null; }
    if (method==='beginCreate') {
      void this.unlocked;
      const core=await this.loadCore(), material=parsed(core.generateWalletWithWordCount('',24));
      const words=String(material.mnemonic).split(' '), positions=[0,7,15,23];
      this.pending={material,secret:`mnemonic:${material.mnemonic}`,answers:positions.map(i=>words[i])};
      return {mnemonic:material.mnemonic,positions:positions.map(i=>i+1)};
    }
    if (method==='finishCreate') {
      const pending=this.pending; this.pending=undefined;
      if (!pending||!Array.isArray(args.answers)||args.answers.length!==4||
        args.answers.some((word:any,i:number)=>String(word).trim().toLowerCase()!==pending.answers[i])) throw Error('Recovery words do not match. Start creation again; no funds were accepted.');
      return this.addWallet(pending.material,pending.secret,'mnemonic');
    }
    if (method==='importWallet') {
      const phrase=String(args.phrase??'').trim(), passphrase=String(args.passphrase??'');
      const core=await this.loadCore(), material=parsed(core.importWallet(phrase,passphrase));
      const secret=passphrase ? `mnemonic-passphrase:${hex(encoder.encode(passphrase))}:${material.mnemonic}` : `mnemonic:${material.mnemonic}`;
      return this.addWallet(material,secret,'mnemonic');
    }
    if (method==='importPrivateKey') {
      const core=await this.loadCore(), material=parsed(core.importPrivateKey(String(args.privateKey??'')));
      return this.addWallet({...material,derivationPath:'private'},`private:${material.privateKey}`,'private-key');
    }
    if (method==='selectWallet') {
      const next=structuredClone(this.unlocked);
      if (!next.wallets.some(w=>w.id===args.walletId)) throw Error('Wallet not found.');
      // Keep the context invalidation even for a redundant selection, but do
      // not re-encrypt/write an identical vault immediately after importing it.
      if(next.active!==args.walletId){next.active=args.walletId;await this.write(next);}
      this.epoch++; this.reviews.clear(); this.approvals.clear(); return null;
    }
    if (method==='renameWallet') {
      const name=String(args.name??'').trim(), next=structuredClone(this.unlocked);
      const wallet=next.wallets.find(w=>w.id===args.walletId);
      if (!wallet||!name||name.length>40) throw Error('Invalid wallet name.');
      wallet.name=name; await this.write(next); return null;
    }
    if(method==='deleteWallet'){
      const id=String(args.walletId);this.consume(String(args.authorizationToken),'deleteWallet',id);
      const next=structuredClone(this.unlocked);
      if(!next.wallets.some(w=>w.id===id))throw Error('Wallet not found.');
      next.wallets=next.wallets.filter(w=>w.id!==id);
      if(next.active===id)next.active=next.wallets[0]?.id??'';
      await this.write(next);this.epoch++;this.reviews.clear();this.approvals.clear();return null;
    }
    if (method==='deriveAddresses') {
      const wallet=this.selected(), core=await this.loadCore();
      if (wallet.kind!=='mnemonic') throw Error('A seed-based HD wallet is required.');
      const {coinType,account=0,change,start,count=20}=args;
      if (![111111,972].includes(coinType)||![0,1].includes(change)||
        ![account,start,count].every(Number.isSafeInteger)||account<0||account>2147483647||start<0||count<1||count>100||start+count>2147483647) throw Error('Invalid HD range.');
      return parsed(core.deriveAddressRange(wallet.secret,coinType,account,change,start,count));
    }
    if (method==='registerHdAddresses') {
      const input=parsed(String(args.addresses)), next=structuredClone(this.unlocked), wallet=next.wallets.find(w=>w.id===next.active)!;
      if (!Array.isArray(input)||input.length>2000) throw Error('Invalid address batch.');
      const groups=new Map<string,any[]>(),verified=new Map<string,any>();
      const coordinate=(row:any)=>`${row.coinType}:${row.account}:${row.change}:${row.index}`;
      for(const row of input){
        if(!row||![row.coinType,row.account,row.change,row.index].every(Number.isSafeInteger))throw Error('Invalid address batch.');
        const branch=`${row.coinType}:${row.account}:${row.change}`;
        if(!groups.has(branch))groups.set(branch,[]);
        groups.get(branch)!.push(row);
      }
      // Verify contiguous pieces with the same bounded Rust range call used
      // for discovery. Never trust the caller's address/path or cache a key.
      for(const rows of groups.values()){
        const sample=rows[0],indices=[...new Set<number>(rows.map(row=>row.index))].sort((a,b)=>a-b);
        for(let i=0;i<indices.length;){
          let end=i+1;
          while(end<indices.length&&end-i<100&&indices[end]===indices[end-1]+1)end++;
          const derived=await this.call('deriveAddresses',{coinType:sample.coinType,account:sample.account,change:sample.change,start:indices[i],count:end-i});
          for(const row of derived)verified.set(coordinate(row),row);
          i=end;
        }
      }
      for (const row of input) {
        const derived=verified.get(coordinate(row));
        if (!derived||derived.address!==row.address||derived.derivationPath!==row.derivationPath) throw Error('Address differs from the local HD derivation.');
        const existing=wallet.addresses.find(a=>a.address===row.address);
        if (existing) Object.assign(existing,{used:row.used===true,explicit:row.explicit===true,receiveRotation:row.receiveRotation===true});
        else wallet.addresses.push({...derived,used:row.used===true,explicit:row.explicit===true,receiveRotation:row.receiveRotation===true});
      }
      await this.write(next); return null;
    }
    if (method==='store.read') {
      const key=String(args.key);
      if (!this.payload && !(await this.storage.read()).envelope) return null;
      return this.unlocked.records[key]??null;
    }
    if (method==='store.write'||method==='store.delete') {
      const key=String(args.key);
      if (!/^[a-zA-Z0-9_:\-.]{1,240}$/.test(key)||String(args.value??'').length>16000000) throw Error('Invalid encrypted record.');
      const next=structuredClone(this.unlocked);
      if (method==='store.delete') delete next.records[key]; else next.records[key]=String(args.value);
      await this.write(next); return null;
    }
    if (method==='publicKey') {
      const {wallet,row}=await this.owned(args.address), core=await this.loadCore();
      return {publicKey:core.publicKey(this.secret(wallet,row))};
    }
    if (method==='deriveEvmAddress') {
      const core=await this.loadCore();return {address:core.deriveEvmAddress(this.selected().secret)};
    }
    if(method==='prepareKaspacomMarket'){
      const request=String(args.request),data=parsed(request),core=await this.loadCore();
      if(typeof core.prepareKaspacomMarket!=='function')throw Error('Update Kaspire before using KaspaCom. Saved listing data remains intact.');
      // Each KRC20 path is tested independently; other asset families remain
      // outside this iOS signing surface. Own only the buyer funding key for
      // a purchase; the seller's input is always an external masked signature.
      if(data.kind!=='krc20'||!['describe','offer','cancel','buy'].includes(data.action))throw Error('Only KRC20 listings, purchases and cancellation are available in KaspaCom on this iOS build.');
      if(data.action!=='describe'){
        if(data.action!=='buy'&&data.sender!==data.seller)throw Error('Only the seller can prepare this listing.');
        if(data.action==='buy'&&data.sender===data.seller)throw Error('Cancel your own listing instead of buying it.');
        await this.owned(data.sender);
      }
      return parsed(core.prepareKaspacomMarket(request));
    }
    if(['deriveDotkDeed','describeDotkMarket','describeTrestly','prepareNftMarket','prepareKronTransfer','describeCovenantVault','validateVaultRecord'].includes(method)){
      const raw=String(args.request??args.terms??args.record);parsed(raw);
      return parsed((await this.loadCore())[method](raw));
    }
    if(['prepareKaspacomCommit','prepareKaspacomReveal','prepareKaspacomPskt'].includes(method)){
      const core=await this.loadCore(),request=String(args.request),data=parsed(request);
      const requireListing=(operation:any)=>{
        if(!['krc20-list','krc721-list','kns-list'].includes(operation?.kind)||operation.sender!==operation.recipient)throw Error('Only KaspaCom listing inscriptions support this review.');
      };
      if(method==='prepareKaspacomCommit'){
        const operation=parsed(String(args.operation));requireListing(operation);
        const plan=parsed(core.prepareInscription(String(args.operation)));
        if(data.sender!==operation.sender||data.recipient!==plan.commitAddress||String(data.amountSompi)!==String(plan.commitAmountSompi)||data.sendAll)throw Error('KaspaCom commit differs from the rebuilt listing.');
        if(data.kaspacomPriceSompi!==operation.kaspacomPriceSompi)throw Error('KaspaCom price differs from the reviewed commit.');
        return this.markListingReview(await this.call('prepareTransaction',{request}),listingStep('commit',operation));
      }
      if(method==='prepareKaspacomReveal'){
        requireListing(data.operation);
        return this.markListingReview(await this.call('prepareReveal',{request}),listingStep('reveal',data));
      }
      const result=parsed(core.preparePskt(request));
      if(result.profile!=='kaspacom-market-v1')throw Error('Only locally validated KaspaCom PSKTs support marketplace review.');
      return this.markListingReview(await this.call('preparePskt',{request}),listingStep('offer',data));
    }
    if(method==='loadCovenantVaults'){
      const list=this.vaultCatalogue(this.unlocked,this.selected());
      for(const item of list)parsed((await this.loadCore()).validateVaultRecord(JSON.stringify(item.record)));
      return list;
    }
    if(method==='vaultOpeningFile'){
      if(!vaultId(args.covenantId))throw Error('Invalid vault identity.');
      return vaultOpeningFiles(this.selected().recovery?.vaultOpeningFiles)[args.covenantId]??null;
    }
    if(method==='vaultCreationDraft')return this.selected().recovery?.vaultCreationDraft??null;
    if(method==='saveVaultCreationDraft'){
      const next=structuredClone(this.unlocked),wallet=next.wallets.find(w=>w.id===next.active)!;
      if(args.draft==null){if(wallet.recovery)delete wallet.recovery.vaultCreationDraft;}
      else{
        if(JSON.stringify(args.draft).length>4*1024*1024)throw Error('Vault draft is too large to resume safely.');
        wallet.recovery={...wallet.recovery,vaultCreationDraft:args.draft};
      }
      await this.write(next);return true;
    }
    if(method==='cacheVaultOpeningFile'){
      const core=await this.loadCore(),record=parsed(core.validateVaultRecord(JSON.stringify(args.record)));
      const id=record.covenantId, file=encryptedVaultFile(args.file);
      if(!vaultId(id)||record.terms.kind!=='timeLock'||!record.terms.openingHash)throw Error('Only file-bound Time Locks can store an opening file.');
      const known=this.vaultCatalogue(this.unlocked,this.selected()).find(i=>i.record.covenantId===id);
      if(known&&!sameVault(known.record,record))throw Error('Opening file differs from the saved covenant. Existing file was preserved.');
      const next=structuredClone(this.unlocked),wallet=next.wallets.find(w=>w.id===next.active)!;
      const files=vaultOpeningFiles({...vaultOpeningFiles(wallet.recovery?.vaultOpeningFiles),[id]:file});
      wallet.recovery={...wallet.recovery,vaultOpeningFiles:files};
      await this.write(next);
      return true;
    }
    if(method==='saveCovenantVaults'){
      const list=parsed(String(args.catalog)),core=await this.loadCore();
      if(!Array.isArray(list)||list.length>2000)throw Error('Invalid vault catalogue.');
      const ids=new Set<string>();
      for(const item of list){
        if(!item||Object.keys(item).some(k=>!['record','pending'].includes(k)))throw Error('Unsupported vault journal field.');
        const record=parsed(core.validateVaultRecord(JSON.stringify(item.record)));
        if(ids.has(record.covenantId))throw Error('Duplicate vault identity.');ids.add(record.covenantId);
        const p=item.pending;
        if(p&&(Object.keys(p).some(k=>!['transactionId','wrpcJson','submitJson','action','submitted'].includes(k))||
          !/^[0-9a-f]{64}$/.test(p.transactionId)||typeof p.wrpcJson!=='string'||p.wrpcJson.length>524288||('submitted'in p&&typeof p.submitted!=='boolean')))throw Error('Invalid pending vault transaction.');
      }
      for(const item of this.vaultCatalogue(this.unlocked,this.selected()))if(!ids.has(item.record.covenantId))throw Error('Vault records cannot be silently removed.');
      const next=structuredClone(this.unlocked),wallet=next.wallets.find(w=>w.id===next.active)!;
      wallet.recovery={...wallet.recovery,covenantVaults:list};
      this.migrateVaultCatalogue(next,wallet,list);
      await this.write(next);return null;
    }
    if(method==='exportVaultRecovery'||method==='importVaultRecovery'){
      void this.unlocked;
      const password=String(args.password??'');if(password.length<12||password.length>256)throw Error('Use a recovery password with 12–256 characters.');
      const bytes=encoder.encode(password),core=await this.loadCore();
      try{
        const result=core[method==='exportVaultRecovery'?'sealVaultRecovery':'openVaultRecovery'](bytes,String(args.record??args.backup));
        return method==='exportVaultRecovery'?result:parsed(result);
      }finally{bytes.fill(0);}
    }
    if(method==='signInternalNexusChallenge'){
      const {wallet,row}=await this.owned(String(args.address)),message=String(args.message??''),lines=message.split('\n');
      const issued=Date.parse(lines[6]?.replace('Issued at: ','')),expires=Date.parse(lines[7]?.replace('Expires at: ',''));
      if(!this.nexusUnlocked||lines.length!==11||lines[0]!=='Kaspire Internal NFT Offers'||lines[1]!==''||
        lines[2]!=='Domain: kaspire.kaslab.space'||lines[3]!=='Purpose: internal-private-offers-v1'||lines[4]!==`Wallet: ${args.address}`||
        !/^Nonce: [A-Za-z0-9_-]{43}$/.test(lines[5])||!lines[6].startsWith('Issued at: ')||!lines[7].startsWith('Expires at: ')||
        lines[8]!==''||lines[9]!=='Authenticate this wallet for private offers and notifications inside Kaspire only.'||
        lines[10]!=='This signature does not create a transaction or spend funds.'||!Number.isFinite(issued)||!Number.isFinite(expires)||expires-issued<1||expires-issued>360000||expires<Date.now()||issued>Date.now()+60000)throw Error('Invalid internal offer authentication.');
      return {signature:(await this.loadCore()).signPersonalMessage(this.secret(wallet,row),String(args.address),message)};
    }
    if(method==='hiddenKasState')return this.hidden();
    if(method==='deriveHiddenKas'){
      const wallet=this.selected();if(wallet.kind!=='mnemonic')throw Error('Create or restore a seed-based HD wallet to use P2SH.');
      if(![0,1].includes(args.branch)||![args.start,args.count].every(Number.isSafeInteger)||args.start<0||args.count<1||args.count>100||args.start+args.count>10000)throw Error('Invalid P2SH derivation range.');
      return parsed((await this.loadCore()).deriveHiddenKas(wallet.secret,args.branch,args.start,args.count));
    }
    if(method==='issueHiddenKas'){
      const s=this.hidden(),branch=args.branch;
      if(![0,1].includes(branch)||s.pending)throw Error('Finish the saved P2SH transaction before issuing another address.');
      const name=branch===0?'receiveCount':'changeCount',index=s[name];
      if(branch===1&&index>0&&!s.exposed.includes(`1:${index-1}`))return (await this.call('deriveHiddenKas',{branch,start:index-1,count:1}))[0];
      const highest=Math.max(-1,...s.exposed.filter(k=>k.startsWith(`${branch}:`)).map(k=>Number(k.split(':')[1])));
      if(index-highest>20)throw Error('P2SH discovery gap limit reached. Use an issued address before generating more.');
      const address=(await this.call('deriveHiddenKas',{branch,start:index,count:1}))[0];
      s[name]=index+1;await this.saveHidden(s);return address;
    }
    if(method==='observeHiddenKas'){
      const s=observeHidden(this.hidden(),parsed(String(args.used)));await this.saveHidden(s);return s;
    }
    if(method==='prepareHiddenKas'||method==='signHiddenKas'){
      const wallet=this.selected(),s=this.hidden(),request=String(args.request),data=parsed(request),epoch=this.epoch;
      await this.verifyHiddenRequest(data,s);
      const core=await this.loadCore();
      if(epoch!==this.epoch||wallet.id!==this.selected().id)throw Error('P2SH wallet context changed.');
      const review=parsed(core.prepareHiddenKas(wallet.secret,request));
      if(method==='prepareHiddenKas'){
        this.reviews.set(review.reviewHash,{operation:'signHiddenKas',request,wallet:wallet.id,epoch:this.epoch,at:Date.now()});return review;
      }
      this.consume(String(args.authorizationToken),'signHiddenKas',String(args.reviewHash));
      const old=this.reviews.get(String(args.reviewHash));this.reviews.delete(String(args.reviewHash));
      if(!old||old.request!==request||old.epoch!==epoch||old.wallet!==wallet.id||review.reviewHash!==args.reviewHash)throw Error('P2SH payment differs from reviewed terms.');
      // Retire keys durably BEFORE producing a signature, including change.
      const retired=observeHidden(s,[...data.signers,data.change]);await this.saveHidden(retired);
      if(epoch!==this.epoch)throw Error('P2SH wallet locked. Retired keys remain preserved; nothing was signed.');
      const signed={...parsed(core.signHiddenKas(wallet.secret,request,args.reviewHash)),request:data};
      const next=structuredClone(this.unlocked),selected=next.wallets.find(w=>w.id===wallet.id)!;
      selected.recovery={...selected.recovery,hiddenKas:hiddenState({...retired,pending:signed})};
      next.signed[signed.transactionId]={operation:'signHiddenKas',walletAddress:wallet.address,reviewHash:args.reviewHash,result:signed,at:Date.now()};
      await this.write(next,true);return signed;
    }
    if(method==='confirmHiddenKas'){
      const id=String(args.transactionId),s=this.hidden(),wallet=this.selected().id,epoch=this.epoch;
      if(!/^[0-9a-f]{64}$/.test(id)||s.pending?.transactionId!==id)throw Error('Saved P2SH payment changed.');
      const response=await fetch(`https://kaspire.kaslab.space/api/local-node/transactions/${id}`,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw Error('Awaiting own-node confirmation. Saved payment retained.');
      const raw=await response.text();if(raw.length>1048576)throw Error('Node response is too large.');
      const result=parsed(raw);
      if(result.is_accepted!==true||result.transaction_id!==id||epoch!==this.epoch||wallet!==this.selected().id)throw Error('Own node has not confirmed this saved payment.');
      delete s.pending;await this.saveHidden(s);return null;
    }
    if (preparations[method]) {
      const [fn,operation]=preparations[method], epoch=this.epoch, core=await this.loadCore();
      const request=String(args.request),data=parsed(request);
      if(method==='prepareTrestly'&&Object.values(this.unlocked.signed).some((e:any)=>e.operation==='signTrestly'&&e.walletAddress===this.selected().address&&e.confirmed!==true&&parsed(e.request).sender===data.sender))throw Error('Check the saved native swap before creating another.');
      if(method==='prepareTransaction'){
        const owner=this.selected().address;
        const previous=Object.entries(this.unlocked.signed).filter(([,v])=>{
          const entry=v as any;if(entry.operation!=='signTransaction'||entry.confirmed||entry.walletAddress!==owner||typeof entry.request!=='string')return false;
          const old=parsed(entry.request);
          return old.sender===data.sender&&old.recipient===data.recipient&&String(old.amountSompi)===String(data.amountSompi)&&!!old.sendAll===!!data.sendAll;
        });
        for(const [id]of previous){
          const state=await this.call('checkSavedPayment',{transactionId:id});
          if(!state.confirmed)throw Error('A signed payment with these terms is already saved. Open Settings → Backups → Saved signing journal to check or resume the same transaction. No second payment was created.');
        }
      }
      const result=parsed(core[fn](request));
      if(method==='prepareDotkMarket')await verifyPreparedMarket(result);
      if(epoch!==this.epoch)throw Error('Wallet context changed before review.');
      if (operation) {
        const wallet=this.selected();
        if (!/^[a-f0-9]{64}$/.test(result.reviewHash)) throw Error('Signing core returned no review commitment.');
        this.reviews.set(result.reviewHash,{operation,request,wallet:wallet.id,epoch:this.epoch,at:Date.now()});
      }
      return result;
    }
    if (method==='continueKaspacomListing') {
      const wallet=this.selected(),binding=String(args.binding),review=this.reviews.get(binding),now=Date.now();
      if(!review||review.operation!==args.operation||review.epoch!==this.epoch||review.wallet!==wallet.id||
        now-review.at>300000||!canContinueListing(this.listingScope,review.listing,wallet.id,this.epoch,now))return null;
      const token=hex(this.random(32));
      this.approvals.set(token,{operation:review.operation,binding,wallet:wallet.id,epoch:this.epoch,
        expires:Math.min(now+60000,this.listingScope!.expires),listing:review.listing,listingContinuation:true});
      return token;
    }
    if (method==='authorizeOperation'||method==='authorizeOperationBiometric') {
      if(method==='authorizeOperationBiometric')await this.unlockBiometric(args);
      else await this.unlock(String(args.password??''));
      const wallet=this.selected(), binding=String(args.binding), review=this.reviews.get(binding);
      const exportOperation=['exportEncryptedBackup','exportPrivateKey','exportPrivateKeys','exportRecoveryPhrase','exportRecoveryBackup'].includes(args.operation);
      const privateOperation=['exportPrivateKey','exportPrivateKeys'].includes(args.operation);
      const personal=args.operation==='signPersonalMessage'&&binding.includes('\u0000')&&binding.length<=200000;
      if(personal)await this.owned(binding.split('\u0000')[0]);
      if(privateOperation)await this.owned(binding);
      const deletion=args.operation==='deleteWallet'&&this.unlocked.wallets.some(w=>w.id===binding);
      if (exportOperation ? (!privateOperation&&binding!==wallet.address) : !personal&&!deletion&&(!review||review.operation!==args.operation||review.wallet!==wallet.id||review.epoch!==this.epoch||Date.now()-review.at>300000)) throw Error('Review expired or does not belong to this wallet. Refresh before authorizing.');
      const token=hex(this.random(32));
      this.approvals.set(token,{operation:args.operation,binding:args.binding,wallet:wallet.id,epoch:this.epoch,
        expires:Date.now()+60000,listing:review?.listing});
      return token;
    }
    if (method==='exportEncryptedBackup') {
      const wallet=this.selected();
      this.consume(String(args.authorizationToken),method,wallet.address);
      const password=String(args.password??'');
      if(password.length<12||password.length>256)throw Error('Use a backup password with 12–256 characters.');
      const covenantVaults=await this.call('loadCovenantVaults');
      const evmProvider=evmRecoveryRows(this.unlocked.signed,this.unlocked.records,wallet.address);
      const {vaultCreationDraft:_draft,...portableRecovery}=wallet.recovery??{};
      const backup=await createPortableBackup(password,{secret:wallet.secret,address:wallet.address,passphraseEncoding:'legacy-utf8-v1',
        addresses:wallet.addresses,...portableRecovery,
        // Relay sessions/keychains belong to the live installation, not the
        // wallet's payment recovery. Re-importing them can roll sessions back
        // or collide with a freshly initialized relay before the first wallet.
        covenantVaults,
        evmProvider,
        pwaRecovery:await packRecovery({records:Object.fromEntries(Object.entries(this.unlocked.records).filter(([key])=>key!=='walletconnect.store.v1')),signed:this.unlocked.signed}),createdAt:Date.now()},backupCiphertextLimit);
      if(encoder.encode(JSON.stringify(backup)).length>backupFileLimit)throw Error('Backup exceeds its safe restore limit. Existing data was preserved.');
      return backup;
    }
    if(method==='restoreEncryptedBackup'){
      void this.unlocked;
      const text=String(args.backup??'');
      if(encoder.encode(text).length>backupFileLimit)throw Error('Backup is too large.');
      // Reject unsafe decoded numbers too: the shared legacy envelope reader
      // returns JS objects, which must not silently round native u64 journals.
      const decoded=parsed(JSON.stringify(await decryptPortableBackup(parsed(text),String(args.password??''),backupCiphertextLimit)));
      if(decoded.passphraseEncoding!=null&&decoded.passphraseEncoding!=='legacy-utf8-v1')throw Error('Unsupported passphrase derivation mode. Existing wallets were not changed.');
      const secret=String(decoded.secret??''),core=await this.loadCore();
      let material:any,kind:Wallet['kind'];
      if(secret.startsWith('private:')){material=parsed(core.importPrivateKey(secret.slice(8)));kind='private-key';}
      else if(secret.startsWith('mnemonic:')){material=parsed(core.importWallet(secret.slice(9),''));kind='mnemonic';}
      else if(secret.startsWith('mnemonic-passphrase:')){
        const match=/^mnemonic-passphrase:([0-9a-f]*):(.+)$/.exec(secret);
        if(!match||match[1].length%2)throw Error('Invalid passphrase backup.');
        const bytes=Uint8Array.from(match[1].match(/../g)??[],v=>parseInt(v,16));
        try{material=parsed(core.importWallet(match[2],decodeSecretUtf8(bytes)));}finally{bytes.fill(0);}
        kind='mnemonic';
      }else throw Error('Unsupported signing material. Nothing was changed.');
      if(material.address!==decoded.address)throw Error('Backup address differs from the local key derivation. Nothing was changed.');
      const next=structuredClone(this.unlocked),wallet=await this.makeWallet(material,secret,kind);
      if(next.wallets.some(w=>w.address===wallet.address))throw Error('This wallet already exists. Existing recovery journals were not overwritten.');
      // Preserve foreign recovery journals, never discard them during a PWA
      // round trip. They are not authority to sign or change derived addresses.
      wallet.recovery=Object.fromEntries(['hiddenKas','covenantVaults','vaultOpeningFiles'].filter(k=>decoded[k]!=null).map(k=>[k,decoded[k]]));
      if(decoded.vaultOpeningFiles!=null)vaultOpeningFiles(decoded.vaultOpeningFiles);
      if(wallet.recovery.hiddenKas){
        wallet.recovery.hiddenKas=hiddenState(wallet.recovery.hiddenKas);
        const pending=(wallet.recovery.hiddenKas as HiddenState).pending;
        if(pending&&core.verifyHiddenKasRecovery(secret,JSON.stringify(pending))!=='true')throw Error('Invalid saved P2SH transaction.');
      }
      const rows=decoded.addresses;
      if(Array.isArray(rows)&&rows.length<=2000){
        for(const row of rows){
          if(kind!=='mnemonic')continue;
          if(![111111,972].includes(row.coinType)||![0,1].includes(row.change)||![row.account,row.index].every(Number.isSafeInteger)||row.account<0||row.index<0||row.account>2147483647||row.index>2147483647)throw Error('Invalid backup HD range.');
          const derived=parsed(core.deriveAddressRange(secret,row.coinType,row.account,row.change,row.index,1));
          if(derived[0].address!==row.address||derived[0].derivationPath!==row.derivationPath)throw Error('Backup HD metadata differs from local derivation.');
          const old=wallet.addresses.find(a=>a.address===row.address);
          if(!old)wallet.addresses.push({...derived[0],used:row.used===true,explicit:row.explicit===true,receiveRotation:row.receiveRotation===true});
        }
      }else if(rows!=null)throw Error('Invalid backup HD metadata.');
      next.wallets.push(wallet);next.active=wallet.id;
      const recovery=parsed(JSON.stringify(await unpackRecovery(decoded.pwaRecovery)??null));
      if(recovery){
        if(!recovery.records||typeof recovery.records!=='object'||Array.isArray(recovery.records)||!recovery.signed||typeof recovery.signed!=='object'||Array.isArray(recovery.signed))throw Error('Invalid PWA recovery journal.');
        for(let [key,value] of Object.entries(recovery.records)){
          key=restoredPaymentKey(key,wallet.id,(address,testnet)=>wallet.addresses.some(a=>core.addressWithPrefix(a.address,testnet)===address));
          if(!/^[a-zA-Z0-9_:\-.]{1,240}$/.test(key)||typeof value!=='string'||value.length>16000000)throw Error('Invalid encrypted backup record.');
          // Older PWA backups include their global relay record. Preserve the
          // CURRENT relay instead; never import old session keys or overwrite
          // newer pairings. Payment/UTXO journals below remain fail-closed.
          if(key==='walletconnect.store.v1')continue;
          if(key==='platform.covenantVaultsV1'&&next.records[key]!=null){
            const old=parsed(next.records[key]),incoming=parsed(value);
            if(!Array.isArray(old)||!Array.isArray(incoming))throw Error('Invalid legacy vault catalogue.');
            const merged=new Map<string,any>();for(const item of [...old,...incoming]){const id=item?.record?.covenantId;if(!/^[0-9a-f]{64}$/.test(id)||merged.has(id)&&JSON.stringify(merged.get(id))!==JSON.stringify(item))throw Error('Conflicting legacy vault recovery. Existing data was preserved.');merged.set(id,item);}
            next.records[key]=JSON.stringify([...merged.values()]);continue;
          }
          if(next.records[key]!=null&&next.records[key]!==value)throw Error(`Recovery record conflicts with existing data (${key}). The backup password was accepted, but no wallet or recovery data was replaced. Keep both backups; do not clear app data.`);
          next.records[key]=value;
        }
        for(const [id,value] of Object.entries(recovery.signed)){
          if(!/^[0-9a-f]{64}$/.test(id))throw Error('Invalid signed recovery identity.');
          if(next.signed[id]!=null&&JSON.stringify(next.signed[id])!==JSON.stringify(value))throw Error('Signed recovery record conflicts with existing data.');
          next.signed[id]=value;
        }
      }
      const catalogue=this.vaultCatalogue(next,wallet);
      if(decoded.evmProvider!=null){
        if(!Array.isArray(decoded.evmProvider)||decoded.evmProvider.length>2000)throw Error('Invalid L2 recovery catalogue.');
        for(const row of decoded.evmProvider){
          const hash=row?.signed?.transactionHash,request=row?.request;
          if(!/^0x[0-9a-f]{64}$/i.test(hash)||!request||!wallet.addresses.some(a=>a.address===request.walletAddress)||!/^0x[0-9a-f]+$/i.test(row?.signed?.rawTransaction??'')||![38833,202555].includes(request.chainId)||String(request.from).toLowerCase()!==core.deriveEvmAddress(secret).toLowerCase())throw Error('Invalid saved L2 transaction. Existing data was preserved.');
          if(request.providerBinding&&(!/^[0-9a-f]{64}$/.test(request.providerBinding.key)||!/^[0-9a-f]{64}$/.test(request.providerBinding.digest)))throw Error('Invalid saved dApp binding.');
          let status:string|undefined;
          if(row.completed){
            const r=row.receipt;
            if(!r||String(r.transactionHash).toLowerCase()!==hash.toLowerCase()||!/^0x[0-9a-f]{64}$/i.test(r.blockHash)||!/^0x[0-9a-f]+$/i.test(r.blockNumber)||!/^0x0*[01]$/.test(r.status))throw Error('Invalid saved L2 receipt.');
            status=BigInt(r.status)===1n?'confirmed':'reverted';
          }
          const existing=(Object.values(next.signed) as any[]).find(e=>e.operation==='signEvmTransaction'&&e.result?.transactionHash===hash);
          const canonical=(v:any):string=>JSON.stringify(v,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(k=>[k,item[k]])):item);
          if(existing){if(canonical(parsed(existing.request))!==canonical(request)||existing.result.rawTransaction!==row.signed.rawTransaction)throw Error('Conflicting L2 recovery. Keep both backups.');}
          else next.signed[hash.slice(2)]={operation:'signEvmTransaction',walletAddress:wallet.address,request:JSON.stringify(request),result:row.signed,reviewHash:row.signed.reviewHash,at:Date.now()};
          if(status)next.records['evm.provider.'+hash.slice(2)]=JSON.stringify({...(request.providerBinding?{}:{source:'wallet'}),status,receipt:row.receipt});
          if(!request.providerBinding){
            const network=request.chainId===38833?'igra':'kasplex',key=`payment.${network}.${wallet.id}.${request.walletAddress}`,old=next.records[key]?parsed(next.records[key]):null;
            const same=old?.signed?.transactionHash===hash;
            if(old&&!same&&!old.completed&&!status)throw Error('Conflicting normal L2 payments. Keep both backups.');
            if(!old||same||old.completed)next.records[key]=JSON.stringify({...(same?old:{}),type:'evm',signed:row.signed,operation:same&&old.operation||{kind:'evm',sender:request.from,recipient:request.recipient??request.to,ticker:request.tokenSymbol,displayAmount:request.displayAmount,network:network==='igra'?'Igra Network':'Kasplex zkEVM'},stage:status??(same?old?.stage:undefined)??'signed',completed:!!status||same&&old?.completed===true,...(status?{receipt:row.receipt}:{})});
          }
        }
      }
      for(const item of catalogue)parsed(core.validateVaultRecord(JSON.stringify(item.record)));
      this.migrateVaultCatalogue(next,wallet,catalogue);
      await this.write(next);this.epoch++;this.reviews.clear();this.approvals.clear();return material.address;
    }
    if(['exportPrivateKey','exportPrivateKeys','exportRecoveryPhrase','exportRecoveryBackup'].includes(method)){
      const wallet=this.selected(), core=await this.loadCore();
      const recovery=method==='exportRecoveryPhrase'||method==='exportRecoveryBackup';
      const address=recovery?wallet.address:String(args.address);
      this.consume(String(args.authorizationToken),method,address);
      if(recovery){
        if(wallet.kind!=='mnemonic')throw Error('This wallet uses a private key, not a recovery phrase.');
        if(method==='exportRecoveryBackup')return recoveryExport(wallet.secret,wallet.address,(words,passphrase)=>parsed(core.importWallet(words,passphrase)).address);
        return wallet.secret.startsWith('mnemonic:')?wallet.secret.slice(9):wallet.secret.split(':').slice(2).join(':');
      }
      const owned=await this.owned(address);
      const privateKey=core.exportPrivateKey(this.secret(wallet,owned.row));
      if(method==='exportPrivateKey')return {privateKey}; // Preserve the legacy Kaspa-only API.
      const kaspaAddress=owned.row.address,evmAddress=core.deriveEvmAddress(wallet.secret),evmPrivateKey=core.exportEvmPrivateKey(wallet.secret);
      if(parsed(core.importPrivateKey(privateKey)).address!==kaspaAddress||core.deriveEvmAddress('private:'+evmPrivateKey).toLowerCase()!==evmAddress.toLowerCase())throw Error('Exported keys do not reproduce the current wallet addresses. Nothing was changed.');
      return {version:1,privateKey,kaspaAddress,evmPrivateKey,evmAddress};
    }
    if(method==='signPersonalMessage'){
      const {wallet,row}=await this.owned(String(args.address));
      this.consume(String(args.authorizationToken),method,`${args.address}\u0000${args.message}`);
      return {signature:(await this.loadCore()).signPersonalMessage(this.secret(wallet,row),String(args.address),String(args.message))};
    }
    const signers=new Set(Object.values(preparations).map(v=>v[1]).filter(Boolean));
    if (signers.has(method)) {
      const request=String(args.request), hash=String(args.reviewHash), review=this.reviews.get(hash);
      const grant=this.consume(String(args.authorizationToken),method,hash);
      this.reviews.delete(hash);
      if (!review||review.request!==request||review.epoch!==this.epoch||review.listing!==grant.listing) throw Error('Transaction differs from reviewed bytes.');
      const data=parsed(request), wallet=this.selected(), epoch=this.epoch, core=await this.loadCore();
      if(method==='signEvmTransaction'){
        for(const row of evmRecoveryRows(this.unlocked.signed,this.unlocked.records,wallet.address)){
          const prior=row.request;
          if(String(prior.from).toLowerCase()!==String(data.from).toLowerCase()||prior.chainId!==data.chainId)continue;
          if(!row.completed)throw Error('An unresolved L2 payment is already signed. Recover the original bytes before signing another payment.');
        }
      }
      if(method==='signEvmTransaction'&&data.providerBinding){
        const b=data.providerBinding;
        if(!/^[0-9a-f]{64}$/.test(b.key)||!/^[0-9a-f]{64}$/.test(b.digest))throw Error('Invalid provider payment binding.');
        if(Object.values(this.unlocked.signed).some((e:any)=>e.operation===method&&e.walletAddress===wallet.address&&parsed(e.request).providerBinding?.key===b.key))throw Error('This dApp request already has a saved signature. Recover its original bytes.');
      }
      if(method==='signTrestly'&&Object.values(this.unlocked.signed).some((e:any)=>e.operation===method&&e.walletAddress===wallet.address&&e.confirmed!==true&&parsed(e.request).sender===data.sender))throw Error('A native swap is already saved. No second swap was signed.');
      const scope=this.listingScope;
      if(method==='signDotkMarket')await verifyPreparedMarket(parsed(core.prepareDotkMarket(request)));
      let secret=wallet.secret;
      if (method==='signTransaction') {
        const selected=await this.owned(data.walletAddress??data.sender);
        if (Array.isArray(data.signers)&&data.signers.length) {
          for (const signer of data.signers) {
            const owned=await this.owned(signer.address);
            if (owned.row.derivationPath!==signer.derivationPath) throw Error('Signer path differs from the encrypted wallet.');
          }
        } else secret=this.secret(wallet,selected.row);
      } else if ((data.sender??data.operation?.sender)?.startsWith('kaspa')) {
        const owned=await this.owned(data.sender??data.operation.sender); secret=this.secret(wallet,owned.row);
      }
      if(epoch!==this.epoch||wallet.id!==this.selected().id)throw Error('Wallet context changed. Nothing was signed.');
      if(grant.listingContinuation&&!canContinueListing(scope,review.listing,wallet.id,epoch,Date.now()))
        throw Error('Listing continuation no longer matches. Review and authorize again.');
      const inscription=inscriptionSignatureTarget(this.unlocked.records,wallet.id,method,request,op=>parsed(core.prepareInscription(JSON.stringify(op))));
      let catalogue:any[]|undefined,previous:any;
      if(method==='signCovenantVault'){
        // This callback is worker-internal. An RPC payload cannot structured-
        // clone it, even if it supplies a valid raw wallet authorization token.
        if(args.stageVault!==true||typeof args.takeOpeningGrant!=='function')throw Error('Sign covenant vaults only from Kaspire Covenant Vaults.');
        catalogue=this.vaultCatalogue(this.unlocked,wallet);
        if(catalogue.some(i=>i.pending))throw Error('A signed vault transaction is already saved. Resume or refresh it first.');
        const expected=parsed(core.prepareCovenantVault(request));
        const id=expected.covenantId;
        previous=catalogue.find(i=>i.record.covenantId===id);
        if(data.action==='create'){
          if(previous||catalogue.length>=2000)throw Error('Vault already saved or catalogue is full.');
          if(data.terms.kind==='timeLock'&&!data.terms.openingHash)throw Error('New Time Locks require file-bound v2 protection.');
          if(data.terms.openingHash&&!vaultOpeningFiles(wallet.recovery?.vaultOpeningFiles)[id])
            throw Error('Save the mandatory encrypted opening file before funding the vault.');
        }else if(!previous||!sameVault(previous.record,expected.record)||previous.record.status==='opened'){
          throw Error('Saved covenant differs from the reviewed vault. Refresh and review again.');
        }
      }
      const protectedRelease=method==='signCovenantVault'&&data.action==='release'&&data.terms.openingHash;
      const openingGrant=method==='signCovenantVault'&&typeof args.takeOpeningGrant==='function'?args.takeOpeningGrant():undefined;
      if(protectedRelease&&!(openingGrant instanceof core.VaultOpeningGrant))throw Error('Unlock this vault with its encrypted file and password before signing.');
      const result=parsed(protectedRelease
        ? core.signProtectedVault(secret,request,hash,openingGrant)
        : core[method](secret,request,hash));
      const next=structuredClone(this.unlocked);
      const id=String(result.transactionId??hash);
      next.signed[id]={operation:method,walletAddress:wallet.address,request,reviewHash:hash,result,at:Date.now()};
      if(catalogue){
        // The native-style vault journal and the generic recovery row commit
        // together, so a failed write or a lock cannot lose one of them.
        const record={...result.record,genesisTransactionId:previous?.record.genesisTransactionId??previous?.record.transactionId??id};
        if(data.cell)record.lastConfirmedCell=data.cell;
        if(data.action==='release'||data.action==='claim')record.transactionId=data.cell.transactionId;
        const entry={record,pending:{transactionId:id,wrpcJson:result.wrpcJson,submitJson:result.submitJson,action:data.action}};
        const stagedWallet=next.wallets.find(w=>w.id===wallet.id)!;
        this.migrateVaultCatalogue(next,stagedWallet,[...catalogue.filter(i=>i!==previous),entry]);
        if(data.action==='create'&&stagedWallet.recovery)delete stagedWallet.recovery.vaultCreationDraft;
      }
      if(inscription){
        next.records[inscription.key]=JSON.stringify({...inscription.record,[inscription.step]:result,stage:inscription.stage});
        (next.signed[id] as any).inscriptionTransfer={step:inscription.step,paymentKey:inscription.key};
      }
      // Once a signature exists it must remain recoverable, even if the page
      // locks during asynchronous storage. Return only after durable commit.
      await this.write(next,true);
      if(epoch===this.epoch&&review.listing){
        this.listingScope=advanceListing(review.listing,result.transactionId,wallet.id,epoch,
          grant.listingContinuation?scope!.expires:Date.now()+180000);
      }
      return result;
    }
    if (method==='savedSignedOperations') return this.unlocked.signed;
    if(method==='checkSavedPayment'||method==='resumeSavedPayment'){
      const id=String(args.transactionId),entry=this.unlocked.signed[id] as any,owner=this.selected().address,epoch=this.epoch;
      if(!/^[0-9a-f]{64}$/.test(id)||!entry||entry.walletAddress!==owner)throw Error('Saved transaction does not belong to the selected wallet.');
      const inscription=entry.inscriptionTransfer||Object.entries(this.unlocked.records).some(([key,raw])=>{
        if(!key.startsWith('payment.mainnet.'+this.selected().id+'.'))return false;
        try{const r=parsed(raw);return r.type==='inscription'&&(r.signed?.transactionId===id||r.reveal?.transactionId===id);}catch{return false;}
      });
      if(inscription&&method==='resumeSavedPayment')throw Error('Resume this asset transfer in Send assets. Its exact commit and reveal recovery is preserved.');
      const request=parsed(entry.request);
      if(method==='resumeSavedPayment'&&(request.kaspacomEscrowPayment||request.kaspireWyrmCommit))
        throw Error('Check this exact payment in KaspaCom or GothDAG. No replacement or automatic rebroadcast is allowed.');
      const testnet=request.sender?.startsWith('kaspatest:');
      const readRoot=testnet?'https://api-tn10.kaspa.org':'https://kaspire.kaslab.space/api/local-node';
      const submitRoot=testnet?'https://api-tn10.kaspa.org':'https://kaspire.kaslab.space/api';
      const check=async()=>{
        const response=await fetch(`${readRoot}/transactions/${id}`,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
        if(response.status===404)return false;
        if(!response.ok)throw Error('Own-node confirmation unavailable. The saved transaction remains preserved.');
        const raw=await response.text();if(raw.length>1048576)throw Error('Node response too large.');
        const tx=parsed(raw);return tx.is_accepted===true&&tx.transaction_id===id;
      };
      let confirmed=await check();
      if(!confirmed&&method==='resumeSavedPayment'){
        if(entry.operation!=='signTransaction')throw Error('Resume this asset, swap or P2SH operation in its original screen. Its recovery journal is preserved.');
        const raw=String(entry.result?.submitJson??'');parsed(raw);
        if(!raw||raw.length>1048576||epoch!==this.epoch)throw Error('Saved payment/session changed.');
        const response=await fetch(`${submitRoot}/transactions`,{method:'POST',headers:{'Content-Type':'application/json'},body:raw,redirect:'error',signal:AbortSignal.timeout(15000)});
        if(!response.ok)throw Error('The same saved transaction could not be confirmed. No new payment was created.');
        for(let i=0;i<3&&!confirmed;i++){await new Promise(r=>setTimeout(r,400));confirmed=await check();}
      }
      if(epoch!==this.epoch||owner!==this.selected().address)throw Error('Wallet context changed. Saved transaction retained.');
      if(confirmed){
        const next=structuredClone(this.unlocked);(next.signed[id] as any).confirmed=true;await this.write(next);
      }
      return {transactionId:id,confirmed,operation:entry.operation,...(inscription?{assetTransfer:true,message:'This confirms only the saved inscription step, not completion of the asset transfer. Open Send assets.'}:{})};
    }
    throw Error(`This operation has not been ported and verified for iOS: ${method}`);
  }
  private async addWallet(material:any,secret:string,kind:Wallet['kind']) {
    const next=structuredClone(this.unlocked);
    if (next.wallets.some(w=>w.address===material.address)) throw Error('This wallet is already stored.');
    const wallet=await this.makeWallet(material,secret,kind);
    next.wallets.push(wallet);
    next.active=wallet.id; await this.write(next);
    this.epoch++;this.reviews.clear();this.approvals.clear();return material.address;
  }
  private vaultCatalogue(data:Payload,wallet:Wallet):any[]{
    const legacy=parsed(data.records['platform.covenantVaultsV1']??'[]'),canonical=wallet.recovery?.covenantVaults??[];
    if(!Array.isArray(legacy)||!Array.isArray(canonical)||legacy.length>10000||canonical.length>2000)throw Error('Invalid saved vault catalogue. Existing data was preserved.');
    const addresses=new Set(wallet.addresses.map(a=>a.address)),items=new Map<string,any>();
    for(const item of [...canonical,...legacy.filter(i=>addresses.has(i?.record?.terms?.owner)||addresses.has(i?.record?.terms?.beneficiary))]){
      const id=item?.record?.covenantId;if(typeof id!=='string'||!/^[0-9a-f]{64}$/.test(id))throw Error('Invalid saved vault identity. Existing data was preserved.');
      if(!items.has(id))items.set(id,item);
      else if(JSON.stringify(items.get(id))!==JSON.stringify(item))throw Error('Conflicting vault catalogues. Export both recovery records before continuing; nothing was removed.');
    }
    return [...items.values()];
  }
  private migrateVaultCatalogue(data:Payload,wallet:Wallet,list:any[]){
    wallet.recovery={...wallet.recovery,covenantVaults:list};
    const legacy=parsed(data.records['platform.covenantVaultsV1']??'[]'),ids=new Set(list.map(i=>i.record.covenantId));
    data.records['platform.covenantVaultsV1']=JSON.stringify(legacy.filter((i:any)=>!ids.has(i?.record?.covenantId)));
  }
  private hidden():HiddenState{return hiddenState(this.selected().recovery?.hiddenKas??emptyHidden());}
  private async saveHidden(state:HiddenState){
    const next=structuredClone(this.unlocked),wallet=next.wallets.find(w=>w.id===next.active)!;
    wallet.recovery={...wallet.recovery,hiddenKas:hiddenState(state)};await this.write(next);
  }
  private async verifyHiddenRequest(request:any,s:HiddenState){
    if(request.descriptor!==descriptor||s.pending||!Array.isArray(request.signers))throw Error('Finish the saved P2SH payment first.');
    const change=request.change;
    if(change?.branch!==1||change.index!==s.changeCount-1||s.exposed.includes(`1:${change.index}`))throw Error('P2SH change is not the fresh reserved address.');
    for(const coordinate of s.exposed){
      const [branch,index]=coordinate.split(':').map(Number),a=(await this.call('deriveHiddenKas',{branch,start:index,count:1}))[0];
      if(a.address===request.recipient)throw Error('Do not send to a retired address of this P2SH account.');
    }
    for(const a of [...request.signers,change]){
      if(![0,1].includes(a.branch)||!Number.isInteger(a.index)||a.index<0||a.index>=(a.branch===0?s.receiveCount:s.changeCount))throw Error('Unissued P2SH address.');
      const derived=(await this.call('deriveHiddenKas',{branch:a.branch,start:a.index,count:1}))[0];
      if(derived.address!==a.address||derived.keyHash!==a.keyHash||a.address===request.recipient)throw Error('P2SH address differs from local derivation or pays a key being exposed.');
    }
  }
  private async makeWallet(material:any,secret:string,kind:Wallet['kind']):Promise<Wallet>{
    const id=hex(this.random(16));
    // material is returned directly by the verified local Rust core, never by
    // a remote API. Its standard first address was already derived there.
    if(kind==='mnemonic'&&material.derivationPath!=="m/44'/111111'/0'/0/0")throw Error('Unexpected local wallet derivation.');
    const addresses=kind==='mnemonic' ?
      [{address:material.address,derivationPath:material.derivationPath,coinType:111111,account:0,change:0,index:0}] :
      [{address:material.address,derivationPath:'private',coinType:111111,account:0,change:0,index:0}];
    return {id,name:`Wallet ${this.unlocked.wallets.length+1}`,kind,address:material.address,secret,addresses};
  }
}
