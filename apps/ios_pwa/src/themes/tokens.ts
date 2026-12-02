export const themes={
 midnight:['#49eacb','#37b8ff','#050a0d','#0d151a','#1a2a30','#82949c'],
 neptune:['#7ef4e7','#56cde3','#031d29','#0a3541f0','#b9b88c','#b0d9df'],
 hub21:['#ffd779','#e7e4dd','#100f0b','#252520','#8d7749','#c4beac'],
 glacier:['#087f86','#506b91','#e7f2f7','#f4fbfde8','#83b5c1','#526d7a'],
 emerald:['#35f2a0','#60ffd0','#020d08','#082219','#16533c','#8abdac'],
 amethyst:['#c073ff','#e1a7ff','#0d0515','#21102f','#573074','#bca4ca'],
 sakura:['#ff4fb3','#ffa6d8','#1b0714','#351126','#8a2d64','#e1a9c8'],
 crimson:['#ff4e62','#ff8b82','#150405','#2d0b0e','#70252d','#c9a0a3'],
 phoenix:['#ff9d36','#ffca62','#160a02','#2d1606','#70421c','#cdb09a'],
 cypherpunk:['#39ff14','#00d94a','#000000','#031207','#0a4817','#78af82'],
 cosmic:['#85e5ef','#e084ff','#020415','#080b21f0','#8c52c0','#b4bed5'],
 paperwhite:['#181818','#555555','#ededed','#f0f0f0','#282828','#505050']
} as const;
export type Theme=keyof typeof themes;
let chromeObserver:MutationObserver|undefined;
function themeChrome(){const paper=document.documentElement.dataset.theme==='paperwhite'&&document.documentElement.dataset.lockScreen!=='true';document.querySelector('meta[name="theme-color"]')?.setAttribute('content',paper?'#ededed':'#050a0d');document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.setAttribute('content',paper?'default':'black-translucent');}
export function applyTheme(theme:Theme){const keys=['accent','secondary','background','panel','line','muted'];themes[theme].forEach((v,i)=>document.documentElement.style.setProperty('--'+keys[i],v));document.documentElement.dataset.theme=theme;themeChrome();if(!chromeObserver&&typeof MutationObserver!=='undefined'){chromeObserver=new MutationObserver(themeChrome);chromeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-lock-screen']});}}
