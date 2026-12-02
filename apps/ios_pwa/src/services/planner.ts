let planner:Worker|undefined,sequence=Promise.resolve();let counter=0;
export function invokePlanner(capability:string,payload:string,host:(request:string)=>Promise<unknown>):Promise<{result:string;error?:string}>{
 const run=()=>new Promise<{result:string}>((resolve,reject)=>{
  planner??=new Worker(new URL('../workers/planner.worker.ts',import.meta.url),{type:'module'});
  const instance=planner,id=++counter;
  const timer=setTimeout(()=>{cleanup();instance.terminate();planner=undefined;reject(Error('DEX preparation timed out. Saved trades remain preserved.'));},600000);
  function cleanup(){clearTimeout(timer);instance.removeEventListener('message',receive);}
  function receive(event:MessageEvent){const m=event.data;if(m.id!==id||m.capability!==capability)return;
   if(m.host){void host(m.request).then(value=>instance.postMessage({id,capability,hostResult:m.host,value}),e=>instance.postMessage({id,capability,hostResult:m.host,error:String(e.message??e)}));return;}
   cleanup();m.error?reject(Error(m.error)):resolve({result:m.result});
  }
  instance.addEventListener('message',receive);instance.postMessage({id,capability,payload});
 });
 const result=sequence.then(run,run);sequence=result.then(()=>undefined,()=>undefined);return result;
}
