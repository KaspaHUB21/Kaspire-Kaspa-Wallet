import {decodeSecretUtf8} from './secretText';
/** Explicit, freshly authorized reveal only. Never normalize existing secrets. */
export function recoveryExport(secret:string,address:string,derive:(words:string,passphrase:string)=>string){
 let mnemonic:string,passphrase:string|null=null;
 if(secret.startsWith('mnemonic:'))mnemonic=secret.slice(9);
 else{
  const match=/^mnemonic-passphrase:([0-9a-f]*):(.+)$/.exec(secret);
  if(!match||match[1].length%2)throw Error('This wallet has no readable recovery phrase. Keep its encrypted backup.');
  const bytes=Uint8Array.from(match[1].match(/../g)??[],v=>parseInt(v,16));
  try{passphrase=decodeSecretUtf8(bytes);}finally{bytes.fill(0);}
  mnemonic=match[2];
 }
 if(derive(mnemonic,passphrase??'')!==address)throw Error('Recovery export does not reproduce this wallet. Nothing was changed.');
 return {version:1 as const,walletAddress:address,mnemonic,passphrase};
}
