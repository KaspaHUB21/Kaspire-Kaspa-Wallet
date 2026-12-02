type Address={coinType:number;account:number;change:number;index:number;used?:boolean;explicit?:boolean;receiveRotation?:boolean;address:string;derivationPath?:string};
/** Native HdWalletStructure.receiveGroups presentation; never a discovery filter. */
export function visibleSubwallets(rows:Address[],parentAddress?:string){
 const active=new Set(['111111:0',...rows.filter(r=>r.used||r.explicit).map(r=>r.coinType+':'+r.account)]);
 const seen=new Set<string>();
 return rows.filter(r=>{if(r.address===parentAddress||seen.has(r.address)||!active.has(r.coinType+':'+r.account)||r.change!==0||r.receiveRotation||!(r.index===0||r.used||r.explicit))return false;seen.add(r.address);return true;}).sort((a,b)=>a.coinType-b.coinType||a.account-b.account||a.index-b.index);
}
