import { useEffect, useRef, useState } from 'react';
import { useWallet } from '../app/context';
import {useRead} from '../app/hooks';
import { wallet } from '../security/client';
import { Button, Card, Copy, Details, ErrorBox, Field, Form, Image, Modal, Tabs, TechnicalDetails } from '../components/ui';
import { formatAmount, parseAmount } from '../domain/amount';
import { CatalogueItem } from '../components/catalogue-item';
import MarketBrowser from './market-browser';
import {NexusFacts,nexusActions} from '../components/nexus-facts';
import {nftListingSelection} from '../domain/nft-listing-route';
import {OrderSummary,MarketReceipt} from '../components/market-order';
import {checkMarketPayment} from '../services/market-confirmation';
import {dotkDisplayName,dotkBareDisplayName} from '../domain/dotk-orders';
import DotkMarket from './dotk-market';
type Row = Record<string, any>;
const titles: Record<string, string> = { kaspacom: 'KaspaCom Marketplace', dotk: 'dot.k Market', nft: 'NFT Market', nexus: 'Nexus Offers' };
export default function Markets({ section }: {
    section: string;
}) {
    const { account } = useWallet(), [venue, setVenue] = useState(section==='nexus'?'nexus':section==='nft'?'nft':''),[marketInitial,setMarketInitial]=useState<Row>(()=>{const asset=section==='nft'?nftListingSelection(location.hash):undefined;return asset?{kind:'krc721',tab:'assets',asset}:{};});
    if (account.network !== 'mainnet')
        return <Card><h2>K-Agora</h2><p>These markets and covenant vaults require Kaspa Mainnet. Select Layer 1 to continue.</p></Card>;
    return <>{venue ? <><Button className="secondary" onClick={() => {setMarketInitial({});setVenue('');}}>← K-Agora</Button>{venue === 'nexus' ? <Nexus onMarket={(venue,initial)=>{setMarketInitial(initial);setVenue(venue);}}/> : venue==='kaspacom'||venue==='nft'?<MarketBrowser key={venue} venue={venue} initial={marketInitial} onMarket={(next,initial)=>{setMarketInitial(initial);setVenue(next);}}/>:<Market key={venue} venue={venue}/>}</> : <><CatalogueItem title="KaspaCom Marketplace" subtitle="KRC-721 · KRC-20 · KNS" image="/assets/branding/kaspacom.png" featured onClick={() => setVenue('kaspacom')}/><p className="section-heading">Kaspire Markets &amp; Offers</p>{['dotk', 'nft', 'nexus'].map(v => <CatalogueItem key={v} title={titles[v]} icon={v === 'dotk' ? 'at' : v === 'nft' ? 'nft' : 'nexus'} onClick={() => setVenue(v)}/>)}</>}</>;
}
function Market({ venue }: {
    venue: string;
}) {
    return venue==='dotk'?<DotkMarket/>:<GenericMarket venue={venue}/>;
}
function GenericMarket({venue}:{venue:string}) {
    const { account } = useWallet(), [kind, setKind] = useState('krc721'), [tab, setTab] = useState('browse'), [query, setQuery] = useState(''), [sort, setSort] = useState('recent'), [lengths, setLengths] = useState<number[]>([]), [limit, setLimit] = useState(50), [rows, setRows] = useState<Row[]>([]), [saved, setSaved] = useState<Row[]>([]), [offset, setOffset] = useState<number | null>(0), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false), [detail, setDetail] = useState<Row>(), [receipt, setReceipt] = useState<Row>(), [listing, setListing] = useState<Row>();
    const prefix = venue === 'kaspacom' ? 'kaspacom' : venue === 'dotk' ? 'market.dotk' : 'market.nft';
    const loadRevision=useRef(0);
    const verifying=useRef(new Set<string>());
    useEffect(()=>()=>{loadRevision.current++;},[]);
    const call = (action: string, args: Row = {}) => wallet.call(prefix + '.' + action, args, 600000);
    async function verifyListings(entries:Row[],revision:number){
        let index=0;
        await Promise.all(Array.from({length:Math.min(4,entries.length)},async()=>{
            while(index<entries.length){const row=entries[index++],key=revision+':'+row.listingTxId;if(!row.listingTxId||revision!==loadRevision.current||verifying.current.has(key))continue;if([...verifying.current].filter(value=>value.startsWith(revision+':')).length>=4)return;verifying.current.add(key);
                let state='unavailable';try{state=(await call('status',{offer:row})).state;}catch{/* Unknown is not sold, active or zero. */}
                if(revision===loadRevision.current)setRows(old=>old.map(value=>value.listingTxId===row.listingTxId?{...value,listingState:state,status:state==='active'?'Listed':state==='unavailable'?'Verification unavailable':state[0].toUpperCase()+state.slice(1)}:value));
                verifying.current.delete(key);
            }
        }));
    }
    async function run(task: () => Promise<void>) { setBusy(true); setError(undefined); try {
        await task();
    }
    catch (e) {
        setError(e);
    }
    finally {
        setBusy(false);
    } }
    async function load(append = false) {
        const revision=++loadRevision.current;
        const args = { kind, search: query, q: query, sort, offset: append ? offset ?? 0 : 0 };
        const data = await call(tab === 'browse' ? 'browse' : tab === 'assets' ? 'owned' : venue === 'kaspacom' ? 'history' : venue === 'dotk' ? 'saved' : 'listings', args);
        if(revision!==loadRevision.current)return;
        const entries:Row[] = (Array.isArray(data) ? data : data.orders ?? data.offers ?? data.items ?? data.records ?? []).map((row:Row)=>venue==='dotk'&&row.listingTxId?{...row,listingState:'checking',status:'Checking listing'}:row);
        setRows(old => append ? [...old, ...entries] : entries);
        setOffset(data.nextOffset ?? null);
        if (venue === 'kaspacom')
            setSaved((await call('saved')).filter((r: Row) => r.stage !== 'done'));
    }
    useEffect(() => { void run(() => load()); }, [kind, tab, sort]);
    async function checkReceipt(){if(!receipt)throw Error('No saved marketplace payment.');const id=receipt.transactionId,value=await checkMarketPayment(receipt);setReceipt(old=>old?.transactionId===id?value:old);if(value.status==='confirmed'){setRows(old=>old.map(row=>row.transactionId===id?{...row,confirmed:true,status:row.action==='buy'?'Purchased':'Cancelled'}:row));if(receipt.action==='buy'||receipt.action==='cancel')setRows(old=>old.map(row=>row.listingTxId===receipt.listingTxId?{...row,listingState:receipt.action==='buy'?'sold':'cancelled'}:row));}return value;}
    const shown = venue === 'dotk' ? rows.filter(r => {if(tab==='browse'&&['sold','cancelled','pending'].includes(r.listingState))return false;const length = dotkBareDisplayName(r.terms?.name??r.name).length; return !lengths.length || lengths.some(n => n === 0 ? length <= 3 : n === 1 ? length >= 4 && length <= 6 : n === 2 ? length >= 7 && length <= 9 : length >= 10); }).sort((a, b) => sort === 'recent' ? Number(b.listedAt??0) - Number(a.listedAt??0) : sort==='high'?Number(b.terms?.priceSompi??0)-Number(a.terms?.priceSompi??0):Number(a.terms?.priceSompi??0)-Number(b.terms?.priceSompi??0)).slice(0, limit) : rows;
    const verificationKey=shown.filter(row=>row.listingState==='checking').map(row=>row.listingTxId).join('|');
    useEffect(()=>{if(venue==='dotk'&&tab!=='assets')void verifyListings(shown.filter(row=>row.listingState==='checking'),loadRevision.current);},[verificationKey,tab]);
    return <><h2>{titles[venue]}</h2>{venue === 'kaspacom' && <Tabs values={[{ id: 'krc721', label: 'KRC-721' }, { id: 'krc20', label: 'KRC-20' }, { id: 'kns', label: 'KNS' }]} value={kind} onChange={setKind}/>}<Tabs values={[{ id: 'browse', label: 'Browse' }, { id: 'assets', label: 'My assets' }, { id: 'history', label: venue==='dotk'?'My listings':'My orders' }]} value={tab} onChange={setTab}/><Form onSubmit={async () => load()}><Field label={venue === 'dotk' ? 'Search .k name' : kind === 'krc20' ? 'Token ticker' : 'NFT collection ticker'} value={query} onChange={e => setQuery(e.target.value)}/><label className="field"><span>Sort offers</span><select value={sort} onChange={e => setSort(e.target.value)}><option value="recent">Most recent listings</option><option value="low">Price: low to high</option><option value="high">Price: high to low</option></select></label><Button className="secondary">Search</Button></Form>{venue === 'dotk' && <Card><details><summary>Name length</summary>{['1–3 characters', '4–6 characters', '7–9 characters', '10 or more characters'].map((label, i) => <label className="check" key={label}><input type="checkbox" checked={lengths.includes(i)} onChange={e => setLengths(old => e.target.checked ? [...old, i] : old.filter(n => n !== i))}/>{label}</label>)}</details></Card>}
 <ErrorBox error={error}/>{busy && <p role="status">Loading marketplace…</p>}{saved.map(r => <Card key={r.localId}><h3>Saved {r.kind} {r.action} · {r.stage}</h3><p>A saved signature does not prove payment. Never create another purchase while its result is unknown.</p><Button className="secondary" onClick={() => void run(async () => { setReceipt(await call('resume', { id: r.localId })); await load(); })}>Check / resume saved transaction</Button>{r.action === 'buy' && <><Button className="secondary" onClick={() => void run(async () => { setReceipt(await call('reviewSaved', { id: r.localId })); await load(); })}>Review updated purchase quote</Button><Button className="secondary" onClick={() => void run(async () => { setReceipt(await call('cancelSaved', { id: r.localId })); await load(); })}>Cancel saved purchase safely</Button></>}</Card>)}
 {shown.map((row, i) => <Card key={String(row.orderId ?? row.saleId ?? row.localId ?? row.tokenId ?? i)}>{venue !== 'dotk' && <div className="asset-row"><Image nft={kind==='krc721'} src={row.imageUrl ?? row.logoUrl ?? row.nft?.imageUrl ?? (row.ticker ? `https://kaspire.kaslab.space/api/token-logos/krc20/${String(row.ticker).toLowerCase()}` : undefined)} alt={row.ticker ?? row.asset ?? ''}/><strong className="grow">{row.asset ?? row.ticker ?? row.symbol ?? row.terms?.name ?? row.name} {row.tokenId ? '#' + row.tokenId : ''}</strong></div>}{venue === 'dotk' ? <h3>{dotkDisplayName(row.terms?.name??row.name)}</h3> : null}<Details value={tab === 'assets' ? { ...(['krc721','kns'].includes(kind)?{}:{Balance:row.balance??row.quantity??'1'}), Status: row.status ?? 'Owned' } : { ...(['krc721','kns'].includes(kind)?{}:{Quantity:row.quantity??'1'}), Price: row.totalPrice != null ? row.totalPrice + ' KAS' : row.terms?.priceSompi != null ? formatAmount(row.terms.priceSompi, 8) + ' KAS' : 'Unavailable', Status: row.status ?? 'Listed' }}/><Button className="secondary" disabled={busy||row.listingState==='checking'} onClick={() => void run(async () => {
        if(tab==='assets'){setListing(row);return;}
        if(venue==='dotk'){
            const status=await call('status',{offer:row});
            setRows(old=>old.map(value=>value.listingTxId===row.listingTxId?{...value,listingState:status.state,status:status.state==='active'?'Listed':status.state}:value));
            if(status.state!=='active')throw Error(status.state==='unavailable'?'Listing verification is temporarily unavailable. No purchase was started.':'This listing is '+status.state+'. No purchase was started.');
        }
        setDetail(venue==='kaspacom'?await call('detail',{kind,id:row.orderId}):{...row,status:'Listed'});
    })}>{tab==='assets'?'List asset':'View order'}</Button></Card>)}{(offset !== null || venue === 'dotk' && limit < rows.length) && <Button className="secondary" onClick={() => void run(async () => { if (venue === 'dotk'){
        setLimit(n => n + 50);void verifyListings(rows.slice(limit,limit+50),loadRevision.current);}
    else
        await load(true); })}>Load more</Button>}
 {detail && <Modal title="Order details" presentation="page" onClose={() => setDetail(undefined)}><OrderSummary row={detail} kind={venue==='dotk'?'dotk':kind}/><Button className="full-action" onClick={() => { const own = (detail.sellerWalletAddress ?? detail.terms?.seller ?? detail.seller) === account.address, action = own ? 'cancel' : 'buy', row = detail; setDetail(undefined); void run(async () => { setReceipt({...await call(venue === 'kaspacom' ? 'transact' : 'operation', { kind, row, offer: row, action, buy: !own }),action,kind:venue==='dotk'?'dotk':kind,venue,listingTxId:row.listingTxId}); await load(); }); }}>{(detail.sellerWalletAddress ?? detail.terms?.seller ?? detail.seller) === account.address ? 'Cancel listing' : 'Review purchase'}</Button><TechnicalDetails value={detail}/></Modal>}
 {listing && <Modal title="Create listing" onClose={() => setListing(undefined)}><Details value={listing}/><Form onSubmit={async (data) => { const selected = listing; setListing(undefined); setReceipt(await call(venue === 'kaspacom' ? 'create' : 'operation', { kind, action: 'list', asset: selected, nft: selected, quantity: String(data.get('quantity') ?? '1'), unitPrice: String(data.get('price')), priceSompi: parseAmount(String(data.get('price')), 8).toString() })); await load(); }}>{kind === 'krc20' && <Field name="quantity" label="Token quantity" inputMode="decimal" required/>}<Field name="price" label={kind === 'krc20' ? 'KAS per token' : 'Total price KAS'} inputMode="decimal" required/><Button>Review listing</Button></Form></Modal>}
 {receipt && <MarketReceipt row={receipt} title={titles[venue]} onClose={()=>setReceipt(undefined)} onCheck={['buy','cancel'].includes(receipt.action)?checkReceipt:undefined}/>}
 </>;
}
function Nexus({onMarket}:{onMarket:(venue:string,initial:Row)=>void}) {
    const {account}=useWallet();
    const authentication=useRead<{connected:boolean}>('nexus.status',{},account.wallet.id+account.address+account.epoch);
    const [authenticating,setAuthenticating]=useState(false);
    const [view, setView] = useState(new URLSearchParams(location.hash.split('?')[1]??'').get('view')==='notifications'?'notifications':'search'), [rows, setRows] = useState<Row[]>([]), [error, setError] = useState<unknown>(), [selected, setSelected] = useState<Row>(), [offer, setOffer] = useState<Row>(), [action, setAction] = useState<{
        row: Row;
        name: string;
    }>();
    const call = async (name: string, args: Row = {}) => {try{return await wallet.call('nexus.' + name, args, 600000);}finally{if(name==='connect'||name==='request')authentication.reload();}};
    const list = (value: Row | Row[]) => Array.isArray(value) ? value : value.items ?? value.tokens ?? value.offers ?? value.notifications ?? value.collections ?? [];
    async function load() { try {
        setError(undefined);
        if (view !== 'search')
            await call('connect');
        const value = await call('request', { path: view === 'search' ? 'offers/active' : 'dashboard/' + view });
        setRows(list(value));
    }
    catch (e) {
        setError(e);
    } }
    useEffect(() => { void load(); }, [view]);
    async function settle(row:Row,seller:boolean){try{setError(undefined);const nft=row.nftCache??row;if(seller){onMarket('nft',{tab:'assets',asset:{...nft,ticker:String(nft.collectionId??nft.ticker).toUpperCase(),suggestedPriceSompi:row.currentAmountSompi}});return;}const fresh=await call('request',{path:'nft/'+nft.collectionId+'/'+nft.tokenId}),listing=fresh.marketplaceListing;if(!listing)throw Error('This NFT has no verified marketplace listing. Refresh and try again.');onMarket(listing.source==='kaspacom'?'kaspacom':'nft',{kind:'krc721',search:listing.ticker??nft.collectionId,...(listing.source==='kaspacom'?{orderId:listing.orderId}:{})});}catch(e){setError(e);}}
    async function details(row: Row) { try {
        const nft = row.nftCache ?? row, ticker = nft.collectionId ?? row.ticker, id = nft.tokenId;
        if (ticker && id != null)
            setSelected(await call('request', { path: 'nft/' + ticker + '/' + id }));
        else if (ticker) {
            const result = await call('request', { path: 'collection/' + ticker, query: { offset: '0', sort: 'tokenId' } });
            setRows(list(result));
        }
        else
            setSelected(row);
    }
    catch (e) {
        setError(e);
    } }
    return <><h2>Nexus Offers</h2><p>Private offers are non-binding. No funds are locked or spent; settlement uses a separate reviewed marketplace transaction.</p>
 <Tabs values={[{ id: 'search', label: 'Browse' }, { id: 'received', label: 'Received' }, { id: 'sent', label: 'My offers' }, { id: 'notifications', label: 'Alerts' }]} value={view} onChange={setView}/><ErrorBox error={error}/>
 {authentication.data?.connected===false&&<Button className="secondary" disabled={authenticating} onClick={() => {setAuthenticating(true);void call('connect').then(() => load(), setError).finally(()=>setAuthenticating(false));}}>{authenticating?'Authenticating…':'Authenticate private offers'}</Button>}
 <Form onSubmit={async (data) => { const value = await call('request', { path: 'search', query: { q: String(data.get('q')).trim() } }); if (value.kind === 'nft')
        await details(value);
    else if (value.kind === 'collection')
        setRows(list(await call('request', { path: 'collection/' + value.collectionId, query: { offset: '0', sort: 'tokenId' } })));
    else
        setRows(list(value)); }}>
 <Field label="Search collection, NFT or wallet" name="q" required/><Button className="secondary">Search</Button></Form>
 {rows.map((row, i) => <Card key={row.id ?? i}><Image nft src={row.imageUrl ?? row.nftCache?.imageUrl} alt={row.ticker ?? row.name ?? 'NFT'}/><NexusFacts row={row}/><Button onClick={() => void details(row)}>View details</Button>{row.id && <Button className="secondary" onClick={() => setSelected(row)}>View offer actions</Button>}</Card>)}
 {selected && <Modal title="NFT / offer details" presentation="page" onClose={() => setSelected(undefined)}><div className="token-hero"><Image nft src={selected.imageUrl??selected.nft?.imageUrl??selected.nftCache?.imageUrl} alt={selected.collectionId??selected.ticker??'NFT'}/><h2>{selected.collectionId??selected.ticker??selected.nftCache?.collectionId} #{selected.tokenId??selected.nftCache?.tokenId}</h2></div><Card><NexusFacts row={selected}/></Card><Button disabled={selected.currentOwnerWallet===account.address||selected.currentAmountSompi!=null} className="full-action" onClick={() => { setOffer(selected.nft ?? selected.nftCache ?? selected); setSelected(undefined); }}>Make private offer</Button>
 {selected.id && selected.currentAmountSompi!=null && nexusActions(selected,view==='received').map(name => <Button className="secondary" key={name} onClick={() => { if (name === 'counter')
            setOffer({ ...selected, counter: true });
        else
            setAction({ row: selected, name }); setSelected(undefined); }}>{name.replaceAll('-', ' ')}</Button>)}
 {selected.id&&view==='received'&&['AGREED_WAITING_RELIST','RELIST_DETECTED'].includes(selected.status)&&<Button className="full-action" onClick={()=>void settle(selected,true)}>List on Kaspire at agreed price</Button>}
 {selected.id&&view==='sent'&&selected.status==='RELIST_DETECTED'&&<Button className="full-action" onClick={()=>void settle(selected,false)}>Buy NFT · review PSKT</Button>}
 {selected.kaspacomListing&&<Button className="secondary full-action" onClick={()=>onMarket('kaspacom',{kind:'krc721',search:selected.kaspacomListing.ticker,orderId:selected.kaspacomListing.orderId})}>Open KaspaCom listing</Button>}
 {selected.kaspireListing&&<Button className="secondary full-action" onClick={()=>onMarket('nft',{})}>Open Kaspire listing</Button>}
 </Modal>}
 {offer && <Modal title={offer.counter ? 'Counter offer' : 'Make private offer'} onClose={() => setOffer(undefined)}><Form onSubmit={async (data) => {
                if (data.get('ack') !== 'on')
                    throw Error('Acknowledge that this is a non-binding offer.');
                const amountKas = String(data.get('amount'));
                const amount = parseAmount(amountKas, 8);
                if (amount <= 0n || amount > 9000000000000000n)
                    throw Error('Enter an offer between 0 and 90,000,000 KAS.');
                await call('connect');
                await call('request', { path: offer.counter ? 'offers/' + offer.id + '/counter' : 'offers', body: { amountKas, durationDays: Number(data.get('duration') ?? 30), acknowledgedNonBinding: true, ...(offer.counter ? {} : { collectionId: offer.collectionId ?? offer.ticker, tokenId: String(offer.tokenId) }) } });
                setOffer(undefined);
                setView('sent');
            }}><Field name="amount" label="Offer KAS" inputMode="decimal" required/>{!offer.counter && <label className="field"><span>Offer duration</span><select name="duration" defaultValue="30">{[7, 14, 21, 30, 60].map(days => <option key={days} value={days}>{days} days</option>)}</select></label>}<label className="check"><input type="checkbox" name="ack" required/>This is a non-binding offer. No funds are locked.</label><Button>Submit private offer</Button></Form></Modal>}
 {action && <Modal title="Confirm offer action" onClose={() => setAction(undefined)}><p>{action.name.replaceAll('-', ' ')} changes only this non-binding offer and does not spend funds.</p><Form onSubmit={async () => { await call('connect'); await call('request', { path: 'offers/' + action.row.id + '/' + action.name, body: {} }); setAction(undefined); await load(); }}><Button>Confirm</Button></Form></Modal>}</>;
}
