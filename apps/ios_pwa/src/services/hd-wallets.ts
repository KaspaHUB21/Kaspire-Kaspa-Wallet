import type {AccountContext} from '../app/context';
import {kaspaAccountScope,nextReceiveIndex} from '../domain/hd-account';
type Row=Record<string,any>;
export type HdView={version:1;names:Record<string,string>;hidden:string[];hiddenAccounts:string[]};
export const hdKey=(walletId:string)=>'hd.views.v1.'+walletId;
export const hdId=(row:Row)=>`${row.coinType}:${row.account}:${row.index}`;
export const hdGroup=(row:Row)=>`${row.coinType}:${row.account}`;
export function decodeHdView(raw:string|null):HdView{
 if(raw===null)return {version:1,names:{},hidden:[],hiddenAccounts:[]};
 let v:any;try{v=JSON.parse(raw);}catch{throw Error('Saved account display settings are unreadable. Nothing was removed.');}
 const coordinate=/^(111111|972):\d{1,10}:\d{1,10}$/,group=/^(111111|972):\d{1,10}$/;
 if(v?.version!==1||!v.names||typeof v.names!=='object'||Array.isArray(v.names)||Object.keys(v.names).length>2000||Object.entries(v.names).some(([k,n])=>!coordinate.test(k)||typeof n!=='string'||!n.trim()||n.length>40)||!Array.isArray(v.hidden)||v.hidden.length>2000||v.hidden.some((x:unknown)=>typeof x!=='string'||!coordinate.test(x))||!Array.isArray(v.hiddenAccounts)||v.hiddenAccounts.length>2000||v.hiddenAccounts.some((x:unknown)=>typeof x!=='string'||!group.test(x)))throw Error('Saved account display settings are invalid. Nothing was removed.');
 return {version:1,names:{...v.names},hidden:[...new Set<string>(v.hidden)],hiddenAccounts:[...new Set<string>(v.hiddenAccounts)]};
}
export function hdVisible(view:HdView,row:Row){return !view.hidden.includes(hdId(row))&&!view.hiddenAccounts.includes(hdGroup(row));}
export function hdLabel(row:Row,view:HdView){return view.names[hdId(row)]??`${row.coinType===972?'Legacy account':'Account'} ${row.account} · Subwallet ${row.index}`;}
type Host={context:AccountContext;call:(method:string,args?:Row)=>Promise<any>;guard:()=>Promise<void>};
const index=(value:unknown,max=2147483647)=>{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>max)throw Error('Use a valid BIP-44 index.');return value;};
export async function hdWalletCommand(h:Host,method:string,a:Row){
 await h.guard();const c=h.context;if(a.walletId!==c.wallet.id)throw Error('The selected wallet changed. Reopen its account manager.');
 const storage=hdKey(c.wallet.address),view=decodeHdView(await h.call('store.read',{key:storage}));
 if(method==='hd.list')return view;
 if(c.wallet.kind!=='mnemonic')throw Error('Accounts and subwallets require a recovery-phrase wallet.');
 const save=async()=>{decodeHdView(JSON.stringify(view));await h.guard();await h.call('store.write',{key:storage,value:JSON.stringify(view)});await h.guard();return view;};
 if(method==='hd.rotate'){
  const scope=kaspaAccountScope(c.wallet.kind,c.row,c.wallet.addresses);
  if(!['mainnet','testnet-10'].includes(c.network)||!scope.canRotate)throw Error('Select the account primary address to rotate KAS receive addresses.');
  const start=nextReceiveIndex(c.row,c.wallet.addresses),derived=await h.call('deriveAddresses',{coinType:c.row.coinType,account:c.row.account,change:0,start,count:1});
  if(!Array.isArray(derived)||derived.length!==1)throw Error('Address derivation returned no receive address.');
  const known=c.wallet.addresses.find(r=>r.address===derived[0].address);
  if(known&&(known.explicit||known.used||known.receiveRotation))throw Error('Receive index is already in use. Existing addresses were preserved.');
  const row={...derived[0],used:known?.used===true,explicit:true,receiveRotation:true};
  await h.guard();await h.call('registerHdAddresses',{addresses:JSON.stringify([row])});await h.guard();return row;
 }
 if(method==='hd.create'){
  if(a.kind!=='account'&&a.kind!=='subwallet')throw Error('Choose an account or subwallet.');
  const coinType=a.coinType;if(![111111,972].includes(coinType))throw Error('Choose a supported derivation.');const account=index(a.account),start=a.kind==='account'?0:index(a.index,2147483646);
  const old=c.wallet.addresses.find(r=>r.coinType===coinType&&r.account===account&&r.change===0&&r.index===start);
  if(old?.receiveRotation)throw Error('This index is already used for a rotating receive address. Choose another index.');
  const name=String(a.name??'').trim();if(name.length>40)throw Error('Use a name of at most 40 characters.');
  await h.call('unlock',{password:String(a.password??'')});await h.guard();
  const rows:Row[]=[];for(const change of a.kind==='account'?[0,1]:[0]){const derived=await h.call('deriveAddresses',{coinType,account,change,start,count:1});for(const row of derived){const known=c.wallet.addresses.find(r=>r.address===row.address);rows.push({...row,used:known?.used===true,explicit:true,receiveRotation:known?.receiveRotation===true});}}
  await h.guard();await h.call('registerHdAddresses',{addresses:JSON.stringify(rows)});await h.guard();
  const receive=rows.find(r=>r.change===0)!;view.hidden=view.hidden.filter(k=>k!==hdId(receive));view.hiddenAccounts=view.hiddenAccounts.filter(k=>k!==hdGroup(receive));if(name)view.names[hdId(receive)]=name;
  return {view:await save(),address:receive.address,restored:!!old};
 }
 const row=c.wallet.addresses.find(r=>r.address===a.address&&r.change===0);if(!row)throw Error('This address does not belong to the selected wallet.');
 if(method==='hd.rename'){const name=String(a.name??'').trim();if(!name||name.length>40)throw Error('Use a name with 1–40 characters.');view.names[hdId(row)]=name;return {view:await save()};}
 if(method==='hd.remove'){
  if(a.confirm!=='REMOVE')throw Error('Type REMOVE to confirm local removal.');if(a.scope!=='account'&&a.scope!=='subwallet')throw Error('Choose what to remove.');
  await h.call('unlock',{password:String(a.password??'')});await h.guard();
  if(a.scope==='account'){if(!view.hiddenAccounts.includes(hdGroup(row)))view.hiddenAccounts.push(hdGroup(row));}else if(!view.hidden.includes(hdId(row)))view.hidden.push(hdId(row));
  const selected=a.scope==='account'?hdGroup(c.row)===hdGroup(row):c.row.address===row.address;
  return {view:await save(),fallbackAddress:selected?c.wallet.address:null};
 }
 if(method==='hd.restore'){view.hidden=view.hidden.filter(k=>k!==hdId(row));view.hiddenAccounts=view.hiddenAccounts.filter(k=>k!==hdGroup(row));return {view:await save()};}
 throw Error('Unknown HD wallet operation.');
}
