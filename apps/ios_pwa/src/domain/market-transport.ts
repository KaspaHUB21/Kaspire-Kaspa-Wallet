/** Same transport-only ID assignment as Android's kcSignedPskt. Never infer
 * an ID from a provider response or mutate signed consensus fields. */
export function kaspacomSignedJson(signed:{transactionId?:unknown;signedTxJson?:unknown}):string{
 const id=signed.transactionId,raw=signed.signedTxJson;
 if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)||typeof raw!=='string'||raw.length>1100000)throw Error('Invalid locally signed KaspaCom transaction. Saved data is preserved.');
 const tx=JSON.parse(raw);
 if(!tx||typeof tx!=='object'||Array.isArray(tx)||!Array.isArray(tx.inputs)||!Array.isArray(tx.outputs)||tx.id!=null&&tx.id!==id)throw Error('KaspaCom transport differs from the local transaction ID.');
 return JSON.stringify({...tx,id});
}
