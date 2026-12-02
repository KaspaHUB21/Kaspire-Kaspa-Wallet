export type KaspaAccountAddress={address:string;coinType:number;account:number;change:number;index:number;used?:boolean;explicit?:boolean;receiveRotation?:boolean};
/** Android HdAccountService.resolve: explicit non-rotation subwallets are
 * separate accounts for KAS, even when their BIP-44 account index is shared. */
export function kaspaAccountScope<T extends KaspaAccountAddress>(kind:string,selected:T,all:readonly T[]){
 const single=()=>({primary:selected,addresses:[selected],canRotate:false});
 if(kind!=='mnemonic'||selected.change!==0||selected.index!==0&&selected.receiveRotation!==true)return single();
 const addresses=all.filter(r=>r.coinType===selected.coinType&&r.account===selected.account&&r.change===0&&(r.index===0||r.receiveRotation===true)).sort((a,b)=>a.index-b.index);
 const primary=addresses.find(r=>r.index===0);
 return primary?{primary,addresses,canRotate:true}:single();
}
/** Android HdWalletStructure issuance/gap policy. Never remove, renumber or
 * reclassify an existing explicit address to create a new receive address. */
export function nextReceiveIndex(selected:KaspaAccountAddress,all:readonly KaspaAccountAddress[]){
 const group=all.filter(r=>r.coinType===selected.coinType&&r.account===selected.account&&r.change===0);
 const issued=group.filter(r=>r.index===0||r.used===true||r.explicit===true||r.receiveRotation===true);
 const index=Math.max(-1,...issued.map(r=>r.index))+1;
 const lastUsed=Math.max(0,...group.filter(r=>r.index===0||r.used===true).map(r=>r.index));
 if(!Number.isSafeInteger(index)||index<1||index>2147483646||index-lastUsed>=20)throw Error('Address discovery gap limit reached. Use a previously issued address first.');
 return index;
}
