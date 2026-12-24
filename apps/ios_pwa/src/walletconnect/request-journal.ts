import {wyrmMethods} from '../domain/wyrm-policy';
export const interactiveMethods=new Set(['kaspa_signPersonal','kaspa_signAuth','kaspa_sendTransaction','kaspa_sendKrc20','kaspa_sendKrc721','kaspa_sendKcc20','kaspa_signPskt','kaspa_signVaultTransaction','eth_sendTransaction','kaspa_switchNetwork','wallet_switchEthereumChain',...wyrmMethods]);
/** Once interactive work starts, an interrupted response is never permission to repeat it. */
export async function journalRequest({read,write,digest,interactive,invoke,id}:{read:()=>Promise<string|null>;write:(text:string)=>Promise<unknown>;digest:string;interactive:boolean;invoke:()=>Promise<unknown>;id:number}){
 const text=await read();
 if(text){
  const saved=JSON.parse(text);
  if(saved.digest!==digest)throw Error('Duplicate request ID with different parameters.');
  if(saved.response)return saved.response;
  throw Error('This request was already started. Check the saved signing journal and GothDAG payment status before doing anything else. No second payment was created.');
 }
 if(interactive)await write(JSON.stringify({digest,stage:'processing'}));
 let response;
 try{response={id,jsonrpc:'2.0',result:await invoke()};}
 catch(error){response={id,jsonrpc:'2.0',error:{code:/reject/i.test(String(error))?4001:-32000,message:error instanceof Error?error.message:'Request failed safely.'}};}
 await write(JSON.stringify({digest,response}));
 return response;
}
