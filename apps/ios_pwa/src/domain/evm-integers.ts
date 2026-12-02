/** Bound lower-trust numeric input BEFORE BigInt conversion or formatting. */
export function evmUint256(value:unknown):bigint{
 if(typeof value==='bigint'){
  if(value>=0n&&value<(1n<<256n))return value;
 }else if(typeof value==='number'){
  if(Number.isSafeInteger(value)&&value>=0)return BigInt(value);
 }else if(typeof value==='string'&&value.length<=78&&
  (/^\d{1,78}$/.test(value)||/^0x[0-9a-fA-F]{1,64}$/.test(value))){
  const result=BigInt(value);if(result<(1n<<256n))return result;
 }
 throw Error('Invalid L2 integer: expected a bounded uint256. Nothing was signed.');
}
