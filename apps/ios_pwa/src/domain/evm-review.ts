type Row=Record<string,any>;
export function evmCallDetails(review:Row):Record<string,string>{
 const data=String(review.data??'0x').toLowerCase();
 if(data==='0x'||data==='')return {Action:'Native transfer'};
 const rows:Record<string,string>={'Contract':String(review.to),'Function selector':data.slice(0,10),Action:'Unknown contract call — inspect the complete data before approving'};
 const match=/^0x(a9059cbb|095ea7b3)(0{24}[a-f0-9]{40})([a-f0-9]{64})$/.exec(data);
 if(match){
  const approval=match[1]==='095ea7b3',amount=BigInt('0x'+match[3]);
  rows.Action=approval?'ERC20 approval':'ERC20 transfer';
  rows[approval?'Spender':'Token recipient']='0x'+match[2].slice(24);
  rows[approval?'Allowance (raw token units)':'Amount (raw token units)']=amount.toString();
  if(approval&&amount===(1n<<256n)-1n)rows.Warning='UNLIMITED token allowance — this spender may transfer all tokens covered by this approval.';
 }
 rows['Transaction data']=data;
 rows['Signing payload hash']=String(review.unsignedTransactionHash??'Unavailable');
 return rows;
}
