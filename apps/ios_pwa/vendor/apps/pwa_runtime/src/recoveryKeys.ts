// A restored wallet gets a new local UUID, never new keys or transaction bytes.
// Rebind only payment records owned by locally derived addresses. Foreign
// wallet and WalletConnect records are not authority to change that identity.
export function restoredPaymentKey(key:string,walletId:string,owns:(address:string,testnet:boolean)=>boolean){
 const match=/^payment\.(mainnet|testnet-10|kasplex|igra)\.([a-f0-9]{32}|[a-f0-9-]{36})\.((?:kaspa|kaspatest):[a-z0-9]+)$/.exec(key);
 if(!match||!owns(match[3],match[1]==='testnet-10'))return key;
 return 'payment.'+match[1]+'.'+walletId+'.'+match[3];
}
