type Host={read:(key:string)=>Promise<string|null>;core:()=>Promise<any>;guard:()=>Promise<void>;context:{address:string;network:string;wallet:{addresses:{address:string}[]}}};
export const recipientPolicyKey='recipient.policy.v1';
export function decodeRecipientPolicy(raw:string|null){
 if(raw===null)return {version:1 as const,enabled:false};
 let value:any;try{value=JSON.parse(raw);}catch{throw Error('Recipient policy is unreadable. Transfers remain blocked until the setting is repaired.');}
 if(value?.version!==1||typeof value.enabled!=='boolean')throw Error('Recipient policy is invalid. Transfers remain blocked until the setting is repaired.');
 return {version:1 as const,enabled:value.enabled};
}
export async function assertRecipientAllowed(host:Host,recipient:unknown,selfCompound=false){
 const policy=decodeRecipientPolicy(await host.read(recipientPolicyKey));if(!policy.enabled)return;
 const core=await host.core();let normalized:string;
 try{normalized=core.addressWithPrefix(String(recipient??''),false).toLowerCase();}catch{throw Error('The transfer recipient cannot be verified against the address book. Saved payment data is preserved.');}
 if(selfCompound){const own=host.context.wallet.addresses.some(row=>core.addressWithPrefix(row.address,false).toLowerCase()===normalized);if(own){await host.guard();return;}throw Error('Consolidation may only return to this wallet.');}
 const raw=await host.read('contacts.v1');let contacts:unknown;
 try{contacts=raw===null?[]:JSON.parse(raw);}catch{throw Error('Address book is unreadable. The transfer remains blocked.');}
 if(!Array.isArray(contacts)||contacts.length>2000)throw Error('Address book is invalid. The transfer remains blocked.');
 const found=contacts.some(row=>{if(typeof row?.address!=='string')return false;try{return core.addressWithPrefix(row.address,false).toLowerCase()===normalized;}catch{return false;}});
 await host.guard();if(!found)throw Error('This recipient is not in your address book. Add it first or disable “Only allow saved recipients”. Any saved signed payment remains preserved.');
}
