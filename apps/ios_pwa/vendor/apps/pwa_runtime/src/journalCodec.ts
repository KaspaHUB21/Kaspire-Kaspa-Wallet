// Lossless compression only; signatures/requests are never pruned or rewritten.
// Both limits are enforced before accepting a journal, including decompression.
export const journalPlainLimit=64*1024*1024;
export const journalSealedLimit=4000000;
export async function journalTransform(bytes:Uint8Array,decode=false):Promise<Uint8Array<ArrayBuffer>>{
  const stream=new Blob([new Uint8Array(bytes)]).stream().pipeThrough(decode?new DecompressionStream('gzip'):new CompressionStream('gzip'));
  const reader=stream.getReader(),chunks:Uint8Array[]=[],limit=decode?journalPlainLimit:journalSealedLimit;
  let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Error('Recovery journal exceeds the safe storage limit. Existing data remains preserved.');chunks.push(value);}const out=new Uint8Array(size);let at=0;for(const chunk of chunks){out.set(chunk,at);at+=chunk.length;}return out;}
  finally{await reader.cancel().catch(()=>{});for(const chunk of chunks)chunk.fill(0);}
}
export async function encodeJournal(bytes:Uint8Array){
  if(bytes.length>journalPlainLimit)throw Error('Recovery journal exceeds the safe storage limit. Existing data remains preserved.');
  if(bytes.length<262144)return {bytes:new Uint8Array(bytes),encoding:undefined};
  // Never compress wallet signing material together with dApp-controlled text:
  // only the recovery records/signature journal enter the compression context.
  // The complete frame is then authenticated and encrypted by the runtime.
  const {records,signed,...base}=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  const journal=await packRecovery({records,signed});
  return {bytes:new TextEncoder().encode(JSON.stringify({base,journal})),encoding:'journal-gzip-v1' as const};
}
export async function decodeJournal(bytes:Uint8Array,encoding?:string){
  if(encoding===undefined)return bytes;
  if(encoding!=='journal-gzip-v1')throw Error('Unsupported recovery journal encoding.');
  const frame=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(!frame?.base||typeof frame.base!=='object'||Array.isArray(frame.base)||Object.keys(frame).some(k=>!['base','journal'].includes(k)))throw Error('Invalid recovery journal frame.');
  const journal=await unpackRecovery(frame.journal);
  if(!journal||typeof journal!=='object'||Array.isArray(journal)||Object.keys(journal).some(k=>!['records','signed'].includes(k)))throw Error('Invalid recovery journal contents.');
  const decoded=new TextEncoder().encode(JSON.stringify({...frame.base,...journal}));
  if(decoded.length>journalPlainLimit){decoded.fill(0);throw Error('Recovery journal exceeds the safe storage limit.');}
  return decoded;
}
export async function packRecovery(value:unknown){
  const plain=new TextEncoder().encode(JSON.stringify(value));
  try{if(plain.length>journalPlainLimit)throw Error('Recovery backup exceeds the safe storage limit.');if(plain.length<262144)return value;const compressed=await journalTransform(plain);try{let binary='';for(const n of compressed)binary+=String.fromCharCode(n);return {encoding:'gzip-v1',data:btoa(binary)};}finally{compressed.fill(0);}}
  finally{plain.fill(0);}
}
export async function unpackRecovery(value:any){
  if(value?.encoding===undefined)return value;
  if(value.encoding!=='gzip-v1'||typeof value.data!=='string'||value.data.length>journalSealedLimit*4/3+4)throw Error('Invalid compressed backup recovery journal.');
  const packed=Uint8Array.from(atob(value.data),c=>c.charCodeAt(0));let plain:Uint8Array|undefined;
  try{plain=await journalTransform(packed,true);return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain));}
  finally{packed.fill(0);plain?.fill(0);}
}
