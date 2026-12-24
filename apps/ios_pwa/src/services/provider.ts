// WalletConnect-only dispatcher. No injected cross-origin provider or generic
// postMessage signing bridge is exposed by the hosted PWA.
import type {OperationHost} from './operations';
import {executeOperation} from './operations';
import {formatAmount,parseAmount} from '../domain/amount';
import {evmUint256} from '../domain/evm-integers';
import {evmTransactionFields} from './evm-fields';
import * as api from '../../generated/vendor/apps/browser_extension/src/background/api';
import * as evm from '../../generated/vendor/apps/browser_extension/src/background/evm';
import {providerBinding,providerEntries,assertNoPendingProvider,recoverProvider} from './evm-provider-recovery';
import {wyrmRequest} from './wyrms';
import {wyrmMethods} from '../domain/wyrm-policy';
type Row=Record<string,any>;
export async function providerRequest(h:OperationHost,a:Row){
 const c=h.context,chain=String(a.chain),method=String(a.method),p:Row=Array.isArray(a.params)?a.params[0]??{}:a.params??{};
 const isEvm=chain.startsWith('eip155:'),payload=c.row.address.split(':')[1];
 const chainNetwork=chain==='kaspa:mainnet'?'mainnet':chain==='kaspa:testnet-10'?'testnet-10':chain==='eip155:202555'?'kasplex':chain==='eip155:38833'?'igra':null;
 if(!chainNetwork||chainNetwork!==c.network)throw Error('Switch to the approved request network in Kaspire before continuing.');
 const address=isEvm?(await h.call('deriveEvmAddress')).address:c.address;
 if(String(a.account).toLowerCase()!==(isEvm?address:payload).toLowerCase())throw Error('The selected wallet is not the account approved for this dApp.');
 if(p.from&&String(p.from).toLowerCase()!==address.toLowerCase()||p.address&&String(p.address).toLowerCase()!==address.toLowerCase())throw Error('Request sender differs from the approved account.');
 if(wyrmMethods.includes(method))return wyrmRequest(h,method,p,String(a.origin??''));
 if(['kaspa_getAccounts','eth_accounts','eth_requestAccounts'].includes(method))return [address];
 if(method==='kaspa_getNetwork')return c.network;
 if(method==='eth_chainId')return '0x'+evm.evmConfig(c.network).chainId.toString(16);
 if(method==='kaspa_getPublicKey')return (await h.call('publicKey',{address})).publicKey;
 if(method==='kaspa_getBalance'){const data=await api.walletBalance(address,c.network);return {current:data.balanceKas,pending:0,outgoing:0};}
 if(method==='kaspa_signAuth'||method==='kaspa_signPersonal'){
  const message=typeof a.params==='string'?a.params:String(p.message??'');if(!message||new TextEncoder().encode(message).length>65536)throw Error('Invalid personal message.');
  const binding=address+'\u0000'+message,token=await h.requestApproval('signPersonalMessage','Sign KIP-5 message',{origin:a.origin,address,message},binding);
  await h.guard();const result=await h.call('signPersonalMessage',{address,message,authorizationToken:token});
  return method==='kaspa_signPersonal'?result.signature:{address,publicKey:(await h.call('publicKey',{address})).publicKey,signedMessage:result.signature,signature:result.signature};
 }
 if(method==='kaspa_signPskt'){
  const normalized=p.psktTransactionJson!==undefined,tx=p.psktTransactionJson??p.txJsonString;
  if(p.submitTransaction===true)throw Error('Generic PSKT requests are sign-only. Your dApp must broadcast the result.');
  if(typeof tx!=='string'||new TextEncoder().encode(tx).length>524288)throw Error('PSKT must be valid SafeJSON of at most 512 KiB.');
  const request={sender:address,txJsonString:tx,signInputs:p.signInputs??p.options?.signInputs??[],scripts:p.scripts??p.options?.scripts??[]};
  const result=await h.prepareSign('signPskt',request,'Sign PSKT · '+String(a.origin));return normalized?{psktTransactionJson:result.signedTxJson}:result.signedTxJson;
 }
 if(method==='kaspa_signVaultTransaction'){
  if(c.network!=='mainnet')throw Error('The typed vault policy is Mainnet-only.');
  const result=await h.prepareSign('signPolicyTransaction',{...p,sender:address},'Review policy-verified vault transaction');return result.signedTxJson;
 }
 if(method==='kaspa_sendTransaction'){
  const amount=formatAmount(BigInt(p.amountSompi),8).replaceAll(',',''),prepared=await executeOperation(h,'transfer.prepare',{kind:'kas',recipient:p.to,amount});
  const result=await executeOperation(h,'transfer.submit',{id:prepared.id});return p.priorityFeeSompi!==undefined?{transactionId:result.transactionId}:result.transactionId;
 }
 if(['kaspa_sendKrc20','kaspa_sendKrc721','kaspa_sendKcc20'].includes(method)){
  if(c.network!=='mainnet')throw Error('Asset transfers are Mainnet-only.');
  const kind=method==='kaspa_sendKrc20'?'krc20':method==='kaspa_sendKrc721'?'krc721':'kcc20';
  let decimals=8;
  if(kind==='krc20'){const found=(await api.inscriptionAssets(address)).tokens.find((r:Row)=>r.symbol===String(p.ticker).toUpperCase());if(!found)throw Error('Token balance is unavailable.');decimals=found.decimals??8;}
  const amount=kind==='krc721'?'1':kind==='kcc20'?'':formatAmount(BigInt(p.amount),decimals).replaceAll(',','');
  const prepared=await executeOperation(h,'transfer.prepare',{kind,recipient:p.to,ticker:p.ticker,tokenId:p.tokenId,covenantId:p.covenantId,amount,...(kind==='kcc20'?{rawAmount:String(p.amount)}:{})});
  const result=await executeOperation(h,'transfer.submit',{id:prepared.id});
  if(kind==='kcc20'){if(prepared.type==='kcc20-plan'&&result.status!=='confirmed')throw Error('KCC20 payment remains saved. Check Send assets; do not pay again.');return result.transactionId;}
  return result;
 }
 if(method==='eth_sendTransaction'){
  if(!isEvm||!/^0x[0-9a-fA-F]{40}$/.test(p.to??''))throw Error('Invalid Layer 2 transaction.');
  const value=evmUint256(p.value??0);
  for(const field of ['gas','gasPrice','nonce','maxFeePerGas','maxPriorityFeePerGas'])if(p[field]!==undefined)evmUint256(p[field]);
  const config=evm.evmConfig(c.network),chainId=evmUint256(await evm.evmRpc(c.network,'eth_chainId'));if(chainId!==BigInt(config.chainId))throw Error('RPC chain differs from the approved network.');
  const binding=await providerBinding(h,a,address),old=(await providerEntries(h,address)).find(row=>row.request.providerBinding?.key===binding.key);
  if(old){if(old.request.providerBinding.digest!==binding.digest)throw Error('Duplicate request ID with different parameters.');return recoverProvider(h,old);}
  await assertNoPendingProvider(h,address);
  const data=String(p.data??''),fields=await evmTransactionFields(c.network,address,p.to,value,data);
  if(fields.gas>BigInt(Number.MAX_SAFE_INTEGER)||fields.nonce>BigInt(Number.MAX_SAFE_INTEGER))throw Error('L2 field exceeds the exact range.');
  const request={walletAddress:c.row.address,from:address,to:p.to,recipient:p.to,valueWei:value.toString(),nonce:Number(fields.nonce),gasLimit:Number(fields.gas),gasPriceWei:fields.gasPrice.toString(),chainId:config.chainId,data,tokenSymbol:config.nativeSymbol,displayAmount:formatAmount(value,18)};
  const signed=await h.prepareSign('signEvmTransaction',{...request,providerBinding:binding},'Review dApp L2 transaction · '+String(a.origin));
  // The runtime committed signed bytes before returning; this extra record
  // provides the provider recovery entry before the first send attempt.
  await h.write('evm.provider.'+signed.transactionHash.slice(2),JSON.stringify({signed,request}));
  const hash=await evm.evmRpc(c.network,'eth_sendRawTransaction',[signed.rawTransaction]);if(String(hash).toLowerCase()!==signed.transactionHash.toLowerCase())throw Error('The RPC returned a different transaction hash.');return hash;
 }
 if(method==='kaspa_switchNetwork'||method==='wallet_switchEthereumChain')throw Error('Select the requested network in Kaspire and retry. No permissions were changed.');
 throw Error('This method is outside the current supported wallet policy.');
}
