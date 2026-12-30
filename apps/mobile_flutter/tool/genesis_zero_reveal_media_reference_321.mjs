import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const [root,fixturePath,...ordinals]=process.argv.slice(2);
const {openGenesis}=await import(pathToFileURL(root+'/docs/integration/genesis_read.mjs'));
const g=await openGenesis({root,sdk:false});
const f=JSON.parse(await readFile(fixturePath,'utf8'));
const published=Buffer.from(f.bindTx.payload,'hex');
const structure=g.content.structureFromPayload(published);
const record=g.record.readProjection(published,g.hash,g.content).record;
const cached=new Map([[f.bindId,published]]);
const payloadOf=async id=>{
  if(cached.has(id)) return cached.get(id);
  const uri='https://api-tn10.kaspa.org/transactions/'+id+'?inputs=false&outputs=false';
  const r=await fetch(uri,{signal:AbortSignal.timeout(7000),redirect:'error'});
  const row=await r.json();
  if(!r.ok||row.transaction_id!==id||row.is_accepted!==true||typeof row.payload!=='string') throw Error('Public media fixture missing');
  const bytes=Buffer.from(row.payload,'hex');
  cached.set(id,bytes);
  return bytes;
};
const reader=g.openContent({recordTxid:f.bindId,bindTxid:f.bindId,content:record.content,
  structureHash:structure.hash},payloadOf,{concurrency:4});
try {
  const result=[];
  for(const ordinal of ordinals.length ? ordinals.map(Number) : [1309,4343]){
    const meta=await reader.metaOf(null,ordinal);
    const descriptor=await reader.fileOf(null,'preview',ordinal)??await reader.fileOf(null,'item',ordinal);
    const artwork=await reader.readFile(null,descriptor.role,descriptor.roleOrdinal);
    result.push({ordinal,name:meta.name,sha256:createHash('sha256').update(artwork).digest('hex')});
  }
  console.log(JSON.stringify(result));
}finally{reader.close();}
