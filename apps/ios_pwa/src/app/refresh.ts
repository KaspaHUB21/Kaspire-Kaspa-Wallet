/** A user refresh waits for the mounted read sources, not a cosmetic timer. */
export async function refreshWallet(){
 const work:Promise<unknown>[]=[];
 window.dispatchEvent(new CustomEvent('kaspire:refresh',{detail:{waitUntil:(job:Promise<unknown>)=>work.push(job)}}));
 await Promise.allSettled(work);
}
export function waitForRefresh(event:Event,job:Promise<unknown>){
 (event as CustomEvent).detail?.waitUntil?.(job);
}
