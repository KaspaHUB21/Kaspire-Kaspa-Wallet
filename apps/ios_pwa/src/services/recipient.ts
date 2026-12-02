type Network='mainnet'|'testnet-10'|'kasplex'|'igra';
type Options={resolve:(value:string,network:Network)=>Promise<string>;validate:(address:string,testnet:boolean)=>string;request?:typeof fetch};
// Resolve a domain as a domain, never pass it to the NFT holdings fallback.
// The final checksum is validated by the same Rust core used for transfers.
export async function resolveRecipient(value:string,network:Network,options:Options){
 const input=value.trim().toLowerCase();let address:string;
 if(input.endsWith('.k'))address=await options.resolve(input,network);
 else if(/^[a-z0-9][a-z0-9.-]*\.kas$/.test(input)&&network==='mainnet'){
  const request=options.request??fetch;
  let result:any;
  try{
   const response=await request('https://api.knsdomains.org/mainnet/api/v1/assets?'+new URLSearchParams({asset:input,page:'1',pageSize:'10',type:'domain'}),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});
   if(!response.ok)throw Error('KNS unavailable');
   const body=await response.json();if(!Array.isArray(body?.data?.assets))throw Error('Incomplete KNS response');
   result=body.data.assets.find((row:any)=>String(row?.asset??row?.name??'').toLowerCase()===input);
   if(!result?.owner)throw Error('KNS domain not found or it has no Kaspa owner.');
   address=String(result.owner).toLowerCase();
  }catch(error){
   if((error as Error).message==='KNS domain not found or it has no Kaspa owner.')throw error;
   // Read-only compatibility source, not wallet/NFT asset discovery.
   try{const response=await request('https://kaspatoken.kaslab.space/api/wallet/krc20/'+encodeURIComponent(input),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});if(!response.ok)throw Error();address=String((await response.json())?.data?.address??'').toLowerCase();if(!address)throw Error();}
   catch{throw Error('KNS resolution is temporarily unavailable. Try again.');}
  }
 }else address=input;
 const prefix=network==='testnet-10'?'kaspatest':'kaspa';
 if(!new RegExp('^'+prefix+':[a-z0-9]{61,63}$').test(address))throw Error('Invalid Kaspa address.');
 try{return options.validate(address,network==='testnet-10');}catch{throw Error('Invalid Kaspa address.');}
}
