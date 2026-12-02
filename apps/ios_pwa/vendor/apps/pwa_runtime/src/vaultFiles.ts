const format='kaspire-vault-recovery-pq-v1';
const fields={salt:64,nonce:48,kemCiphertext:3136,signature:9254};
const hex=/^[0-9a-f]+$/;
export const vaultId=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
export const vaultFileLimit=512*1024;

export function encryptedVaultFile(raw:unknown):string{
 if(typeof raw!=='string'||raw.length>vaultFileLimit)throw Error('Invalid encrypted opening file.');
 const box=JSON.parse(raw);
 if(!box||Object.keys(box).length!==6||box.format!==format)throw Error('Invalid encrypted opening file.');
 for(const [key,n] of Object.entries(fields))if(typeof box[key]!=='string'||box[key].length!==n||!hex.test(box[key]))throw Error('Invalid encrypted opening file.');
 const c=box.ciphertext;
 if(typeof c!=='string'||c.length<32||c.length>262176||c.length%2||!hex.test(c))throw Error('Invalid encrypted opening file.');
 return raw;
}
export function vaultOpeningFiles(value:unknown):Record<string,string>{
 if(value==null)return {};
 if(typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>2000||JSON.stringify(value).length>8*1024*1024)throw Error('Invalid encrypted vault file catalogue.');
 for(const [id,raw] of Object.entries(value)){if(!vaultId(id))throw Error('Invalid opening file identity.');encryptedVaultFile(raw);}
 return value as Record<string,string>;
}
export function sameVault(a:any,b:any){
 return ['protocol','vaultAddress','redeemScript','scriptPublicKey','templateHash','compiler','covenantId','amountSompi','index']
  .every(key=>String(a?.[key])===String(b?.[key]));
}
