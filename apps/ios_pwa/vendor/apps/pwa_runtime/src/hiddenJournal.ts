// Android HiddenKasStore invariants, mirrored without Android storage APIs.
export const descriptor='kip22-p2sh-v1';
export type HiddenState={descriptor:string;receiveCount:number;changeCount:number;exposed:string[];pending?:any};
export const emptyHidden=():HiddenState=>({descriptor,receiveCount:0,changeCount:0,exposed:[]});
export function hiddenState(input:unknown):HiddenState{
  const s=input as HiddenState;
  if(s?.descriptor==='kaspire-hidden-kas-v1'&&s.receiveCount===0&&s.changeCount===0&&Array.isArray(s.exposed)&&!s.exposed.length&&!s.pending)return emptyHidden();
  if(s?.descriptor!==descriptor||![s.receiveCount,s.changeCount].every(n=>Number.isInteger(n)&&n>=0&&n<=10000)||!Array.isArray(s.exposed)||s.exposed.length>20000)throw Error('Invalid P2SH recovery journal. Existing data was preserved.');
  const known=new Set<string>();
  for(const key of s.exposed){
    if(typeof key!=='string'||!/^[01]:(0|[1-9]\d{0,3})$/.test(key))throw Error('Invalid P2SH exposure record.');
    const [branch,index]=key.split(':').map(Number);
    if(index>=(branch===0?s.receiveCount:s.changeCount)||known.has(key))throw Error('P2SH exposure is outside the issued range.');
    known.add(key);
  }
  if(s.pending){
    if(!/^[0-9a-f]{64}$/.test(s.pending.transactionId)||typeof s.pending.submitJson!=='string'||s.pending.submitJson.length>1048576||!s.pending.request)throw Error('Invalid saved P2SH transaction.');
    for(const a of [...(s.pending.request.signers??[]),s.pending.request.change])if(!a||!known.has(`${a.branch}:${a.index}`))throw Error('Saved P2SH transaction has unretired keys.');
  }
  return structuredClone(s);
}
export function observeHidden(s:HiddenState,used:any[]){
  if(!Array.isArray(used)||used.length>20000)throw Error('Invalid P2SH observed addresses.');
  const next=hiddenState(s),known=new Set(next.exposed);
  for(const a of used){
    if(![0,1].includes(a.branch)||!Number.isInteger(a.index)||a.index<0||a.index>9999)throw Error('Invalid observed P2SH coordinates.');
    const key=`${a.branch}:${a.index}`,name=a.branch===0?'receiveCount':'changeCount';
    next[name]=Math.max(next[name],a.index+1);
    if(!known.has(key)){known.add(key);next.exposed.push(key);}
  }
  return hiddenState(next);
}
