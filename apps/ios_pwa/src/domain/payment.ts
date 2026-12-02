import type {Network} from '../security/protocol';
export function paymentRequest(address:string,amount=''){
 const normalized=amount.trim().replaceAll(',','.');if(!normalized)return address;
 if(normalized.length>32||!/^\d+(\.\d{1,8})?$/.test(normalized))throw Error('Enter a requested amount with at most eight decimal places.');
 return address+'?amount='+encodeURIComponent(normalized);
}
export function paymentQr(raw:string,network:Network):{address:string;amount?:string}{
 const value=raw.trim();if(value.length>2048)throw Error('Payment QR is too large.');
 if(network==='kasplex'||network==='igra'){
  const match=/^(?:ethereum:(?:pay-)?){0,1}(0x[0-9a-fA-F]{40})(?:@(\d+))?(?:\?([^#]+))?$/.exec(value);
  if(!match)throw Error('This network requires an EVM-style 0x address.');
  if(match[2]&&match[2]!==String(network==='kasplex'?202555:38833))throw Error('Payment QR belongs to a different L2 network.');
  return {address:match[1]};
 }
 const expected=network==='testnet-10'?'kaspatest:':'kaspa:';
 if(!value.startsWith(expected))throw Error('Payment QR belongs to a different Kaspa network.');
 const [address,query]=value.split('?');if(!/^(kaspa|kaspatest):[a-z0-9]{40,130}$/.test(address))throw Error('Invalid Kaspa payment QR.');
 const amount=new URLSearchParams(query??'').get('amount');if(amount&&!/^\d+(\.\d{1,8})?$/.test(amount))throw Error('Invalid payment amount.');
 return {address,...(amount?{amount}:{})};
}
