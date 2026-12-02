import assert from 'node:assert/strict';
const rgb=value=>value.match(/[\d.]+/g).map(Number);
const luminance=values=>values.slice(0,3).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
const contrast=(foreground,background)=>{const a=luminance(rgb(foreground)),b=luminance(background);return(Math.max(a,b)+.05)/(Math.min(a,b)+.05);};
export async function checkLockScreen(page,screenshot){
 const themes=['midnight','neptune','hub21','glacier','emerald','amethyst','sakura','crimson','phoenix','cypherpunk','cosmic','paperwhite'];
 let reference;
 for(const theme of themes){
  await page.evaluate(value=>localStorage.setItem('kaspire.react.theme',value),theme);
  await page.reload();await page.getByRole('button',{name:'Unlock',exact:true}).waitFor();
  await page.evaluate(()=>document.fonts.ready);
  assert.equal(await page.getByRole('heading',{name:'Wallet Locked',exact:true}).count(),1);
  assert.equal(await page.locator('.lock-face-badge').count(),0,'No duplicate Face ID badge may cover the mountain');
  assert.equal(await page.getByPlaceholder('Enter wallet password',{exact:true}).count(),1);
  assert.equal(await page.getByRole('navigation').count(),0,'No unlocked wallet view');
  const style=await page.locator('.lock-screen').evaluate(node=>{const button=node.querySelector('.lock-password-unlock'),field=node.querySelector('.lock-pin-field'),s=getComputedStyle(node),b=getComputedStyle(button),f=getComputedStyle(field);return {background:s.backgroundImage,color:s.color,font:s.fontFamily,button:b.backgroundImage,buttonColor:b.color,buttonBorder:b.borderColor,field:f.backgroundColor,fieldBorder:f.borderColor,body:getComputedStyle(document.body).backgroundImage};});
  reference??=style;assert.deepEqual(style,reference,'Lockscreen must not inherit '+theme);
  const controls=await page.locator('.lock-auth').evaluate(node=>{const button=node.querySelector('.lock-password-unlock'),field=node.querySelector('.lock-pin-field');return{button:getComputedStyle(button).backgroundColor,text:getComputedStyle(button).color,field:getComputedStyle(field).backgroundColor,placeholder:getComputedStyle(field.querySelector('input'),'::placeholder').color};});
  assert(contrast(controls.text,rgb(controls.button))>=4.5,'Unlock text contrast');
  const field=rgb(controls.field),alpha=field[3]??1;
  // Conservative bright-teal backdrop, brighter than the guarded ambient art.
  assert(contrast(controls.placeholder,field.slice(0,3).map((c,i)=>c*alpha+[40,120,120][i]*(1-alpha)))>=4.5,'Password placeholder stays readable');
  await screenshot(page,'locked-'+theme);
 }
 for(const [width,height]of [[320,568],[390,844],[844,390],[768,1024]]){
  await page.setViewportSize({width,height});
  const art=await page.locator('.lock-mountain').boundingBox(),title=await page.getByRole('heading',{name:'Wallet Locked',exact:true}).boundingBox();
  assert(art&&title&&Math.abs(art.height-art.width*406/591)<1,'Reference summit window is not distorted at '+width);
  assert(Math.abs(title.y-art.y-art.height)<1,'Heading follows the reference mountain without hiding the summit');
  const logo=await page.locator('.lock-wordmark').evaluate(svg=>{const r=svg.getBoundingClientRect(),v=svg.viewBox.baseVal;return{centre:r.x+r.width/2,crop:[v.x,v.y,v.width,v.height],image:svg.querySelector('image').getAttribute('href')};});
  assert(Math.abs(logo.centre-width/2)<1,'Reference wordmark frame is centred at '+width);
  assert.deepEqual(logo.crop,[0,60,591,74]);assert(logo.image.endsWith('/lock-reference-v2.jpg'));
  const paint=await page.locator('.lock-mountain').evaluate(node=>{const s=getComputedStyle(node);return{opacity:s.opacity,blend:s.mixBlendMode,mask:s.maskImage,filter:s.filter,pointer:s.pointerEvents};});
  assert.deepEqual(paint,{opacity:'1',blend:'normal',mask:'none',filter:'none',pointer:'none'},'Reference artwork retains full contrast without intercepting input');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No sideways scrolling at '+width);
  const field=page.getByLabel('Enter wallet password',{exact:true});
  await field.tap();assert(await field.evaluate(node=>node===document.activeElement),'Input responds at its visible centre');
  await page.getByRole('button',{name:'Show password',exact:true}).tap();assert.equal(await field.getAttribute('type'),'text');
  await page.getByRole('button',{name:'Hide password',exact:true}).tap();assert.equal(await field.getAttribute('type'),'password');
 }
 await page.evaluate(()=>localStorage.setItem('kaspire.react.theme','midnight'));
 await page.reload();await page.getByRole('button',{name:'Unlock',exact:true}).waitFor();
 await page.setViewportSize({width:390,height:844});
 // Simulate a prepared update in this same page: a second wallet window is
 // intentionally disallowed by the real vault's single-window lock.
 await page.addInitScript(()=>{
   if(sessionStorage.getItem('lock-update-fixture')!=='1')return;
   const waiting={postMessage:message=>{window.__lockUpdateMessage=message;}};
   Object.defineProperty(navigator.serviceWorker,'register',{configurable:true,value:async()=>({waiting,installing:null,scope:location.origin+'/',active:{},update:async()=>{},addEventListener(){}})});
 });
 await page.evaluate(()=>sessionStorage.setItem('lock-update-fixture','1'));
 try{
  await page.reload();
  const update=page.getByRole('button',{name:'Update Kaspire',exact:true});await update.waitFor();
  assert.equal(await update.innerText(),'Update available');
  const box=await update.boundingBox();assert(box&&box.y>=0&&box.y+box.height<150,'Prepared update must be visible at the top of the locked screen');
  await screenshot(page,'locked-update');
  await update.tap();await page.waitForFunction(()=>window.__lockUpdateMessage?.type==='ACTIVATE_SAFE');
 }finally{await page.evaluate(()=>sessionStorage.removeItem('lock-update-fixture'));await page.reload();await page.getByRole('button',{name:'Unlock',exact:true}).waitFor();}
 console.log('Exact reference artwork windows, full contrast, password label, theme parity, native centre taps and safe update control passed.');
}
