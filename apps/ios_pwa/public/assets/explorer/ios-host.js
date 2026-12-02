// iOS host adapter only. app.js, app.css and bridge.js are the untouched Android assets.
(()=>{'use strict';
 const channel=new URL(location.href).searchParams.get('channel'),origin=new URL(location.href).origin;
 if(!/^[a-f0-9-]{36}$/.test(channel??'')||parent===window)return;
 const post=(type,value)=>parent.postMessage({channel,type,value},origin),values=new Map();let initialized=false,depth=0;
 const keys=new Set(['kaspa-token-explorer-portfolio-v1','kaspa-token-explorer-wallet-labels-v1','kashub-date-order-v1','kashub-site-theme','kashub-kcc20-data-mode-v1','kaspa-token-explorer-view-mode-v1']);
 const storage={get length(){return values.size},key:i=>[...values.keys()][i]??null,getItem:key=>values.get(String(key))??null,
  setItem(key,value){key=String(key);value=String(value);if(!keys.has(key)||value.length>262144)throw Error('Explorer preference limit exceeded.');values.set(key,value);post('storage',{key,value});},
  removeItem(key){key=String(key);if(keys.has(key)){values.delete(key);post('storage',{key,value:null});}},clear(){for(const key of [...values.keys()])this.removeItem(key);}};
 Object.defineProperty(window,'localStorage',{value:storage,writable:false});
 Object.defineProperty(window,'ExplorerRead',{value:Object.freeze({postMessage:raw=>post('read',raw)}),writable:false});
 const setTheme=theme=>{const root=document.documentElement;root.dataset.kaspireTheme=theme.name;root.dataset.theme=theme.name==='hub21'?'hub21':'kaspire';root.style.colorScheme=['glacier','paperwhite'].includes(theme.name)?'light':'dark';for(const [key,value]of Object.entries(theme.colors))root.style.setProperty(key,value);};
 const push=history.pushState.bind(history),replace=history.replaceState.bind(history);
 history.pushState=(state,unused,url)=>{push({...state,kaspireExplorerDepth:++depth},unused,url);};
 history.replaceState=(state,unused,url)=>{replace({...state,kaspireExplorerDepth:depth},unused,url);};
 addEventListener('popstate',event=>{depth=event.state?.kaspireExplorerDepth??0;});
 document.addEventListener('click',event=>{const a=event.target.closest?.('a');if(!a)return;const href=a.getAttribute('href')??'';if(href.startsWith('#')||href.startsWith('/')&&!href.startsWith('//')||href.startsWith('https://kaspanftnexus.com/'))return;event.preventDefault();event.stopImmediatePropagation();},true);
 window.open=()=>null;
 for(const type of ['pointerdown','keydown','touchstart'])document.addEventListener(type,event=>{if(event.isTrusted)post('activity');},{passive:true});
 addEventListener('message',event=>{
  const d=event.data;if(event.source!==parent||event.origin!==origin||!d||d.channel!==channel)return;
  if(d.type==='init'&&!initialized){initialized=true;try{
   for(const [key,value]of Object.entries(d.value.storage))if(keys.has(key)&&typeof value==='string'&&value.length<=262144)values.set(key,value);
   setTheme(d.value.theme);const script=document.createElement('script');script.src='app.js';script.onload=()=>post('ready');script.onerror=()=>post('error','The Android Explorer bundle could not load.');document.head.append(script);
  }catch(e){post('error',e.message);}return;}
  if(!initialized)return;
  if(d.type==='reply')window.__explorerReply?.(d.value.id,d.value.response);
  if(d.type==='theme')setTheme(d.value);
  if(d.type==='back'){if(depth>0)history.back();else post('exit');}
  if(d.type==='storage-error'){const notice=document.createElement('p');notice.setAttribute('role','alert');notice.textContent=d.value;document.body.prepend(notice);}
 });
 post('hello');
})();
