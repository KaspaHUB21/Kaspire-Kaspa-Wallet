import {createContext,useContext} from 'react';
export type AccountContext={wallet:{id:string;name:string;kind:string;address:string;addresses:any[]};row:any;address:string;network:'mainnet'|'testnet-10'|'kasplex'|'igra';epoch:number};
export const AppContext=createContext<{account:AccountContext;refresh:()=>Promise<void>;navigate:(path:string)=>void;privacy:boolean;setPrivacy:(v:boolean)=>void;showSubwallets:boolean;setShowSubwallets:(v:boolean)=>void;updates:{available:boolean;automatic:boolean;setAutomatic:(v:boolean)=>void;check:()=>Promise<boolean>;activate:()=>Promise<void>}}>({} as never);
export const useWallet=()=>useContext(AppContext);
