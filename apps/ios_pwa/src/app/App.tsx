import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { AppContext, type AccountContext } from './context';
import { wallet, type Approval } from '../security/client';
import { applyTheme, themes, type Theme } from '../themes/tokens';
import { Button, Details, ErrorBox, Modal } from '../components/ui';
import { Onboarding } from '../features/onboarding';
import { Dashboard, Send, Receive, Activity } from '../features/wallet';
import { ApprovalAuthentication } from '../components/passkey';
import {LockScreen} from '../components/lock-screen';
import { Icon, type IconKind } from '../components/icon';
import {PullRefresh} from '../components/pull-refresh';
import {NavigationOrnament} from '../components/theme-ornaments';
import {CoreReview} from '../components/operation-review';
import {Brand} from '../components/brand';
import {NetworkPicker} from '../components/network-picker';
import {NexusBell} from '../components/nexus-bell';
import {checkPwaUpdate} from './update-check';
import {TransactionProgress} from '../components/transaction-progress';
import DappBrowser from '../features/dapp-browser';
import type {DappProgress} from '../walletconnect/session';
const WalletManager = lazy(() => import('../features/wallet-manager'));
const Explorer=lazy(()=>import('../features/explorer'));
const Swaps = lazy(() => import('../features/dex')), Settings = lazy(() => import('../features/settings')), Dapps = lazy(() => import('../features/dapps')), Markets = lazy(() => import('../features/markets'));
const Vaults = lazy(() => import('../features/vaults'));
type Question = {
    title: string;
    details: unknown;
    resolve: (v: boolean) => void;
};
export default function App({ initialPairing }: {
    initialPairing: string | null;
}) {
    const [starting, setStarting] = useState(true), [exists, setExists] = useState(false), [locked, setLocked] = useState(true), [account, setAccount] = useState<AccountContext>(), [path, setPath] = useState(location.hash.slice(2) || 'wallet'), [error, setError] = useState<unknown>(), [approval, setApproval] = useState<Approval>(), [question, setQuestion] = useState<Question>(), [hidden, setHidden] = useState(false), [update, setUpdate] = useState<ServiceWorkerRegistration>();
    const [preparation,setPreparation]=useState<{id:string;title:string;stage:string}>();
    const [dappProgress,setDappProgress]=useState<DappProgress>();
    const onDappStatus=useRef((event:Event)=>setDappProgress((event as CustomEvent<DappProgress|undefined>).detail)).current;
    const onDappError=useRef((event:Event)=>setError((event as CustomEvent).detail)).current;
    useEffect(()=>{const show=(e:Event)=>setPreparation((e as CustomEvent).detail),close=(e:Event)=>setPreparation(current=>current?.id===(e as CustomEvent).detail.id?undefined:current);wallet.addEventListener('preparation',show);wallet.addEventListener('preparation-closed',close);return()=>{wallet.removeEventListener('preparation',show);wallet.removeEventListener('preparation-closed',close);};},[]);
    async function cancelPreparation(){if(preparation)await wallet.call('operation.cancel',{id:preparation.id});}
    const [privacy, setPrivacy] = useState(localStorage.getItem('kaspire.react.privacy') === '1'), approvalQueue = useRef<Approval[]>([]), questionQueue = useRef<Question[]>([]), currentApproval = useRef<Approval | undefined>(undefined), currentQuestion = useRef<Question | undefined>(undefined);
    const pairing = useRef(initialPairing), sdk = useRef<typeof import('../walletconnect/session') | undefined>(undefined);
    const [showSubwallets,setShowSubwallets]=useState(localStorage.getItem('kaspire.react.subwallets')!=='0'),[automaticUpdates,setAutomaticUpdates]=useState(localStorage.getItem('kaspire.react.updateChecks')!=='0');
    useEffect(() => { const reset = () => { approvalQueue.current = []; currentApproval.current = undefined; setApproval(undefined); }; wallet.addEventListener('approval-reset', reset); return () => wallet.removeEventListener('approval-reset', reset); }, []);
    const navigate = (next: string) => { history.pushState(null, '', '#/' + next); setPath(next); document.querySelector('.app-content')?.scrollTo({ top: 0 }); };
    async function refresh() { const status = await wallet.call('wallet.status'); setExists(status.exists); setLocked(status.locked); if (status.locked) {
        setAccount(undefined);
        return;
    } const wallets = await wallet.call('wallet.listWallets'); if (wallets.length)
        setAccount(await wallet.call('context'));
    else
        setAccount(undefined); }
    function showNext() { const next = approvalQueue.current.shift(); currentApproval.current = next; setApproval(next); }
    function showQuestion() { const next = questionQueue.current.shift(); currentQuestion.current = next; setQuestion(next); }
    async function initDapps() {
        const module = await import('../walletconnect/session');
        sdk.current = module;
        module.dapps.removeEventListener('status',onDappStatus);module.dapps.addEventListener('status',onDappStatus);
        module.dapps.removeEventListener('error',onDappError);module.dapps.addEventListener('error',onDappError);
        setDappProgress(module.dapps.status());
        module.dapps.configure((title, details) => new Promise(resolve => { const q = { title, details, resolve }; questionQueue.current.push(q); if (!currentQuestion.current)
            showQuestion(); }));
        if (pairing.current) {
            const uri = pairing.current;
            pairing.current = null;
            await module.dapps.pair(uri);
        }
        else if (await wallet.call('wallet.store.read', { key: 'walletconnect.sdk.react.v1' }))
            await module.dapps.start();
    }
    useEffect(() => {
        const theme = localStorage.getItem('kaspire.react.theme') as Theme;
        applyTheme(theme in themes ? theme : 'midnight');
        wallet.autoLockMinutes = Number(localStorage.getItem('kaspire.react.autolock') ?? 15);
        const onLocked = () => { setLocked(true); setAccount(undefined); currentApproval.current = undefined; approvalQueue.current = []; setApproval(undefined); currentQuestion.current?.resolve(false); for (const q of questionQueue.current)
            q.resolve(false); questionQueue.current = []; currentQuestion.current = undefined; setQuestion(undefined); sdk.current?.dapps.stop(); };
        const onApproval = (e: Event) => { approvalQueue.current.push((e as CustomEvent).detail); if (!currentApproval.current)
            showNext(); };
        const onContext = () => { sdk.current?.dapps.stop();currentQuestion.current?.resolve(false);for(const q of questionQueue.current)q.resolve(false);questionQueue.current=[];currentQuestion.current=undefined;setQuestion(undefined);void refresh().then(initDapps).catch(setError); };
        const visibility = (event?: Event) => { const value = event?.type === 'pagehide' || document.visibilityState === 'hidden'; setHidden(value); if(event?.type==='pagehide'){void wallet.endSession().catch(setError);return;}void wallet.lifecycle(value).then(() => { if (!value)
            void sdk.current?.dapps.resume(true).catch(setError); }).catch(setError); };
        const activity = (e: Event) => { if (e.isTrusted) {
            wallet.touch();
            document.documentElement.dataset.inputModality=e.type==='keydown'?'keyboard':'pointer';
        } };
        const pop = () => setPath(location.hash.slice(2) || 'wallet');
        wallet.addEventListener('locked', onLocked);
        wallet.addEventListener('approval', onApproval);
        wallet.addEventListener('context', onContext);
        document.addEventListener('visibilitychange', visibility);
        window.addEventListener('pagehide', visibility);
        window.addEventListener('pageshow', visibility);
        window.addEventListener('popstate', pop);
        document.addEventListener('pointerdown', activity, { passive: true });
        document.addEventListener('keydown', activity);
        const timer = setInterval(() => { if (document.visibilityState === 'visible')
            void wallet.lifecycle(false).catch(setError); }, 10000);
        void wallet.start().then(refresh).catch(setError).finally(() => setStarting(false));
        if ('serviceWorker' in navigator)
            void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).then(reg => { if (!reg)
                return; if (reg.waiting)
                setUpdate(reg); reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', () => { if (reg.waiting && navigator.serviceWorker.controller)
                setUpdate(reg); })); if(localStorage.getItem('kaspire.react.updateChecks')!=='0')void reg.update().catch(()=>{/* Manual Settings checks expose update errors without blocking the wallet. */}); }).catch(setError);
        return () => { clearInterval(timer);sdk.current?.dapps.removeEventListener('status',onDappStatus);sdk.current?.dapps.removeEventListener('error',onDappError);wallet.removeEventListener('locked', onLocked); wallet.removeEventListener('approval', onApproval); wallet.removeEventListener('context', onContext); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('pagehide', visibility); window.removeEventListener('pageshow', visibility); window.removeEventListener('popstate', pop); document.removeEventListener('pointerdown', activity); document.removeEventListener('keydown', activity); };
    }, []);
    async function ready() { wallet.touch(); await refresh(); await initDapps(); }
    async function answer(approved: boolean, password = '') {
        const current = currentApproval.current;
        if (!current)
            return;
        try {
            await wallet.answerApproval(current.id, approved, password);
            showNext();
        }
        catch (e) {
            setError(e);
            showNext();
        }
    }
    if (starting)
        return <LockScreen starting error={error}/>;
    if (locked && exists)
        return <LockScreen onReady={ready} error={error} onUpdate={update?()=>activateUpdate().catch(setError):undefined}/>;
    if (!account)
        return <><ErrorBox error={error}/><Onboarding exists={exists} onReady={ready}/></>;
    async function activateUpdate() { if (currentApproval.current || currentQuestion.current || preparation)
        throw Error('Finish or reject the open request before updating.'); const waiting=update?.waiting;if(!waiting)throw Error('No prepared iOS update is available. Check for updates first.');await wallet.lock(); const onChange = () => location.reload(); navigator.serviceWorker.addEventListener('controllerchange', onChange, { once: true }); waiting.postMessage({ type: 'ACTIVATE_SAFE' }); }
    async function checkUpdate(){if(!('serviceWorker' in navigator))throw Error('PWA updates require Service Worker support.');const reg=await checkPwaUpdate(navigator.serviceWorker);setUpdate(reg.waiting?reg:undefined);return !!reg.waiting;}
    const page = path.split('?')[0], title = page === 'wallet' ? 'Kaspire' : page === 'agora' ? 'K-Agora' : page === 'nexus' ? 'Nexus Offers' : page === 'browser' ? 'dApp Browser' : page[0].toUpperCase() + page.slice(1);
    return <AppContext value={{ account, refresh, navigate, privacy, setPrivacy: v => { setPrivacy(v); localStorage.setItem('kaspire.react.privacy', v ? '1' : '0'); },showSubwallets,setShowSubwallets:v=>{setShowSubwallets(v);localStorage.setItem('kaspire.react.subwallets',v?'1':'0');},updates:{available:!!update,automatic:automaticUpdates,setAutomatic:v=>{setAutomaticUpdates(v);localStorage.setItem('kaspire.react.updateChecks',v?'1':'0');},check:checkUpdate,activate:activateUpdate} }}><div className="app-shell" key={account.wallet.id + account.network + account.address + account.epoch}>
 {page==='explorer'?<Suspense fallback={<p role="status">Loading Explorer…</p>}><Explorer/></Suspense>:page==='vaults'?<Suspense fallback={<p role="status">Loading Kaspire Covenant Vaults…</p>}><Vaults banner={update&&<aside className="app-update-banner" role="status" aria-label="Kaspire update available"><Icon kind="update"/><div><strong>Kaspire update available</strong><span>A new version is ready to install.</span></div><Button className="secondary" disabled={!!approval||!!question||!!preparation} onClick={()=>void activateUpdate().catch(setError)} aria-label="Update Kaspire">Update</Button></aside>}/></Suspense>:<><PullRefresh header={<>{update&&<aside className="app-update-banner" role="status" aria-label="Kaspire update available"><Icon kind="update"/><div><strong>Kaspire update available</strong><span>A new version is ready to install.</span></div><Button className="secondary" disabled={!!approval||!!question||!!preparation} onClick={()=>void activateUpdate().catch(setError)} aria-label="Update Kaspire">Update</Button></aside>}<header className={'app-header'+(page==='wallet'?' home-header':'')}>
 {page !== 'wallet' && <Button className="icon icon-action" aria-label="Back to wallet" onClick={() => navigate('wallet')}><Icon kind="back"/></Button>}
 <h1>{page === 'wallet' ? <Brand/> : title}</h1>
 {page!=='wallets'&&<><Button className="icon icon-action" aria-label="Manage wallets" onClick={() => navigate('wallets')}><Icon kind="wallet"/></Button><NetworkPicker value={account.network} onChange={value=>void wallet.call('context.set',{network:value}).then(async()=>{await refresh();await sdk.current?.dapps.changed('networkChanged',value);},setError)}/>{page==='wallet'&&account.network==='mainnet'&&<NexusBell/>}</>}
 </header></>}><ErrorBox error={error}/><Suspense fallback={<p role="status">Loading {title}…</p>}>{page === 'wallet' ? <Dashboard /> : page === 'wallets' ? <WalletManager key={path}/> : page === 'send' ? <Send key={path}/> : page === 'receive' ? <Receive /> : page === 'activity' ? <Activity /> : page === 'swap' ? <Swaps /> : page === 'settings' ? <Settings /> : page === 'browser' ? <DappBrowser onAgora={()=>navigate('agora')} onSwaps={()=>navigate('swap')}/> : page === 'pair' ? <Dapps /> : <Markets key={page} section={page}/>}</Suspense></PullRefresh>
 {page!=='wallets'&&<nav className="bottom-nav" aria-label="Wallet navigation">{[['wallet', 'wallet', 'Wallet'], ['send', 'send', 'Send'], ['receive', 'qr', 'Receive'], ['settings', 'settings', 'Settings']].map(([route, icon, label]) => <Button key={route} aria-current={page === route ? 'page' : undefined} onClick={() => navigate(route)}><span className="nav-icon"><Icon kind={icon as IconKind}/></span><span className="nav-label">{label}</span></Button>)}<NavigationOrnament/></nav>}</>}</div>
 {approval && <Modal title={approval.title} onClose={() => void answer(false)}><CoreReview review={approval.review}/>{approval.operation === 'confirm' ? <div className="actions"><Button className="secondary" onClick={() => void answer(false)}>Reject</Button><Button onClick={() => void answer(true)}>Continue</Button></div> : <ApprovalAuthentication key={approval.id} approval={approval} onAnswered={showNext} onReject={() => answer(false)}/>}</Modal>}
 {question && <Modal title={question.title} onClose={() => { question.resolve(false); showQuestion(); }}><Details value={question.details}/><div className="actions"><Button className="secondary" onClick={() => { question.resolve(false); showQuestion(); }}>Reject</Button><Button onClick={() => { question.resolve(true); showQuestion(); }}>Approve connection</Button></div></Modal>}
 {preparation && <Modal title={preparation.title} onClose={()=>void cancelPreparation().catch(setError)}><progress aria-label="Preparing payment"/><p role="status">{preparation.stage}</p><p>Nothing is signed or sent until you approve the transaction review.</p><Button className="secondary" onClick={()=>void cancelPreparation().catch(setError)}>Cancel preparation</Button></Modal>}
 {dappProgress&&!approval&&!question&&!preparation&&<Modal title={dappProgress.title} onClose={()=>sdk.current?.dapps.dismiss(dappProgress.id)}>{dappProgress.complete?<p role="status">{dappProgress.message}</p>:<TransactionProgress title={dappProgress.title} message={dappProgress.message}/>}<Button className="secondary" onClick={()=>sdk.current?.dapps.dismiss(dappProgress.id)}>{dappProgress.complete?'Continue':'Keep connection in background'}</Button></Modal>}
 {hidden && <div className="suspended-cover"><h1>Kaspire</h1></div>}
 </AppContext>;
}
