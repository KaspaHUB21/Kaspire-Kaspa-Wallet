import {useEffect,useRef,useState} from 'react';
import {wallet} from '../security/client';
import {useWallet} from '../app/context';
import {nftImage} from '../../generated/vendor/apps/browser_extension/src/background/krc721Reads';
import {matchesNftDisplay,nftRarityLabel,nftRarityRank} from '../domain/nft-display';
import {Button,Card,ErrorBox,Image,Modal} from './ui';
type Row=Record<string,any>;
export function NftPicker({ticker,value,onSelect,selection}:{ticker:string;value:string;onSelect:(id:string)=>void;selection?:Row|null}){
 const {account}=useWallet(),[open,setOpen]=useState(false),[cached,setCached]=useState<{scope:string;row:Row}>();
 ticker=ticker.trim().toUpperCase();
 const scope=[account.wallet.id,account.address,account.network,account.epoch,ticker].join(':'),row=cached?.scope===scope&&matchesNftDisplay(cached.row,ticker,value)?cached.row:matchesNftDisplay(selection,ticker,value)?selection:undefined,rank=nftRarityRank(row?.rarityRank);
 let image:string|undefined;try{if(value)image=nftImage(ticker,value);}catch{/* Invalid display identifiers are not fetched. */}
 useEffect(()=>{
  if(!image||rank!==null)return;let active=true;
  // Reuse the gallery's local-rank source; failures never clear the selection.
  void wallet.call<Row>('api.nftRarity',{ticker,tokenId:value}).then(result=>{
   if(active&&nftRarityRank(result.rarityRank)!==null)setCached({scope,row:{ticker,tokenId:value,rarityRank:result.rarityRank}});
  },()=>{});return()=>{active=false;};
 },[scope,ticker,value,image,rank]);
 return <><span className="field-caption">Owned NFT</span><Button type="button" className="asset-picker nft-send-selection secondary" disabled={!ticker} onClick={()=>setOpen(true)}>{image&&<Image nft src={image} alt={ticker+' #'+value}/>}<span className="grow"><strong>{value?ticker+' #'+value:'Select NFT'}</strong><small>{value?nftRarityLabel(rank):'Choose from your verified inventory'}</small></span></Button>{open&&<Inventory key={scope} ticker={ticker} onClose={()=>setOpen(false)} onSelect={selected=>{setCached({scope,row:selected});onSelect(String(selected.tokenId));setOpen(false);}}/>}</>;
}
function Inventory({ticker,onClose,onSelect}:{ticker:string;onClose:()=>void;onSelect:(row:Row)=>void}){
 const [rows,setRows]=useState<Row[]>([]),[next,setNext]=useState<string|null>(''),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>();
 const request=useRef(0);
 async function load(offset=''){
  const revision=++request.current;setBusy(true);setError(undefined);
  try{const result=await wallet.call('api.nftCollection',{ticker,offset});if(revision!==request.current)return;
   setRows(old=>{const combined=new Map((offset?old:[]).map(row=>[String(row.tokenId),row]));for(const row of result.nfts){const id=String(row.tokenId);combined.set(id,{...combined.get(id),...row,ticker});}return [...combined.values()];});setNext(result.nextOffset);
  }catch(e){if(revision===request.current)setError(e);}finally{if(revision===request.current)setBusy(false);}
 }
 useEffect(()=>{void load();return()=>{request.current++;};},[ticker]);
 return <Modal title={'Select '+ticker+' NFT'} onClose={onClose} presentation="page"><ErrorBox error={error}/>{busy&&<p role="status">Loading owned NFTs…</p>}<div className="nft-inventory">{rows.map(row=><Card key={row.tokenId} className="nft-card"><Image nft src={row.imageUrl} alt={ticker+' #'+row.tokenId}/><h3>{ticker} #{row.tokenId}</h3><p className="nft-rarity">{nftRarityLabel(row.rarityRank)}</p><Button type="button" onClick={()=>onSelect(row)}>Select NFT</Button></Card>)}</div>{next&&<Button type="button" className="secondary full-action" disabled={busy} onClick={()=>void load(next)}>Load more</Button>}{!busy&&!error&&!rows.length&&<p>No owned NFTs returned by the current source.</p>}</Modal>;
}
