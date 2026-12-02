// Only artwork lives in the bitmap. All text, official brand masks, navigation
// and financial controls remain native DOM with their real touch coordinates.
export function PaperwhiteLandscape({position}:{position:'header'|'footer'|'balance'}){
 const view=position==='header'?'0 105 998 285':position==='footer'?'0 1150 998 255':'180 1135 818 310';
 return <svg className={'paperwhite-landscape paperwhite-landscape-'+position} viewBox={view} preserveAspectRatio={position==='balance'?'xMaxYMax meet':'xMidYMid slice'} aria-hidden="true" focusable="false"><image href="/assets/themes/paperwhite/paper-art.png" width="998" height="1575"/></svg>;
}
export function PaperwhiteBalanceOrnament(){return <div className="paperwhite-balance-art" aria-hidden="true"><PaperwhiteLandscape position="balance"/><span className="paperwhite-logo"/></div>;}
