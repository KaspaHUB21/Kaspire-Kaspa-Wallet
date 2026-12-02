/** Mirrors Android explorer_read_policy.dart. Public reads only; never a wallet RPC. */
export const explorerStorageKeys=['kaspa-token-explorer-portfolio-v1','kaspa-token-explorer-wallet-labels-v1','kashub-date-order-v1','kashub-site-theme','kashub-kcc20-data-mode-v1','kaspa-token-explorer-view-mode-v1'] as const;
export function explorerReadPath(method:string,value:string){
 if(typeof value!=='string'||value.length>8192||!['GET','POST'].includes(method))throw Error('Only public explorer reads are allowed.');
 const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.hash||(u.port&&u.port!=='443'))throw Error('Only public explorer reads are allowed.');
 let p:string;try{p=decodeURIComponent(u.pathname);}catch{throw Error('Invalid Explorer URL.');}
 if(/[\\\u0000-\u001f]/.test(p)||p.split('/').some(s=>s==='.'||s==='..'))throw Error('Invalid Explorer URL.');
 let source='';
 if(u.hostname==='kaspatoken.kaslab.space'){
  if(method==='GET'?/^\/api\/(tokens$|token\/|kcc20\/|wallet\/|home\/|kaspa\/|kns\/|dotk\/|market\/|sources$)/.test(p)&&!new RegExp('/(auth|admin|submit|sign|send|create|trade)(/|$)').test(p):/^\/api\/token\/[^/]+\/holder-activity$/.test(p)||/^\/api\/kcc20\/token\/[a-f0-9]{64}\/transaction-owners$/.test(p))source='token';
 }else if(u.hostname==='kaspanftnexus.com'){
  if(method==='POST'?p==='/api/collections/resolve':p==='/api/collections'||/^\/api\/collections\/[^/]+\/(tokens|traits)$/.test(p)||/^\/api\/nfts\/[^/]+\/[^/]+$/.test(p))source='nexus';
 }else if(u.hostname==='kaspire.kaslab.space'&&method==='GET'){
  if(p==='/api/explorer/blockdag'&&!u.search||/^\/api\/local-node\/(addresses\/kaspa:[a-z0-9]+\/(balance|full-transactions)|transactions\/[a-f0-9]{64}|blocks\/[a-f0-9]{64}|info\/(blockdag|hashrate|coinsupply|health))$/.test(p))source='node';
 }else if(u.hostname==='insdomains.org'&&method==='GET'&&p==='/api/reverse')source='ins';
 if(!source)throw Error('Only public explorer reads are allowed.');
 return '/explorer-read/'+source+u.pathname+u.search;
}
export function explorerReadRequest(raw:unknown){
 if(typeof raw!=='string'||new TextEncoder().encode(raw).length>65536)throw Error('Explorer request too large.');
 const d=JSON.parse(raw);if(!d||typeof d.id!=='string'||!/^\d{1,12}$/.test(d.id)||typeof d.method!=='string'||(d.body!=null&&typeof d.body!=='string'))throw Error('Invalid Explorer request.');
 return {id:d.id as string,path:explorerReadPath(d.method,d.url),method:d.method as string,body:d.method==='POST'?d.body??'':undefined};
}
export function explorerStorageKey(key:unknown):key is typeof explorerStorageKeys[number]{return typeof key==='string'&&(explorerStorageKeys as readonly string[]).includes(key);}
