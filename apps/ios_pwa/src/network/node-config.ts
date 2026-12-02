// An encrypted, wallet-local preference. This config never contains credentials.
export const nodeConfigKey='node.rest.v1';
export function validateNodeEndpoint(value:unknown):string|null{
 if(value===null||value==='')return null;
 if(typeof value!=='string'||value.length>512||/[\s\\\u0000-\u001f\u007f]/.test(value))throw Error('Use a plain HTTPS REST endpoint without credentials or query parameters.');
 let url:URL;try{url=new URL(value);}catch{throw Error('Invalid HTTPS REST endpoint.');}
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!url.hostname||/\/(?:react|node-rpc)(?:\/|$)/.test(url.pathname)||(globalThis.location&&url.origin===globalThis.location.origin))throw Error('Use an HTTPS REST endpoint without credentials, query parameters or a recursive wallet path.');
 return url.href.replace(/\/+$/,'');
}
export function decodeNodeConfig(raw:string|null):string|null{
 if(raw===null)return null;
 let value:any;try{value=JSON.parse(raw);}catch{throw Error('Saved node setting is unreadable. Reset it in Settings.');}
 if(value?.version!==1||!Object.hasOwn(value,'endpoint'))throw Error('Saved node setting is invalid. Reset it in Settings.');
 return validateNodeEndpoint(value.endpoint);
}
