// Native touch gesture on the packaged scroller, shared by both test engines.
export async function pullToRefresh(page){
 await page.locator('.app-content').evaluate(main=>{main.scrollTop=0;for(const [name,y]of [['touchstart',10],['touchmove',110],['touchend',110]]){const event=new Event(name,{bubbles:true,cancelable:true});Object.defineProperty(event,'touches',{value:name==='touchend'?[]:[{clientY:y}]});main.dispatchEvent(event);}});
}
