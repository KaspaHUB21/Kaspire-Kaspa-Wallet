import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const script=fs.readFileSync(new URL('../public/compat.js',import.meta.url),'utf8');
const phone=(v:string)=>`Mozilla/5.0 (iPhone; CPU iPhone OS ${v.replaceAll('.','_')} like Mac OS X) AppleWebKit/605.1.15 Version/${v} Mobile/15E148 Safari/604.1`;
const pad=(v:string)=>phone(v).replace('iPhone; CPU iPhone OS','iPad; CPU OS');
const desktop=(v:string)=>`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/${v} Safari/605.1.15`;
function run(ua:string,touch=0,secure=true,ready='loading',mode='browser'){
 class Node{children:Node[]=[];className='';textContent='';src='';href='';alt='';constructor(public tag:string){}get firstChild(){return this.children[0];}appendChild(child:Node){this.children.push(child);}removeChild(child:Node){this.children=this.children.filter(n=>n!==child);}setAttribute(){}}
 const root=new Node('div'),html=new Node('html'),listeners:Record<string,()=>void>={},window={isSecureContext:secure,crypto:{subtle:{}},Worker:function(){},matchMedia:()=>({matches:mode==='display-mode'}),KaspireCompatible:undefined as boolean|undefined,KaspireWalletLaunch:undefined as boolean|undefined};
 const document={readyState:ready,documentElement:html,getElementById:(id:string)=>id==='root'?root:null,createElement:(tag:string)=>new Node(tag),addEventListener:(name:string,cb:()=>void)=>{listeners[name]=cb;}};
 vm.runInNewContext(script,{navigator:{userAgent:ua,maxTouchPoints:touch,locks:{},standalone:mode==='standalone'},window,document,BigInt},{timeout:1000});listeners.DOMContentLoaded?.();return {window,root,html};
}
test('iPhone and iPad require iOS 18; later versions and iPad desktop mode remain supported',()=>{
 for(const [ua,touch]of [[phone('18.0'),1],[phone('18.7'),1],[phone('26.1'),1],[pad('18.0'),5],[desktop('18.0'),5],[desktop('26.1'),5]] as const){
  const browser=run(ua,touch);assert.equal(browser.window.KaspireCompatible,true);assert.equal(browser.window.KaspireWalletLaunch,false);
  const content=browser.root.children[0].children[0];assert.deepEqual(content.children.map(n=>n.tag),['img','img','h1','ol','a']);assert.equal(content.children[2].textContent,'Install on iOS');assert.equal(content.children[4].href,'https://www.youtube.com/shorts/TWS_jPBGPqo');
  for(const mode of ['standalone','display-mode']){const installed=run(ua,touch,true,'loading',mode);assert.equal(installed.window.KaspireWalletLaunch,true);assert.equal(installed.root.children.length,0);}
 }
});
test('older iOS, real Macs, Android, Windows, Linux and unknown devices receive the branded notice',()=>{
 for(const [ua,touch]of [[phone('17.7'),1],[phone('16.4'),1],[pad('17.0'),5],[desktop('17.6'),5],[desktop('18.0'),0],[desktop('26.1'),0],['Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140.0 Mobile Safari/537.36',5],['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36',10],['Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0',0],['',0]] as const){const result=run(ua,touch);assert.equal(result.window.KaspireCompatible,false,ua);const content=result.root.children[0].children[0];assert.deepEqual(content.children.slice(0,2).map(n=>n.tag),['img','img']);assert.match(content.children.find(n=>n.className==='compat-message')!.textContent,/iOS 18 \/ iPadOS 18 or later/);assert.equal(content.children.at(-1)!.href,'https://kaspire.kaslab.space/#download');assert.equal(result.html.className,' compat-only');}
});
test('missing secure APIs fail closed without changing any wallet storage; late bootstrap also renders',()=>{
 const result=run(phone('18.0'),1,false,'complete');assert.equal(result.window.KaspireCompatible,false);assert(result.root.children[0].children[0].children.some(n=>n.className==='compat-warning'));
});
