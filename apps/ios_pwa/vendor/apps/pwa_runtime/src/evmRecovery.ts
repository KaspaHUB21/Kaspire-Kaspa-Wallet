type Row=Record<string,any>;
export function exactEvmStatus(receipt:Row|undefined,hash:string){
 if(!receipt)return undefined;
 if(String(receipt.transactionHash).toLowerCase()!==hash.toLowerCase()||!/^0x[0-9a-f]{64}$/i.test(receipt.blockHash??'')||!/^0x[0-9a-f]+$/i.test(receipt.blockNumber??'')||!/^0x0*[01]$/.test(receipt.status??''))throw Error('Invalid saved L2 receipt. Existing recovery was preserved.');
 return BigInt(receipt.status)===1n?'confirmed':'reverted';
}
/** One signing/export view for normal and dApp payments, including the gap
 * between the durable signature and a supplemental UI/payment record. */
export function evmRecoveryRows(signed:Row,records:Record<string,string>,walletAddress:string){
 const payments=new Map<string,Row>();
 for(const [key,text] of Object.entries(records)){
  if(!/^payment\.(igra|kasplex)\./.test(key))continue;
  const record=JSON.parse(text);if(record?.type==='evm'&&record.completed&&record.receipt)payments.set(String(record.signed?.transactionHash).toLowerCase(),record);
 }
 const rows:Row[]=[],seen=new Set<string>();
 for(const entry of Object.values(signed) as Row[]){
  if(entry.operation!=='signEvmTransaction'||entry.walletAddress!==walletAddress)continue;
  const request=JSON.parse(entry.request),hash=entry.result?.transactionHash;
  if(!/^0x[0-9a-f]{64}$/i.test(hash??'')||!/^0x[0-9a-f]+$/i.test(entry.result?.rawTransaction??''))throw Error('Invalid saved L2 transaction. Existing recovery was preserved.');
  const identity=request.providerBinding?.key??hash.toLowerCase();if(seen.has(identity))continue;seen.add(identity);
  const cached=records['evm.provider.'+hash.slice(2)],stored=cached?JSON.parse(cached):undefined,receiptRecord=stored?.receipt?stored:payments.get(hash.toLowerCase());
  const status=exactEvmStatus(receiptRecord?.receipt,hash);
  if(status&&receiptRecord.status!==undefined&&receiptRecord.status!==status||status&&receiptRecord.stage!==undefined&&receiptRecord.stage!==status)throw Error('Saved L2 receipt state differs. Existing recovery was preserved.');
  rows.push({request,signed:entry.result,completed:!!status,...(status?{receipt:receiptRecord.receipt}:{})});
 }
 return rows;
}
