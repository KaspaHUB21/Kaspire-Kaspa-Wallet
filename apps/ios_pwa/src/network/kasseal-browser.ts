// Fixed browser-compatible paths already hosted on ios.kaspire.me. Original
// vendor endpoint validation, methods, body bytes, timeouts and node proofs stay
// in force. No arbitrary upstream, retries, cookies or signing are introduced.
export function kassealBrowserUrl(input:string,method:string,origin=location.origin){
 const url=new URL(input);
 if(url.protocol!=='https:'||url.hostname!=='app.kasseal.com'||url.port||url.username||url.password||url.search||url.hash)return input;
 if(['GET','HEAD'].includes(method)&&/^\/v1\/address\/kaspa(?:%3A|:)[a-z0-9]{61,63}\/tokens$/.test(url.pathname))return origin+'/read-v1/kasseal'+url.pathname;
 if(method==='POST'&&url.pathname==='/v1/tx')return origin+'/swap-v1/kasseal/mainnet/tx';
 return input;
}
export function kassealBrowserFetch(input:string,init:RequestInit={}){
 return fetch(kassealBrowserUrl(input,(init.method??'GET').toUpperCase()),{...init,credentials:'omit'});
}
