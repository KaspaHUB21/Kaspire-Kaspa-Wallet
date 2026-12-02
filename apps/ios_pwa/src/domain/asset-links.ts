export function krc20Id(symbol:string){if(!/^[a-z0-9_-]{1,32}$/i.test(symbol))throw Error('Invalid KRC20 ticker.');return 'krc20-'+symbol.toLowerCase();}
export function assetExplorer(kind:string,id:string,symbol:string){
 if(kind==='krc20'){try{return 'https://kaspatoken.kaslab.space/token/'+encodeURIComponent(krc20Id(symbol));}catch{return undefined;}}
 if(!/^[a-f0-9]{64}$/i.test(id))return undefined;
 return 'https://kaspatoken.kaslab.space/kcc20/'+id.toLowerCase();
}
