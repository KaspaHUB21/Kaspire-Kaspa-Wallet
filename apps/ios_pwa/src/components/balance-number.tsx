import {useLayoutEffect,useRef} from 'react';
/** Decorative themes' native FittedBox equivalent. Amounts stay unchanged. */
export function BalanceNumber({amount,symbol}:{amount:string;symbol:string}){
 const ref=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  const node=ref.current!,value=node.firstElementChild as HTMLElement;let frame=0,width=-1,closed=false;
  const fit=()=>{frame=0;if(closed)return;if(!['neptune','cosmic','paperwhite'].includes(document.documentElement.dataset.theme??'')){node.style.removeProperty('font-size');return;}node.style.fontSize='34px';const style=getComputedStyle(node),available=node.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),natural=value.getBoundingClientRect().width;if(available>0&&natural>available)node.style.fontSize=`${34*available/natural}px`;};
  const schedule=()=>{if(!closed&&!frame)frame=requestAnimationFrame(fit);};
  const size=new ResizeObserver(entries=>{const next=entries[0]?.contentRect.width;if(next!==width){width=next;schedule();}});size.observe(node);
  const theme=new MutationObserver(schedule);theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  void document.fonts.ready.then(schedule);fit();
  return()=>{closed=true;cancelAnimationFrame(frame);size.disconnect();theme.disconnect();};
 },[amount,symbol]);
 return <div className="balance" ref={ref}><span className="balance-value">{amount} <span>{symbol}</span></span></div>;
}
