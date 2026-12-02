import type {ReactNode} from 'react';
const paths={
 home:<><path d="m3 10 9-7 9 7M5 9v12h14V9M10 21v-7h4v7"/></>,
 heart:<path d="M12 21 4 13C-2 6 7 1 12 7c5-6 14-1 8 6z"/>,
 search:<><circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/></>,
 plus:<path d="M3 12h18M12 3v18"/>,
 forward:<path d="M3 12h18m-8-8 8 8-8 8"/>,
 explorer:<><circle cx="12" cy="12" r="9"/><path d="m16 8-3 5-5 3 3-5z"/></>,
 external:<><path d="M13 3h8v8m0-8L10 14M9 3H3v18h18v-6"/></>,
 lock:<><rect x="5" y="10" width="14" height="12" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v3"/></>,
 backup:<><path d="M7 18H6a5 5 0 0 1-1-10 7 7 0 0 1 13-1 5.5 5.5 0 0 1 0 11h-1M12 20V9m-4 4 4-4 4 4"/></>,
 restore:<><path d="M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l4 2"/></>,
 update:<><path d="M8 4H3v17h18V4h-5M12 1v13m-4-4 4 4 4-4"/></>,
 toolbox:<><circle cx="12" cy="12" r="9"/><path d="m16 17-6-6a3 3 0 0 1-4-4l3 3 2-2-3-3a3 3 0 0 1 4 4l6 6"/></>,
 tree:<><path d="M3 3h6v6H3zm12 12h6v6h-6zM3 15h6v6H3zM6 9v3h12v3m-12-3v3"/></>,
 currency:<><circle cx="12" cy="12" r="9"/><path d="M15 8c-4-3-8 2-3 4s1 7-3 4m3-12v16"/></>,
 link:<><path d="m10 7 2-2a5 5 0 0 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2m1 5 8-8"/></>,
 pulse:<><path d="M3 8V3h18v5M3 16v5h18v-5M1 12h6l3-5 4 10 3-5h6"/></>,
 code:<path d="m8 5-6 7 6 7m8-14 6 7-6 7m-3-16-2 20"/>,
 list:<><path d="M9 5h12M9 12h12M9 19h12M3 4h1v3M3 11h2l-2 3h2M3 18h2v3H3"/></>,
 telegram:<><circle cx="12" cy="12" r="10" fill="currentColor" stroke="none"/><path d="m5 11 13-5-3 13-4-4-3 2 1-5 7-4-6 6 4 3 2-8-9 4z" fill="var(--background)" stroke="none"/></>,
 bell:<><path d="M18 8a6 6 0 0 0-12 0v8l-2 3h16l-2-3zM10 22h4"/></>,
 key:<><circle cx="7" cy="12" r="4"/><path d="M11 12h11m-4 0v3m-4-3v2"/></>,
 copy:<><path d="M8 8h13v13H8zM16 8V3H3v13h5"/></>,
 edit:<><path d="m4 16 12-12 4 4L8 20H4zM14 6l4 4"/></>,
 trash:<><path d="M3 6h18M9 6V3h6v3M6 6v15h12V6M10 10v7m4-7v7"/></>,
 accountAdd:<><path d="M21 10V4H3v16h9M3 9h18m-4 9h7m-3.5-3.5v7"/></>,
 contacts:<><path d="M5 3h16v18H5zM2 7h3M2 12h3m-3 5h3"/><circle cx="13" cy="9" r="2"/><path d="M9 17v-1a4 4 0 0 1 8 0v1z"/></>,
 shield:<path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6Z"/>,
 palette:<><path d="M12 3a9 9 0 1 0 0 18h2a2 2 0 0 0 0-4 2 2 0 0 1 0-4h2a5 5 0 0 0 5-5c0-3-4-5-9-5Z"/><circle cx="7" cy="10" r=".7"/><circle cx="10" cy="6" r=".7"/><circle cx="15" cy="6" r=".7"/></>,
 at:<><circle cx="12" cy="12" r="4"/><path d="M16 8v6a2 2 0 0 0 4 0v-2a8 8 0 1 0-5 7.5"/></>,
 nft:<><path d="M3 6h18v15H3zM6 3h12"/><circle cx="8" cy="11" r="1"/><path d="m4 19 5-5 3 3 4-5 5 6"/></>,
 nexus:<><circle cx="12" cy="12" r="3"/><circle cx="4" cy="4" r="2"/><circle cx="20" cy="4" r="2"/><circle cx="4" cy="20" r="2"/><circle cx="20" cy="20" r="2"/><path d="m6 6 4 4m4 4 4 4M6 18l4-4m4-4 4-4"/></>,
 share:<><path d="M12 16V2m-5 5 5-5 5 5M5 11H3v11h18V11h-2"/></>,
 layers:<><path d="m12 3 10 6-10 6L2 9zm-9 11 9 6 9-6M3 18l9 5 9-5"/></>,
 check:<path d="m4 12 5 5L20 6"/>,
 chevron:<path d="m6 9 6 6 6-6"/>,
 wallet:<><path d="M20 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-3M3 7h17"/><path d="M22 8h-8a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h8z"/><circle cx="16" cy="12" r=".8" fill="currentColor" stroke="none"/></>,
 send:<path d="M12 21V3m-8 8 8-8 8 8"/>,
 receive:<path d="M12 3v18m-8-8 8 8 8-8"/>,
 qr:<><path d="M3 3h6v6H3zm12 0h6v6h-6zM3 15h6v6H3zM15 15h2v2h-2zm4 0h2v6h-6v-2M12 3v3m0 5v3m-9-2h6m3 5v4"/><path d="M17 12h4M12 9h3"/></>,
 settings:<><path d="M3 6h7m4 0h7M3 12h3m4 0h11M3 18h11m4 0h3M10 3v6M6 9v6m8 0v6"/></>,
 swap:<path d="M3 7h18m-4-4 4 4-4 4M21 17H3m4-4-4 4 4 4"/>,
 browser:<><circle cx="12" cy="12" r="9"/><path d="m3 11 5 1 2 4v4m12-10-6-1-1-4-4-2m7 16-1-4-5-2-2-4"/></>,
 vaults:<><path d="M4 4h16v16H4z"/><circle cx="12" cy="12" r="4"/><path d="M12 8v8m-4-4h8m-3-3 2 2m-6 2 2 2M7 3v2m10-2v2"/></>,
 agora:<><path d="m2 8 10-6 10 6zM3 21h18M5 9v9m5-9v9m4-9v9m5-9v9"/></>,
 eye:<><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></>,
 eyeOff:<><path d="m3 3 18 18M10 5h2c6 0 10 7 10 7a24 24 0 0 1-3 4M6 6a24 24 0 0 0-4 6s4 7 10 7c2 0 4-.7 5-1.5"/><path d="M9 9a4 4 0 0 0 6 6"/></>,
 back:<path d="M21 12H3m8-8-8 8 8 8"/>,
 refresh:<><path d="M20 10a8 8 0 1 0-1 8M20 3v7h-7"/></>
} satisfies Record<string,ReactNode>;
export type IconKind=keyof typeof paths;
// Neptune's native dashboard uses a time-lock, solid globe and solid temple.
const neptunePaths:Partial<Record<IconKind,ReactNode>>={
 vaults:<><path d="M4 12V9a5 5 0 0 1 10 0v3M3 12h13v3M3 12v10h9"/><circle cx="17" cy="17" r="5"/><path d="M17 14v3l2 1"/></>,
 browser:<><circle cx="12" cy="12" r="9"/><path fill="currentColor" stroke="none" d="m3 8 5-4 1 3 4 1-1 4-4 1 1 4 4 2-1 2-5-2-3-5zm11-4 5 3 2 5-5-1-2-3zm1 10 5 1-3 5-4 1 1-4z"/></>,
 agora:<><path fill="currentColor" stroke="none" d="M2 6 12 1l10 5v3H2zm2 5h3v8H4zm6 0h4v8h-4zm7 0h3v8h-3zM2 21h20v2H2z"/></>
};
const paperwhitePaths:Partial<Record<IconKind,ReactNode>>={
 vaults:<><path d="M6 10V7a5 5 0 0 1 10 0v3M14 22H3V10h15v4"/><circle cx="17" cy="18" r="5"/><path d="M17 15.5v5M14.5 18h5"/></>,
 settings:<><path d="M3 5h4m5 0h9M3 12h10m5 0h3M3 19h2m5 0h11"/><circle cx="9.5" cy="5" r="2.3"/><circle cx="15.5" cy="12" r="2.3"/><circle cx="7.5" cy="19" r="2.3"/></>
};
export function Icon({kind}:{kind:IconKind}){const alternative=neptunePaths[kind],paperwhite=paperwhitePaths[kind];return <svg className={'ui-icon'+(alternative?' has-neptune-variant':'')+(paperwhite?' has-paperwhite-variant':'')} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{alternative||paperwhite?<><g className="icon-default">{paths[kind]}</g>{alternative&&<g className="icon-neptune">{alternative}</g>}{paperwhite&&<g className="icon-paperwhite">{paperwhite}</g>}</>:paths[kind]}</svg>;}
