// Exact, in-memory continuation of one reviewed KaspaCom asset listing. Each stage
// still needs its own review and a single-use token at the signing boundary.
type Terms = {seller:string; kind:'krc20'|'kns'|'krc721'; asset:string; ticker:string; price:number};
export type ListingStep = Terms & {stage:'commit'|'reveal'|'offer'; intent?:string; parent?:string};
export type ListingScope = Terms & {next:'reveal'|'offer'; intent?:string; parent:string; wallet:string; epoch:number; expires:number};
const txid=(id:unknown):id is string=>typeof id==='string'&&/^[0-9a-f]{64}$/.test(id);
const price=(p:unknown):p is number=>typeof p==='number'&&Number.isSafeInteger(p)&&p>0&&p%1000000===0;
const seller=(s:unknown):s is string=>typeof s==='string'&&/^kaspa:[a-z0-9]{61}$/.test(s);
const ticker=(t:unknown):t is string=>typeof t==='string'&&/^[a-z0-9]{1,10}$/i.test(t);
function identity(kind:unknown,data:any):Pick<Terms,'kind'|'asset'|'ticker'>|undefined{
 if(kind==='krc20'&&ticker(data.ticker))return {kind,asset:data.ticker.toUpperCase(),ticker:data.ticker.toUpperCase()};
 if(kind==='kns'&&typeof data.assetId==='string'&&/^[a-f0-9]{64}i0$/.test(data.assetId))return {kind,asset:data.assetId,ticker:''};
 if(kind==='krc721'&&ticker(data.ticker)&&typeof data.tokenId==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(data.tokenId)&&BigInt(data.tokenId)<=18446744073709551615n)return {kind,asset:data.ticker.toUpperCase()+':'+data.tokenId,ticker:data.ticker.toUpperCase()};
}

export function listingStep(stage:ListingStep['stage'],data:any):ListingStep|undefined{
  if(stage==='offer'){
    const t=data.tradeSummary;
    const asset=identity(t?.kind,t);
    if(data.profile!=='kaspacom-market-v1'||data.side!=='offer'||t?.action!=='offer'||!asset||
      data.sender!==t.sender||t.sender!==t.seller||!seller(t.seller)||!price(t.priceSompi)||!txid(t.listingTransactionId))return;
    return {stage,seller:t.seller,...asset,price:t.priceSompi,parent:t.listingTransactionId};
  }
  const o=stage==='commit'?data:data.operation;
  const asset=identity(o?.kind==='krc20-list'?'krc20':o?.kind==='kns-list'?'kns':o?.kind==='krc721-list'?'krc721':undefined,o);
  if(!asset||!seller(o.sender)||o.recipient!==o.sender||!price(o.kaspacomPriceSompi)||
    (asset.kind==='krc20'&&(typeof o.amount!=='string'||!/^\d{1,78}$/.test(o.amount)||!/[1-9]/.test(o.amount))))return;
  const terms={seller:o.sender,...asset,price:o.kaspacomPriceSompi};
  if(stage==='reveal'&&!txid(data.commitTransactionId))return;
  return {...terms,stage,intent:JSON.stringify([terms.seller,terms.kind,terms.asset,terms.price,o.amount??'']),parent:stage==='reveal'?data.commitTransactionId:undefined};
}

export function canContinueListing(scope:ListingScope|undefined,step:ListingStep|undefined,wallet:string,epoch:number,now:number){
  return !!(scope&&step&&scope.wallet===wallet&&scope.epoch===epoch&&now<scope.expires&&
    scope.next===step.stage&&scope.parent===step.parent&&scope.seller===step.seller&&scope.kind===step.kind&&scope.asset===step.asset&&scope.ticker===step.ticker&&
    scope.price===step.price&&(step.stage==='offer'||scope.intent===step.intent));
}

export function advanceListing(step:ListingStep,signedId:unknown,wallet:string,epoch:number,expires:number):ListingScope|undefined{
  if(step.stage==='offer'||!txid(signedId))return;
  return {seller:step.seller,kind:step.kind,asset:step.asset,ticker:step.ticker,price:step.price,intent:step.intent,parent:signedId,
    next:step.stage==='commit'?'reveal':'offer',wallet,epoch,expires};
}
