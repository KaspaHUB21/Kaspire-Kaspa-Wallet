// Full wallet port explicitly authorized by the user. All sends go through the
// dedicated worker, canonical Rust review, explicit authorization and journal.
import { useEffect, useRef, useState } from 'react';
import { useWallet } from '../app/context';
import { useRead } from '../app/hooks';
import { wallet } from '../security/client';
import { formatAmount } from '../domain/amount';
import { paymentQr } from '../domain/payment';
import { Button, Card, Copy, Details, ErrorBox, Field, Form, Image, Modal, QR, Scan, Tabs } from '../components/ui';
import { Icon, type IconKind } from '../components/icon';
import { PaymentRequest } from '../components/payment-request';
import { DotkDetail } from '../components/name-detail';
import { FiatBalance } from '../components/fiat-balance';
import {NeptuneBalanceOrnament,CosmicBalanceOrnament} from '../components/theme-ornaments';
import {PaperwhiteLandscape,PaperwhiteBalanceOrnament} from '../components/paperwhite';
import {BalanceNumber} from '../components/balance-number';
import { accountActivity } from '../app/activity-cache';
import { AssetPicker,assetBalance } from '../components/asset-picker';
import { EvmActivity } from '../components/evm-activity';
import { TransactionDetail } from '../components/transaction-detail';
import { RecipientField, FloatingField } from '../components/recipient-field';
import { NftPicker } from '../components/nft-picker';
import { tokenValue, priceLabel } from '../domain/token-value';
import {currencies} from '../domain/currencies';
import {useCovenantHoldings} from '../app/covenant-hook';
import {CoreReview,TransferReview} from '../components/operation-review';
import {LockedBalance} from '../components/locked-balance';
import {assetExplorer} from '../domain/asset-links';
import {P2sh} from './p2sh';
import {nftListingRoute} from '../domain/nft-listing-route';
import {displayPrice} from '../services/token-market';
import {kaspaAccountScope} from '../domain/hd-account';
import {TransactionProgress} from '../components/transaction-progress';
import {transferNeedsContinuation,transferTitle} from '../domain/transfer-display';
type Row = Record<string, any>;
const categories = [['krc20', 'KRC-20 Tokens'], ['kcc20', 'KCC20 Covenant Tokens'], ['krc721', 'KRC-721 Collections'], ['kns', 'KNS Domains'], ['dotk', 'dot.k Names']];
function AssetGroup({ id, title }: {
    id: string;
    title: string;
}) {
    const { account } = useWallet();
    const { data, error, loading } = useRead<Row[]>('api.category', { category: id }, account.address + account.network + id);
    return <AssetGroupView id={id} title={title} data={data} error={error} loading={loading}/>;
}
function CovenantGroup(){
 const holdings=useCovenantHoldings();return <AssetGroupView id="kcc20" title="KCC20 Covenant Tokens" {...holdings}/>;
}
function AssetGroupView({id,title,data,error,loading,partial=false}:{id:string;title:string;data?:Row[];error?:unknown;loading:boolean;partial?:boolean}){
    const {privacy}=useWallet(),[detail,setDetail]=useState<Row>();
    if(data&&!data.length&&!loading&&!error&&!partial)return null;
    return <><details className="asset-group"><summary><Icon kind="layers"/><div className="grow"><strong>{title}</strong><small>{data ? `${data.length} ${partial?'loaded ':''}assets` : loading ? 'Loading…' : 'Unavailable'}</small></div><Icon kind="chevron"/></summary><ErrorBox error={error}/>{loading && <p role="status">Checking balances…</p>}{(data ?? []).map((asset, index) => <Button className="asset-row holding-row" key={String(asset.covenantId ?? asset.asset_id ?? asset.id ?? asset.symbol) + index} onClick={() => setDetail(asset)}><Image nft={id==='krc721'} src={asset.image_url ?? asset.imageUrl ?? asset.logoUrl} alt={asset.symbol ?? asset.ticker ?? asset.name}/><div className="grow"><strong className="asset-name">{asset.symbol ?? asset.ticker ?? asset.name}</strong>{id==='krc20'&&<LockedBalance asset={asset} privacy={privacy}/>}{id!=='kcc20'&&<div>{id==='krc721'&&asset.tokenId ? ('#' + asset.tokenId) : asset.standard ?? ''}</div>}</div><span className="asset-value">{privacy ? '••••' : asset.raw_balance != null || asset.rawBalance != null ? formatAmount(String(asset.raw_balance ?? asset.rawBalance), Number(asset.decimals ?? 0)) : asset.balance ?? ''}</span></Button>)}{data && !data.length && !loading&&!partial && <p>No holdings found in this source.</p>}</details>{detail && <AssetDetail asset={detail} category={id} onClose={() => setDetail(undefined)}/>}</>;
}
export function Dashboard() {
    const { account, navigate, privacy, setPrivacy } = useWallet(), evm = ['kasplex', 'igra'].includes(account.network);
    const [activityOpen, setActivityOpen] = useState(false), [activityVisited, setActivityVisited] = useState(false),[inventoryOpen,setInventoryOpen]=useState(false);
    const { data, error, loading, reload } = useRead<Row>(evm ? 'evm.balance' : 'api.snapshot', {}, account.address + account.network);
    const tokens=useRead<Row[]>('evm.tokens',{},account.address+account.network,evm);
    const balance = privacy ? '••••••' : data ? evm ? data.balance ?? 'Unavailable' : data.balanceSompi != null ? formatAmount(String(data.balanceSompi), 8) : 'Unavailable' : loading ? 'Loading…' : 'Unavailable';
    return <>
 <PaperwhiteLandscape position="header"/>
 <Card className="wallet-balance"><NeptuneBalanceOrnament/><CosmicBalanceOrnament/><PaperwhiteBalanceOrnament/><div className="top-line"><div><p className="wallet-name">{account.wallet.name}</p><p className="balance-label muted">Total Balance</p></div><Button className="icon icon-action" aria-label={privacy ? 'Show balances' : 'Hide balances'} onClick={() => setPrivacy(!privacy)}><Icon kind={privacy ? 'eyeOff' : 'eye'}/></Button></div><BalanceNumber amount={balance} symbol={evm ? data?.nativeSymbol ?? (account.network === 'igra' ? 'iKAS' : 'KAS') : 'KAS'}/><FiatBalance rawSompi={data?.balanceSompi} privacy={privacy} layer2={evm}/><ErrorBox error={error}/></Card>
 <div className={'grid dashboard-actions' + (evm ? ' dashboard-l2-actions' : '')}>{(evm ? [['send', 'send', 'Send'], ['receive', 'receive', 'Receive'], ['pair', 'qr', 'Pair dApp']] : [['send', 'send', 'Send'], ['receive', 'receive', 'Receive'], ['vaults', 'vaults', 'Vaults'], ['swap', 'swap', 'Swap'], ['browser', 'browser', 'Browser'], ['pair', 'qr', 'Pair dApp'], ['agora', 'agora', 'K-Agora'], ['explorer', 'explorer', 'Explorer']]).map(([route, icon, label]) => <Button className="secondary" key={route} onClick={() => navigate(route)}><Icon kind={icon as IconKind}/><span>{label}</span></Button>)}</div>
 <h2 className="section-heading wallet-section-heading">{evm ? 'Layer 2 Assets' : 'Assets & Names'}</h2>
 <Button className="paperwhite-assets-toggle" aria-expanded={inventoryOpen} aria-controls="wallet-inventory" onClick={()=>setInventoryOpen(!inventoryOpen)}><span>{evm?'Layer 2 Assets':'Assets & Names'}</span><Icon kind="chevron"/></Button>
 <section id="wallet-inventory" className={'wallet-inventory'+(inventoryOpen?' inventory-open':'')}>
 <Card className="wallet-assets">{evm ? <><ErrorBox error={tokens.error}/>{tokens.loading && !tokens.data && <p role="status">Loading assets…</p>}{!tokens.loading && !tokens.data && <p>Asset data is unavailable.</p>}{tokens.data?.length===0&&!tokens.loading&&!tokens.error&&<p>No Layer 2 token holdings found.</p>}{(tokens.data ?? []).map((token: Row) => <Button className="asset-row holding-row" key={token.contract} onClick={() => navigate('send?asset=' + encodeURIComponent(JSON.stringify({ ...token, kind: 'erc20' })))}><Image src={token.iconUrl} alt={token.symbol}/><strong className="grow asset-name">{token.symbol}</strong><span className="asset-value">{privacy ? '••••' : assetBalance(token)}</span></Button>)}</> : categories.map(([id, title]) => id==='kcc20'?<CovenantGroup key={id}/>:<AssetGroup key={id} id={id} title={title}/>)}</Card>
 {!evm && <Card><div className="row"><Icon kind="layers"/><span className="grow"><strong>UTXOs</strong><br /><small>{data?.utxoCount ?? (loading ? 'Loading…' : 'Unavailable')} spendable outputs</small></span><Button className="secondary" onClick={() => navigate('send?compound=1')}>Compound</Button></div></Card>}
 <details className="wallet-activity" onToggle={e => { setActivityOpen(e.currentTarget.open); if (e.currentTarget.open)
        setActivityVisited(true); }}><summary><span>Activity</span><Icon kind="chevron"/></summary><div hidden={!activityOpen}>{activityVisited && <Activity embedded/>}</div></details>
 </section><PaperwhiteLandscape position="footer"/>
 </>;
}
function AssetDetail({ asset, category, onClose }: {
    asset: Row;
    category: string;
    onClose: () => void;
}) {
    if (category === 'krc721')
        return <NftCollection asset={asset} onClose={onClose}/>;
    if (category === 'dotk')
        return <DotkDetail name={String(asset.name ?? asset.symbol ?? asset.ticker)} onClose={onClose}/>;
    if (category === 'kns')
        return <KnsDetail asset={asset} onClose={onClose}/>;
    return <FungibleDetail asset={asset} category={category} onClose={onClose}/>;
}
function KnsDetail({ asset, onClose }: {
    asset: Row;
    onClose: () => void;
}) {
    const { navigate } = useWallet();
    return <Modal title={String(asset.name ?? asset.symbol ?? 'KNS domain')} presentation="page" onClose={onClose}><Card><h2 className="break">{asset.name ?? asset.symbol}</h2><Details value={{ 'Asset type': 'KNS domain', 'Asset ID': asset.asset_id ?? asset.id }}/></Card><Button className="full-action" onClick={() => { onClose(); navigate('send?asset=' + encodeURIComponent(JSON.stringify({ ...asset, kind: 'kns' }))); }}>Send Asset</Button></Modal>;
}
function NftCollection({ asset, onClose }: {
    asset: Row;
    onClose: () => void;
}) {
    const { account, navigate } = useWallet(), ticker = String(asset.symbol ?? asset.ticker).toUpperCase();
    const [rows, setRows] = useState<Row[]>([]), [cursor, setCursor] = useState<string | null>(''), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false);
    async function load(next = '') { setBusy(true); try {
        const result = await wallet.call('api.nftCollection', { ticker, offset: next });
        setRows(old => next ? [...old, ...result.nfts] : result.nfts);
        setCursor(result.nextOffset);
    }
    catch (e) {
        setError(e);
    }
    finally {
        setBusy(false);
    } }
    useEffect(() => { void load(); }, [ticker, account.address]);
    return <Modal title={ticker} onClose={onClose} presentation="page"><ErrorBox error={error}/>{busy && <p role="status">Loading NFT inventory…</p>}<div className="nft-inventory">{rows.map(nft => <Card key={nft.tokenId} className="nft-card"><Image nft src={nft.imageUrl} alt={ticker + ' #' + nft.tokenId}/><h3>{ticker} #{nft.tokenId}</h3>{nft.rarityRank != null && <p>Rarity rank #{nft.rarityRank}</p>}<Button onClick={() => { onClose(); navigate('send?asset=' + encodeURIComponent(JSON.stringify({ ...nft, symbol: ticker, kind: 'krc721' }))); }}>Send Asset</Button><Button className="secondary" disabled={account.network!=='mainnet'||account.wallet.kind==='watch-only'||nft.isListed===true} onClick={()=>{onClose();navigate(nftListingRoute(nft,ticker));}}>{nft.isListed===true?'Listed':'List NFT'}</Button></Card>)}</div>{cursor && <Button className="secondary full-action" disabled={busy} onClick={() => void load(cursor)}>Load more</Button>}</Modal>;
}
function FungibleDetail({ asset, category, onClose }: {
    asset: Row;
    category: string;
    onClose: () => void;
}) {
    const { account, navigate, privacy } = useWallet(), cid = String(asset.covenantId ?? asset.tokenId ?? asset.token_id ?? asset.id ?? ''), symbol = String(asset.symbol ?? asset.ticker ?? asset.name ?? 'Asset');
    const { data: market,loading:marketLoading } = useRead<Row>('api.tokenMarket', { tokenId: cid, symbol,category,standard:asset.standard??'' }, account.address + account.network + cid), raw = asset.raw_balance ?? asset.rawBalance;
    const priceKas = displayPrice(market?.priceKas) ?? displayPrice(asset.priceKas), priceUsd = displayPrice(market?.priceUsd) ?? displayPrice(asset.priceUsd), valueKas = tokenValue(raw, asset.decimals, priceKas), valueUsd = tokenValue(raw, asset.decimals, priceUsd);
    const chosen=localStorage.getItem('kaspire.react.currency')??'USD',currency=currencies[chosen]?chosen:'USD',{data:fx}=useRead<{rate:number}>('api.price',{currency},currency),rate=currency==='USD'?1:fx?.rate;
    const fiat=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)&&typeof rate==='number'&&Number.isFinite(rate)&&rate>0?currencies[currency].symbol+priceLabel(value*rate,currency):'Unavailable';
    return <Modal title={symbol} onClose={onClose} presentation="page"><div className="token-hero"><Image src={asset.image_url ?? asset.imageUrl ?? asset.logoUrl ?? market?.imageUrl} alt={symbol}/><h2 className="break">{symbol}</h2><p className="balance">{privacy ? '••••' : raw != null ? formatAmount(String(raw), Number(asset.decimals ?? 0)) : asset.balance ?? 'Unavailable'} {symbol}</p>{category==='krc20'&&<LockedBalance asset={asset} privacy={privacy}/>}</div>{category!=='krc20' && cid && <Card><p className="mono break">{cid}</p><Copy value={cid} label="Copy asset ID"/></Card>}<Card><h3 className="detail-section-label">{category==='krc20'?'Floor price':'Price per token'}</h3><p>{marketLoading&&priceKas==null?'Loading price…':priceLabel(priceKas, 'KAS')}</p><small className="muted">{fiat(priceUsd)}</small></Card><Card><h3 className="detail-section-label">Balance value · estimate</h3><p>{privacy ? '••••••' : priceLabel(valueKas, 'KAS')}</p><small className="muted">{privacy ? '••••••' : fiat(valueUsd)}</small></Card><div className="actions full-actions"><Button onClick={() => { onClose(); navigate('send?asset=' + encodeURIComponent(JSON.stringify({ ...asset, kind: ['kcc20', 'kforge', 'kasforge'].includes(category) ? 'kcc20' : category }))); }}>Send Asset</Button>{['kcc20', 'kforge', 'kasforge'].includes(category) && <Button className="secondary" onClick={() => { onClose(); navigate('swap'); }}>Swap</Button>}</div><a className="button-link explorer-action" target="_blank" rel="noopener noreferrer" href={assetExplorer(category,cid,symbol)}>Check on explorer</a></Modal>;
}
export function Send() {
    const { account, navigate } = useWallet(), query = new URLSearchParams(location.hash.split('?')[1] ?? '');
    const initial = (() => { try {
        return JSON.parse(query.get('asset') ?? 'null') as Row | null;
    }
    catch {
        return null;
    } })();
    const [kind, setKind] = useState(initial?.kind ?? 'kas'), [asset, setAsset] = useState<Row | null>(initial), [to, setTo] = useState(''), [amount, setAmount] = useState(''), [all, setAll] = useState(false), [scan, setScan] = useState(false), [prepared, setPrepared] = useState<Row>(), [result, setResult] = useState<Row>(), [error, setError] = useState<unknown>();
    const [nftId, setNftId] = useState(String(initial?.tokenId ?? ''));
    const [submitting,setSubmitting]=useState(false),[confirmationError,setConfirmationError]=useState<unknown>(),paymentRunning=useRef(false);
    const evm = ['kasplex', 'igra'].includes(account.network), compound = query.has('compound');
    const direct = useRead<any>(evm ? 'evm.tokens' : 'api.category', evm ? {} : { category: kind === 'kas' ? 'krc20' : kind }, account.address + account.network + kind,evm||kind!=='kcc20'),covenants=useCovenantHoldings(!evm&&kind==='kcc20'),holdings=!evm&&kind==='kcc20'?covenants:direct, balances = useRead<Row>(evm ? 'evm.balance' : 'api.balance', {}, account.address + account.network), saved = useRead<Row | null>('transfer.saved', {}, account.address + account.network), assets: Row[] = holdings.data ?? [];
    useEffect(()=>{if(evm&&asset?.contract){const current=(holdings.data??[]).find((t:Row)=>String(t.contract).toLowerCase()===String(asset.contract).toLowerCase());if(current)setAsset(current);}},[holdings.data,evm,asset?.contract]);
    const unknownEvmUnits=evm&&asset!=null&&(asset.canTransfer===false||!Number.isInteger(asset.decimals)||asset.decimals<0||asset.decimals>18);
    const pendingHash=result?.status==='pending'&&!transferNeedsContinuation(result)?result.transactionId:evm&&saved.data?.type==='evm'&&!saved.data.completed?saved.data.signed?.transactionHash:undefined;
    useEffect(()=>{
        if(!pendingHash)return;let active=true,timer:ReturnType<typeof setTimeout>;
        const check=async()=>{try{if(document.visibilityState==='visible'&&!paymentRunning.current){const next=await wallet.call<Row>('transfer.check');if(!active)return;
            if(next.transactionId!==pendingHash)throw Error('The saved payment identity changed. Reopen Send to check the saved transaction.');
            setResult(old=>old?.transactionId===pendingHash?next:old);setConfirmationError(undefined);saved.reload();
            if(next.status==='confirmed'||next.status==='reverted'||transferNeedsContinuation(next)){balances.reload();holdings.reload();return;}
        }}catch(e){if(active)setConfirmationError(e);/* Read-only retry: never sign or broadcast from this loop. */}
        if(active)timer=setTimeout(()=>void check(),3000);};
        timer=setTimeout(()=>void check(),1500);return()=>{active=false;clearTimeout(timer);};
    },[pendingHash,account.address,account.network,account.epoch]);
    async function runPayment(action:string,args:Row={}){
        if(paymentRunning.current)return;paymentRunning.current=true;setSubmitting(true);setError(undefined);setConfirmationError(undefined);
        try{setResult(await wallet.call<Row>(action==='evm.submit'?action:'transfer.'+action,args,600000));}catch(e){setError(e);}finally{paymentRunning.current=false;setSubmitting(false);saved.reload();}
    }
    const resultTitle=submitting?'Processing payment':transferTitle(result);
    return <>{!evm && <Tabs variant="top" value={kind === 'kas' ? 'kas' : 'assets'} values={[{ id: 'kas', label: 'KAS' }, { id: 'assets', label: 'ASSETS' }]} onChange={v => { setKind(v === 'kas' ? 'kas' : 'krc20'); setAsset(null); setNftId(''); setAmount(''); setAll(false); }}/>}<h2 className="screen-title send-screen-title">{compound ? 'Compound UTXOs' : evm ? 'Send ' + (account.network === 'igra' ? 'iKAS' : 'KAS') : kind === 'kas' ? 'Send KAS' : 'Send assets'}</h2><p className="screen-description">The shared Rust core independently verifies UTXOs, outputs, change, fee and the approved review hash.</p>
 {saved.data && !saved.data.completed && <Card><h3>Saved payment</h3><p>{evm?'Confirmation is checked automatically. No further authorization is needed. Do not create another payment while this transaction is pending.':'A saved signature does not prove a payment was sent. Check or resume the same transaction.'}</p><Details value={{ type: saved.data.type, stage: saved.data.stage, transactionId: saved.data.reveal?.transactionId ?? saved.data.signed?.transactionId ?? saved.data.signed?.transactionHash }}/>{['check', 'resume'].map(action => <Button key={action} className="secondary" disabled={submitting} onClick={() => void runPayment(action)}>{action === 'check' ? 'Check status' : 'Resume saved transaction'}</Button>)}</Card>}
 <Form onSubmit={async () => {const value=await wallet.call(evm ? 'evm.prepare' : 'transfer.prepare', { kind, recipient: compound ? account.address : to, amount, sendAll: all, compound, token: evm ? asset : undefined, ticker: asset?.symbol ?? asset?.ticker, covenantId: asset?.covenantId ?? asset?.tokenId, tokenId: nftId || asset?.tokenId || asset?.id, assetId: asset?.asset_id ?? asset?.assetId });setPrepared(value);if(all){if(evm&&typeof value.review?.displayAmount==='string')setAmount(value.review.displayAmount);else if(!evm&&value.review?.amountSompi!=null)setAmount(formatAmount(String(value.review.amountSompi),8).replaceAll(',',''));}if(value.recovered)saved.reload();}}>
 {(kind !== 'kas' || evm) && <>{!evm && <Tabs values={[{ id: 'krc20', label: 'KRC-20' }, { id: 'kcc20', label: 'KCC20' }, { id: 'krc721', label: 'KRC-721' }, { id: 'kns', label: 'KNS' }]} value={kind} onChange={value => { setKind(value); setAsset(null); setNftId(''); }}/>}<AssetPicker nft={kind==='krc721'} assets={assets} selected={asset} loading={holdings.loading} native={evm ? { symbol: balances.data?.nativeSymbol ?? (account.network === 'igra' ? 'iKAS' : 'KAS'), balance: balances.data?.balance } : undefined} label={kind === 'krc721' ? 'Collection' : kind === 'kns' ? 'Domain' : 'Token / covenant'} onSelect={value => { setAsset(value);setAll(false); if (kind === 'krc721')
        setNftId(''); }}/>{kind==='krc20'&&asset&&<LockedBalance asset={asset}/>}<ErrorBox error={holdings.error}/></>}
 {!compound && <RecipientField value={to} onChange={setTo} onScan={()=>setScan(true)} layer2={evm}/>}
 {kind === 'krc721' && <NftPicker key={String(asset?.symbol ?? asset?.ticker ?? '')} ticker={String(asset?.symbol ?? asset?.ticker ?? '')} value={nftId} onSelect={setNftId} selection={asset}/>}
 {!['krc721', 'kns', 'dotk'].includes(kind) && !compound && <div className="row send-amount-row"><div className="grow"><FloatingField label={all?'Amount (Max)':'Amount'} value={amount} inputMode="decimal" required={!all} onChange={e => { setAmount(e.target.value); setAll(false); }}/></div><Button type="button" className="secondary" onClick={() => { if (kind === 'kas' && !evm) {
        setAll(true);
        setAmount(balances.data?.balanceSompi!=null?formatAmount(String(balances.data.balanceSompi),8).replaceAll(',',''):'');
    }
    else if (asset&&!unknownEvmUnits)
        setAmount(formatAmount(String(asset.raw_balance ?? asset.rawBalance), Number(asset.decimals ?? 0)).replaceAll(',', ''));
    else if (evm) {
        setAll(true);
        setAmount(balances.data?.balanceRaw!=null?formatAmount(String(balances.data.balanceRaw),18).replaceAll(',',''):'');
    } }} disabled={unknownEvmUnits||submitting||!asset&&(balances.loading||!!balances.error||(evm?balances.data?.balanceRaw==null:balances.data?.balanceSompi==null))}>Max</Button></div>}{all&&<p>The network fee is deducted automatically. Review shows the exact send amount; no change output is created.</p>}
 <div className="send-available"><span className="muted">Available</span><span>{asset ? assetBalance(asset)+' '+(asset.symbol??'') : balances.data ? evm ? (balances.data.balance ?? 'Unavailable')+' '+balances.data.nativeSymbol : balances.data.balanceSompi != null ? formatAmount(String(balances.data.balanceSompi), 8) + ' KAS' : 'Unavailable' : balances.loading ? 'Loading…' : 'Unavailable'}</span></div>{unknownEvmUnits&&<p>Token units are unavailable. Raw holdings are preserved. Refresh balances before sending.</p>}{evm&&asset&&<Button type="button" className="secondary" onClick={holdings.reload}>Refresh token balances</Button>}<ErrorBox error={balances.error}/><Card className="send-facts"><Details value={{ Network: account.network==='mainnet'?'Kaspa Layer 1':account.network==='testnet-10'?'Kaspa Testnet 10':account.network==='igra'?'Igra Network':'Kasplex zkEVM', Fee: evm ? 'Live RPC estimate' : 'Live node estimate', Signer: evm ? 'Native Rust EIP-155' : 'Shared Rust/WASM core' }}/></Card><Button className="full-action" disabled={unknownEvmUnits||kind === 'krc721' && !nftId}><Icon kind="shield"/>{compound ? 'Review UTXO compound' : evm?'Review transfer':kind==='kas'?'Review transaction':'Review Asset Transfer'}</Button></Form><ErrorBox error={error}/>
 {prepared && <Modal title="Review transfer" onClose={() => setPrepared(undefined)}><TransferReview prepared={prepared}/><Button onClick={() => { const id = prepared.id; setPrepared(undefined); void runPayment(evm?'evm.submit':'submit',{id}); }}>Continue to authorization</Button></Modal>}
 {(result||submitting) && <Modal title={resultTitle} presentation="page" onClose={() => submitting?navigate('wallet'):setResult(undefined)}>{submitting||result?.status==='pending'&&!transferNeedsContinuation(result)?<><TransactionProgress title={resultTitle} transactionId={result?.transactionId} message={submitting?'Authorizing and submitting the reviewed payment…':confirmationError?'The status source is unavailable. Retrying automatically; the saved transaction is preserved.':'Checking network confirmation automatically. No further authorization or new payment is needed.'}/><ErrorBox error={confirmationError}/></>:<><div className="swap-result-icon"><Icon kind={result?.status==='confirmed'?'check':'refresh'}/></div><h2 className="swap-result-title">{resultTitle}</h2>{result?.status==='reverted'&&<p>The network reverted this transfer. The asset was not transferred; a network fee may still have been charged.</p>}{result&&transferNeedsContinuation(result)&&<><p>The saved payment needs another step. Continue the same transaction; no replacement payment is created automatically.</p><Button disabled={submitting} onClick={()=>{setResult(undefined);void runPayment('resume');}}>Resume saved transaction</Button></>}<Card><Details value={result}/></Card></>}<Button className="full-action" onClick={() => navigate('wallet')}>Return to wallet</Button></Modal>}
 {scan && <Scan onValue={value => { try {
        const data = paymentQr(value, account.network);
        setTo(data.address);
        if (data.amount)
            setAmount(data.amount);
    }
    catch (e) {
        setError(e);
    } }} onClose={() => setScan(false)}/>}
 </>;
}
export function Receive() {
    const { account, refresh } = useWallet(), evm = ['kasplex', 'igra'].includes(account.network);
    const [mode, setMode] = useState('standard'), [error, setError] = useState<unknown>(), [address, setAddress] = useState<string | undefined>(evm ? undefined : account.address), [select, setSelect] = useState(false), [rotating, setRotating] = useState(false), [path, setPath] = useState(String(account.row.derivationPath ?? ''));
    const scope = kaspaAccountScope(account.wallet.kind,account.row,account.wallet.addresses),addresses=scope.addresses;
    useEffect(() => { let active = true; setError(undefined); if (evm) {
        setAddress(undefined);
        void wallet.call('wallet.deriveEvmAddress').then(r => { if (active)
            setAddress(r.address); }, e => { if (active)
            setError(e); });
    }
    else
        setAddress(account.address); return () => { active = false; }; }, [account.address, account.network, evm]);
    async function rotate() { if (rotating)
        return; setRotating(true); setError(undefined); try {
        if(!scope.canRotate)throw Error('Select the account primary address to rotate KAS receive addresses.');
        const row=await wallet.call('hd.rotate',{walletId:account.wallet.id});
        setAddress(await wallet.call('api.addressForNetwork', { address: row.address }));
        setPath(row.derivationPath);
        await refresh();
    }
    catch (e) {
        setError(e);
    }
    finally {
        setRotating(false);
    } }
    return <div className="receive-screen">{account.network === 'mainnet' && <Tabs values={[{ id: 'standard', label: 'Receive KAS' }, { id: 'p2sh', label: 'P2SH account' }]} value={mode} onChange={setMode}/>} {mode === 'p2sh' && account.network === 'mainnet' ? <P2sh key={account.wallet.id+':'+account.address+':'+account.network}/> : <>
 <h2 className="screen-title">Receive {account.network === 'igra' ? 'iKAS' : 'KAS'}</h2><p className="screen-description">{evm ? 'Share this address only for L2 payments and assets.' : account.network === 'testnet-10' ? 'Share this address for TN10 test KAS payments.' : 'Share this address for Kaspa mainnet payments.'}</p>
 {!evm && account.wallet.kind === 'mnemonic' && <Button className="receive-selector secondary" disabled={!scope.canRotate} onClick={() => setSelect(true)}><Icon kind="wallet"/><span className="grow"><strong>Receive address</strong><small>{path}</small></span><Icon kind="chevron"/></Button>}
 {address ? <PaymentRequest key={address} address={address} layer2={evm}/> : !error && <p role="status">Loading receive address…</p>}
 {!evm && account.wallet.kind === 'mnemonic' && <><Button className="secondary full-action" disabled={rotating||!scope.canRotate} onClick={() => void rotate()}><Icon kind="refresh"/>{rotating ? 'Please wait…' : 'Generate new receive address'}</Button>{!scope.canRotate&&<p className="muted">Select the account primary address to rotate KAS receive addresses.</p>}</>}
 <p className="receive-network-note muted">{evm ? 'Only send assets from the selected EVM network to this 0x address. Always verify the first and last characters.' : account.network === 'testnet-10' ? 'Only send TN10 test KAS to this kaspatest: address.' : account.wallet.kind === 'mnemonic' ? 'Rotated addresses are combined into one KAS account balance and activity history. Use the primary address for KRC20, KRC721, KNS and KCC20 assets while account-level asset spending remains under testing.' : 'Only send Kaspa mainnet assets to this address. Always verify the first and last characters.'}</p>
 </>}<ErrorBox error={error}/>
 {select && <Modal title="Receive addresses" onClose={() => setSelect(false)}><p>All addresses belong to the same recovery phrase.</p>{[...addresses].reverse().map(row => <Button key={row.address} className="asset-row" onClick={() => void wallet.call<string>('api.addressForNetwork', { address: row.address }).then(value => { setAddress(value); setPath(row.derivationPath); setSelect(false); }, setError)}><Icon kind="wallet"/><div className="grow"><strong>{row.index === 0 ? 'Primary address' : 'Receive address #' + row.index}</strong><p className="mono break">{row.derivationPath}</p><small className="break">{row.address}</small></div><span>{row.used ? 'Used' : 'Not checked'}</span></Button>)}</Modal>}
 </div>;
}
export function Activity({ embedded = false }: {
    embedded?: boolean;
}) {
    const { account } = useWallet();
    return ['kasplex', 'igra'].includes(account.network) ? <EvmActivity embedded={embedded}/> : <KaspaActivity embedded={embedded}/>;
}
function KaspaActivity({ embedded = false }: {
    embedded?: boolean;
}) {
    const { account, privacy } = useWallet(), [feed] = useState(() => accountActivity(account.wallet.id + ':' + account.network + ':' + account.address)), [limit, setLimit] = useState(feed.limit), [detail, setDetail] = useState<Row>(), [, setRevision] = useState(0), [tick, setTick] = useState(0);
    useEffect(() => { let active = true; const changed = () => { if (active)
        setRevision(n => n + 1); }; for (const source of ['KAS history', 'KRC20 history', 'KRON history', 'NFT/name history', 'Covenant history'])
        void feed.load(source, () => wallet.call('api.history', { source, limit }), changed); return () => { active = false; }; }, [feed, account.address, account.network, limit, tick]);
    const items = feed.snapshot().items, loading = feed.loading.size > 0;
    return <><div className="top-line">{!embedded && <h2>Activity</h2>}<Button className="icon secondary" onClick={() => setTick(t => t + 1)} aria-label="Refresh activity"><Icon kind="refresh"/></Button></div>{loading && <p role="status">Loading independent history sources…</p>}{[...feed.warnings].map(([source, error]) => <p className="muted" key={source}>{error}</p>)}{!loading && !items.length && !feed.warnings.size && <p className="empty">No activity returned by the current sources.</p>}<Card>{items.map((row, i) => <Button className="asset-row" key={i} onClick={() => setDetail(row)}><span className="nav-icon"><Icon kind={row.incoming ? 'receive' : 'send'}/></span><div className="grow"><strong className="break">{row.assetSymbol ?? 'KAS'}</strong><div>{row.operationLabel ?? row.type ?? (row.incoming ? 'Received' : 'Sent')}</div><small>{row.blockTime ? new Date(row.blockTime).toLocaleString() : 'Pending'}</small></div><span className="asset-value">{privacy ? '••••••' : row.displayAmount ?? row.amount ?? (row.amountSompi != null ? formatAmount(String(row.amountSompi), 8) : 'Unavailable')}</span></Button>)}</Card><Button className="secondary full-action" disabled={limit >= 1000} onClick={() => { feed.showMore(); setLimit(feed.limit); }}>Load more activity</Button>{detail && <TransactionDetail row={detail} onClose={() => setDetail(undefined)}/>}</>;
}
