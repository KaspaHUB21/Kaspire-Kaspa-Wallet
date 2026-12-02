import {Copy,Details} from './ui';
type Row=Record<string,any>;
function values(value:unknown):Record<string,string>{
 if(!value||typeof value!=='object'||Array.isArray(value))return {};
 return Object.fromEntries(Object.entries(value).filter(([,v])=>typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)).map(([k,v])=>[k,String(v)]));
}
export function SellerNftTraits({row}:{row:Row}){
 const seller=row.sellerWalletAddress??row.seller??row.terms?.seller,traits=values(row.traits??row.nft?.traits),rarity=values(row.traitRarity??row.nft?.traitRarity);
 return <details className="seller-nft-traits"><summary>Seller &amp; NFT traits</summary><p className="muted">Seller wallet</p><p className="mono break">{typeof seller==='string'&&seller?seller:'Unavailable'}</p>{typeof seller==='string'&&seller&&<Copy value={seller} label="Copy seller address"/>}
 {Object.keys(traits).length?<Details value={Object.fromEntries(Object.entries(traits).map(([name,value])=>[name,value+(rarity[name]!=null?' · '+rarity[name]+'%':'')]))}/>:<p>No trait data available.</p>}</details>;
}
