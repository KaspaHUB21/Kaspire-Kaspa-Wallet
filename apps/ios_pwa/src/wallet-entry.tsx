import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './app/App';
import {SensitiveLifecycle} from './components/sensitive-lifecycle';
import './themes/app.css';
import './themes/flutter-parity.css';
import './themes/recovery.css';
import './themes/screens.css';
import './themes/hub21.css';
import './themes/neptune.css';
import './themes/cosmic.css';
import './themes/paperwhite.css';
import './themes/lock-screen.css';
import './themes/explorer.css';
import './themes/vaults.css';
// Pairing secrets are consumed by the wallet service from memory only. Never
// propagate them into Android download URLs, telemetry, referrers or errors.
const url=new URL(location.href),pairing=url.searchParams.get('uri');
if(pairing){url.searchParams.delete('uri');history.replaceState(null,'',url.pathname+url.search+url.hash);}
if(pairing)sessionStorage.removeItem('kaspire-react-pairing');
class WalletErrorBoundary extends React.Component<{children:React.ReactNode},{failed:boolean}>{
 state={failed:false};static getDerivedStateFromError(){return {failed:true};}
 render(){return this.state.failed?<main className="locked"><h1>Kaspire could not continue</h1><p>Your encrypted wallet and saved transactions remain preserved. Close Kaspire and reopen it. Do not clear website data.</p></main>:this.props.children;}
}
createRoot(document.getElementById('root')!).render(<WalletErrorBoundary><SensitiveLifecycle/><App initialPairing={pairing}/></WalletErrorBoundary>);
