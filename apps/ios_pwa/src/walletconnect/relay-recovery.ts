/** Recover an iOS-suspended socket without replacing the session or replaying requests. */
export function createRelayRecovery({timeoutMs=10000,cooldownMs=1500,now=Date.now}={}){
 let running:Promise<void>|undefined,lastRelay:unknown,lastEpoch=-1,lastAttempt=-Infinity;
 return (relay:any,{force=false,epoch=0}={}):Promise<void>=>{
  if(!relay)return Promise.resolve();
  if(running)return running;
  if(relay===lastRelay&&epoch===lastEpoch&&now()-lastAttempt<cooldownMs)return Promise.resolve();
  if(relay.connected&&!force)return Promise.resolve();
  lastRelay=relay;lastEpoch=epoch;lastAttempt=now();
  const work=Promise.resolve().then(()=>relay.connected?relay.restartTransport():relay.transportOpen());
  let timer:ReturnType<typeof setTimeout>;
  const bounded=Promise.race([work,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Connection is taking longer. Keep Kaspire open, then check pending requests.')),timeoutMs);})]);
  running=bounded;
  // A UI deadline must not start an overlapping transport restart.
  void work.then(()=>{clearTimeout(timer);if(running===bounded)running=undefined;},()=>{clearTimeout(timer);if(running===bounded)running=undefined;});
  return bounded;
 };
}
