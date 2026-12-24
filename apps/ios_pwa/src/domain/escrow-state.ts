export function escrowMessage(row:{escrowState?:string}){
 switch(row.escrowState){
  case 'delivered':return 'NFT received. KaspaCom delivery is confirmed.';
  case 'marketplace-complete':return 'Purchase complete. KaspaCom is sending the NFT from escrow to your wallet.';
  case 'awaiting-delivery':return 'Payment confirmed. Waiting for KaspaCom to deliver the NFT.';
  default:return 'Waiting to confirm the KAS payment. Do not send another payment.';
 }
}
