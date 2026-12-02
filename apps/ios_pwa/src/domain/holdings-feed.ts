type Row=Record<string,any>;
export const covenantSources=['kcc20','kforge','kasforge'] as const;
export type CovenantSource=typeof covenantSources[number];
const identity=(row:Row)=>String(row.covenantId??row.tokenId??row.id??'').toLowerCase();
export function mergeCovenantHoldings(sources:Map<CovenantSource,Row[]>){
 const result=new Map<string,Row>();
 // Kasvio/Kascov's canonical standard source takes precedence. A second
 // provider is metadata/fallback, never an additional amount to add together.
 for(const source of covenantSources)for(const row of sources.get(source)??[]){const id=identity(row);if(!/^[a-f0-9]{64}$/.test(id))continue;
  const old=result.get(id);if(!old){result.set(id,{...row,covenantId:id});continue;}
  const fill=Object.fromEntries(Object.entries(row).filter(([key,value])=>!['balance','rawBalance','raw_balance','decimals','standard'].includes(key)&&value!=null&&value!==''&&(old[key]==null||old[key]==='')));
  result.set(id,{...old,...fill});
 }
 return [...result.values()].sort((a,b)=>String(a.symbol??a.ticker??'').localeCompare(String(b.symbol??b.ticker??''),'en'));
}
export class HoldingsFeed{
 readonly values=new Map<CovenantSource,Row[]>();readonly errors=new Map<CovenantSource,string>();readonly loading=new Set<CovenantSource>();
 private tasks=new Map<CovenantSource,Promise<void>>();private listeners=new Set<()=>void>();
 private complete=new Set<CovenantSource>();
 subscribe(listener:()=>void){this.listeners.add(listener);return()=>{this.listeners.delete(listener);};}
 private changed(){for(const listener of this.listeners)listener();}
 snapshot(){const rows=mergeCovenantHoldings(this.values);return {items:rows.length||this.complete.size===covenantSources.length?rows:undefined,loading:this.loading.size>0,partial:this.complete.size!==covenantSources.length||this.errors.size>0};}
 progress(source:CovenantSource,rows:Row[]){if(!Array.isArray(rows))return;const byId=new Map((this.values.get(source)??[]).map(row=>[identity(row),row]));for(const row of rows)if(row&&typeof row==='object')byId.set(identity(row),row);this.values.set(source,[...byId.values()]);this.changed();}
 load(source:CovenantSource,loader:()=>Promise<Row[]>){const running=this.tasks.get(source);if(running)return running;
  this.loading.add(source);this.complete.delete(source);this.errors.delete(source);this.changed();
  const task=(async()=>{try{const rows=await Promise.resolve().then(loader);if(!Array.isArray(rows))throw Error('Invalid holdings response.');this.values.set(source,rows);this.complete.add(source);}catch{this.errors.set(source,(source==='kcc20'?'KCC20':source==='kforge'?'KForge':'KasForge')+' holdings could not be refreshed. Loaded holdings are retained.');}finally{this.loading.delete(source);this.tasks.delete(source);this.changed();}})();
  this.tasks.set(source,task);return task;
 }
}
