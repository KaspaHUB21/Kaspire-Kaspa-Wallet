import QRCode from "qrcode";
import {currencies} from '../shared/displayCurrency';
import {lockedTokenLabel} from '../shared/tokenAmount';
import {mountSidePanel} from './sidePanel';
import {ActivityFeed} from '../shared/activityFeed';
import {startSidePanelApprovals} from './sidePanelApprovals';
import type {PanelApproval} from '../background/sidePanelApprovals';
import {agoraChooser, openNftMarket, nftImageFallback} from "./nftMarket";
import {openNexus,mountNexusBell} from './nexus';
import {openDexSelection} from './kronDex';
import {openKasseal} from './kasseal';
import {openSharedDex} from './dex';
import {sellPresets,showDexMetrics,covenantTradePanel,covenantSwapReview,covenantSwapConfirmation} from './dexPresentation';
import {openCovenantVaults} from './covenantVaults';
import {openP2sh, receiveModeTabs} from './p2sh';
import { sortedAssets, assetTicker, sameAsset } from "../shared/assetPresentation";
import {operationDeadline} from '../shared/operationDeadline';
import {dotkMarketPauseNotice, dotkMarketPauseTitle, dotkMarketWritesPaused, mergeDotkOffers} from '../shared/dotkMarketPolicy';
import {mergeRocketAssets} from '../background/kasparocket';
const root = document.querySelector<HTMLElement>("#app")!;
document.documentElement.classList.toggle('side-panel', location.pathname === '/sidepanel.html');
// This port lets the background distinguish an open wallet UI from a closed
// popup. It is security-relevant only for the "Immediately" auto-lock mode.
const walletUiLifetime = chrome.runtime.connect({ name: "wallet-ui-lifetime" });
void walletUiLifetime;
type View =
  | "home"
  | "wallets"
  | "watch"
  | "create-wallet"
  | "import-seed"
  | "import-key"
  | "rename"
  | "remove"
  | "settings"
  | "display"
  | "security"
  | "network"
  | "address-book"
  | "contact"
  | "my-wallets"
  | "backups"
  | "receive"
  | "activity"
  | "pending-reveal"
  | "swap"
  | "vaults"
  | "marketplace";
let view: View = "home";
let status: any;
let snapshot: any;
let context: any = {};
const chromeWebStoreUrl =
  "https://chromewebstore.google.com/detail/kaspire-wallet/ldjonnkfjmcingabncepnibledcanmoe";
let storeUpdateRequest: Promise<any> | null = null;

async function rawCommand(name: string, values: Record<string, unknown> = {}) {
  // Holdings discovery is a paced read across the whole catalogue, not a
  // signing review. Keep its progressive listener alive beyond 30 seconds.
  const holdings = name === 'assetCategory' && ['kcc20','kforge','kasforge'].includes(String(values.category));
  const dotkRead = ['dotkMarketOffers', 'dotkMarketStatus', 'dotkMarketNames'].includes(name);
  let timer: number | undefined;
  try {
    const response = await Promise.race([
      chrome.runtime.sendMessage({
        channel: "wallet",
        command: name,
        ...values,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                holdings
                  ? "Some covenant balances are still loading. Already found assets remain visible. Please retry."
                  : dotkRead
                    ? "The dot.k data source is taking too long. Already found listings remain visible. Refresh to retry."
                    : "The secure review did not respond within 30 seconds. Try again.",
              ),
            ),
          holdings || dotkRead ? 120_000 : 30_000,
        ) as unknown as number;
      }),
    ]);
    if (!response)
      throw new Error("Kaspire background service did not return a response.");
    if (response.error)
      throw Object.assign(new Error(response.error.message), response.error);
    return response.result;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
function persistentCommand(name: string, values: Record<string, unknown> = {}, signal?: AbortSignal) {
  return new Promise<any>((resolve, reject) => {
    const port = chrome.runtime.connect({ name: "wallet-operation" });
    let finished = false;
    const kcc20 = name === 'prepareAsset' && values.kind === 'kcc20';
    const long = name==='dex' || name.startsWith('kasseal') || name.startsWith('kronDex') || name.toLowerCase().includes('rocket') || name.startsWith('covenantVault') || name.startsWith('p2sh') || ["resumeInscription", "nftMarketOperation", "confirmPreparedAsset", "resumeKcc20Plan"].includes(name);
    const deadline = operationDeadline(() => {
      if(finished)return;
      finished=true; signal?.removeEventListener('abort',abort); port.disconnect();
      reject(new Error(kcc20
        ? 'KCC20 verification paused. This preparation signed no transaction. Previously approved consolidations remain saved; resume them instead of approving the same step again.'
        : name.startsWith('kronDex')
          ? 'Swap interrupted. Check for a saved swap before starting another trade.'
          : 'The secure operation did not respond within '+(long?'10 minutes':'45 seconds')+'. Try again.'));
    },kcc20?90_000:long?600_000:45_000,kcc20?300_000:long?600_000:45_000);
    const close=()=>{finished=true;deadline.close();signal?.removeEventListener('abort',abort);port.disconnect();};
    const abort=()=>{if(!finished){close();reject(new Error('The account view was closed. Saved payments remain preserved.'));}};
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted){abort();return;}
    port.onMessage.addListener(response=>{
      if(finished)return;
      if(response?.progress) {
        if(kcc20)deadline.progress();
        if(name==='dex'||name.startsWith('p2sh'))document.dispatchEvent(new CustomEvent('kaspire-operation-progress',{detail:response.progress}));
        const button=document.querySelector<HTMLButtonElement>(kcc20?'#review, #confirm-asset':['confirmPreparedAsset','resumeKcc20Plan'].includes(name)?'#confirm-asset, .warning-box button':'#review');
        if(button)button.textContent=response.progress;
        const reveal=document.querySelector<HTMLElement>('#reveal-progress');
        if(reveal)reveal.textContent=response.progress;
        return;
      }
      close();
      response?.error?reject(Object.assign(new Error(response.error.message),response.error)):resolve(response?.result);
    });
    port.onDisconnect.addListener(()=>{
      signal?.removeEventListener('abort',abort);
      if(!finished){finished=true;deadline.close();reject(new Error(chrome.runtime.lastError?.message??'Kaspire background operation was interrupted.'));}
    });
    port.postMessage({channel:'wallet',command:name,...values});
  });
}
function esc(input: any) {
  const node = document.createElement("span");
  node.textContent = String(input ?? "");
  return node.innerHTML;
}
function value(id: string) {
  return (
    document.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)
      ?.value ?? ""
  ).trim();
}
function short(input: string | null) {
  return input ? `${input.slice(0, 11)}…${input.slice(-6)}` : "No wallet";
}
function fmt(input: number, digits = 8) {
  return Number(input || 0).toLocaleString("en-US", {
    maximumFractionDigits: digits,
  });
}
function tokenAmount(raw: string, decimals: number) {
  const input = String(raw ?? "0").padStart(decimals + 1, "0");
  const whole = (decimals ? input.slice(0, -decimals) : input).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ",",
  );
  const fraction = decimals ? input.slice(-decimals).replace(/0+$/g, "") : "";
  return fraction ? `${whole}.${fraction}` : whole;
}
function rawAmount(input: string, decimals: number) {
  const [whole, fraction = ""] = input.split(".");
  if (fraction.length > decimals)
    throw new Error(`This asset supports at most ${decimals} decimals.`);
  return `${whole}${fraction.padEnd(decimals, "0")}`.replace(/^0+(?=\d)/, "");
}
async function copy(text: string, message = "Copied") {
  await navigator.clipboard.writeText(text);
  toast(message);
}
function toast(message: string, error = false) {
  const item = document.createElement("div");
  item.className = `toast ${error ? "toast-error" : ""}`;
  item.textContent = message;
  document.body.append(item);
  setTimeout(() => item.remove(), 2200);
}
function download(content: string, name: string) {
  const url = URL.createObjectURL(
    new Blob([content], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
const caseWords: Record<string, string> = {
  KAS: "KAS",
  KASPA: "Kaspa",
  KRC20: "KRC20",
  "KRC-20": "KRC-20",
  KRC721: "KRC721",
  "KRC-721": "KRC-721",
  KCC20: "KCC20",
  KNS: "KNS",
  NFT: "NFT",
  NFTS: "NFTs",
  UTXO: "UTXO",
  UTXOS: "UTXOs",
  HUB21: "HUB21",
  BIP39: "BIP39",
  "BIP-39": "BIP-39",
  TN10: "TN10",
  TX: "TX",
  ID: "ID",
  DAPPS: "dApps",
  DAPP: "dApp",
  ...Object.fromEntries(currencies.map(code=>[code,code])),
};
function classicCase(container: HTMLElement) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.parentElement?.closest(
      "[data-preserve-case], #fiat, .wallet-select b, .wallet-card-main b, .my-wallet b, .receive h1, .token-detail h1, .token-detail > p, .token-detail > strong, .token-logo, .asset-icon, .nft-screen h1, .nft-preview h2, #asset-select, .kns-chips, .receipt-details b, .detail-row b, .detail-section b, .activity-row strong, .activity-row b, .activity-row small, .tx-detail-head b, code, pre",
    )) continue;
    const text = node.textContent ?? "";
    if (!/[A-Z]/.test(text) || text !== text.toUpperCase()) continue;
    node.textContent = text
      .toLowerCase()
      .replace(
        /[a-z0-9]+(?:-[a-z0-9]+)*/g,
        (word, index) =>
          caseWords[word.toUpperCase()] ??
          word[0]!.toUpperCase() + word.slice(1),
      );
  }
}
function ticker(input: unknown) {
  return assetTicker(input);
}
function eyeIcon(hidden = false) {
  return `<svg class="ui-symbol" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.7"/>${hidden ? '<path d="m4 4 16 16"/>' : ""}</svg>`;
}
function lockIcon() {
  return '<svg class="ui-symbol" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15" r="1"/></svg>';
}
function copyIcon() {
  return '<svg class="ui-symbol" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="11" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2"/></svg>';
}
function settingsIcon() {
  return '<svg class="ui-symbol" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 3-.6 2.2-1.7 1L4.5 6 2 10l1.6 1.6v1.8L2 15l2.5 4 2.2-.2 1.7 1L9 22h5l.6-2.2 1.7-1 2.2.2 2.5-4-1.6-1.6v-1.8L21 10l-2.5-4-2.2.2-1.7-1L14 3Z"/><circle cx="11.5" cy="12.5" r="3.2"/></svg>';
}
function agoraIcon() {
  return '<svg class="ui-symbol agora-symbol" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20h18M5 17h14M6 9h12M7 9v8m3-8v8m4-8v8m3-8v8M4 9l8-5 8 5"/></svg>';
}
function swapIcon() {
  return '<svg class="ui-symbol" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4"/></svg>';
}
function vaultIcon() {
  return '<svg class="ui-symbol" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="13" cy="12" r="4"/><path d="M13 8v8m-4-4h8M6 7v3m0 4v3"/></svg>';
}
function storeUpdateStatus() {
  storeUpdateRequest ??= rawCommand("storeUpdateStatus").catch(() => ({
    installedVersion: chrome.runtime.getManifest().version,
    status: "unavailable",
  }));
  return storeUpdateRequest;
}
function attachStoreBrand(button: HTMLButtonElement) {
  let request = 0;
  const show = async () => {
    const current = ++request;
    button.classList.add("show-verification");
    const panel = button.querySelector<HTMLElement>(".brand-verification")!;
    panel.innerHTML = `<b>Kaspire ${esc(chrome.runtime.getManifest().version)}</b><small>Checking the live Chrome Web Store release…</small>`;
    const result = await storeUpdateStatus();
    if (current !== request || !button.isConnected) return;
    const detail = result.status === "update_available"
      ? `Chrome Web Store ${esc(result.availableVersion ?? "update")} is available.`
      : result.status === "no_update"
        ? "Installed version is current in the Chrome Web Store."
        : result.status === "throttled"
          ? "Chrome recently checked for a published update."
          : "Live Web Store update status is currently unavailable.";
    panel.innerHTML = `<b>Kaspire ${esc(result.installedVersion)}</b><small>${detail}</small><em>Open Chrome Web Store</em>`;
  };
  const hide = () => {
    request++;
    button.classList.remove("show-verification");
  };
  button.addEventListener("mouseenter", show);
  button.addEventListener("focus", show);
  button.addEventListener("mouseleave", hide);
  button.addEventListener("blur", hide);
  button.addEventListener("click", () => chrome.tabs.create({ url: chromeWebStoreUrl }));
}
function attachAddressVerification(
  button: HTMLButtonElement,
  address: string | Promise<string>,
) {
  const addressRequest = Promise.resolve(address);
  const panel = document.createElement("span");
  panel.className = "address-verification";
  panel.setAttribute("role", "tooltip");
  panel.setAttribute("aria-hidden", "true");
  panel.hidden = true;
  let request = 0;
  const show = async () => {
    const current = ++request;
    panel.innerHTML = `<b>What you see is what you copy</b><code>Loading full address…</code>`;
    panel.hidden = false;
    panel.setAttribute("aria-hidden", "false");
    button.classList.add("show-verification");
    const full = await addressRequest.catch(() => "Address unavailable");
    if (current !== request || panel.hidden || !button.isConnected) return;
    panel.innerHTML = "";
    const heading = document.createElement("b");
    heading.textContent = "What you see is what you copy";
    const code = document.createElement("code");
    code.textContent = full;
    panel.append(heading, code);
  };
  const hide = () => {
    request++;
    button.classList.remove("show-verification");
    panel.hidden = true;
    panel.setAttribute("aria-hidden", "true");
  };
  button.append(panel);
  button.addEventListener("mouseenter", show);
  button.addEventListener("focus", show);
  button.addEventListener("mouseleave", hide);
  button.addEventListener("blur", hide);
  button.addEventListener("click", hide);
  button.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  });
}
function shell(content: string, title = "KASPIRE", back = false) {
  root.innerHTML = `<main class="app natural-case"><header class="top">${back ? '<button id="back" class="icon" aria-label="Back">‹</button>' : '<button id="brand-store" class="brand-store" aria-label="Kaspire version and Chrome Web Store"><img src="kaspire-icon.png" alt="Kaspire"><span class="brand-verification" role="tooltip"></span></button>'}<b>${esc(title)}</b>${status && !status.locked ? `<button id="top-lock" class="icon top-lock" aria-label="Lock Kaspire" title="Lock Kaspire">${lockIcon()}</button>` : '<span></span>'}</header>${content}</main>`;
  classicCase(root);
  enhanceForms(root);
  if(status&&!status.locked){
    const selected=root.querySelector('.send-screen')?'send':root.querySelector('.receive')?'receive':root.querySelector('.settings,.form-page')?'settings':'wallet';
    const nav=document.createElement('nav');nav.className='cosmic-nav';nav.setAttribute('aria-label','Wallet navigation');
    const svg=(path:string)=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
    nav.innerHTML=[['wallet','Wallet',svg('M4 5h14v3H4v12h16V8H4V5Zm10 7h6v5h-6v-5Zm2 2h1')],['send','Send',svg('M12 21V3M5 10l7-7 7 7')],['receive','Receive',svg('M12 3v18m-7-7 7 7 7-7')],['settings','Settings',settingsIcon()]].map(([id,label,icon])=>`<button type="button" data-cosmic-nav="${id}" ${id===selected?'aria-current="page"':''}>${icon}<span>${label}</span></button>`).join('');
    root.querySelector('main')?.append(nav);nav.querySelectorAll<HTMLButtonElement>('button').forEach(button=>button.onclick=()=>{const action=button.dataset.cosmicNav;if(action==='send'){if(isL2())sendEvm();else send({kind:'kas'});}else{view=action==='wallet'?'home':action==='receive'?'receive':'settings';void render();}});
  }
  const balance = root.querySelector(".balance-card");
  if (balance) balance.insertAdjacentHTML("beforeend", '<span class="neptune-slogan" aria-hidden="true">Deeper<br>Stronger<br>Freer ♡</span><span class="neptune-orb" aria-hidden="true"><img src="themes/neptune/orb.png" alt=""><img class="orb-logo" src="kaspire-icon.png" alt=""></span>');
  if(balance)balance.insertAdjacentHTML('beforeend','<span class="cosmic-planet" aria-hidden="true"><img src="themes/cosmic/planet-cutout.png" alt=""></span>');
  root.querySelector(".dashboard")?.insertAdjacentHTML("beforeend", '<span class="neptune-footer" aria-hidden="true">─ ☽ ☽ ─ ♆ ─ ☾ ☾ ─<small>— KASPA LIVES —</small></span>');
  mountPendingReveal();
  mountPendingCompound();
  if(status&&!status.locked&&status.network==='mainnet') {
    const lock=root.querySelector<HTMLButtonElement>('#top-lock');
    if(lock){const wrapper=document.createElement('span');wrapper.className='nexus-header-actions';lock.replaceWith(wrapper);wrapper.innerHTML='<button id="nexus-bell" class="icon" aria-label="Nexus Offers notifications" title="Nexus Offers notifications"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M9 21h6"/></svg><span class="nexus-count"></span></button>';wrapper.append(lock);mountNexusBell(nexusHooks(),root);}
  }
  mountSidePanel(root, toast);
  document.querySelector<HTMLButtonElement>("#top-lock")?.addEventListener("click", async () => {
    await command("lock");
    view = "home";
    await render();
  });
  const brand = document.querySelector<HTMLButtonElement>("#brand-store");
  if (brand) attachStoreBrand(brand);
  document
    .querySelector<HTMLButtonElement>("#back")
    ?.addEventListener("click", () => {
      view =
        view === "wallets" || view === "settings" || view === "home" || view === 'swap' || view === 'vaults'
          ? "home"
          : (context.returnView ??
            (view === "contact" || view === "my-wallets"
              ? "address-book"
              : "settings"));
      context = {};
      void render();
    });
}

function enhanceForms(container: HTMLElement) {
  const textWalker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let textNode: Node | null;
  while ((textNode = textWalker.nextNode())) {
    if (textNode.textContent?.toLowerCase().includes("vault password")) {
      textNode.textContent = textNode.textContent.replace(/vault password/gi, (match) =>
        match[0] === "V" ? "Wallet password" : "wallet password",
      );
    }
  }
  container.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((input) => {
    if (input.parentElement?.classList.contains("password-field")) return;
    const wrapper = document.createElement("span");
    wrapper.className = "password-field";
    input.parentNode!.insertBefore(wrapper, input);
    wrapper.append(input);
    const reveal = document.createElement("button");
    reveal.type = "button";
    reveal.className = "password-eye";
    reveal.setAttribute("aria-label", "Show password");
    reveal.innerHTML = eyeIcon(true);
    reveal.onclick = () => {
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      reveal.innerHTML = eyeIcon(showing);
      reveal.setAttribute("aria-label", showing ? "Show password" : "Hide password");
      input.focus();
    };
    wrapper.append(reveal);
  });
  container.querySelectorAll<HTMLInputElement>("input").forEach((input) => {
    if (["recipient", "wallet-address", "address", "first-watch-address"].includes(input.id)) {
      input.addEventListener("paste", (event) => {
        const pasted = event.clipboardData?.getData("text/plain");
        if (pasted == null) return;
        event.preventDefault();
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        input.setRangeText(pasted.trim(), start, end, "end");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      const scope = input.closest<HTMLElement>(".form, .verify-grid, section") ?? container;
      const submit = scope.querySelector<HTMLButtonElement>(
        '#submit, #save, #continue, #review, button[type="submit"]',
      );
      if (!submit || submit.disabled) return;
      event.preventDefault();
      submit.click();
    });
  });
}

let renderGeneration=0;
async function render(expectedRoot?:Element|null) {
  const generation=++renderGeneration,next=await command("status");
  if(generation!==renderGeneration || expectedRoot!==undefined&&root.firstElementChild!==expectedRoot)return;
  status=next;
  document.documentElement.dataset.theme = status.settings?.theme ?? "midnight";
  if (!status.hasVault) return onboarding();
  if (status.locked) return unlock();
  if (status.recoveryVerified === false)
    return recovery(await command("pendingRecovery"));
  if (view === "home") return home();
  if (view === 'swap') return openDexSelection({command, shell, address:()=>String(status.selectedAddress)}, status.network, () => void rocketMarketplace());
  if (view === 'vaults') return openCovenantVaults({command, shell, address:()=>String(status.selectedAddress), network:()=>String(status.network)});
  if (view === "pending-reveal") return pendingReveal();
  if (view === "wallets") return wallets();
  if (
    view === "watch" ||
    view === "create-wallet" ||
    view === "import-seed" ||
    view === "import-key" ||
    view === "rename"
  )
    return walletForm();
  if (view === "remove") return removeWallet();
  if (view === "settings") return settings();
  if (view === "display" || view === "security" || view === "backups")
    return settingsDetail();
  if (view === "network") return network();
  if (view === "address-book") return addressBook();
  if (view === "contact") return contactForm();
  if (view === "my-wallets") return myWallets();
  if (view === "receive") return receive();
  if (view === "activity") return activity();
  if (view === "marketplace") return marketplace();
}

function legacyOnboarding(initialMode: "create" | "seed" | "key" = "create") {
  let mode: "create" | "seed" | "key" = initialMode,
    count = 24;
  const paint = () => {
    shell(
      `<section class="onboard"><p class="eyebrow">KASPIRE BROWSER WALLET</p><h1>${mode === "create" ? "Create a secure wallet" : mode === "seed" ? "Import recovery words" : "Import private key"}</h1><div class="segmented"><button data-mode="create" class="${mode === "create" ? "active" : ""}">Create</button><button data-mode="seed" class="${mode === "seed" ? "active" : ""}">Seed</button><button data-mode="key" class="${mode === "key" ? "active" : ""}">Private key</button></div><div class="form">${mode === "seed" ? `<div class="word-count"><button data-count="12" class="${count === 12 ? "active" : ""}">12 words</button><button data-count="24" class="${count === 24 ? "active" : ""}">24 words</button></div><div class="seed-grid">${seedFields(count)}</div><label>BIP-39 passphrase <small>optional</small><input id="passphrase" type="password"></label>` : ""}${mode === "key" ? '<label>Wallet name<input id="wallet-name" value="Imported key"></label><label>Private key<input id="private-key" type="password" maxlength="64"></label>' : mode === "create" ? '<label>BIP-39 passphrase <small>optional</small><input id="passphrase" type="password"></label>' : ""}<label>Vault password<input id="password" type="password" minlength="12"></label><label>Confirm password<input id="password-confirm" type="password" minlength="12"></label><button id="submit">${mode === "create" ? "CREATE WALLET" : mode === "seed" ? "IMPORT WALLET" : "IMPORT PRIVATE KEY"}</button><p id="error" class="error"></p></div></section>`,
    );
    document.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach(
      (button) =>
        (button.onclick = () => {
          mode = button.dataset.mode as typeof mode;
          paint();
        }),
    );
    document.querySelectorAll<HTMLButtonElement>("[data-count]").forEach(
      (button) =>
        (button.onclick = () => {
          count = Number(button.dataset.count);
          paint();
        }),
    );
    if (mode === "seed") wireSeed();
    document.querySelector<HTMLButtonElement>("#submit")!.onclick =
      async () => {
        try {
          const password = value("password");
          if (password !== value("password-confirm"))
            throw new Error("Passwords do not match.");
          if (password.length < 12)
            throw new Error("Use at least 12 characters.");
          if (mode === "key")
            await command("createPrivateKey", {
              password,
              privateKey: value("private-key"),
              name: value("wallet-name"),
            });
          else {
            const result = await command(
              mode === "create" ? "create" : "import",
              {
                password,
                passphrase: value("passphrase"),
                words: mode === "seed" ? readSeed(count) : "",
              },
            );
            if (mode === "create" && result.recoveryPhrase)
              return recovery(result.recoveryPhrase);
          }
          view = "home";
          await render();
        } catch (error) {
          document.querySelector("#error")!.textContent = (
            error as Error
          ).message;
        }
      };
  };
  paint();
}
function seedFields(count: number, words: string[] = []) {
  return Array.from(
    { length: count },
    (_, index) =>
      `<label class="seed-word"><span>${index + 1}</span><input data-word="${index}" value="${esc(words[index] ?? "")}" spellcheck="false"><div class="suggestions"></div></label>`,
  ).join("");
}
function wireSeed() {
  document.querySelectorAll<HTMLInputElement>("[data-word]").forEach(
    (input) =>
      (input.oninput = async () => {
        input.value = input.value.toLowerCase().replace(/[^a-z]/g, "");
        const typed = input.value;
        const result = await command("mnemonicWordStatus", {
          phrase: typed,
        });
        if (input.value !== typed) return;
        input.classList.toggle(
          "invalid",
          Boolean(typed && result.invalidWords.length),
        );
        const box =
          input.parentElement!.querySelector<HTMLElement>(".suggestions")!;
        box.innerHTML =
          typed.length >= 3
            ? result.suggestions
                .slice(0, 5)
                .map((word: string) => `<button type="button">${word}</button>`)
                .join("")
            : "";
        box.querySelectorAll("button").forEach(
          (button) =>
            (button.onclick = () => {
              input.value = button.textContent ?? "";
              input.classList.remove("invalid");
              box.innerHTML = "";
              document
                .querySelector<HTMLInputElement>(
                  `[data-word="${Number(input.dataset.word) + 1}"]`,
                )
                ?.focus();
            }),
        );
      }),
  );
}
function readSeed(count: number) {
  const words = Array.from({ length: count }, (_, index) =>
    document
      .querySelector<HTMLInputElement>(`[data-word="${index}"]`)!
      .value.trim(),
  );
  if (words.some((word) => !word))
    throw new Error(`Enter all ${count} recovery words.`);
  return words.join(" ");
}
function recovery(phrase: string) {
  const words = phrase.split(" ");
  shell(
    `<section class="onboard recovery"><p class="eyebrow">RECOVERY PHRASE</p><h1>Write these words down.</h1><p class="warning-box">Never photograph, copy or share these words.</p><div class="seed-grid read-only">${seedFields(words.length, words)}</div><button id="verify">I SAVED IT OFFLINE</button><button id="cancel-recovery" class="outline">CANCEL</button><p id="recovery-error" class="error"></p></section>`,
  );
  document
    .querySelectorAll<HTMLInputElement>("[data-word]")
    .forEach((input) => (input.readOnly = true));
  document.querySelector<HTMLButtonElement>("#verify")!.onclick = () =>
    challenge(words);
  document.querySelector<HTMLButtonElement>("#cancel-recovery")!.onclick =
    async () => {
      try {
        await command("cancelPendingRecovery");
        context = {};
        view = "home";
        await render();
      } catch (error) {
        document.querySelector("#recovery-error")!.textContent = (
          error as Error
        ).message;
      }
    };
}
function challenge(words: string[]) {
  const indexes = new Set<number>();
  while (indexes.size < 3)
    indexes.add(
      (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % words.length,
    );
  const chosen = [...indexes].sort((a, b) => a - b);
  shell(
    `<section class="onboard"><p class="eyebrow">VERIFY BACKUP</p><h1>Confirm three words.</h1><div class="verify-grid">${chosen.map((index) => `<label>Word ${index + 1}<input data-check="${index}"></label>`).join("")}</div><button id="finish">VERIFY & CONTINUE</button><p id="error" class="error"></p></section>`,
    "VERIFY SEED",
    true,
  );
  document.querySelector<HTMLButtonElement>("#finish")!.onclick = async () => {
    try {
      await command("verifyRecovery", {
        checks: chosen.map((index) => ({
          index,
          word: document.querySelector<HTMLInputElement>(
            `[data-check="${index}"]`,
          )!.value,
        })),
      });
      view = "home";
      await render();
    } catch (error) {
      document.querySelector("#error")!.textContent = (error as Error).message;
    }
  };
}
function unlock() {
  shell(
    `<section class="unlock"><img class="hero-logo" src="kaspire-icon.png" alt=""><p class="eyebrow">WELCOME BACK</p><h1>Unlock Kaspire</h1><div class="form"><label>Wallet password<input id="password" type="password" autocomplete="current-password" autofocus></label><button id="submit">UNLOCK WALLET</button><p id="error" class="error"></p></div></section>`,
  );
  document.querySelector<HTMLButtonElement>("#submit")!.onclick = async () => {
    try {
      await command("unlock", { password: value("password") });
      if (view !== "pending-reveal") view = "home";
      await render();
    } catch (error) {
      document.querySelector("#error")!.textContent = (error as Error).message;
    }
  };
  const password = document.querySelector<HTMLInputElement>("#password")!;
  password.focus({ preventScroll: true });
  requestAnimationFrame(() => password.focus({ preventScroll: true }));
  setTimeout(() => password.focus({ preventScroll: true }), 50);
}

function home() {
  const selected = status.addresses.find(
    (item: any) => item.address === status.selectedAddress,
  );
  shell(
    `<section class="dashboard"><div class="wallet-head"><div class="wallet-brand"><button id="wallets" class="wallet-select"><img src="kaspire-icon.png" alt=""><span><b>${esc(selected?.name ?? "Wallet")}</b><small id="active-address">${short(status.selectedAddress)}</small></span></button><button id="copy-main-address" class="copy-main" title="Verify and copy wallet address" aria-label="Verify and copy wallet address">${copyIcon()}</button></div><div class="head-buttons"><button id="network" class="pill" title="Switch network" aria-label="Switch network">● ${networkLabel()} <span aria-hidden="true">⌄</span></button><button id="settings" class="icon" aria-label="Settings" title="Settings">${settingsIcon()}</button></div></div><section class="balance-card"><p>TOTAL BALANCE</p><strong id="balance">— ${status.network === "igra" ? "iKAS" : "KAS"}</strong><small id="fiat"></small><button id="privacy" class="eye" aria-label="${status.settings.hideBalances ? "Show balances" : "Hide balances"}">${eyeIcon(status.settings.hideBalances)}</button></section><div class="quick-actions ${isL2() ? "four" : "six"}"><button id="send"><b>↑</b><span>SEND</span></button><button id="receive"><b>↓</b><span>RECEIVE</span></button><button id="activity"><b>≡</b><span>ACTIVITY</span></button>${isL2() ? "" : `<button id="swap"><b>${swapIcon()}</b><span>SWAP</span></button><button id="vaults"><b>${vaultIcon()}</b><span>VAULTS</span></button>`}<button id="marketplace"><b>${agoraIcon()}</b><span>K-AGORA</span></button></div><section class="assets"><div class="section-title"><h2>ASSETS & NAMES</h2><span id="asset-count"></span></div><div id="asset-list"><div class="loading">Loading assets…</div></div></section><button id="app-promo" class="app-promo">Kaspire is even better in the app!<span>›</span></button></section>`,
  );
  document.querySelector<HTMLButtonElement>("#wallets")!.onclick = () =>
    go("wallets");
  const mainCopy = document.querySelector<HTMLButtonElement>("#copy-main-address")!;
  const mainAddress = isL2()
    ? command("evmAddress")
    : Promise.resolve(status.selectedAddress);
  attachAddressVerification(mainCopy, mainAddress);
  mainCopy.onclick = async () =>
    copy(await mainAddress, "Wallet address copied");
  document.querySelector<HTMLButtonElement>("#network")!.onclick = chooseNetwork;
  document.querySelector<HTMLButtonElement>("#settings")!.onclick = () =>
    go("settings");
  document.querySelector<HTMLButtonElement>("#privacy")!.onclick = async () => {
    await command("setSettings", {
      settings: { hideBalances: !status.settings.hideBalances },
    });
    await render();
  };
  document.querySelector<HTMLButtonElement>("#send")!.onclick = () =>
    isL2() ? sendEvm() : send({ kind: "kas" });
  document.querySelector<HTMLButtonElement>("#receive")!.onclick = () =>
    go("receive");
  document.querySelector<HTMLButtonElement>("#activity")!.onclick = () =>
    go("activity");
  document.querySelector<HTMLButtonElement>('#swap')?.addEventListener('click', () => go('swap'));
  document.querySelector<HTMLButtonElement>('#vaults')?.addEventListener('click', () => go('vaults'));
  document.querySelector<HTMLButtonElement>("#marketplace")!.onclick = () =>
    go("marketplace");
  document.querySelector<HTMLButtonElement>("#app-promo")!.onclick = () =>
    chrome.tabs.create({ url: "https://kaspire.kaslab.space/" });
  document.querySelector('#asset-count')?.insertAdjacentHTML('afterend','<button id="wallet-refresh" class="icon" aria-label="Refresh wallet" title="Refresh wallet">↻</button>');
  document.querySelector<HTMLButtonElement>('#wallet-refresh')!.onclick=async()=>{
    const button=document.querySelector<HTMLButtonElement>('#wallet-refresh')!;
    button.disabled=true;try{await loadHome(true);}finally{if(button.isConnected)button.disabled=false;}
  };
  void loadHome((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming|undefined)?.type==='reload');
}

function mountPendingCompound() {
  const pendingPlan=status?.pendingKcc20Plan;
  const expected=status?.kcc20AbortKey;
  if(status?.network!=='mainnet'||status?.locked)return;
  const host=root.querySelector('.dashboard, .send-screen');
  if(!host || host.querySelector('.pending-kcc20-card'))return;
  function addAbort(card: HTMLElement, resume: HTMLButtonElement) {
    if(!expected)return;
    const abort=document.createElement('button');
    abort.type='button';abort.className='outline';abort.textContent='Abort saved KCC20 transfer';
    resume.after(abort);
    abort.onclick=()=>{
      if(!card.isConnected||resume.disabled)return;
      const dialog=document.createElement('dialog');dialog.className='vault-dialog';
      dialog.innerHTML='<section class="review-card vault-panel" data-preserve-case><h2>Abort saved KCC20 transfer?</h2><p>This permanently deletes the saved transfer from this browser. It cannot undo any transaction already sent to Kaspa. If the old payment went through, paying again can charge you twice.</p><div class="vault-actions"><button type="button" class="outline" autofocus>Keep transfer</button><button type="button">Abort transfer</button></div><p class="error" role="alert"></p></section>';
      const [keep,discard]=Array.from(dialog.querySelectorAll<HTMLButtonElement>('button'));
      const close=()=>{observer.disconnect();dialog.close();dialog.remove();};
      const observer=new MutationObserver(()=>{if(!card.isConnected)close();});
      observer.observe(root,{childList:true,subtree:true});
      keep!.onclick=close;
      dialog.oncancel=(event)=>{event.preventDefault();if(!discard!.disabled)close();};
      discard!.onclick=async()=>{
        discard!.disabled=keep!.disabled=resume.disabled=abort.disabled=true;
        try {
          await command('abortKcc20Transfer',{expected});
          close();
          if(!card.isConnected)return;
          view='home';
          await render();
        } catch(e) {
          if(dialog.isConnected)dialog.querySelector('.error')!.textContent=(e as Error).message;
          discard!.disabled=keep!.disabled=resume.disabled=abort.disabled=false;
        }
      };
      document.body.append(dialog);dialog.showModal();
    };
  }
  if(pendingPlan) {
    const card=document.createElement('section');card.className='warning-box pending-kcc20-card';
    card.innerHTML='<h2>Approved KCC20 payment plan saved</h2><p>'+esc(`${pendingPlan.nextStep}/${pendingPlan.transactions.length} transactions confirmed. Continue sends only the exact already-approved transactions, without another signature. The recipient is paid by the final transaction.`)+'</p><button>Continue KCC20 transfer</button><p class="error"></p>';
    host.prepend(card);
    addAbort(card,card.querySelector('button')!);
    card.querySelector('button')!.onclick=async()=>{
      const button=card.querySelector('button')!;button.disabled=true;
      try{const result=await persistentCommand('resumeKcc20Plan');kaspaTransactionReceipt(result,{kind:'kcc20',recipient:result.operation.recipient,amount:result.operation.displayAmount,symbol:result.operation.ticker});}
      catch(e){card.querySelector('.error')!.textContent=(e as Error).message;button.disabled=false;}
    };
    return;
  }
  if(!status?.pendingKcc20Compound)return;
  const card=document.createElement('section');card.className='warning-box pending-kcc20-card';
  card.innerHTML='<h2>KCC20 transfer not completed</h2><p>Self-compound confirmation is pending. The recipient has NOT been paid. Continue with a fresh fee review; this does not automatically authorize a payment.</p><button>Continue KCC20 transfer</button><p class="error"></p>';
  if(status.pendingKcc20Compound.finalPayment)card.querySelector('p')!.textContent='Final payment confirmation is pending. Continue to check the existing transaction; no duplicate payment will be created.';
  host.prepend(card);
  addAbort(card,card.querySelector('button')!);
  card.querySelector('button')!.onclick=async()=>{
    const button=card.querySelector('button')!;button.disabled=true;
    try {
      if(status.pendingKcc20Compound.finalPayment) {
        const result=await command('recoverKcc20Payment');
        kaspaTransactionReceipt(result,{kind:'kcc20',recipient:result.operation.recipient,amount:result.operation.displayAmount,symbol:result.operation.ticker});
      } else assetTransferReview(await persistentCommand('prepareAsset',status.pendingKcc20Compound));
    }
    catch(e){card.querySelector('.error')!.textContent=(e as Error).message;button.disabled=false;}
  };
}

function mountPendingReveal() {
  if (!status?.pendingInscription) return;
  const host = root.querySelector(".dashboard, .send-screen");
  if (!host) return;
  const card = document.createElement("section");
  card.className = "pending-reveal-card warning-box";
  card.innerHTML = `<h2>Pending asset reveal</h2><p>Your transfer commit is saved. Complete its reveal before starting another asset transfer.</p><button id="open-pending-reveal" type="button">Resume reveal</button>`;
  const actions = host.querySelector(".quick-actions");
  if (actions) actions.after(card);
  else host.prepend(card);
  card.querySelector<HTMLButtonElement>("button")!.onclick = () => {
    context.returnView = "home";
    void go("pending-reveal");
  };
}

function pendingReveal(lastError = "") {
  const pending = status.pendingInscription;
  if (!pending) {
    view = "home";
    return home();
  }
  const operation = pending.operation ?? {};
  const entry = status.addresses.find((item: any) => item.address === operation.sender);
  const symbol = operation.kind === "kns"
    ? operation.domainName || operation.assetId || "KNS"
    : ticker(operation.ticker || operation.kind);
  shell(
    `<section class="transaction-detail pending-reveal-screen"><p class="eyebrow">Transfer commit saved</p><h1>Resume asset reveal</h1><p class="info-box">The commit is already on-chain. Review and confirm the final reveal to complete this transfer.</p><section class="detail-section">${detailRow("Asset", symbol)}${operation.tokenId ? detailRow("Token ID", operation.tokenId) : ""}${operation.displayAmount ? detailRow("Amount", operation.displayAmount) : ""}${detailRow("Wallet", entry?.name || operation.sender)}${detailRow("Sender", operation.sender)}${detailRow("Recipient", operation.recipient)}${detailRow("Commit transaction", pending.commitTransactionId)}${pending.commitFeeSompi != null ? detailRow("Commit fee", sompiLabel(pending.commitFeeSompi)) : ""}</section><button id="resume-reveal">${status.network === "mainnet" ? "Resume reveal" : "Switch to Layer 1 and resume"}</button><p id="reveal-progress" role="status"></p><p id="reveal-error" class="error">${esc(lastError)}</p></section>`,
    "Pending reveal",
    true,
  );
  document.querySelector<HTMLButtonElement>("#resume-reveal")!.onclick = async () => {
    const button = document.querySelector<HTMLButtonElement>("#resume-reveal")!;
    const progress = document.querySelector<HTMLElement>("#reveal-progress")!;
    const error = document.querySelector<HTMLElement>("#reveal-error")!;
    button.disabled = true;
    error.textContent = "";
    progress.textContent = "Looking for the committed output…";
    try {
      if (status.network !== "mainnet") await command("setNetwork", { network: "mainnet" });
      status = await command("status");
      if (status.locked) return void await render();
      const result = await command("resumeInscription");
      status = await command("status");
      kaspaTransactionReceipt(result, { kind: operation.kind, symbol, recipient: operation.recipient, amount: operation.displayAmount });
    } catch (reason) {
      error.textContent = (reason as Error).message;
      progress.textContent = "Your commit remains saved. You can retry the reveal.";
      button.disabled = false;
    }
  };
}
function isL2() { return status.network === "kasplex" || status.network === "igra"; }
function networkLabel() { return status.network === "mainnet" ? "LAYER 1" : status.network === "testnet-10" ? "TN10" : status.network === "kasplex" ? "KASPLEX" : "IGRA"; }
function chooseNetwork() {
  const overlay = document.createElement("div"); overlay.className = "kaspire-modal";
  overlay.innerHTML = `<section class="recipient-sheet"><div class="sheet-title"><h2>Select network</h2><button id="close-network" class="icon">×</button></div>${[["mainnet","Layer 1"],["testnet-10","TN10 Testnet"],["kasplex","Kasplex L2"],["igra","Igra L2"]].map(([id,name]) => `<button class="recipient-row" data-network="${id}"><span>●</span><span><b>${name}</b><small>${id === status.network ? `Selected${id === "mainnet" ? " · Kaspa Mainnet" : ""}` : id === "mainnet" ? "Kaspa Mainnet · L1 assets" : "Switch network"}</small></span></button>`).join("")}</section>`;
  document.body.append(overlay); overlay.querySelector<HTMLButtonElement>("#close-network")!.onclick=()=>overlay.remove();
  overlay.querySelectorAll<HTMLButtonElement>("[data-network]").forEach(button => button.onclick=async()=>{await command("setNetwork",{network:button.dataset.network});overlay.remove();await render();});
}
async function legacyLoadHome() {
  try {
    const [core, market] = await Promise.all([
      command("coreSnapshot"),
      command("market").catch(() => null),
    ]);
    snapshot = {
      ...core,
      assets: { tokens: [], domains: [], krc721: [], kcc20: [] },
    };
    if (!document.querySelector("#balance")) return;
    document.querySelector("#balance")!.textContent = status.settings
      .hideBalances
      ? "•••• KAS"
      : `${fmt(core.balanceKas)} KAS`;
    document.querySelector("#fiat")!.textContent =
      market && !status.settings.hideBalances
        ? `≈ ${(core.balanceKas * market.kasUsd * market.rate).toLocaleString(undefined, { style: "currency", currency: market.currency })} · ${core.utxoCount} UTXOs`
        : `${core.utxoCount} UTXOs`;
    const assets = await command("assetsSnapshot");
    if (!document.querySelector("#asset-list")) return;
    snapshot = { ...core, assets };
    const items = [
      ...(assets.tokens ?? []).map((raw: any) => ({
        kind: "krc20",
        symbol: raw.symbol,
        label: "KRC-20",
        balance: tokenAmount(raw.raw_balance, raw.decimals),
        raw,
      })),
      ...(assets.krc721 ?? []).map((raw: any) => ({
        kind: "krc721",
        symbol: raw.symbol,
        label: "KRC-721 NFT",
        balance: String(raw.balance ?? 1),
        raw,
      })),
      ...(assets.domains ?? []).map((raw: any) => ({
        kind: "kns",
        symbol: raw.name,
        label: "KNS name",
        balance: "",
        raw,
      })),
      ...(assets.kcc20 ?? []).map((raw: any) => ({
        kind: "kcc20",
        symbol: raw.symbol,
        label: "KCC20",
        balance: tokenAmount(raw.rawBalance, raw.decimals),
        raw,
      })),
    ];
    document.querySelector("#asset-count")!.textContent = String(items.length);
    document.querySelector("#asset-list")!.innerHTML = items.length
      ? items
          .map(
            (item: any, index: number) =>
              `<button class="asset-row" data-asset="${index}"><span class="asset-icon">${esc(item.symbol.slice(0, 2))}</span><span><b>${esc(item.symbol)}</b><small>${item.label}</small></span><strong>${status.settings.hideBalances ? "••••" : esc(item.balance)}</strong><i>›</i></button>`,
          )
          .join("")
      : '<div class="empty">No assets or names found.</div>';
    document
      .querySelectorAll<HTMLButtonElement>("[data-asset]")
      .forEach(
        (button) =>
          (button.onclick = () =>
            assetDetail(items[Number(button.dataset.asset)])),
      );
  } catch (error) {
    if (document.querySelector("#asset-list"))
      document.querySelector("#asset-list")!.innerHTML =
        `<p class="error">${esc((error as Error).message)}</p>`;
  }
}
function legacyAssetDetail(asset: any) {
  if (asset.kind !== "krc20") return send(asset);
  shell(
    `<section class="token-detail"><div id="token-image" class="token-logo">${esc(asset.symbol.slice(0, 2))}</div><h1>${esc(asset.symbol)}</h1><p>${esc(asset.balance)} ${esc(asset.symbol)}</p><div class="price-grid"><div><small>Floor price</small><b id="floor-kas">Loading…</b><span id="floor-usd"></span></div><div><small>Balance value</small><b id="value-kas">Loading…</b><span id="value-usd"></span></div></div><button id="send-token">SEND ASSET</button><button id="explorer" class="outline">CHECK ON EXPLORER</button></section>`,
    "TOKEN DETAILS",
    true,
  );
  document.querySelector<HTMLButtonElement>("#send-token")!.onclick = () =>
    send(asset);
  void command("tokenMarket", {
    tokenId: String(asset.raw.token_id ?? asset.symbol).replace(/^krc20-/, ""),
    symbol: asset.symbol,
  }).then((market) => {
    const balance = Number(asset.balance.replaceAll(",", ""));
    document.querySelector("#floor-kas")!.textContent =
      market.priceKas == null ? "Unavailable" : `${fmt(market.priceKas)} KAS`;
    document.querySelector("#floor-usd")!.textContent =
      market.priceUsd == null ? "" : `$${fmt(market.priceUsd)}`;
    document.querySelector("#value-kas")!.textContent =
      market.priceKas == null
        ? "Unavailable"
        : `${fmt(market.priceKas * balance)} KAS`;
    document.querySelector("#value-usd")!.textContent =
      market.priceUsd == null ? "" : `$${fmt(market.priceUsd * balance)}`;
    document.querySelector<HTMLButtonElement>("#explorer")!.onclick = () =>
      chrome.tabs.create({ url: market.explorerUrl });
  });
}
function legacySend(asset: any) {
  const owned =
    asset.kind === "krc20"
      ? (snapshot?.assets?.tokens ?? [])
      : asset.kind === "krc721"
        ? (snapshot?.assets?.krc721 ?? [])
        : asset.kind === "kns"
          ? (snapshot?.assets?.domains ?? [])
          : asset.kind === "kcc20"
            ? (snapshot?.assets?.kcc20 ?? [])
            : [];
  shell(
    `<section class="send-screen"><p class="eyebrow">SEND</p><h1>${asset.kind === "kas" ? "Send KAS" : `Send ${esc(asset.symbol ?? asset.kind.toUpperCase())}`}</h1><div class="form">${asset.kind !== "kas" ? `<label>Asset<select id="asset-select">${owned.map((item: any, index: number) => `<option value="${index}" ${item === asset.raw ? "selected" : ""}>${esc(item.symbol ?? item.name)}</option>`).join("")}</select></label>` : ""}<label>Address / KNS / .k name<input id="recipient" list="recipients"></label>${asset.kind === "krc721" ? '<label>Token ID<input id="token-id"></label>' : ""}${["kas", "krc20", "kcc20"].includes(asset.kind) ? `<label>Amount<div class="amount"><input id="amount" inputmode="decimal" placeholder="0.00"><button id="max">MAX</button></div></label><small class="available">Available: ${esc(asset.balance ?? (snapshot ? `${fmt(snapshot.balanceKas)} KAS` : "—"))}</small>` : ""}<section class="tx-meta"><span>Network</span><b>${status.network === "mainnet" ? "Kaspa Layer 1" : "Kaspa TN10"}</b><span>Fee</span><b>Live node estimate</b><span>Signer</span><b>Rusty Kaspa v2.1.0</b></section><button id="review">REVIEW TRANSFER</button><p id="error" class="error"></p></div>${recipients()}</section>`,
    "SEND",
    true,
  );
  const amount = document.querySelector<HTMLInputElement>("#amount");
  if (amount)
    amount.oninput = () => {
      amount.value =
        amount.value
          .replace(",", ".")
          .replace(/[^\d.]/g, "")
          .match(/^\d*(?:\.\d{0,8})?/)?.[0] ?? "";
    };
  document
    .querySelector<HTMLButtonElement>("#max")
    ?.addEventListener("click", () => {
      if (amount)
        amount.value =
          asset.kind === "kas"
            ? String(snapshot?.balanceKas ?? 0)
            : String(asset.balance ?? 0);
    });
  document.querySelector<HTMLButtonElement>("#review")!.onclick = async () => {
    const reviewButton = document.querySelector<HTMLButtonElement>("#review")!;
    reviewButton.disabled = true;
    reviewButton.textContent = "Preparing secure review…";
    try {
      const recipient = value("recipient");
      let result;
      if (asset.kind === "kas") {
        const input = value("amount");
        if (!/^\d+(\.\d{1,8})?$/.test(input))
          throw new Error("Enter a valid amount.");
        const [whole, fraction = ""] = input.split(".");
        result = await command("sendKas", {
          recipient,
          amountSompi: Number(`${whole}${fraction.padEnd(8, "0")}`),
        });
      } else {
        const selected = owned[Number(value("asset-select"))] ?? asset.raw;
        let amountValue = value("amount");
        if (["krc20", "kcc20"].includes(asset.kind))
          amountValue = rawAmount(amountValue, Number(selected.decimals ?? 8));
        result = await command("sendAsset", {
          kind: asset.kind,
          to: recipient,
          ticker: selected.symbol,
          amount: amountValue,
          tokenId: value("token-id"),
          assetId: selected.asset_id,
          covenantId: selected.covenantId,
        });
      }
      kaspaTransactionReceipt(result, {
        kind: asset.kind,
        recipient,
        amount: value("amount"),
        symbol: asset.symbol ?? "KAS",
      });
    } catch (error) {
      document.querySelector("#error")!.textContent = (error as Error).message;
    }
  };
}
function recipients() {
  const items = [
    ...status.addresses.filter((item: any) => item.receiveRotation !== true).map((item: any) => ({
      name: `My wallet · ${item.name}`,
      address: item.address,
    })),
    ...status.contacts,
  ];
  return `<datalist id="recipients">${items.map((item: any) => `<option value="${esc(item.address)}">${esc(item.name)}</option>`).join("")}</datalist>`;
}

function walletCard(item: any) {
  return `<article class="wallet-card ${item.watchOnly ? "watch-card" : ""}" data-select="${esc(item.address)}"><div class="wallet-type">${item.watchOnly ? "◉ WATCH WALLET" : "◆ SIGNING WALLET"}</div><div class="wallet-card-main"><span class="wallet-symbol">${item.watchOnly ? "◎" : "▣"}</span><span><b>${esc(item.name)}</b><small>${esc(item.path)}</small><button class="copy-wallet" data-copy="${esc(item.address)}">${short(item.address)} ⧉</button></span></div><div class="wallet-card-actions"><button class="mini rename-wallet" data-address="${esc(item.address)}">RENAME</button><button class="mini danger-outline remove-wallet" data-address="${esc(item.address)}">REMOVE</button></div></article>`;
}
function wallets() {
  const signing = status.addresses.filter(
    (item: any) =>
      !item.watchOnly && item.receiveRotation !== true && (status.settings.showSubwallets || item.index === 0),
  );
  const watches = status.addresses.filter((item: any) => item.watchOnly);
  shell(
    `<section class="wallets-screen"><p class="eyebrow">KASPIRE WALLETS</p><h1>Wallets</h1><h2>SIGNING WALLETS</h2><div class="wallet-list">${signing.map(walletCard).join("") || '<div class="empty">No signing wallets.</div>'}</div><h2>WATCH WALLETS</h2><div class="wallet-list">${watches.map(walletCard).join("") || '<div class="empty">No watch wallets stored.</div>'}</div><div class="wallet-actions"><button id="subwallet">＋ SUBWALLET</button><button id="account">＋ ACCOUNT</button><button id="create-wallet" class="outline">＋ CREATE WALLET</button><button id="seed" class="outline">IMPORT 12 / 24 WORDS</button><button id="key" class="outline">IMPORT PRIVATE KEY</button><button id="watch" class="outline">ADD WATCH WALLET</button></div></section>`,
    "WALLETS",
    true,
  );
  document.querySelectorAll<HTMLElement>("[data-select]").forEach(
    (card) =>
      (card.onclick = async (event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        await command("select", { address: card.dataset.select });
        view = "home";
        await render();
      }),
  );
  document
    .querySelectorAll<HTMLButtonElement>("[data-copy]")
    .forEach((button) => {
      const address = button.dataset.copy ?? "";
      attachAddressVerification(button, address);
      button.onclick = () => copy(address, "Address copied");
    });
  document.querySelectorAll<HTMLButtonElement>(".rename-wallet").forEach(
    (button) =>
      (button.onclick = () => {
        context = { address: button.dataset.address, returnView: "wallets" };
        go("rename");
      }),
  );
  document.querySelectorAll<HTMLButtonElement>(".remove-wallet").forEach(
    (button) =>
      (button.onclick = () => {
        context = { address: button.dataset.address, returnView: "wallets" };
        go("remove");
      }),
  );
  document.querySelector<HTMLButtonElement>("#watch")!.onclick = () =>
    go("watch");
  document.querySelector<HTMLButtonElement>("#create-wallet")!.onclick = () =>
    go("create-wallet");
  document.querySelector<HTMLButtonElement>("#seed")!.onclick = () =>
    go("import-seed");
  document.querySelector<HTMLButtonElement>("#key")!.onclick = () =>
    go("import-key");
  document.querySelector<HTMLButtonElement>("#subwallet")!.onclick =
    async () => {
      try {
        await command("addSubwallet");
        await render();
      } catch (error) {
        toast((error as Error).message, true);
      }
    };
  document.querySelector<HTMLButtonElement>("#account")!.onclick = async () => {
    try {
      await command("addAccount");
      await render();
    } catch (error) {
      toast((error as Error).message, true);
    }
  };
}
function walletForm() {
  const mode = view,
    current = status.addresses.find(
      (item: any) => item.address === context.address,
    ),
    countState = { count: 12 };
  const title =
    mode === "watch"
      ? "Add watch wallet"
      : mode === "create-wallet"
        ? "Create a secure wallet"
      : mode === "import-seed"
        ? "Import recovery words"
        : mode === "import-key"
          ? "Import private key"
          : "Rename wallet";
  shell(
    `<section class="form-page"><p class="eyebrow">${mode === "watch" ? "WATCH ONLY" : "KASPIRE WALLET"}</p><h1>${title}</h1>${mode === "watch" ? '<p class="info-box">Watch wallets display public balances and assets, but cannot sign or spend.</p>' : mode === "create-wallet" ? '<p class="info-box">Choose 12 or 24 recovery words. An optional BIP-39 passphrase creates a separate wallet and cannot be recovered from the words alone.</p>' : ""}<div class="form"><label>Wallet name<input id="wallet-name" value="${esc(current?.name ?? (mode === "watch" ? "Watch wallet" : mode === "create-wallet" ? `Wallet ${status.addresses.filter((item: any) => !item.watchOnly && item.account === 0 && item.index === 0).length + 1}` : mode === "import-key" ? "Imported key" : "Imported wallet"))}"></label>${mode === "watch" ? '<label>Kaspa address, name.kas or name.k<input id="wallet-address" placeholder="kaspa:… / name.kas / name.k"></label>' : mode === "import-key" ? '<label>Private key<input id="private-key" type="password" maxlength="64"></label><label>Vault password<input id="vault-password" type="password"></label>' : mode === "import-seed" ? `<div class="word-count"><button data-count="12" class="active">12 words</button><button data-count="24">24 words</button></div><div id="seed-grid" class="seed-grid">${seedFields(12)}</div><label>BIP-39 passphrase <small>optional</small><input id="passphrase" type="password"></label><label>Vault password<input id="vault-password" type="password"></label>` : mode === "create-wallet" ? '<div class="word-count"><button data-count="12" class="active">12 words</button><button data-count="24">24 words</button></div><label>Vault password<input id="vault-password" type="password" autocomplete="current-password"></label><label class="toggle-row"><span>Use BIP39 passphrase</span><input id="use-passphrase" type="checkbox"></label><label id="passphrase-field" style="display:none">BIP39 passphrase<input id="passphrase" type="password" autocomplete="off"><small>This cannot be recovered from the seed words.</small></label>' : ""}<button id="save">${mode === "rename" ? "SAVE NAME" : mode === "watch" ? "ADD WATCH WALLET" : mode === "create-wallet" ? "CREATE WALLET" : "IMPORT WALLET"}</button><p id="error" class="error"></p></div></section>`,
    title.toUpperCase(),
    true,
  );
  if (mode === "import-seed" || mode === "create-wallet") {
    if (mode === "import-seed") wireSeed();
    document.querySelectorAll<HTMLButtonElement>("[data-count]").forEach(
      (button) =>
        (button.onclick = () => {
          countState.count = Number(button.dataset.count);
          if (mode === "import-seed")
            document.querySelector("#seed-grid")!.innerHTML = seedFields(
              countState.count,
            );
          document
            .querySelectorAll("[data-count]")
            .forEach((item) =>
              item.classList.toggle(
                "active",
                (item as HTMLElement).dataset.count ===
                  String(countState.count),
              ),
            );
          if (mode === "import-seed") wireSeed();
        }),
    );
    if (mode === "create-wallet") {
      const passphraseToggle =
        document.querySelector<HTMLInputElement>("#use-passphrase")!;
      const passphraseField =
        document.querySelector<HTMLElement>("#passphrase-field")!;
      passphraseToggle.onchange = () => {
        passphraseField.style.display = passphraseToggle.checked
          ? "block"
          : "none";
        if (!passphraseToggle.checked)
          document.querySelector<HTMLInputElement>("#passphrase")!.value = "";
      };
    }
  }
  document.querySelector<HTMLButtonElement>("#save")!.onclick = async () => {
    try {
      if (mode === "watch")
        await command("addWatch", {
          name: value("wallet-name"),
          address: value("wallet-address"),
        });
      else if (mode === "import-key")
        await command("addPrivateKey", {
          name: value("wallet-name"),
          privateKey: value("private-key"),
          password: value("vault-password"),
        });
      else if (mode === "import-seed")
        await command("addMnemonic", {
          name: value("wallet-name"),
          words: readSeed(countState.count),
          passphrase: value("passphrase"),
          password: value("vault-password"),
        });
      else if (mode === "create-wallet") {
        const result = await command("addGeneratedMnemonic", {
          name: value("wallet-name"),
          wordCount: countState.count,
          passphrase: document.querySelector<HTMLInputElement>(
            "#use-passphrase",
          )?.checked
            ? value("passphrase")
            : "",
          password: value("vault-password"),
        });
        context = {};
        return recovery(result.recoveryPhrase);
      }
      else
        await command("rename", {
          address: context.address,
          name: value("wallet-name"),
        });
      context = {};
      view = "wallets";
      await render();
    } catch (error) {
      document.querySelector("#error")!.textContent = (error as Error).message;
    }
  };
}
function removeWallet() {
  const item = status.addresses.find(
    (entry: any) => entry.address === context.address,
  );
  const removesEntireWallet =
    item &&
    !item.watchOnly &&
    (item.path === "private-key" ||
      (item.account === 0 && item.change === 0 && item.index === 0));
  shell(
    `<section class="confirm-page"><div class="confirm-icon">!</div><h1>Remove ${esc(item?.name ?? "wallet")}?</h1><p>${item?.watchOnly ? "This removes only the watch-wallet entry." : removesEntireWallet ? "This removes the signing wallet and every account or subwallet derived from it. Verify your offline recovery backup first." : "This removes only this derived address. Verify your offline backup first."}</p><button id="remove" class="danger">REMOVE WALLET</button><button id="cancel" class="outline">CANCEL</button><p id="error" class="error"></p></section>`,
    "CONFIRM",
    true,
  );
  document.querySelector<HTMLButtonElement>("#cancel")!.onclick = () =>
    go("wallets");
  document.querySelector<HTMLButtonElement>("#remove")!.onclick = async () => {
    try {
      await command("removeAddress", { address: context.address });
      context = {};
      view = "wallets";
      await render();
    } catch (error) {
      document.querySelector("#error")!.textContent = (error as Error).message;
    }
  };
}

function settingsLink(
  icon: string,
  title: string,
  subtitle: string,
  target: View,
) {
  return `<button class="settings-link" data-view="${target}"><span class="setting-icon">${icon}</span><span><b>${title}</b><small>${subtitle}</small></span><i>›</i></button>`;
}
function settings() {
  shell(
    `<section class="settings"><div class="settings-title"><span><p class="eyebrow">KASPIRE</p><h1>Settings</h1></span><button id="hub21"><img src="hub21-wordmark.png" alt="HUB21"></button></div>${settingsLink("⌾", "Security", "Automatic lock · encrypted vault", "security")}${settingsLink("▣", "Wallets", "Signing · watch · accounts · subwallets", "wallets")}${settingsLink("◉", "Wallet display", `${status.settings.currency} · ${status.settings.theme} · privacy`, "display")}${settingsLink("◎", "Network", "Endpoint · dApp sessions · diagnostics", "network")}${settingsLink("♙", "Address book", "Contacts · recipient allowlist", "address-book")}${settingsLink("⇩", "Backups", "Encrypted backup · recovery · private key", "backups")}<details class="settings-group"><summary><span class="setting-icon">↗</span><b>HUB21 Toolbox</b><i>›</i></summary><div class="settings-content">${toolbox()}</div></details><button id="lock" class="outline settings-lock">LOCK KASPIRE</button><footer class="settings-about"><span>Kaspire Extension</span><b>Version ${esc(chrome.runtime.getManifest().version)}</b><button id="report-bug" class="report-bug"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.7 3.2 18.5 20c-.2 1.2-.9 1.5-1.9.9l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.4-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6 13.7l-4.8-1.5c-1.1-.3-1.1-1 .2-1.5L20.2 3c.9-.3 1.7.2 1.5.2Z"/></svg><span>Report a bug</span></button></footer></section>`,
    "SETTINGS",
    true,
  );
  document.querySelector<HTMLButtonElement>("#hub21")!.onclick = () =>
    chrome.tabs.create({ url: "https://kaslab.space" });
  document.querySelector<HTMLButtonElement>("#report-bug")!.onclick = () =>
    chrome.tabs.create({ url: "https://t.me/kaspirewallet" });
  document
    .querySelectorAll<HTMLButtonElement>("[data-view]")
    .forEach(
      (button) => (button.onclick = () => go(button.dataset.view as View)),
    );
  document.querySelector<HTMLButtonElement>("#lock")!.onclick = async () => {
    await command("lock");
    await render();
  };
  wireLinks();
}
function settingsDetail() {
  if (view === "security")
    shell(
      `<section class="form-page"><h1>Security</h1><div class="form"><label>Automatic wallet lock<select id="autolock">${[[0, "Immediately"], [1, "1 minute"], [5, "5 minutes"], [15, "15 minutes"], [30, "30 minutes"], [60, "60 minutes"], [-1, "Never"]].map(([minutes, label]) => `<option value="${minutes}" ${status.settings.autoLockMinutes === minutes ? "selected" : ""}>${label}</option>`).join("")}</select></label><div class="endpoint-card"><b>Hardware-backed browser wallet</b><span>Argon2id + AES-256-GCM</span><small>Secrets remain encrypted at rest.</small></div></div></section>`,
      "SECURITY",
      true,
    );
  else if (view === "display")
    shell(
      `<section class="form-page"><h1>Wallet display</h1><div class="form"><label>Currency<select id="currency" data-preserve-case>${currencies.map((code) => `<option value="${code}" ${status.settings.currency === code ? "selected" : ""}>${code}</option>`).join("")}</select></label><p id="display-save-status" role="status" aria-live="polite"></p><label>Kaspire design<select id="theme">${["midnight", "emerald", "amethyst", "sakura", "crimson", "phoenix", "cypherpunk", "hub21", "glacier", "neptune", "cosmic"].map((theme) => `<option ${status.settings.theme === theme ? "selected" : ""} value="${theme}">${theme === "hub21" ? "HUB21" : theme === "glacier" ? "Glacier" : theme === "neptune" ? "Neptune" : theme === "cosmic" ? "Cosmic" : theme}</option>`).join("")}</select></label>${toggle("show-subwallets", "Show subwallets", status.settings.showSubwallets)}${toggle("hide", "Privacy: hide wallet amounts", status.settings.hideBalances)}</div></section>`,
      "WALLET DISPLAY",
      true,
    );
  else
    shell(
      `<section class="form-page"><h1>Backups</h1><p class="info-box">All sensitive actions stay inside Kaspire.</p><button id="backup">EXPORT ENCRYPTED BACKUP</button><button id="restore" class="outline">RESTORE ENCRYPTED BACKUP</button><button id="recovery" class="danger-outline">EXPORT RECOVERY PHRASE</button><button id="private" class="danger-outline">EXPORT PRIVATE KEY</button></section>`,
      "BACKUPS",
      true,
    );
  if (view === "security")
    document.querySelector<HTMLSelectElement>("#autolock")!.onchange = (
      event,
    ) =>
      void command("setSettings", {
        settings: {
          autoLockMinutes: Number((event.target as HTMLSelectElement).value),
        },
      });
  if (view === "display") {
    const keys: any = {
      "show-subwallets": "showSubwallets",
      hide: "hideBalances",
    };
    Object.entries(keys).forEach(
      ([id, key]) =>
        (document.querySelector<HTMLInputElement>(`#${id}`)!.onchange = (
          event,
        ) =>
          void command("setSettings", {
            settings: {
              [String(key)]: (event.target as HTMLInputElement).checked,
            },
          })),
    );
    document.querySelector<HTMLSelectElement>("#currency")!.onchange = async (
      event,
    ) => {
      const select=event.currentTarget as HTMLSelectElement;
      select.disabled=true;
      const note=document.querySelector('#display-save-status');if(note)note.textContent='Saving currency…';
      try{
        await command('setSettings',{settings:{currency:select.value}});
        // Refresh an open display/home screen, but never replace a send form
        // or approval opened while a slow preference write was in progress.
        if(root.querySelector('#currency,.dashboard,.settings')&&!document.querySelector('.approval-modal,.kaspire-modal'))await render(root.firstElementChild);
        if(document.querySelector('#currency'))document.querySelector('#display-save-status')!.textContent='Currency saved';
      }catch(error){
        if(select.isConnected)select.value=status.settings.currency;
        if(note?.isConnected)note.textContent='Currency could not be saved';
        toast((error as Error).message);
      }finally{if(select.isConnected)select.disabled=false;}
    };
    document.querySelector<HTMLSelectElement>("#theme")!.onchange = async (
      event,
    ) => {
      await command("setSettings", {
        settings: { theme: (event.target as HTMLSelectElement).value },
      });
      await render();
    };
  }
  if (view === "backups") wireBackup();
}
function toggle(id: string, label: string, checked: boolean) {
  return `<label class="toggle-row"><span>${label}</span><input id="${id}" type="checkbox" ${checked ? "checked" : ""}></label>`;
}
function toolbox() {
  return [
    ["Token Explorer", "https://kaspatoken.kaslab.space"],
    ["KasCoven Vaults", "https://vaults.kaslab.space"],
    ["Kaspa Dev Tools", "https://devtools.kaslab.space"],
    ["Kasvio", "https://kasvio.network/"],
    ["Discover more", "https://kaslab.space"],
  ]
    .map(
      ([name, url]) =>
        `<button class="tool-link outline" data-url="${url}">${name}<span>↗</span></button>`,
    )
    .join("");
}
function wireLinks() {
  document
    .querySelectorAll<HTMLButtonElement>(".tool-link")
    .forEach(
      (button) =>
        (button.onclick = () =>
          chrome.tabs.create({ url: button.dataset.url ?? "" })),
    );
}
function wireBackup() {
  for (const action of ["backup", "restore", "recovery", "private"])
    document.querySelector<HTMLButtonElement>(`#${action}`)!.onclick = () =>
      secretAction(action);
}
function secretAction(action: string) {
  const backup = action === "backup",
    restore = action === "restore";
  shell(
    `<section class="form-page"><p class="eyebrow">SECURE ACTION</p><h1>${backup ? "Encrypted portable backup" : restore ? "Restore encrypted backup" : "Confirm vault password"}</h1>${backup ? '<p class="info-box">This export contains only the currently selected seed or private-key wallet, not every wallet connected to Kaspire. Choose a unique password; Kaspire cannot recover it or a lost BIP-39 passphrase. Seed-only discovery can automatically recover only addresses with KAS or transaction history.</p>' : restore ? '<p class="info-box">Select or paste a complete Kaspire backup v1, v2 or v3 JSON. It is decrypted only inside Kaspire.</p>' : ""}<div class="form">${restore ? '<label>Encrypted Kaspire backup<textarea id="backup-code" rows="7" placeholder="Paste the complete backup JSON"></textarea></label><label class="file">Or select JSON file<input id="backup-file" type="file" accept="application/json,.json"></label>' : ""}<label>${backup ? "Backup password (12+ characters)" : "Vault password"}<input id="secret-password" type="password"></label>${backup ? '<label>Confirm backup password<input id="confirm-password" type="password"></label>' : ""}<button id="continue">${backup ? "ENCRYPT BACKUP" : restore ? "RESTORE" : "CONTINUE"}</button><p id="error" class="error"></p><pre id="secret" hidden></pre><div id="backup-actions" hidden><button id="copy-backup" class="outline">COPY BACKUP TEXT</button><button id="save-backup" class="outline">SAVE JSON FILE</button></div></div></section>`,
    "AUTHORIZE",
    true,
  );
  document.querySelector<HTMLInputElement>("#backup-file")?.addEventListener("change", async (event) => {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      document.querySelector("#error")!.textContent = "Backup is too large.";
      return;
    }
    document.querySelector<HTMLTextAreaElement>("#backup-code")!.value = await file.text();
  });
  document.querySelector<HTMLButtonElement>("#continue")!.onclick =
    async () => {
      try {
        const password = value("secret-password");
        if (backup) {
          if (password.length < 12)
            throw new Error("Use at least 12 characters.");
          if (password !== value("confirm-password"))
            throw new Error("Backup passwords do not match.");
          const secret = await command("exportBackup", { password });
          const output = document.querySelector<HTMLElement>("#secret")!;
          output.hidden = false;
          output.textContent = secret;
          const actions =
            document.querySelector<HTMLElement>("#backup-actions")!;
          actions.hidden = false;
          document.querySelector<HTMLButtonElement>("#copy-backup")!.onclick =
            () => copy(secret, "Encrypted backup copied");
          document.querySelector<HTMLButtonElement>("#save-backup")!.onclick =
            () => {
              const date = new Date().toISOString().slice(0, 10);
              const address = String(status.selectedAddress ?? "wallet").replace(/[^a-z0-9_-]/gi, "_");
              download(secret, `Kaspire-Backup_${date}_${address}.json`);
            };
          document.querySelector<HTMLInputElement>("#secret-password")!.value =
            "";
          document.querySelector<HTMLInputElement>("#confirm-password")!.value =
            "";
        } else if (restore) {
          await command("importBackup", {
            password,
            backup: value("backup-code"),
          });
          toast("Backup restored");
          view = "home";
          await render();
        } else {
          const secret = await command("exportSecret", {
            password,
            type: action,
          });
          if (action === "private") {
            return privateKeyResult(secret);
          }
          const output = document.querySelector<HTMLElement>("#secret")!;
          output.hidden = false;
          output.textContent = String(secret);
        }
      } catch (error) {
        document.querySelector("#error")!.textContent = (
          error as Error
        ).message;
      }
    };
}

function privateKeyResult(result: {
  walletName: string;
  path: string;
  kaspaPrivateKey: string;
  evmPrivateKey: string;
}) {
  shell(
    `<section class="private-key-result"><p class="eyebrow">SECURE RESULT</p><h1>Your private keys</h1><p class="info-box">These are the private keys for the selected wallet. Keep both keys offline. Anyone with either key can spend assets controlled by that account.</p><article class="private-key-card"><b>${esc(result.walletName)}</b><small>${esc(result.path)}</small><label>Kaspa private key<div class="private-key-value"><code>${esc(result.kaspaPrivateKey)}</code><button id="copy-kaspa-key" class="icon" aria-label="Copy Kaspa private key" title="Copy Kaspa private key">⧉</button></div></label><label>EVM private key · Kasplex &amp; Igra<div class="private-key-value"><code>${esc(result.evmPrivateKey)}</code><button id="copy-evm-key" class="icon" aria-label="Copy EVM private key" title="Copy EVM private key">⧉</button></div></label></article><button id="private-key-done">DONE</button></section>`,
    "REVEAL PRIVATE KEY",
    true,
  );
  document.querySelector<HTMLButtonElement>("#copy-kaspa-key")!.onclick = () =>
    copy(result.kaspaPrivateKey, "Kaspa private key copied");
  document.querySelector<HTMLButtonElement>("#copy-evm-key")!.onclick = () =>
    copy(result.evmPrivateKey, "EVM private key copied");
  document.querySelector<HTMLButtonElement>("#private-key-done")!.onclick = async () => {
    result.kaspaPrivateKey = "";
    result.evmPrivateKey = "";
    view = "backups";
    await render();
  };
}

function network() {
  const l2 = isL2();
  shell(
    `<section class="network-screen"><p class="eyebrow">NETWORK</p><h1>${l2 ? `${networkLabel()} Layer 2` : status.network === "testnet-10" ? "Kaspa TN10" : "Kaspa Layer 1"}</h1><div class="endpoint-card"><b>${l2 ? "EVM RPC endpoint" : "Kaspa endpoint"}</b><code>${status.network === "kasplex" ? "https://evmrpc.kasplex.org" : status.network === "igra" ? "https://rpc.igralabs.com:8545" : status.network === "testnet-10" ? "https://api-tn10.kaspa.org" : "https://kaspire.kaslab.space/api"}</code><small>${l2 ? "Live Layer 2 RPC" : "Kaspire node gateway"}</small></div><div class="network-list">${l2 ? `<div><span>Assets & activity</span><b>Verified L2 explorer API</b></div><div><span>Transaction signer</span><b>Native Rust EVM core</b></div>` : `<div><span>KRC-20 / KNS / KRC-721</span><b>KaspaToken + fallbacks</b></div><div><span>KCC20</span><b>Kasvio V4 · Kascov fallback</b></div>`}<div><span>Connection</span><b>Encrypted browser provider</b></div><div><span>Connected dApps</span><b>${Object.keys(status.permissions).length}</b></div></div><button id="diagnostics">RUN NETWORK DIAGNOSTICS</button><div id="results"></div></section>`,
    "NETWORK",
    true,
  );
  document.querySelector<HTMLButtonElement>("#diagnostics")!.onclick =
    async () => {
      const output = document.querySelector<HTMLElement>("#results")!;
      output.innerHTML = '<div class="loading">Running checks…</div>';
      const checks = await command("networkDiagnostics");
      output.innerHTML = checks
        .map(
          (check: any) =>
            `<article class="diagnostic ${check.ok ? "ok" : "fail"}"><b>${check.ok ? "●" : "!"} ${esc(check.name)}</b><code>${esc(check.url)}</code><span>${esc(check.detail)} · ${check.elapsedMs} ms</span></article>`,
        )
        .join("");
    };
}
function addressBook() {
  shell(
    `<section class="address-book"><p class="eyebrow">RECIPIENTS</p><h1>Address book</h1><label class="allowlist"><span><b>Only allow saved recipients</b><small>Blocks transfers to addresses outside this address book.</small></span><input id="allowlist" type="checkbox" ${status.settings.recipientAllowlist ? "checked" : ""}></label><div class="contact-list">${status.contacts.map((item: any) => `<article><span class="contact-avatar">♙</span><span><b>${esc(item.name)}</b><small>${short(item.address)}</small></span><button class="mini edit" data-id="${item.id}">EDIT</button><button class="mini danger-outline delete" data-id="${item.id}">×</button></article>`).join("") || '<div class="empty">No saved contacts.</div>'}</div><div class="bottom-actions"><button id="mine" class="outline">MY WALLETS</button><button id="add">ADD CONTACT</button></div></section>`,
    "ADDRESS BOOK",
    true,
  );
  document.querySelector<HTMLInputElement>("#allowlist")!.onchange = (event) =>
    void command("setSettings", {
      settings: {
        recipientAllowlist: (event.target as HTMLInputElement).checked,
      },
    });
  document.querySelector<HTMLButtonElement>("#mine")!.onclick = () =>
    go("my-wallets");
  document.querySelector<HTMLButtonElement>("#add")!.onclick = () => {
    context = { returnView: "address-book" };
    go("contact");
  };
  document.querySelectorAll<HTMLButtonElement>(".edit").forEach(
    (button) =>
      (button.onclick = () => {
        context = { contactId: button.dataset.id, returnView: "address-book" };
        go("contact");
      }),
  );
  document.querySelectorAll<HTMLButtonElement>(".delete").forEach(
    (button) =>
      (button.onclick = async () => {
        await command("removeContact", { id: button.dataset.id });
        await render();
      }),
  );
}
function contactForm() {
  const contact = status.contacts.find(
    (item: any) => item.id === context.contactId,
  );
  shell(
    `<section class="form-page"><p class="eyebrow">ADDRESS BOOK</p><h1>${contact ? "Edit contact" : "Add contact"}</h1><div class="form"><label>Name<input id="name" value="${esc(contact?.name ?? "")}"></label><label>Kaspa address, name.kas or name.k<input id="address" value="${esc(contact?.address ?? "")}"></label><button id="save">SAVE CONTACT</button><p id="error" class="error"></p></div></section>`,
    "CONTACT",
    true,
  );
  document.querySelector<HTMLButtonElement>("#save")!.onclick = async () => {
    try {
      await command(contact ? "editContact" : "addContact", {
        id: contact?.id,
        name: value("name"),
        address: value("address"),
      });
      context = {};
      view = "address-book";
      await render();
    } catch (error) {
      document.querySelector("#error")!.textContent = (error as Error).message;
    }
  };
}
function myWallets() {
  shell(
    `<section class="wallets-screen"><p class="eyebrow">ADDRESS BOOK</p><h1>My wallets</h1><div class="wallet-list">${status.addresses.filter((item: any) => item.receiveRotation !== true).map((item: any) => `<article class="my-wallet"><span class="wallet-symbol">${item.watchOnly ? "◎" : "▣"}</span><span><b>${esc(item.name)}</b><small>${esc(item.watchOnly ? "Watch wallet" : item.path)}</small><code>${esc(item.address)}</code></span><button class="mini own-copy" data-address="${esc(item.address)}">COPY</button></article>`).join("")}</div></section>`,
    "MY WALLETS",
    true,
  );
  document
    .querySelectorAll<HTMLButtonElement>(".own-copy")
    .forEach((button) => {
      const address = button.dataset.address ?? "";
      attachAddressVerification(button, address);
      button.onclick = () => copy(address, "Wallet address copied");
    });
}
async function receive() {
  const current = status.addresses.find(
    (item: any) => item.address === status.selectedAddress,
  );
  const l2 = isL2();
  const p2shAvailable = !l2 && status.network === 'mainnet';
  if (p2shAvailable && context.receiveMode === 'p2sh') return openP2sh({ command, shell, address: () => String(status.selectedAddress), copy,
    regular: () => { context.receiveMode = 'kas'; void receive(); } });
  const account = l2 ? null : await command("receiveAccount");
  const available = account?.addresses ?? [];
  const requested = String(context.receiveAddress ?? "");
  const selectedAddress = available.some((item: any) => item.address === requested)
    ? requested
    : account?.primaryAddress ?? status.selectedAddress;
  const address = l2 ? await command("evmAddress") : selectedAddress;
  const selectedMeta = available.find((item: any) => item.address === address);
  const addressLabel = selectedMeta
    ? (selectedMeta.name || (selectedMeta.index === 0 ? "Primary receive address" : "Receive address " + selectedMeta.index)) +
      " · " + esc(selectedMeta.path)
    : "";
  const html =
    '<section class="receive"><div class="receive-icon">↓</div><p class="eyebrow">RECEIVE ' +
    networkLabel() + '</p><h1>' + esc(current?.name ?? "Wallet") +
    '</h1><div class="receive-qr"><img id="receive-qr" alt="QR code for the receive address"></div>' +
    '<div class="address-full">' + esc(address) + '</div><div class="receive-actions">' +
    '<button id="copy">COPY ADDRESS</button>' +
    (!l2 && available.length > 1 ? '<button id="choose-receive" class="outline">RECEIVE ADDRESSES</button>' : "") +
    '</div>' +
    (!l2 && account?.canRotate ? '<button id="rotate-receive" class="outline rotate-receive">GENERATE NEW RECEIVE ADDRESS</button>' : "") +
    '<p>' + (l2
      ? "Share this address only for L2 payments and assets."
      : "Rotated addresses are combined into one KAS account balance and activity history. Use the primary address for KRC20, KRC721, KNS and KCC20 assets.") +
    '</p>' + (addressLabel ? '<small class="receive-index">' + addressLabel + '</small>' : "") +
    '<p id="receive-error" class="error"></p></section>';
  shell((p2shAvailable ? receiveModeTabs(false) : '') + html, "RECEIVE", true);
  document.querySelector<HTMLButtonElement>('#receive-p2sh')?.addEventListener('click', () => { context.receiveMode = 'p2sh'; void receive(); });
  document.querySelector<HTMLButtonElement>("#copy")!.onclick = () =>
    copy(address, "Address copied");
  document.querySelector<HTMLButtonElement>("#choose-receive")?.addEventListener("click", () => {
    const overlay = document.createElement("div");
    overlay.className = "kaspire-modal";
    const rows = [...available].reverse().map((item: any) =>
      '<div class="receive-address-row"><button class="recipient-row" data-receive-address="' + esc(item.address) + '"><span>↻</span><span><b>' +
      esc(item.name || (item.index === 0 ? "Primary receive address" : "Receive address " + item.index)) +
      '</b><small>' + esc(item.path) + '</small><code>' + esc(item.address) + '</code><em>' + (item.used ? "Used" : item.usageKnown === false ? "Not checked" : "Unused") + '</em></span></button>' +
      (item.index > 0 ? '<button class="icon rename-receive" data-rename-receive="' + esc(item.address) + '" title="Rename receive address">✎</button>' : '') + '</div>'
    ).join("");
    overlay.innerHTML =
      '<section class="recipient-sheet"><div class="sheet-title"><h2>Receive addresses</h2>' +
      '<button id="close-receive-list" class="icon">×</button></div>' +
      '<p class="muted">All addresses belong to the same recovery phrase and KAS account.</p>' +
      rows + "</section>";
    document.body.append(overlay);
    overlay.querySelector<HTMLButtonElement>("#close-receive-list")!.onclick = () => overlay.remove();
    overlay.querySelectorAll<HTMLButtonElement>("[data-receive-address]").forEach((button) => {
      button.onclick = async () => {
        context.receiveAddress = button.dataset.receiveAddress;
        overlay.remove();
        await render();
      };
    });
    overlay.querySelectorAll<HTMLButtonElement>("[data-rename-receive]").forEach((button) => {
      button.onclick = () => {
        const entry = available.find((item: any) => item.address === button.dataset.renameReceive);
        const renameOverlay = document.createElement("div");
        renameOverlay.className = "kaspire-modal";
        renameOverlay.innerHTML = '<section class="approval-sheet"><p class="eyebrow">RECEIVE ADDRESS</p><h2>Rename address</h2><label>Address name<input id="receive-address-name" maxlength="40" value="' + esc(entry?.name || `Receive address ${entry?.index ?? ""}`) + '"></label><p id="receive-rename-error" class="error"></p><div class="approval-actions"><button id="receive-rename-cancel" class="outline">Cancel</button><button id="receive-rename-save">Save</button></div></section>';
        document.body.append(renameOverlay);
        const input = renameOverlay.querySelector<HTMLInputElement>("#receive-address-name")!;
        input.focus(); input.select();
        renameOverlay.querySelector<HTMLButtonElement>("#receive-rename-cancel")!.onclick = () => renameOverlay.remove();
        renameOverlay.querySelector<HTMLButtonElement>("#receive-rename-save")!.onclick = async () => {
          try {
            await command("renameReceiveAddress", { address: entry.address, name: input.value });
            renameOverlay.remove(); overlay.remove(); await render();
          } catch (error) {
            renameOverlay.querySelector<HTMLElement>("#receive-rename-error")!.textContent = (error as Error).message;
          }
        };
      };
    });
  });
  document.querySelector<HTMLButtonElement>("#rotate-receive")?.addEventListener("click", async (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    const error = document.querySelector<HTMLElement>("#receive-error")!;
    button.disabled = true;
    button.textContent = "GENERATING…";
    error.textContent = "";
    try {
      const result = await persistentCommand("rotateReceiveAddress");
      context.receiveAddress = result.address;
      toast("Receive address " + result.index + " is ready.");
      await render();
    } catch (caught) {
      error.textContent = (caught as Error).message;
      button.disabled = false;
      button.textContent = "GENERATE NEW RECEIVE ADDRESS";
    }
  });
  document.querySelector<HTMLImageElement>("#receive-qr")!.src = await QRCode.toDataURL(address, {
    width: 260,
    margin: 2,
    errorCorrectionLevel: "M",
    color: { dark: "#061012", light: "#ffffff" },
  });
}
async function legacyActivity() {
  shell(
    '<section class="activity"><p class="eyebrow">ACTIVITY</p><h1>Transactions</h1><div id="history"><div class="loading">Loading activity…</div></div></section>',
    "ACTIVITY",
    true,
  );
  try {
    const rows = await command("history");
    document.querySelector("#history")!.innerHTML = rows.length
      ? rows
          .map(
            (item: any) =>
              `<details class="tx"><summary><span>${item.isAccepted ? "●" : "○"}</span><b>${short(item.transactionId)}</b><i>›</i></summary><div><label>Transaction ID</label><code>${esc(item.transactionId)}</code><button class="mini tx-copy" data-id="${item.transactionId}">COPY TX ID</button><p>${item.inputs.length} inputs · ${item.outputs.length} outputs · mass ${item.mass}</p><pre>${esc(JSON.stringify({ inputs: item.inputs, outputs: item.outputs, payload: item.payload }, null, 2))}</pre></div></details>`,
          )
          .join("")
      : '<div class="empty">No transactions found.</div>';
    document
      .querySelectorAll<HTMLButtonElement>(".tx-copy")
      .forEach(
        (button) =>
          (button.onclick = () =>
            copy(button.dataset.id ?? "", "Transaction ID copied")),
      );
  } catch (error) {
    document.querySelector("#history")!.innerHTML =
      `<p class="error">${esc((error as Error).message)}</p>`;
  }
}
let homeLoadGeneration=0;
async function loadHome(refresh=false) {
  const generation=++homeLoadGeneration;
  const homeElement = document.querySelector("#asset-list");
  const stillHome = () => generation===homeLoadGeneration && homeElement != null && document.querySelector("#asset-list") === homeElement;
  const retained=snapshot?.address===status.selectedAddress?snapshot?.assets:undefined;
  try {
    if (isL2()) return await loadEvmHome();
    const balance = await command("balanceSnapshot");
    if (!stillHome()) return;
    snapshot = {
      ...balance,
      address: status.selectedAddress,
      utxoCount: 0,
      utxos: [],
      assets: retained ?? { tokens: [], domains: [], krc721: [], kcc20: [] },
    };
    if (!document.querySelector("#balance")) return;
    document.querySelector("#balance")!.textContent = status.settings
      .hideBalances
      ? "•••• KAS"
      : `${fmt(balance.balanceKas)} KAS`;
    document.querySelector("#fiat")!.textContent = "Loading market value…";
    void command("market")
      .then((market) => {
        if (!stillHome()) return;
        document.querySelector("#fiat")!.textContent =
          market && !status.settings.hideBalances
            ? `≈ ${(balance.balanceKas * market.kasUsd * market.rate).toLocaleString("en-US", { style: "currency", currency: market.currency })}`
            : "Live balance";
      })
      .catch(() => {
        if (stillHome() && document.querySelector("#fiat"))
          document.querySelector("#fiat")!.textContent = `${status.settings.currency} value unavailable`;
      });
    void command("coreSnapshot").then((core) => {
      if (!stillHome()) return;
      snapshot = { ...snapshot, ...core };
      if (document.querySelector("#fiat"))
        document.querySelector("#fiat")!.textContent +=
          " · " + fmt(core.utxoCount, 0) + " UTXOs";
      addCompound(core);
    }).catch(() => undefined);
    const assets: any = {tokens: [], domains: [], krc721: [], kcc20: [], dotk: [], rocket: [], kasseal: [],kforge:[],kasforge:[],...retained};
    const failures: string[] = [];
    let kcc20Warning='';
    const covenantProgress=(message:any)=>{
      if(message.address!==status.selectedAddress||!stillHome()||!Array.isArray(message.items))return;
      if(message.kind==='wallet-dex-assets-progress'&&message.network===status.network&&['kforge','kasforge'].includes(message.venue))assets[message.venue]=message.items;
      else if(message.kind==='wallet-covenant-assets-progress')assets.kcc20=message.items;
      else return;
      const visible={...assets,kcc20:mergeRocketAssets(mergeRocketAssets(mergeRocketAssets(mergeRocketAssets(assets.kcc20,assets.rocket),assets.kasseal),assets.kforge),assets.kasforge)};
      snapshot={...snapshot,assets:visible};renderAssetGroups(visible);
    };
    chrome.runtime.onMessage.addListener(covenantProgress);
    try {
    await Promise.all(Object.keys(assets).map(async category => {
      try {
        const result=await command("assetCategory", {category,refresh});
        assets[category]=Array.isArray(result)?result:result.items;
        if(category==='kcc20' && !Array.isArray(result))kcc20Warning=String(result.warning??'');
      }
      catch { failures.push(category === "tokens" ? "KRC20" : category.toUpperCase()); }
      if (!stillHome()) return;
      const visible = {...assets, kcc20: mergeRocketAssets(mergeRocketAssets(mergeRocketAssets(mergeRocketAssets(assets.kcc20, assets.rocket),assets.kasseal),assets.kforge),assets.kasforge)};
      snapshot = { ...snapshot, assets: visible };
      renderAssetGroups(visible);
    }));
    } finally {chrome.runtime.onMessage.removeListener(covenantProgress);}
    if (stillHome() && failures.length)
      homeElement?.insertAdjacentHTML("beforeend", `<p class="error">${esc(failures.join(", "))}: temporarily unavailable. Please retry.</p>`);
    if(stillHome() && kcc20Warning)homeElement?.insertAdjacentHTML('beforeend',`<p class="error">${esc(kcc20Warning)}</p>`);
  } catch (error) {
    if (stillHome())
      document.querySelector("#asset-list")!.innerHTML =
        `<p class="error">${esc((error as Error).message)}</p>`;
  }
}
async function loadEvmHome() {
  const data = await command("balanceSnapshot"); data.tokens = sortedAssets(data.tokens ?? []); snapshot = data;
  if (!document.querySelector("#balance")) return;
  document.querySelector("#active-address")!.textContent = short(data.address);
  document.querySelector("#balance")!.textContent = status.settings.hideBalances ? `•••• ${data.nativeSymbol}` : `${fmt(data.balanceKas)} ${data.nativeSymbol}`;
  document.querySelector("#fiat")!.textContent = `${networkLabel()} · Layer 2`;
  document.querySelector("#asset-count")!.textContent = String(data.tokens.length);
  document.querySelector("#asset-list")!.innerHTML = data.tokens.length ? `<details class="asset-group"><summary><span class="group-icon">▱</span><span><b>L2 TOKENS</b><small>${data.tokens.length} assets</small></span><i>⌄</i></summary><div>${data.tokens.map((token:any,index:number)=>`<button class="asset-row" data-evm-token="${index}"><span class="asset-icon">${token.iconUrl?`<img src="${esc(token.iconUrl)}" alt="">`:esc(token.symbol.slice(0,1))}</span><span><b data-preserve-case>${esc(token.symbol)}</b><small>${status.settings.hideBalances?"••••••":esc(token.balance)}</small></span><i>›</i></button>`).join("")}</div></details>` : '<div class="empty">No Layer 2 tokens found.</div>';
  document.querySelectorAll<HTMLButtonElement>("[data-evm-token]").forEach(button=>button.onclick=()=>evmTokenDetail(data.tokens[Number(button.dataset.evmToken)]));
}
function evmTokenDetail(token:any){shell(`<section class="token-detail"><div class="token-logo">${token.iconUrl?`<img src="${esc(token.iconUrl)}" alt="">`:esc(token.symbol.slice(0,2))}</div><h1 data-preserve-case>${esc(token.symbol)}</h1><p>${status.settings.hideBalances?"••••••":esc(token.balance)} ${esc(token.symbol)}</p><div class="review-card"><div><span>Network</span><b>${networkLabel()}</b></div><div><span>Contract</span><b class="wrap-id">${esc(token.contract)}</b></div><div><span>Verification</span><b>${token.trusted?"Known bridge asset":"On-chain token"}</b></div></div><button id="send-evm-token">Send asset</button></section>`,"TOKEN DETAILS",true);document.querySelector<HTMLButtonElement>("#send-evm-token")!.onclick=()=>sendEvm(token);}
function renderAssetGroups(assets: any) {
  const openGroups = new Set(Array.from(document.querySelectorAll<HTMLDetailsElement>("details.asset-group[open]"), el => el.dataset.category));
  const groups = [
    {
      key: "krc20",
      title: "KRC-20 TOKENS",
      items: sortedAssets(assets.tokens ?? []).map((raw: any) => ({
        kind: "krc20",
        symbol: ticker(raw.symbol),
        balance: tokenAmount(raw.raw_balance, raw.decimals),
        raw: { ...raw, symbol: ticker(raw.symbol) },
      })),
    },
    {
      key: "kcc20",
      title: "KCC20 COVENANT TOKENS",
      items: sortedAssets(assets.kcc20 ?? []).map((raw: any) => ({
        kind: "kcc20",
        symbol: ticker(raw.symbol),
        balance: tokenAmount(raw.rawBalance, raw.decimals),
        raw: { ...raw, symbol: ticker(raw.symbol) },
      })),
    },
    {
      key: "krc721",
      title: "KRC-721 COLLECTIONS",
      items: sortedAssets(assets.krc721 ?? []).map((raw: any) => ({
        kind: "krc721",
        symbol: ticker(raw.symbol),
        balance: String(raw.balance ?? 1),
        raw: { ...raw, symbol: ticker(raw.symbol) },
      })),
    },
    {
      key: "kns",
      title: "KNS DOMAINS",
      items: sortedAssets(assets.domains ?? []).map((raw: any) => ({
        kind: "kns",
        symbol: raw.name,
        balance: "",
        raw,
      })),
    },
    {key: "dotk", title: "DOT.K NAMES", items: [...(assets.dotk ?? [])]
      .sort((a: any,b: any) => a.name.localeCompare(b.name, "en"))
      .map((raw: any) => ({kind: "dotk", symbol: raw.name,
        balance: "Directory listing · tap to verify ownership", raw}))},
  ].filter((group) => group.items.length);
  document.querySelector("#asset-count")!.textContent = String(
    groups.reduce((sum, group) => sum + group.items.length, 0),
  );
  document.querySelector("#asset-list")!.innerHTML = groups.length
    ? groups
        .map(
          (group) =>
            `<details class="asset-group" data-category="${group.key}" ${openGroups.has(group.key) ? "open" : ""}><summary><span class="group-icon">▱</span><span><b>${group.title}</b><small>${group.items.length} asset${group.items.length === 1 ? "" : "s"}</small></span><i>⌄</i></summary><div>${group.key === "kns" ? `<div class="kns-chips">${group.items.map((item: any, index: number) => `<button data-group="${group.key}" data-index="${index}">◎ ${esc(item.symbol)}</button>`).join("")}</div>` : group.items.map((item: any, index: number) => `<button class="asset-row" data-group="${group.key}" data-index="${index}"><span class="asset-icon" id="icon-${group.key}-${index}">${item.raw.image_url ? `<img ${group.key === "krc721" ? "data-nft-image" : ""} src="${esc(item.raw.image_url)}" alt="">` : esc(item.symbol.slice(0, 1))}</span><span><b data-preserve-case>${esc(item.symbol)}</b><small>${status.settings.hideBalances ? "••••••" : esc(item.balance)}</small></span><i>›</i></button>`).join("")}</div></details>`,
        )
        .join("")
    : '<div class="empty">No assets or names found.</div>';
  nftImageFallback(document.querySelector("#asset-list")!);
  for (const group of groups)
    document
      .querySelectorAll<HTMLButtonElement>(`[data-group="${group.key}"]`)
      .forEach(
        (button) => {
          const item=group.items[Number(button.dataset.index)];
          if(!item)return;
          button.onclick=()=>assetDetail(item);
          if(item.kind==='krc20'){
            const label=lockedTokenLabel(item.raw,status.settings.hideBalances);
            if(label)button.querySelector('span:nth-child(2)')?.insertAdjacentHTML('beforeend',`<small class="locked-balance">${esc(label)}</small>`);
          }
        },
      );
  const tokens = groups.find((group) => group.key === "krc20")?.items ?? [];
  tokens.forEach(
    (item: any, index: number) =>
      void command("tokenMarket", {
        tokenId: item.raw.token_id ?? `krc20-${item.symbol.toLowerCase()}`,
        symbol: item.symbol,
      })
        .then((market) => {
          item.market = market;
          const icon = document.querySelector<HTMLElement>(
            `#icon-krc20-${index}`,
          );
          if (icon && market.imageUrl)
            icon.innerHTML = `<img src="${esc(market.imageUrl)}" alt="">`;
        })
        .catch(() => undefined),
  );
}
async function dotkDetail(listing: any) {
  shell(`<section class="token-detail" id="dotk-detail"><h1 data-preserve-case>${esc(listing.name)}</h1><div id="dotk-proof" class="review-card">Verifying the current owner with the Kaspa node…</div><p>Name display and payment resolution are supported. Registration, name transfers and custom records are not included.</p></section>`, "DOT.K NAME", true);
  const root = document.querySelector("#dotk-detail")!;
  try {
    const result = await command("resolveDotkName", {name: listing.name});
    if (!root.isConnected) return;
    root.querySelector("#dotk-proof")!.innerHTML = `<p>Ownership verified · Rust + live node proof</p>${listing.address !== result.address ? '<p class="error">The owner has changed since this listing was loaded. Refresh your wallet.</p>' : ''}<div class="detail-row"><span>Payment address</span><b class="wrap-id" data-preserve-case>${esc(result.address)}</b></div><button id="copy-dotk-owner" class="outline">Copy payment address</button><button id="copy-dotk-name" class="outline">Copy name</button><div class="detail-row"><span>Deed address (not a payment recipient)</span><b class="wrap-id" data-preserve-case>${esc(result.deedAddress)}</b></div><div class="detail-row"><span>Registry covenant ID</span><b class="wrap-id" data-preserve-case>${esc(result.registryCovenantId)}</b></div><div class="detail-row"><span>Live deed outpoint</span><b class="wrap-id" data-preserve-case>${esc(result.outpoint)}</b></div><p>Enter this .k name in the KAS or asset recipient field. Ownership is verified again when preparing your payment.</p>`;
    root.querySelector<HTMLButtonElement>("#copy-dotk-owner")!.onclick = () => { void navigator.clipboard.writeText(result.address); };
    root.querySelector<HTMLButtonElement>("#copy-dotk-name")!.onclick = () => { void navigator.clipboard.writeText(result.name); };
  } catch (error) {
    if (!root.isConnected) return;
    root.querySelector("#dotk-proof")!.innerHTML = `<p class="error">${esc((error as Error).message)}</p><button id="retry-dotk" class="outline">Retry</button>`;
    root.querySelector<HTMLButtonElement>("#retry-dotk")!.onclick = () => { void dotkDetail(listing); };
  }
}
function assetDetail(asset: any) {
  if (asset.kind === "dotk") return dotkDetail(asset.raw);
  if (asset.kind === "krc721") return nftGallery(asset);
  if(asset.kind==='kcc20'&&['kforge-kcc20','kasforge-kcc20'].includes(asset.raw?.standard))return openSharedDex({command,shell,address:()=>String(status.selectedAddress)},asset.raw.standard==='kforge-kcc20'?'kforge':'kasforge',status.network,asset.raw.covenantId);
  if (asset.kind === "kcc20" && asset.raw?.standard === "kron-native")
    return kronDetail(asset);
  if(asset.kind==='kcc20'&&asset.raw?.standard==='kasseal-kcc20')return rocketAssetDetail(asset);
  if (
    asset.kind === "kcc20" &&
    asset.raw?.standard === "kasparocket-kcc20"
  )
    return rocketAssetDetail(asset);
  if (asset.kind !== "krc20") return send(asset);
  shell(
    `<section class="token-detail"><div id="token-image" class="token-logo">${asset.raw?.image_url?`<img src="${esc(asset.raw.image_url)}" alt="">`:esc(asset.symbol.slice(0, 2))}</div><h1>${esc(asset.symbol)}</h1><p>${esc(asset.balance)} ${esc(asset.symbol)}</p><div class="price-grid"><div><small>Floor price</small><b id="floor-kas">Loading…</b><span id="floor-usd"></span></div><div><small>Balance value</small><b id="value-kas">Loading…</b><span id="value-usd"></span></div></div><button id="send-token">SEND ASSET</button><button id="explorer" class="outline">CHECK ON EXPLORER</button><p id="market-error" class="error"></p></section>`,
    "TOKEN DETAILS",
    true,
  );
  document.querySelector<HTMLButtonElement>("#send-token")!.onclick = () =>
    send(asset);
  const locked=lockedTokenLabel(asset.raw??{},status.settings.hideBalances);
  if(status.settings.hideBalances){const line=document.querySelector('.token-detail > p');if(line)line.textContent='•••••• '+asset.symbol;}
  if(locked)document.querySelector('.token-detail > p')?.insertAdjacentHTML('afterend',`<p class="locked-balance">${esc(locked)}</p>`);
  const apply = (market: any) => {
    const balance = Number(asset.balance.replaceAll(",", ""));
    document.querySelector("#floor-kas")!.textContent =
      market.priceKas == null ? "—" : `${fmt(market.priceKas)} KAS`;
    document.querySelector("#floor-usd")!.textContent =
      market.priceUsd == null ? "—" : `$${fmt(market.priceUsd)}`;
    document.querySelector("#value-kas")!.textContent =
      market.priceKas == null ? "—" : `${fmt(market.priceKas * balance)} KAS`;
    document.querySelector("#value-usd")!.textContent =
      market.priceUsd == null ? "—" : `$${fmt(market.priceUsd * balance)}`;
    if (market.imageUrl)
      document.querySelector("#token-image")!.innerHTML =
        `<img src="${esc(market.imageUrl)}" alt="">`;
    document.querySelector<HTMLButtonElement>("#explorer")!.onclick = () =>
      chrome.tabs.create({ url: market.explorerUrl });
  };
  if (asset.market) apply(asset.market);
  else
    void command("tokenMarket", {
      tokenId: asset.raw.token_id ?? `krc20-${asset.symbol.toLowerCase()}`,
      symbol: asset.symbol,
    })
      .then(apply)
      .catch((error) => {
        document.querySelector("#floor-kas")!.textContent = "—";
        document.querySelector("#value-kas")!.textContent = "—";
        document.querySelector("#market-error")!.textContent = (
          error as Error
        ).message;
      });
}
function rocketAssetDetail(asset:any){
  const id=String(asset.raw?.covenantId??asset.raw?.tokenId??'');
  if(!/^[a-f0-9]{64}$/.test(id))return;
  const price=asset.raw?.priceKas,balance=Number(String(asset.balance).replaceAll(',',''));
  shell(`<section class="token-detail"><div class="token-logo">${asset.raw?.image_url?`<img src="${esc(asset.raw.image_url)}" alt="">`:esc(asset.symbol.slice(0,2))}</div><h1 data-preserve-case>${esc(asset.symbol)}</h1><p>${esc(asset.balance)} ${esc(asset.symbol)}</p><div class="price-grid"><div><small>Price per token</small><b>${price==null?'—':`${fmt(price)} KAS`}</b></div><div><small>Balance value</small><b>${price==null?'—':`${fmt(price*balance)} KAS`}</b></div></div><div class="approval-actions"><button id="rocket-send">Send Asset</button><button id="rocket-swap">Swap</button></div><button id="rocket-explorer" class="outline">Check on explorer</button></section>`,'Token details',true);
  document.querySelector<HTMLButtonElement>('#rocket-send')!.onclick=()=>send(asset);
  document.querySelector<HTMLButtonElement>('#rocket-swap')!.onclick=()=>void (asset.raw?.standard==='kasseal-kcc20'?openKasseal({command,shell,address:()=>String(status.selectedAddress)},id):rocketMarketplace(id));
  document.querySelector<HTMLButtonElement>('#rocket-explorer')!.onclick=()=>void chrome.tabs.create({url:`https://kaspatoken.kaslab.space/kcc20/${id}`});
}
function kronDetail(asset: any) {
  const image = asset.raw?.image_url
    ? `<img src="${esc(asset.raw.image_url)}" alt="">`
    : esc(asset.symbol.slice(0, 2));
  shell(
    `<section class="token-detail"><div class="token-logo">${image}</div><h1>${esc(asset.symbol)}</h1><p>${esc(asset.raw?.name ?? "KRON Native token")}</p><strong>${esc(asset.balance)} ${esc(asset.symbol)}</strong><div class="review-card"><div><span>Standard</span><b>KRON Native KCC20</b></div><div><span>Balance source</span><b>${asset.raw?.validationStatus === 'observed' ? 'KRON indexer' : 'KCC20 indexer'}</b></div>${asset.raw?.priceKas != null ? `<div><span>Price · Kasvio</span><b>${esc(asset.raw.priceKas)} KAS</b></div>` : ''}<div><span>Covenant ID</span><b class="wrap-id">${esc(asset.raw.covenantId)}</b></div></div><button id="send-kron">Send asset</button><button id="kcc-explorer" class="outline">Open token source</button><p class="hint">Signing cells are verified against the local Kaspa node. The KRON covenant transaction is built locally, reviewed by Kaspire and signed only after your approval.</p></section>`,
    "TOKEN DETAILS",
    true,
  );
  document.querySelector<HTMLButtonElement>("#send-kron")!.onclick = () =>
    send(asset);
  document.querySelector<HTMLButtonElement>("#kcc-explorer")!.onclick = () =>
    chrome.tabs.create({ url: asset.raw.explorerUrl });
}
async function nftGallery(asset: any) {
  shell(
    `<section class="nft-screen"><p class="eyebrow">KRC-721 COLLECTION</p><h1>${esc(asset.symbol)} NFTs</h1><p id="nft-count" class="muted">Loading held token IDs…</p><div id="nft-grid" class="nft-grid"><div class="loading">Loading gallery…</div></div><button id="load-more" hidden>LOAD MORE</button></section>`,
    `${asset.symbol} NFTs`,
    true,
  );
  let offset: string | number = "";
  const load = async (more = false) => {
    try {
      const page = await command("nftCollection", {
        ticker: asset.symbol,
        offset,
      });
      if (!document.querySelector("#nft-grid")) return;
      document.querySelector("#nft-count")!.textContent =
        `${page.total} NFTs held`;
      const html = page.nfts
        .map(
          (nft: any, index: number) =>
            `<article class="nft-card" data-nft='${esc(JSON.stringify(nft))}'><button data-open-nft><span>${nft.imageUrl ? `<img data-nft-image src="${esc(nft.imageUrl)}" alt="${esc(nft.ticker)} #${esc(nft.tokenId)}">` : "<b>NO IMAGE</b>"}</span><b>#${esc(nft.tokenId)}</b><small>${nft.rarityRank == null ? "RANK —" : `RANK #${nft.rarityRank}`}</small></button><div class="nft-tile-actions"><button data-send-nft ${nft.status?.state === "listed" ? "disabled" : ""}>Send</button><button data-list-nft>${nft.status?.state === "listed" ? "Listed" : "List"}</button></div></article>`,
        )
        .join("");
      if (more)
        document
          .querySelector("#nft-grid")!
          .insertAdjacentHTML("beforeend", html);
      else
        document.querySelector("#nft-grid")!.innerHTML =
          html || '<div class="empty">No NFTs returned.</div>';
      nftImageFallback(document.querySelector("#nft-grid")!);
      document.querySelectorAll<HTMLElement>(".nft-card").forEach(card => {
        const nft = JSON.parse(card.dataset.nft ?? "{}");
        card.querySelector<HTMLButtonElement>("[data-open-nft]")!.onclick = () => nftPreview(nft,asset);
        card.querySelector<HTMLButtonElement>("[data-send-nft]")!.onclick = () => send({...asset,tokenId:nft.tokenId,raw:{...asset.raw,tokenId:nft.tokenId}});
        card.querySelector<HTMLButtonElement>("[data-list-nft]")!.onclick = () => {
          view="marketplace";context.returnView="home";void openNftMarket(nftHooks(),nft.status?.state==="listed"?undefined:nft,nft.status?.state==="listed"?"listings":"browse");
        };
      });
      const loadMore = document.querySelector<HTMLButtonElement>("#load-more")!;
      loadMore.hidden = page.nextOffset == null;
      if (page.nextOffset != null) {
        offset = page.nextOffset;
        loadMore.onclick = () => void load(true);
      }
    } catch (error) {
      document.querySelector("#nft-grid")!.innerHTML =
        `<p class="error">${esc((error as Error).message)}</p>`;
    }
  };
  await load();
}
function legacyNftPreview(nft: any, asset: any) {
  const overlay = document.createElement("div");
  overlay.className = "kaspire-modal";
  overlay.innerHTML = `<section class="nft-preview">${nft.imageUrl ? `<img data-nft-image src="${esc(nft.imageUrl)}" alt="">` : ""}<h2>${esc(nft.ticker)} #${esc(nft.tokenId)}</h2><p>${nft.rarityRank == null ? "Rarity rank unavailable" : `Rarity rank #${nft.rarityRank}`}</p><div><button id="close-nft" class="outline">CLOSE</button><button id="send-nft">SEND NFT</button></div></section>`;
  document.body.append(overlay);
  overlay.querySelector<HTMLButtonElement>("#close-nft")!.onclick = () =>
    overlay.remove();
  overlay.querySelector<HTMLButtonElement>("#send-nft")!.onclick = () => {
    overlay.remove();
    send({
      ...asset,
      raw: { ...asset.raw, tokenId: nft.tokenId },
      tokenId: nft.tokenId,
    });
  };
}
function send(asset: any) {
  let sendAllNative = false;
  const owned = sortedAssets(
    asset.kind === "krc20"
      ? (snapshot?.assets?.tokens ?? [])
      : asset.kind === "krc721"
        ? [asset.raw]
        : asset.kind === "kns"
          ? (snapshot?.assets?.domains ?? [])
          : asset.kind === "kcc20"
            ? (snapshot?.assets?.kcc20 ?? [])
            : []);
  shell(
    `<section class="send-screen"><p class="eyebrow">SEND</p><h1>${asset.kind === "kas" ? "Send KAS" : `Send <span data-preserve-case>${esc(asset.kind === "kns" ? asset.symbol : ticker(asset.symbol ?? asset.kind))}</span>`}</h1><div class="form">${asset.kind !== "kas" ? `<label>Asset<select id="asset-select" data-preserve-case>${owned.map((item: any, index: number) => `<option value="${index}" ${sameAsset(item, asset.raw, asset.kind) ? "selected" : ""}>${esc(asset.kind === "kns" ? item.name : ticker(item.symbol))}${asset.tokenId ? ` #${esc(asset.tokenId)}` : ""}</option>`).join("")}</select></label>` : ""}<label>Address / KNS / .k name<div class="recipient-input"><input id="recipient" autocomplete="off"><button id="choose-recipient" type="button" title="Address book">♙</button></div></label>${asset.kind === "krc721" ? `<label>Token ID<input id="token-id" value="${esc(asset.tokenId ?? asset.raw?.tokenId ?? "")}" readonly></label>` : ""}${["kas", "krc20", "kcc20"].includes(asset.kind) ? `<label>Amount<div class="amount"><input id="amount" inputmode="decimal" placeholder="0.00"><button id="max" type="button">MAX</button></div></label><small class="available">Available: ${esc(asset.balance ?? (snapshot ? `${fmt(snapshot.balanceKas)} KAS` : "—"))}</small>` : ""}<section class="tx-meta"><span>Network</span><b>${status.network === "mainnet" ? "Kaspa Layer 1" : "Kaspa TN10"}</b><span>Fee</span><b>Live node estimate</b><span>Signer</span><b>Rusty Kaspa v2.1.0</b></section><button id="review">REVIEW TRANSFER</button><p id="error" class="error"></p></div></section>`,
    "Send",
    true,
  );
  if(asset.kind==='krc20'){
    const label=lockedTokenLabel(asset.raw??{},status.settings.hideBalances);
    if(label)document.querySelector('.available')?.insertAdjacentHTML('afterend',`<small class="locked-balance">${esc(label)}</small>`);
  }
  const amount = document.querySelector<HTMLInputElement>("#amount");
  if (amount)
    amount.oninput = () => {
      sendAllNative = false;
      amount.value =
        amount.value
          .replace(",", ".")
          .replace(/[^\d.]/g, "")
          .match(/^\d*(?:\.\d{0,8})?/)?.[0] ?? "";
    };
  document
    .querySelector<HTMLButtonElement>("#max")
    ?.addEventListener("click", () => {
      if (amount)
        amount.value = (
          asset.kind === "kas"
            ? String(snapshot?.balanceKas ?? 0)
            : String(asset.balance ?? 0)
        ).replaceAll(",", "");
      if (asset.kind === "kas") sendAllNative = true;
    });
  document.querySelector<HTMLButtonElement>("#choose-recipient")!.onclick =
    () => recipientPicker();
  document.querySelector<HTMLButtonElement>("#review")!.onclick = async () => {
    const reviewButton = document.querySelector<HTMLButtonElement>("#review")!;
    reviewButton.disabled = true;
    reviewButton.textContent = "Preparing secure review…";
    try {
      const recipient = value("recipient");
      if (asset.kind === "kas") {
        const input = value("amount");
        if (!/^\d+(\.\d{1,8})?$/.test(input))
          throw new Error("Enter a valid amount.");
        const [whole, fraction = ""] = input.split(".");
        const result = await command("sendKas", {
          recipient,
          amountSompi: Number(`${whole}${fraction.padEnd(8, "0")}`),
          sendAll: sendAllNative,
        });
        kaspaTransactionReceipt(result, {
          kind: "kas",
          recipient,
          amount: sendAllNative && result?.amountSompi != null ? String(Number(result.amountSompi) / 100000000) : input,
          symbol: "KAS",
        });
        return;
      }
      const selected = owned[Number(value("asset-select"))] ?? asset.raw;
      const displayAmount = value("amount");
      let amountValue = displayAmount;
      if (["krc20", "kcc20"].includes(asset.kind))
        amountValue = rawAmount(displayAmount, Number(selected.decimals ?? 8));
      const prepared = await persistentCommand("prepareAsset", {
        kind: asset.kind,
        to: recipient,
        ticker: selected.symbol ?? asset.symbol,
        amount: amountValue,
        displayAmount,
        tokenId: value("token-id"),
        assetId: selected.asset_id,
        covenantId: selected.covenantId,
      });
      assetTransferReview(prepared);
    } catch (error) {
      const label = document.querySelector("#error");
      if (label) label.textContent = (error as Error).message;
      reviewButton.disabled = false;
      reviewButton.textContent = "Review transfer";
    }
  };
}

function assetTransferReview(prepared: any) {
  const lifecycle=new AbortController();
  const operation = prepared.operation,
    review = prepared.review;
  const row = (label: string, value: any) =>
    `<div class="detail-row"><span>${esc(label)}</span><b ${label === "Ticker" ? "data-preserve-case" : ""}>${esc(value)}</b></div>`;
  if(prepared.type==='kcc20-plan') {
    review.feeSompi=review.totalFeeSompi;
    review.rawJson=review.steps;
  }
  if (prepared.type === "kron") review.feeSompi = review.networkFeeSompi;
  const recipientCell=operation.recipientCellStatus?row('Recipient cell',operation.recipientCellStatus==='reused'?'Existing cell reused (Borrowed Receive)':operation.recipientCellStatus==='lookup-unavailable'?'New cell — reuse lookup unavailable':'New cell — no eligible receiving cell'):'';
  const kcc = recipientCell + (
    prepared.type === "kcc20" || prepared.type === "kron"
      ? `${row("Validation", operation.standard === 'kcc20' ? 'KCC20 template + local node' : prepared.type === "kron" ? "KRON template verified" : "Indexer verified")}${row("Covenant ID", review.covenantId ?? operation.covenantId)}${review.templateHash ? row("Template hash", review.templateHash) : ""}${row("Covenant inputs", fmt(review.covenantInputCount, 0))}${row("Covenant outputs", fmt(review.covenantOutputCount, 0))}${row("KAS in token inputs", sompiLabel(review.lockedKasSompi))}${Number(review.lockedKasTopUpSompi) ? row("KAS reserve top-up", sompiLabel(review.lockedKasTopUpSompi)) : ""}${Number(review.lockedKasReleasedSompi) ? row("KAS returned to wallet", sompiLabel(review.lockedKasReleasedSompi)) : ""}${row("KAS in new token cells", sompiLabel(review.lockedKasOutputSompi))}${row("Effective mass", fmt(review.mass, 0))}${row("Compute mass", fmt(review.computeMass, 0))}${review.storageMass != null ? row("Storage mass (normalized)", fmt(review.storageMass, 0)) : ""}${review.storageMassTarget != null ? row("Safe storage target", fmt(review.storageMassTarget, 0)) : ""}${row("Transient mass (normalized)", fmt(review.transientMass, 0))}${row("Fee mass", fmt(review.feeMass, 0))}${row("Compute budget", fmt(review.computeBudget, 0))}`
      : "");
  const raw = review.rawJson ?? prepared.request ?? {};
  shell(
    `<section class="transaction-detail"><p class="eyebrow">Review asset transfer</p><h1>Verify every detail</h1><section class="detail-section">${row("Protocol", String(operation.kind).toUpperCase())}${row("Recipient", operation.recipient)}${operation.ticker ? row("Ticker", ticker(operation.ticker)) : ""}${operation.amount ? row("Raw amount", operation.amount) : ""}${operation.displayAmount ? row("Amount", `${operation.displayAmount} ${ticker(operation.ticker)}`) : ""}${operation.tokenId ? row("Token ID", operation.tokenId) : ""}${kcc}${prepared.type === "inscription" ? row("Temporary commit", `${sompiLabel(review.amountSompi)}`) : ""}${row("Network fee", sompiLabel(review.feeSompi))}</section>${prepared.type === "inscription" ? '<p class="muted">The 0.3 KAS commit returns to this wallet through the reveal transaction, minus network fees. A committed transfer can be resumed.</p>' : Number(review.lockedKasTopUpSompi) ? '<p class="reserve-note">The reserve top-up adds only the KAS needed to keep the new token cells spendable. It is not a network fee.</p>' : ""}${Number(review.lockedKasReleasedSompi) ? '<p class="return-note">Excess KAS from consumed token cells returns as normal wallet change.</p>' : ""}<details class="raw-json"><summary>Raw JSON output</summary><pre>${esc(JSON.stringify(raw, null, 2))}</pre></details><button id="confirm-asset">Authorize ${prepared.type === "inscription" ? "commit + reveal" : "on-chain transfer"}</button><button id="cancel-asset" class="outline">Cancel</button><p id="review-error" class="error"></p></section>`,
    "Review asset transfer",
    true,
  );
  if(prepared.type==='kcc20-plan') {
    const details=document.createElement('section');details.className='detail-section';
    details.innerHTML=row('Covenant ID',review.covenantId)+row('Original token cells',operation.requiredCells)+'<p class="warning-box">'+esc(`COMPLETE PAYMENT PLAN · ${review.transactionCount} fixed transactions, ONE approval. TOTAL fees: ${sompiLabel(review.totalFeeSompi)}. Self-consolidations return tokens to your wallet. Only the final transaction pays the recipient. Interrupted plans remain saved; recovery cannot change their fees, amounts or recipient.`)+'</p>'+review.steps.map((s:any,i:number)=>{
      const terms=s.psktRequest.tradeSummary;
      return '<details><summary>'+esc(`${i+1}. ${i+1===review.transactionCount?'Recipient payment':'Self-consolidation'} · ${sompiLabel(s.feeSompi)}`)+'</summary>'+row('To',terms.recipient)+row('Raw token amount',terms.amount)+row('Transaction ID',s.transactionId)+row('Token inputs',s.covenantInputCount)+row('Token outputs',s.covenantOutputCount)+row('KAS reserve top-up',sompiLabel(s.lockedKasTopUpSompi))+row('KAS released',sompiLabel(s.lockedKasReleasedSompi))+'</details>';
    }).join('');
    document.querySelector('#confirm-asset')!.before(details);
    document.querySelector('#confirm-asset')!.textContent='Authorize complete payment plan';
  }
  if(operation.compound) {
    const notice=document.createElement('p');notice.className='warning-box';
    notice.textContent=`CONSOLIDATION REQUIRED · ${operation.requiredCells??review.covenantInputCount} token cells are needed. This payment requires ${operation.transactionCount??'multiple'} remaining on-chain transactions because this contract allows only ${operation.standard==='kcc20'?3:2} token inputs per transaction. Each transaction has its own fee and approval. Only the current step's fee is quoted. Recipient NOT paid yet. Intended payment: ${operation.intendedDisplayAmount} ${operation.ticker} to ${operation.intendedRecipient}.`;
    document.querySelector('.transaction-detail')!.prepend(notice);
    if(operation.transactionCount>3 && !operation.completedSteps) {
      const acknowledge=document.createElement('label');acknowledge.className='warning-box';
      acknowledge.innerHTML='<input type="checkbox" id="ack-consolidation"> I understand this payment needs '+esc(operation.transactionCount)+' separate on-chain transactions, each with a network fee. I can stop after any step.';
      const button=document.querySelector<HTMLButtonElement>('#confirm-asset')!;
      button.before(acknowledge);button.disabled=true;
      acknowledge.querySelector<HTMLInputElement>('input')!.onchange=event=>{button.disabled=!(event.target as HTMLInputElement).checked;};
    }
  }
  document.querySelector<HTMLButtonElement>("#cancel-asset")!.onclick = () => {
    lifecycle.abort();
    view = "home";
    void render();
  };
  document.querySelector<HTMLButtonElement>("#confirm-asset")!.onclick =
    async () => {
      const button =
        document.querySelector<HTMLButtonElement>("#confirm-asset")!;
      button.disabled = true;
      button.textContent = "Authorizing…";
      try {
        const result = await command("confirmPreparedAsset", {
          preparedId: prepared.preparedId,
        });
        if(result.continuation) {
          button.textContent='Cells compounded. Waiting for next review…';
          assetTransferReview(await persistentCommand('prepareAsset', result.continuation, lifecycle.signal));
          return;
        }
        kaspaTransactionReceipt(result, {
          kind: operation.kind,
          recipient: operation.recipient,
          amount: operation.displayAmount,
          symbol:
            ticker(operation.ticker) || String(operation.kind).toUpperCase(),
        });
      } catch (error) {
        status = await command("status");
        if(status.pendingKcc20Plan) {
          const host=document.querySelector('.transaction-detail')!;host.classList.add('send-screen');
          mountPendingCompound();
          document.querySelector('#review-error')!.textContent=(error as Error).message;
          button.textContent='Plan saved — continue or abort';button.disabled=true;
          return;
        }
        if (status.pendingInscription) {
          view = "pending-reveal";
          context.returnView = "home";
          pendingReveal((error as Error).message);
          return;
        }
        document.querySelector("#review-error")!.textContent = (
          error as Error
        ).message;
        button.disabled = false;
        button.textContent = prepared.type === 'inscription' ? 'Authorize commit + reveal' : 'Authorize on-chain transfer';
      }
    };
}
function recipientPicker() {
  const overlay = document.createElement("div");
  overlay.className = "kaspire-modal";
  const own = status.addresses.filter((item: any) => item.receiveRotation !== true).map((item: any) => ({
    ...item,
    detail: item.watchOnly ? "Watch wallet" : item.path,
  }));
  overlay.innerHTML = `<section class="recipient-sheet"><div class="sheet-title"><h2>Address book</h2><button id="close-picker" class="icon">×</button></div><label class="allowlist"><span><b>Only allow saved recipients</b><small>${status.settings.recipientAllowlist ? "Enabled" : "Disabled"}</small></span></label><h3>CONTACTS</h3>${status.contacts.map((item: any) => `<button class="recipient-row" data-address="${esc(item.address)}"><span>♙</span><span><b>${esc(item.name)}</b><small>${short(item.address)}</small></span></button>`).join("") || '<p class="muted">No saved contacts.</p>'}<h3>MY WALLETS</h3>${own.map((item: any) => `<button class="recipient-row" data-address="${esc(item.address)}"><span>▣</span><span><b>${esc(item.name)}</b><small>${esc(item.detail)} · ${short(item.address)}</small></span></button>`).join("")}</section>`;
  document.body.append(overlay);
  overlay.querySelector<HTMLButtonElement>("#close-picker")!.onclick = () =>
    overlay.remove();
  overlay.querySelectorAll<HTMLButtonElement>("[data-address]").forEach(
    (button) =>
      (button.onclick = () => {
        document.querySelector<HTMLInputElement>("#recipient")!.value =
          button.dataset.address ?? "";
        overlay.remove();
      }),
  );
}
function sompiLabel(value: any) {
  if (value == null) return "—";
  const raw = BigInt(String(value));
  const digits = (raw < 0n ? -raw : raw).toString().padStart(9, "0");
  const fraction = digits.slice(-8).replace(/0+$/g, "");
  return `${raw < 0n ? "-" : ""}${digits.slice(0, -8)}${fraction ? `.${fraction}` : ""} KAS`;
}
function prettyJson(value: unknown) {
  return JSON.stringify(
    value,
    (_key, nested) =>
      typeof nested === "bigint" ? nested.toString() : nested,
    2,
  );
}
const activityFeeds=new Map<string,ActivityFeed>();
let refreshStandardActivity:(()=>void)|undefined;
async function activity() {
  shell(
    '<section class="activity"><p class="eyebrow">Activity</p><h1>Transactions</h1><div id="activity-status" class="activity-status"></div><div id="history"></div><button id="activity-more" class="outline" hidden>Load more</button></section>',
    "Activity",
    true,
  );
  const host=document.querySelector<HTMLElement>('#history')!;
  const key=`${status.network}:${status.selectedAddress}`;
  let feed=activityFeeds.get(key);
  if(!feed){if(activityFeeds.size>=8)activityFeeds.clear();feed=new ActivityFeed();activityFeeds.set(key,feed);}
  const currentFeed=feed;
  const sources=isL2()?['L2 history']:['Saved activity','KAS history',...(status.network==='mainnet'?['KRC20 history','KRON history','NFT/name history','Covenant history']:[])];
  const active=()=>document.querySelector('#history')===host;
  const group=(text:any)=>String(text??'').replace(/^(-?\d+)(?=\.| |$)/,whole=>whole.replace(/\B(?=(\d{3})+(?!\d))/g,','));
  const draw=()=>{
    if(!active())return;
    const state=currentFeed.snapshot(),rows=state.items;
    host.innerHTML = rows.length
      ? rows
          .map((item: any, index: number) => {
            item={...item};
            if (isL2()) {
              const own = String(snapshot?.address ?? "").toLowerCase();
              item.incoming = String(item.to ?? "").toLowerCase() === own;
              item.isAccepted = item.status !== "error";
              item.assetKind = item.symbol;
              item.assetSymbol = item.symbol;
              item.displayAmount = item.amount;
              item.counterparty = item.incoming ? item.from : item.to;
              item.from = [{address:item.from}]; item.to = [{address:item.to}];
            }
            const direction = item.selfTransfer ? "Internal transfer" : item.incoming ? "Received" : "Sent";
            if (!isL2() && ["KRC20", "KRC721", "KCC20"].includes(String(item.assetKind).replaceAll("-", "").toUpperCase())) {
              item.assetSymbol = ticker(item.assetSymbol);
            }
            const amount =
              !isL2() && item.assetKind === "KAS"
                ? group(sompiLabel(item.amountSompi))
                : `${item.displayAmount ? `${esc(group(item.displayAmount))} ` : ""}${esc(item.assetSymbol ?? item.assetKind)}${item.tokenId && String(item.assetKind).includes('721') ? ` #${esc(item.tokenId)}` : ""}`;
            const assetLabel=String(item.assetSymbol??item.assetKind);
            const displayed=status.settings.hideBalances?'••••••':!isL2()&&item.assetKind!=='KAS'
              ? `<span class="activity-amount">${item.selfTransfer?'':item.incoming?'+':'-'}${esc(group(item.displayAmount))}</span> <small class="activity-asset-label" title="${esc(assetLabel)}">${esc(assetLabel)}${item.tokenId&&String(item.assetKind).includes('721')?` #${esc(item.tokenId)}`:''}</small>`
              : `${item.selfTransfer ? "" : item.incoming ? "+" : "-"}${amount}`;
            return `<button class="activity-row" data-tx="${index}"><span class="activity-direction ${item.incoming ? "incoming" : "outgoing"}">${item.incoming ? "↙" : "↗"}</span><span><b>${direction}</b><small title="${esc(assetLabel)}">${esc(item.assetKind)}${item.assetSymbol && item.assetSymbol !== item.assetKind ? ` · ${esc(item.assetSymbol)}` : ""}${item.amountIsWalletChange ? " · Wallet balance change" : ""}</small><em>${item.blockTime ? new Date(item.blockTime).toLocaleString() : "Pending"} · ${short(item.transactionId)}</em>${item.counterparty ? `<em>${item.incoming ? "From" : "To"} ${short(item.counterparty)}</em>` : ""}</span><strong>${displayed}</strong><i>›</i></button>`;
          })
          .join("")
      : currentFeed.loading.size?'<div class="loading">Loading activity…</div>':currentFeed.warnings.size?'':'<div class="empty">No transactions yet.</div>';
    document
      .querySelectorAll<HTMLButtonElement>("[data-tx]")
      .forEach(
        (button) =>
          (button.onclick = () =>
            transactionDetail(isL2()?normalizeL2Activity(rows[Number(button.dataset.tx)]):rows[Number(button.dataset.tx)])),
      );
    const info=document.querySelector<HTMLElement>('#activity-status')!;
    info.hidden=!currentFeed.loading.size&&!currentFeed.warnings.size;
    info.innerHTML=`${currentFeed.loading.size?'<p>Loading additional activity sources…</p>':''}${currentFeed.warnings.size?'<b>Activity is incomplete</b>':''}${[...currentFeed.warnings.values()].map(w=>`<p>${esc(w)}</p>`).join('')}${currentFeed.warnings.size?'<button id="activity-retry" class="outline">Retry activity</button>':''}`;
    info.querySelector<HTMLButtonElement>('#activity-retry')?.addEventListener('click',()=>reload([...currentFeed.warnings.keys()]));
    const more=document.querySelector<HTMLButtonElement>('#activity-more')!;
    more.hidden=!state.hasMore;
    more.disabled=currentFeed.loading.has('KAS history')||currentFeed.loading.has('L2 history');
  };
  const reload=(selected=sources)=>{
    for(const source of selected)void currentFeed.load(source,()=>rawCommand('historySource',{source,limit:currentFeed.limit+1}),draw);
  };
  document.querySelector<HTMLButtonElement>('#activity-more')!.onclick=()=>{currentFeed.showMore();draw();reload();};
  refreshStandardActivity=()=>{if(active())reload(['Covenant history']);};
  draw();reload();
}
function normalizeL2Activity(item:any) {
  const own=String(snapshot?.address??'').toLowerCase(),incoming=String(item.to??'').toLowerCase()===own;
  return {...item,incoming,isAccepted:item.status!=='error',assetKind:item.symbol,assetSymbol:item.symbol,displayAmount:item.amount,
    counterparty:incoming?item.from:item.to,from:[{address:item.from}],to:[{address:item.to}]};
}

type MarketTab = "browse" | "names" | "listings";
const market = {
  offers: [] as any[], saved: [] as any[], names: [] as any[], statuses: {} as Record<string, any>,
  published: new Set<string>(), tab: "browse" as MarketTab, query: "", sort: 'newest', lengths: new Set<number>(),
  limit: 12, generation: 0, loading: false, namesLoading: false, savedLoading: false, error: "", verifyEpoch: 0,
  directoryError: "", namesError: "", savedError: "", address: "",
};
function marketPrice(value: any) { return `${sompiLabel(value)}`; }
function marketStatusLabel(value: any) {
  return value?.state === "active" ? "Listed · locked in sale covenant" : value?.state === "pending" ? "Awaiting confirmation" :
    value?.state === "sold" ? "Sold" : value?.state === "cancelled" ? "Cancelled · name returned to seller" :
    value?.state === "unavailable" ? "Status unavailable · retry verification" : "Checking listing…";
}
function sortedMarketRows(rows: any[], mine = false) {
  const result = [...rows];
  if (mine) {
    const group = (offer: any) => market.statuses[offer.listingTxId]?.state === "active" ? 0 :
      ["sold", "cancelled"].includes(market.statuses[offer.listingTxId]?.state) ? 2 : 1;
    return result.reverse().sort((a, b) => group(a) - group(b));
  }
  result.sort((a, b) => {
    if (market.sort === 'newest') return Number(b.listedAt ?? 0) - Number(a.listedAt ?? 0) || String(a.listingTxId).localeCompare(String(b.listingTxId));
    const difference = Number(a.terms.priceSompi) - Number(b.terms.priceSompi);
    return difference === 0 ? String(a.terms.name).localeCompare(String(b.terms.name)) : market.sort === 'desc' ? -difference : difference;
  });
  return result;
}
function visibleMarketRows() {
  const source = market.tab === "listings" ? sortedMarketRows(market.saved, true) :
    sortedMarketRows(filteredMarketRows());
  return source.slice(0, market.limit);
}
function filteredMarketRows() {
  return market.offers.filter(offer => {
    const length = Array.from(String(offer.terms.name)).length;
    const group = length <= 3 ? 0 : length <= 6 ? 1 : length <= 9 ? 2 : 3;
    return `${offer.terms.name}.k`.includes(market.query.trim().toLowerCase()) && (!market.lengths.size || market.lengths.has(group));
  });
}
function marketOfferCard(offer: any, mine: boolean) {
  const item = market.statuses[offer.listingTxId], active = item?.state === "active";
  const terminal = ["sold", "cancelled"].includes(item?.state);
  const recovery = mine && !terminal ? '<button class="outline recovery-code">Recovery code</button>' : "";
  const trade = dotkMarketWritesPaused ? "" : mine
    ? terminal ? "" : `<button class="outline publish-offer" ${market.published.has(offer.listingTxId) ? "disabled" : ""}>${market.published.has(offer.listingTxId) ? "Published" : "Publish"}</button><button class="cancel-offer" ${active ? "" : "disabled"}>Cancel listing</button>`
    : `<button class="buy-offer" ${active ? "" : "disabled"}>Review purchase</button>`;
  return `<article class="market-offer" data-offer="${esc(offer.listingTxId)}"><h2 data-preserve-case>${esc(offer.terms.name)}.k</h2><strong>${esc(marketPrice(offer.terms.priceSompi))}</strong><p class="market-status">${esc(marketStatusLabel(item))}</p>${item?.transactionId ? `<code>${esc(item.transactionId)}</code>` : ""}${recovery || trade ? `<div class="market-actions">${recovery}${trade}</div>` : ""}</article>`;
}
function paintMarketplace() {
  const host = document.querySelector<HTMLElement>("#market-content");
  if (!host) return;
  if (status.network !== "mainnet") {
    host.innerHTML = `<div class="review-card"><p>K-Agora is available on Layer 1 only.</p><button id="market-layer1">Switch to Layer 1</button></div>`;
    host.querySelector<HTMLButtonElement>("#market-layer1")!.onclick = async () => { await command("setNetwork", { network: "mainnet" }); await render(); };
    return;
  }
  const tabs = `<div class="market-tabs">${[["browse","Browse"],["names","My names"],["listings","My listings"]].map(([id,label]) => `<button data-market-tab="${id}" class="${market.tab === id ? "active" : ""}">${label}</button>`).join("")}</div>`;
  const note = dotkMarketWritesPaused
    ? `<div class="review-card" id="dotk-trading-paused"><b>${esc(dotkMarketPauseTitle)}</b><p>${esc(dotkMarketPauseNotice)}</p></div>`
    : "";
  const hint = (text: string) => text ? `<p class="market-status" role="status">${esc(text)}</p>` : "";
  let body = "";
  if (market.tab === "browse") {
    const rows = visibleMarketRows();
    body = `<div class="market-tools"><label>Search dot.k names<input id="market-search" value="${esc(market.query)}"></label><label>Sort offers<select id="market-sort">${[['newest','Newest listings'],['asc','Price: Low to High'],['desc','Price: High to Low']].map(([value,label])=>`<option value="${value}" ${market.sort===value?'selected':''}>${label}</option>`).join('')}</select></label></div><details class="review-card"><summary>Name length</summary>${['1–3 characters','4–6 characters','7–9 characters','10+ characters'].map((label,index)=>`<label><input type="checkbox" data-market-length="${index}" ${market.lengths.has(index)?'checked':''}> ${label}</label>`).join('')}</details>${hint(market.directoryError)}${rows.length ? rows.map((offer) => marketOfferCard(offer, offer.terms.seller === status.selectedAddress)).join("") : market.loading ? '<div class="loading">Loading offers…</div>' : market.directoryError ? '' : '<div class="empty">No offers found</div>'}${filteredMarketRows().length > market.limit ? '<button id="market-more" class="outline">Load more</button>' : ""}`;
  } else if (market.tab === "names") {
    body = `${hint(market.namesError)}${market.namesLoading ? '<div class="loading">Loading names…</div>' : ""}${market.names.length ? market.names.map((name) => `<article class="market-name"><span class="market-name-icon">@</span><b data-preserve-case>${esc(name.name)}</b>${dotkMarketWritesPaused ? "" : `<button class="list-name" data-name="${esc(name.name)}">List for sale</button>`}</article>`).join("") : !market.namesLoading && !market.namesError ? '<div class="empty">No dot.k names found for this address</div>' : ""}`;
  } else {
    const rows = visibleMarketRows();
    const loading = market.loading || market.savedLoading;
    body = `<button id="market-import" class="outline">Restore listing recovery code</button>${dotkMarketWritesPaused ? "" : '<div class="review-card"><p>Cancel a listing first to change its price. Once cancellation is confirmed, refresh My names and list again.</p></div>'}${hint(market.directoryError)}${hint(market.savedError)}${loading ? '<div class="loading">Checking for additional listings…</div>' : ""}${rows.length ? rows.map((offer) => marketOfferCard(offer, true)).join("") : loading || market.directoryError || market.savedError ? "" : '<div class="empty">No saved listings</div>'}${market.saved.length > market.limit ? '<button id="market-more" class="outline">Load more</button>' : ""}`;
  }
  host.innerHTML = `${note}${tabs}${market.loading ? '<div class="market-progress"></div>' : ""}${market.error ? `<p class="error">${esc(market.error)}</p>` : ""}${body}`;
  host.querySelectorAll<HTMLButtonElement>("[data-market-tab]").forEach((button) => button.onclick = () => {
    market.tab = button.dataset.marketTab as MarketTab; market.limit = 12; paintMarketplace(); void verifyVisibleMarket();
  });
  const search = host.querySelector<HTMLInputElement>("#market-search");
  if (search) search.oninput = () => {
    const position = search.selectionStart ?? search.value.length;
    market.query = search.value; market.limit = 12; paintMarketplace();
    const replacement = document.querySelector<HTMLInputElement>("#market-search");
    replacement?.focus(); replacement?.setSelectionRange(position, position);
    void verifyVisibleMarket();
  };
  const sort = host.querySelector<HTMLSelectElement>("#market-sort");
  if (sort) sort.onchange = () => { market.sort = sort.value; market.limit = 12; paintMarketplace(); void verifyVisibleMarket(); };
  host.querySelectorAll<HTMLInputElement>('[data-market-length]').forEach(input => input.onchange = () => {
    const group = Number(input.dataset.marketLength);
    if(input.checked)market.lengths.add(group);else market.lengths.delete(group);
    market.limit=12;paintMarketplace();host.querySelector<HTMLDetailsElement>('details')?.setAttribute('open','');void verifyVisibleMarket();
  });
  host.querySelector<HTMLButtonElement>("#market-more")?.addEventListener("click", () => { market.limit += 12; paintMarketplace(); void verifyVisibleMarket(); });
  host.querySelector<HTMLButtonElement>("#market-import")?.addEventListener("click", restoreMarketOffer);
  host.querySelectorAll<HTMLButtonElement>(".list-name").forEach((button) => button.onclick = () => listMarketName(button.dataset.name ?? ""));
  host.querySelectorAll<HTMLElement>(".market-offer").forEach((card) => {
    const offer = [...market.offers, ...market.saved].find((row) => row.listingTxId === card.dataset.offer); if (!offer) return;
    card.querySelector<HTMLButtonElement>(".buy-offer")?.addEventListener("click", () => prepareMarketAction("buy", offer));
    card.querySelector<HTMLButtonElement>(".cancel-offer")?.addEventListener("click", () => prepareMarketAction("cancel", offer));
    card.querySelector<HTMLButtonElement>(".recovery-code")?.addEventListener("click", () => recoveryModal(offer));
    card.querySelector<HTMLButtonElement>(".publish-offer")?.addEventListener("click", async () => { try { await command("dotkMarketPublish", { offer }); market.published.add(offer.listingTxId); toast("Offer published"); await loadMarketplace(); } catch (error) { market.error = (error as Error).message; paintMarketplace(); } });
  });
  classicCase(host);
}
async function marketplace() {
  if (status.network === "testnet-10") return rocketMarketplace();
  if (status.network !== "mainnet") { toast("K-Agora is available on Kaspa Layer 1 only.",true); return; }
  context.returnView = "home";
  return agoraChooser(nftHooks());
}
function nftHooks() {
  return {command, shell, address:()=>String(status.selectedAddress), dotk:()=>void dotkMarketplace(), nexus:()=>void openNexus(nexusHooks()),
    send:(nft:any)=>send({kind:"krc721",symbol:nft.ticker,tokenId:nft.tokenId,raw:{...nft,symbol:nft.ticker}})};
}
function nexusHooks(){return {command,shell,address:()=>String(status.selectedAddress),market:(nft?:any,seller?:boolean)=>void openNftMarket(nftHooks(),seller?nft:undefined,seller?'owned':'browse')};}
async function dotkMarketplace() {
  market.tab = "browse"; market.limit = 12; market.query = ""; market.error = ""; market.statuses = {};
  shell('<section class="marketplace-screen"><div class="market-title"><span class="market-emblem">'+agoraIcon()+'</span><div><p class="eyebrow">DOT.K MARKETPLACE</p><h1>K-Agora</h1></div><button id="market-refresh" class="icon" aria-label="Refresh marketplace">↻</button></div><div id="market-content"><div class="loading">Loading marketplace…</div></div></section>', "K-Agora", true);
  document.querySelector<HTMLButtonElement>("#market-refresh")!.onclick = () => { void loadMarketplace(); };
  if (status.network === "mainnet") await loadMarketplace(); else paintMarketplace();
}
async function loadMarketplace() {
  const generation = ++market.generation, seller = String(status.selectedAddress ?? "");
  const current = () => generation === market.generation && status.selectedAddress === seller &&
    status.network === "mainnet" && !!document.querySelector("#market-content");
  if (market.address !== seller) {
    market.address = seller; market.saved = []; market.names = []; market.offers = []; market.published.clear();
  }
  market.loading = market.namesLoading = market.savedLoading = true;
  market.error = market.directoryError = market.savedError = market.namesError = "";
  market.statuses = {};
  paintMarketplace();
  const show = () => { if (current()) { paintMarketplace(); void verifyVisibleMarket(); } };
  void command("dotkMarketNames").then(names => {
    if (current()) market.names = names;
  }).catch(() => {
    if (current()) market.namesError = "Name lookup is unavailable. Refresh to retry.";
  }).finally(() => { if (current()) { market.namesLoading = false; paintMarketplace(); } });
  const local = command("dotkMarketSaved", { seller }).then(saved => {
    if (current()) market.saved = mergeDotkOffers(saved, market.saved);
  }).catch(() => {
    if (current()) market.savedError = "Saved listing recovery data could not be loaded. Refresh to retry.";
  }).finally(() => { if (current()) { market.savedLoading = false; show(); } });
  const directory = command("dotkMarketOffers").then(async ({offers, complete}) => {
    if (!current()) return;
    market.loading = false;
    market.offers = complete ? offers : mergeDotkOffers(offers, market.offers);
    market.published = new Set(market.offers.map(offer => offer.listingTxId));
    if (!complete) market.directoryError = "The marketplace directory is incomplete. Found and saved listings remain visible.";
    const mine = offers.filter((offer: any) => offer.terms.seller === seller);
    // Show discoveries immediately, even when local storage is unavailable.
    market.saved = mergeDotkOffers(market.saved, mine);
    show();
    if (!mine.length) return;
    try {
      const restored = await command("dotkMarketRemember", { offers: mine, seller });
      if (current()) market.saved = mergeDotkOffers(restored, market.saved);
    } catch {
      if (current()) market.savedError = "Found listings are visible, but recovery data could not be saved on this device.";
    }
  }).catch(() => {
    if (current()) market.directoryError = "The marketplace directory is unavailable. Found and saved listings remain visible.";
  }).finally(() => { if (current()) { market.loading = false; show(); } });
  await Promise.all([local, directory]);
}
async function verifyVisibleMarket() {
  const epoch = ++market.verifyEpoch;
  const generation = market.generation;
  const current = () => !!document.querySelector("#market-content") && status.selectedAddress === market.address &&
    status.network === "mainnet" && generation === market.generation && epoch === market.verifyEpoch &&
    market.tab !== "names";
  while (current()) {
    const pending = visibleMarketRows().filter((offer) => !market.statuses[offer.listingTxId]).slice(0, 2);
    if (!pending.length) break;
    await Promise.all(pending.map(async offer => {
      const result = await command("dotkMarketStatus", { offer }).catch(() => ({state: "unavailable"}));
      if (current()) market.statuses[offer.listingTxId] = result;
    }));
    if (current()) { market.offers = market.offers.filter(offer => !["sold", "cancelled"].includes(market.statuses[offer.listingTxId]?.state)); paintMarketplace(); }
  }
}
function listMarketName(name: string) {
  const overlay = document.createElement("div"); overlay.className = "kaspire-modal";
  overlay.innerHTML = `<section class="approval-sheet"><p class="eyebrow">LIST FOR SALE</p><h1 data-preserve-case>${esc(name)}</h1><p>The name will be locked in a sale covenant. You receive 97.9% of the price. A separate 1 KAS sale reserve is returned on sale or cancellation.</p><label>Gross price in KAS<input id="listing-price" inputmode="decimal" placeholder="Minimum 10 KAS"></label><p id="listing-error" class="error"></p><div class="approval-actions"><button id="listing-cancel" class="outline">Cancel</button><button id="listing-review">Review listing</button></div></section>`;
  document.body.append(overlay); overlay.querySelector<HTMLButtonElement>("#listing-cancel")!.onclick=()=>overlay.remove();
  overlay.querySelector<HTMLButtonElement>("#listing-review")!.onclick=async()=>{ const text=overlay.querySelector<HTMLInputElement>("#listing-price")!.value.trim(); if(!/^\d+(?:\.\d{0,8})?$/.test(text)){overlay.querySelector("#listing-error")!.textContent="Enter no more than 8 decimal places.";return;} const [whole,fraction=""]=text.split("."); const amount=Number(whole+fraction.padEnd(8,"0")); if(!Number.isSafeInteger(amount)||amount<1_000_000_000){overlay.querySelector("#listing-error")!.textContent="Marketplace minimum: 10 KAS";return;} overlay.remove(); await prepareMarketAction("list", null, name, amount); };
}
async function prepareMarketAction(action: "list"|"buy"|"cancel", offer?: any, name?: string, priceSompi?: number) {
  try { const prepared = await command("prepareDotkMarket", { action, offer, name, priceSompi }); showMarketReview(prepared); }
  catch (error) { market.error = (error as Error).message; paintMarketplace(); }
}
function showMarketReview(prepared: any) {
  const review=prepared.review, action=prepared.request.action;
  const money = [
    ["Gross sale price", review.priceSompi],
    ["Seller proceeds on purchase", review.sellerNetSompi],
    ["Marketplace fee on purchase (2.1%)", review.marketplaceFeeSompi],
    ["Sale reserve (returned to seller)", review.saleReserveSompi],
    ["Existing name bond (stays with name)", review.deedBondSompi],
    ["Network fee for this transaction", review.feeSompi],
    ["Your KAS change", review.changeSompi],
  ].map(([label,value])=>`<div class="detail-row"><span>${label}</span><b>${esc(sompiLabel(value))}</b></div>`).join("");
  const identity = [
    ["Signing account", review.sender],
    ["Seller", review.seller],
    ["Fee recipient — pinned from hub21.kas", review.feeAddress],
    ["Sale covenant ID", review.covenantId],
    ["Effective mass", review.mass],
    ["Native review hash", review.reviewHash],
  ].map(([label,value])=>`<div class="detail-row"><span>${label}</span><b>${esc(value)}</b></div>`).join("");
  shell(`<section class="market-review"><p class="eyebrow">SECURE REVIEW</p><h1>Review ${esc(action)}</h1><article class="market-offer"><h2 data-preserve-case>${esc(review.name)}.k</h2>${money}${identity}</article><div class="review-card"><p>The sale reserve is not a fee. Listing locks the name on-chain. A sale and a cancellation can race; only one can succeed. Never send payments directly to the deed or sale address.</p></div><details class="raw-json"><summary>Raw transaction JSON (unsigned)</summary><pre>${esc(prettyJson(JSON.parse(review.transactionJson)))}</pre></details><p id="market-review-error" class="error"></p><div class="approval-actions"><button id="market-review-cancel" class="outline">Cancel</button><button id="market-review-submit">Authorize transaction</button></div></section>`, "K-Agora", true);
  document.querySelector<HTMLButtonElement>("#market-review-cancel")!.onclick=()=>{view="marketplace";void render();};
  document.querySelector<HTMLButtonElement>("#back")!.onclick=()=>{view="marketplace";void render();};
  document.querySelector<HTMLButtonElement>("#market-review-submit")!.onclick=async()=>{const button=document.querySelector<HTMLButtonElement>("#market-review-submit")!;button.disabled=true;try{const result=await command("submitDotkMarket",{request:prepared.request,review});marketReceipt(result);}catch(error){document.querySelector("#market-review-error")!.textContent=(error as Error).message;button.disabled=false;}};
}
function marketReceipt(result:any) {
  shell(`<section class="receipt-screen"><div class="receipt-check">✓</div><p class="eyebrow">TRANSACTION SUBMITTED</p><h1>${result.action==="list"?(result.published?"Listed for sale":"Publication needs attention"):"Transaction submitted"}</h1><p>${result.action==="list"&&!result.published?"The name is locked, but the offer is not yet visible. Open My listings and tap Publish after confirmation.":"K-Agora refreshes when you close this receipt."}</p><div class="copy-detail"><label>Transaction ID</label><code>${esc(result.transactionId)}</code><button id="market-copy-tx">Copy transaction ID</button></div><details class="raw-json"><summary>Raw JSON output</summary><pre>${esc(prettyJson(result))}</pre></details><button id="market-done">Done</button></section>`,"K-Agora");
  document.querySelector<HTMLButtonElement>("#market-copy-tx")!.onclick=()=>copy(result.transactionId,"Transaction ID copied");
  document.querySelector<HTMLButtonElement>("#market-done")!.onclick=()=>{view="marketplace";void render();};
}
function recoveryModal(offer:any) { const code=prettyJson(offer), overlay=document.createElement("div"); overlay.className="kaspire-modal"; overlay.innerHTML=`<section class="approval-sheet"><p class="eyebrow">PUBLIC RECOVERY CODE</p><h1>Save listing recovery code</h1><p>Keep this with your wallet backup. It contains no private key.</p><pre class="recovery-json">${esc(code)}</pre><div class="approval-actions"><button id="recovery-close" class="outline">Close</button><button id="recovery-copy">Copy code</button></div></section>`; document.body.append(overlay); overlay.querySelector<HTMLButtonElement>("#recovery-close")!.onclick=()=>overlay.remove(); overlay.querySelector<HTMLButtonElement>("#recovery-copy")!.onclick=()=>copy(code,"Recovery code copied"); }
function restoreMarketOffer() { const overlay=document.createElement("div");overlay.className="kaspire-modal";overlay.innerHTML=`<section class="approval-sheet"><p class="eyebrow">RESTORE LISTING</p><h1>Recovery code</h1><textarea id="market-recovery-input" rows="8" placeholder="Listing JSON — never enter a seed or private key"></textarea><p id="market-restore-error" class="error"></p><div class="approval-actions"><button id="market-restore-cancel" class="outline">Cancel</button><button id="market-restore">Restore</button></div></section>`;document.body.append(overlay);overlay.querySelector<HTMLButtonElement>("#market-restore-cancel")!.onclick=()=>overlay.remove();overlay.querySelector<HTMLButtonElement>("#market-restore")!.onclick=async()=>{try{const text=overlay.querySelector<HTMLTextAreaElement>("#market-recovery-input")!.value;if(text.length>8192)throw new Error("Recovery code too large.");await command("dotkMarketSave",{offer:JSON.parse(text)});overlay.remove();await loadMarketplace();}catch(error){overlay.querySelector("#market-restore-error")!.textContent=(error as Error).message;}}; }
type RocketTab = "swaps" | "activity";
const rocket = {
  tab: "swaps" as RocketTab,
  tokens: [] as any[],
  activity: [] as any[],
  query: "",
  selected: null as any,
  tokenContext: null as any,
  quote: null as any,
  side: "buy" as "buy" | "sell",
  amount: "",
  loading: false,
  error: "",
  busy: false,
};

function rocketKas(value: any) {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  return Number.isFinite(number)
    ? `${number.toFixed(Math.abs(number) < 1 ? 8 : 2)} KAS`
    : "—";
}
function sompiMagnitude(value: any) {
  try {
    return sompiLabel(BigInt(String(value)).toString().replace("-", ""));
  } catch {
    return "—";
  }
}
function rocketRows() {
  const query = rocket.query.trim().toLowerCase();
  return rocket.tokens.filter(
    (token) =>
      !query ||
      String(token.ticker).toLowerCase().includes(query) ||
      String(token.name).toLowerCase().includes(query) ||
      String(token.tokenId).toLowerCase().includes(query),
  );
}
function paintRocket() {
  const host = document.querySelector<HTMLElement>("#market-content");
  if (!host || status.network !== "mainnet") return;
  if (rocket.selected) return paintRocketTrade(host);
  const tabs = `<div class="market-tabs two"><button data-rocket-tab="swaps" class="${rocket.tab === "swaps" ? "active" : ""}">DEX swaps</button><button data-rocket-tab="activity" class="${rocket.tab === "activity" ? "active" : ""}">My activity</button></div>`;
  let body = "";
  if (rocket.tab === "swaps") {
    const rows = rocketRows();
    body = `<div class="review-card"><b>KaspaRocket · Mainnet</b><p>Market swaps across covenant bonding curves, AMMs and order books.</p></div><div class="market-tools"><label>Token ticker, name or covenant ID<input id="rocket-search" value="${esc(rocket.query)}"></label></div>${rows.map((token) => `<button class="rocket-token market-offer" data-rocket-token="${esc(token.tokenId)}"><span class="rocket-logo">${token.image ? `<img src="${esc(token.image)}" alt="">` : "◈"}</span><span><b>${esc(String(token.ticker).toUpperCase())}</b><small>${esc(token.name)}</small><code>${esc(token.tokenId)}</code><em>Price ${esc(rocketKas(token.priceKas))} · Pool ${esc(rocketKas(token.poolValueKas))}</em></span><i>›</i></button>`).join("") || (rocket.loading ? '<div class="loading">Loading covenant tokens…</div>' : '<div class="empty">No tokens found</div>')}`;
  } else {
    body = rocket.activity.length
      ? rocket.activity
          .map((item) => {
            const ticker = String(
              item.ticker ?? item.token_ticker ?? "TOKEN",
            ).toUpperCase();
            const tokenId = String(
              item.token_id ?? item.kcc20_covenant_id ?? "",
            );
            return `<details class="market-offer"><summary><b>${esc(String(item.side ?? item.type ?? "swap").toUpperCase())} ${esc(ticker)}</b><code>${esc(tokenId)}</code></summary><pre class="recovery-json">${esc(prettyJson(item))}</pre></details>`;
          })
          .join("")
      : rocket.loading
        ? '<div class="loading">Loading swap activity…</div>'
        : '<div class="empty">No KaspaRocket swaps yet.</div>';
  }
  host.innerHTML = `${tabs}${rocket.error ? `<p class="error">${esc(rocket.error)}</p>` : ""}${body}`;
  host.querySelectorAll<HTMLElement>('[data-rocket-token]').forEach(button=>{const token=rocket.tokens.find(t=>t.tokenId===button.dataset.rocketToken),em=button.querySelector<HTMLElement>('em');if(em&&token)void showDexMetrics(em,{capKas:token.marketCapKas,priceKas:token.priceKas,volumeKas:token.volume24hKas});});
  host.querySelectorAll<HTMLButtonElement>("[data-rocket-tab]").forEach(
    (button) =>
      (button.onclick = () => {
        rocket.tab = button.dataset.rocketTab as RocketTab;
        paintRocket();
      }),
  );
  const search = host.querySelector<HTMLInputElement>("#rocket-search");
  if (search)
    search.oninput = () => {
      const position = search.selectionStart ?? search.value.length;
      rocket.query = search.value;
      paintRocket();
      const replacement =
        document.querySelector<HTMLInputElement>("#rocket-search");
      replacement?.focus();
      replacement?.setSelectionRange(position, position);
    };
  host.querySelectorAll<HTMLButtonElement>("[data-rocket-token]").forEach(
    (button) =>
      (button.onclick = async () => {
        rocket.selected = rocket.tokens.find(
          (token) => token.tokenId === button.dataset.rocketToken,
        );
        rocket.tokenContext = null;
        rocket.quote = null;
        rocket.amount = "";
        rocket.error = "";
        paintRocket();
        try {
          rocket.tokenContext = await command("rocketTokenContext", {
            tokenId: rocket.selected.tokenId,
          });
        } catch (error) {
          rocket.error = (error as Error).message;
        }
        paintRocket();
      }),
  );
  classicCase(host);
}

function paintRocketTrade(host: HTMLElement) {
  const token = rocket.selected;
  const context = rocket.tokenContext;
  const quote = rocket.quote;
  const address = status.selectedAddress;
  const active = () => host.isConnected && status.selectedAddress === address && rocket.selected?.tokenId === token.tokenId && status.network === 'mainnet';
  const setBusy = (busy: boolean) => {
    rocket.busy = busy;
    if (host.isConnected) host.querySelectorAll<HTMLInputElement | HTMLButtonElement>('#rocket-amount, .rocket-side button, #rocket-quote, #rocket-resume, #rocket-review')
        .forEach(control => control.disabled = busy || (control.id === 'rocket-review' && Boolean(rocket.tokenContext?.pending)));
  };
  const refreshContext = async () => {
    const value = await command('rocketTokenContext', {tokenId: token.tokenId});
    if (active()) rocket.tokenContext = value;
  };
  const available = !context
    ? "…"
    : rocket.side === "buy"
      ? `${fmt(Number(context.balanceKas ?? 0))} KAS`
      : `${context.holdingDisplay ?? "0"} ${String(token.ticker).toUpperCase()}`;
  host.innerHTML = covenantTradePanel({
    prefix:'rocket', name:token.name, ticker:String(token.ticker).toUpperCase(), image:token.image,
    tokenId:token.tokenId, marketId:context?.poolId ?? 'Loading…', marketLabel:'Pool covenant',
    price:rocketKas(token.priceKas), volume:rocketKas(token.volume24hKas), marketValue:rocketKas(token.poolValueKas),
    side:rocket.side, buyLabel:'KAS trade amount (DEX fees added)', amount:rocket.amount, available,
    quoteLabel:'Get live quote', quoteDisabled:!context, reviewDisabled:!context, error:rocket.error,
    quoteHtml:quote ? detailRow('Token amount', `${quote.amountTokensDisplay ?? '—'} ${String(token.ticker).toUpperCase()}`)
      + detailRow(rocket.side==='buy'?'KAS into swap':'Gross KAS returned',sompiMagnitude(quote.kas_flow_sompi))
      + detailRow(rocket.side==='buy'?'Total KAS spent':'Net KAS received',sompiMagnitude(quote.net_kas_sompi))
      + detailRow('Treasury fee',sompiMagnitude(quote.platform_fee_sompi))
      + detailRow('Partner fee',sompiMagnitude(quote.partner_fee_sompi)) : undefined,
  });
  host.querySelector<HTMLButtonElement>("#rocket-back")!.onclick = () => {
    rocket.selected = null;
    rocket.quote = null;
    rocket.error = "";
    paintRocket();
  };
  if(rocket.side==='sell')host.querySelector('.form label')?.before(sellPresets(context?.holdingRaw,3,value=>{rocket.amount=value;rocket.quote=null;paintRocketTrade(host);},rocket.busy));
  host.querySelectorAll<HTMLButtonElement>("[data-rocket-side]").forEach(
    (button) =>
      (button.onclick = () => {
        rocket.side = button.dataset.rocketSide as "buy" | "sell";
        rocket.quote = null;
        rocket.amount = "";
        rocket.error = "";
        paintRocket();
      }),
  );
  const amount = host.querySelector<HTMLInputElement>("#rocket-amount");
  if (amount)
    amount.oninput = () => {
      const decimals = rocket.side === "buy" ? 8 : 3;
      amount.value =
        amount.value
          .replace(",", ".")
          .replace(/[^\d.]/g, "")
          .match(new RegExp(`^\\d*(?:\\.\\d{0,${decimals}})?`))?.[0] ??
        "";
      rocket.amount = amount.value;
    };
  host.querySelector<HTMLButtonElement>("#rocket-quote")!.onclick = async () => {
    if (rocket.busy) return;
    setBusy(true);
    rocket.quote = null;
    try {
      rocket.error = "";
      const result = await command("rocketQuote", {
        tokenId: token.tokenId,
        poolId: context.poolId,
        side: rocket.side,
        amount: rocket.amount,
        ticker: token.ticker,
      });
      await refreshContext();
      if (active()) rocket.quote = result;
    } catch (error) {
      if (active()) rocket.error = (error as Error).message;
      try { await refreshContext(); } catch { /* Preserve the original failure and journal. */ }
    } finally {
      setBusy(false);
    }
    if (active()) paintRocket();
  };
  host.querySelector<HTMLButtonElement>("#rocket-review")!.onclick = async () => {
    if (rocket.busy || context?.pending) return;
    setBusy(true);
    const button = host.querySelector<HTMLButtonElement>("#rocket-review")!;
    try {
      button.disabled = true;
      button.textContent = "Preparing secure review…";
      const prepared = await command("prepareRocketSwap", {
        token,
        side: rocket.side,
        amount: rocket.amount,
      });
      if (active()) rocketReview(prepared);
    } catch (error) {
      if (active()) {
        rocket.error = (error as Error).message;
        paintRocket();
      }
    } finally {
      setBusy(false);
    }
  };
  const quoteButton = host.querySelector<HTMLButtonElement>('#rocket-quote')!;
  quoteButton.textContent = context?.pending || rocket.error || quote ? 'Refresh quote' : 'Get live quote';
  host.querySelector<HTMLButtonElement>('#rocket-review')!.disabled = !context || Boolean(context.pending) || rocket.busy;
  if (context?.pending) {
    const card = document.createElement('article'); card.className = 'review-card kron-recovery';
    card.innerHTML = `<h2>Signed swap saved</h2><p>Check its status, or refresh the quote to safely check for an obsolete plan.</p><p>${esc(context.pending.token?.ticker)} · ${esc(context.pending.side)}</p><button id="rocket-resume">Check saved swap</button>`;
    quoteButton.before(card);
    card.querySelector<HTMLButtonElement>('#rocket-resume')!.onclick = async () => {
      if (rocket.busy) return;
      setBusy(true);
      try { const result = await command('resumeRocketSwap'); if (active()) rocketReceipt(result); }
      catch (error) { if (active()) rocket.error = (error as Error).message; try { await refreshContext(); } catch { /* Keep pending visible. */ } }
      finally { setBusy(false); if (active()) paintRocket(); }
    };
  }
  classicCase(host);
}

function rocketReview(prepared: any) {
  const summary = prepared.summary ?? {};
  const fees = (prepared.reviews ?? []).reduce(
    (total: bigint, review: any) =>
      total + BigInt(String(review.feeSompi ?? 0)),
    0n,
  );
  const overlay = document.createElement("div");
  overlay.className = "kaspire-modal approval-modal";
  overlay.innerHTML = covenantSwapReview({
    prefix:'rocket', network:'MAINNET', title:`${String(prepared.side).toUpperCase()} ${String(prepared.token.ticker).toUpperCase()}`,
    details:detailRow('Token covenant',prepared.token.tokenId)+detailRow('Pool covenant',prepared.poolId)
      +detailRow('Token amount',`${summary.amountTokensDisplay ?? '—'} ${String(prepared.token.ticker).toUpperCase()}`)
      +detailRow('KAS flow',sompiMagnitude(summary.kasFlowSompi))+detailRow('Treasury fee',sompiMagnitude(summary.platformFeeSompi))
      +detailRow('Partner fee',sompiMagnitude(summary.partnerFeeSompi))+detailRow('Network fees',sompiLabel(fees))
      +detailRow('Transactions',prepared.transactionCount),
    warning:'Ticker symbols are not unique. Verify both covenant IDs.',raw:prepared.rawPlan,
  });
  document.body.append(overlay);
  overlay.querySelector<HTMLButtonElement>("#rocket-cancel")!.onclick = () =>
    overlay.remove();
  overlay.querySelector<HTMLButtonElement>("#rocket-submit")!.onclick =
    async () => {
      const button =
        overlay.querySelector<HTMLButtonElement>("#rocket-submit")!;
      try {
        button.disabled = true;
        button.textContent = "Signing and submitting…";
        const result = await command("submitRocketSwap", { id: prepared.id });
        overlay.remove();
        rocketReceipt(result);
      } catch (error) {
        overlay.remove();
        rocket.error = (error as Error).message;
        rocket.quote = null;
        try { rocket.tokenContext = await command('rocketTokenContext', {tokenId: prepared.token.tokenId}); } catch { /* Retain the safe previous recovery view. */ }
        paintRocket();
      }
    };
}

function rocketReceipt(result: any) {
  shell(
    covenantSwapConfirmation({name:'KaspaRocket',network:'MAINNET',buttonId:'rocket-done',raw:result}),
    "KaspaRocket",
  );
  document.querySelector<HTMLButtonElement>("#rocket-done")!.onclick = () => {
    rocket.selected = null;
    view = "swap";
    void rocketMarketplace();
  };
}

async function rocketMarketplace(initialTokenId?: string) {
  if (status.network !== 'mainnet') {
    shell('<section class="marketplace-screen"><h1>KaspaRocket</h1><p>KaspaRocket currently serves Kaspa Mainnet. Switch to Layer 1 to trade. TN10 is not available from the provider.</p></section>', 'Swap', true);
    return;
  }
  rocket.selected = null;
  rocket.quote = null;
  rocket.error = "";
  shell(
    '<section class="marketplace-screen"><div class="market-title"><span class="market-emblem">'+agoraIcon()+'</span><div><p class="eyebrow">MAINNET DEX</p><h1>KaspaRocket</h1></div><button id="market-refresh" class="icon" aria-label="Refresh DEX">↻</button></div><div id="market-content"><div class="loading">Loading KaspaRocket…</div></div></section>',
    "KaspaRocket",
    true,
  );
  const load = async () => {
    rocket.loading = true;
    rocket.error = "";
    paintRocket();
    try {
      const [tokens, response] = await Promise.all([
        command("rocketTokens"),
        command("rocketActivity"),
      ]);
      rocket.tokens = tokens;
      const rows = response?.activity ?? response?.items ?? response?.data ?? [];
      rocket.activity = Array.isArray(rows) ? rows : [];
      if (initialTokenId) {
        rocket.selected = rocket.tokens.find(
          (token) => token.tokenId === initialTokenId,
        );
        if (!rocket.selected)
          throw new Error("This covenant token is no longer available.");
        rocket.tokenContext = await command("rocketTokenContext", {
          tokenId: rocket.selected.tokenId,
        });
      }
    } catch (error) {
      rocket.error = (error as Error).message;
    } finally {
      rocket.loading = false;
      paintRocket();
    }
  };
  document.querySelector<HTMLButtonElement>("#market-refresh")!.onclick = () =>
    void load();
  await load();
}

function sendEvm(token?:any) {
  let sendAllNative = false;
  const symbol = token?.symbol ?? (status.network === "igra" ? "iKAS" : "KAS");
  shell(`<section class="send-screen"><p class="eyebrow">SEND</p><h1>Send <span data-preserve-case>${esc(symbol)}</span></h1><div class="form"><label>Address<div class="recipient-input"><input id="recipient" autocomplete="off"><button id="choose-recipient" type="button" title="Address book">♙</button></div></label><label>Amount<div class="amount"><input id="amount" inputmode="decimal" placeholder="0.00"><button id="max" type="button">MAX</button></div></label><small class="available">Available: ${esc(token?.balance ?? snapshot?.balance ?? "—")} ${esc(symbol)}</small><section class="tx-meta"><span>Network</span><b>${networkLabel()}</b><span>Fee</span><b>Live RPC estimate</b><span>Signer</span><b>Native Rust security core</b></section><button id="review">REVIEW TRANSFER</button><p id="error" class="error"></p></div></section>`,"Send",true);
  const amount=document.querySelector<HTMLInputElement>("#amount")!;
  amount.oninput=()=>{sendAllNative=false;const decimals=Number(token?.decimals??18);amount.value=amount.value.replace(",",".").replace(/[^\d.]/g,"").match(new RegExp(`^\\d*(?:\\.\\d{0,${decimals}})?`))?.[0]??"";};
  document.querySelector<HTMLButtonElement>("#max")!.onclick=()=>{amount.value=String(token?.balance??snapshot?.balance??"0").replaceAll(",","");sendAllNative=!token;};
  document.querySelector<HTMLButtonElement>("#choose-recipient")!.onclick=()=>recipientPicker();
  document.querySelector<HTMLButtonElement>("#review")!.onclick=async()=>{const error=document.querySelector<HTMLElement>("#error")!,button=document.querySelector<HTMLButtonElement>("#review")!;try{button.disabled=true;button.textContent="Preparing secure review…";const prepared=await command("prepareEvmTransfer",{recipient:value("recipient"),amount:value("amount"),token,sendAll:sendAllNative});const approved=await evmReview(prepared);if(!approved)return;button.textContent="Signing and broadcasting…";const result=await command("submitEvmTransfer",{id:prepared.id});transactionReceipt(result,symbol,prepared.review.displayAmount);}catch(reason){error.textContent=(reason as Error).message;}finally{button.disabled=false;button.textContent="Review transfer";}};
}
function evmReview(prepared:any){return new Promise<boolean>(resolve=>{const overlay=document.createElement("div");overlay.className="kaspire-modal approval-modal";overlay.innerHTML=`<section class="approval-sheet"><p class="eyebrow">SECURE REVIEW</p><h1>Review Layer 2 transfer</h1><div class="approval-details"><p>Network: ${esc(prepared.review.network)}</p><p>Recipient: ${esc(prepared.review.recipient)}</p><p>Amount: ${esc(prepared.review.displayAmount)} ${esc(prepared.review.tokenSymbol)}</p><p>Network fee: ${esc(prepared.fee)} ${esc(prepared.nativeSymbol)}</p></div><details class="raw-json"><summary>Raw JSON output</summary><pre>${esc(prettyJson(prepared.rawJson))}</pre></details><div class="approval-actions"><button id="cancel-evm" class="outline">Cancel</button><button id="approve-evm">Approve</button></div></section>`;document.body.append(overlay);overlay.querySelector<HTMLButtonElement>("#cancel-evm")!.onclick=()=>{overlay.remove();resolve(false)};overlay.querySelector<HTMLButtonElement>("#approve-evm")!.onclick=()=>{overlay.remove();resolve(true)};});}
function transactionReceipt(result:any,symbol:string,amount:string){shell(`<section class="transaction-detail"><header class="tx-detail-head"><span class="activity-direction outgoing">✓</span><span><h1>Transaction sent</h1><b>${esc(amount)} ${esc(symbol)}</b></span></header><section class="detail-section"><h3>Network</h3>${detailRow("Network",networkLabel())}${detailRow("Status","Confirmed")}</section><section class="copy-detail"><label>Transaction ID</label><code>${esc(result.transactionId)}</code><button id="copy-detail">Copy transaction ID</button></section><details class="raw-json"><summary>Raw JSON output</summary><pre>${esc(prettyJson(result))}</pre></details><button id="done">Done</button></section>`,"Transaction details",true);document.querySelector<HTMLButtonElement>("#copy-detail")!.onclick=()=>copy(result.transactionId,"Transaction ID copied");document.querySelector<HTMLButtonElement>("#done")!.onclick=()=>{view="home";void render();};}
function transactionDetail(item: any) {
  context.returnView = "activity";
  const direction = item.selfTransfer ? "Internal transfer" : item.incoming ? "Received" : "Sent",
    amount =
      item.assetKind === "KAS"
        ? sompiLabel(item.amountSompi)
        : `${item.displayAmount ?? ""} ${item.assetSymbol ?? item.assetKind}${item.tokenId && item.assetKind !== "KCC20" ? ` #${item.tokenId}` : ""}`;
  const parties = (title: string, rows: any[]) =>
    `<section class="detail-section"><h3>${title}</h3>${rows?.length ? rows.map((row) => `<div class="party"><code>${esc(row.address || "Address unavailable")}</code>${row.isWallet ? "<small>Your wallet</small>" : ""}${row.amountSompi != null ? `<b>${sompiLabel(row.amountSompi)}</b>` : ""}${row.ownerId ? `<small>Owner / Covenant: <span>${esc(row.ownerId)}</span></small>` : ""}</div>`).join("") : "<p>Not available</p>"}</section>`;
  const kcc =
    item.assetKind === "KCC20" && item.covenantId
      ? `<section class="detail-section"><h3>KCC20 covenant</h3>${detailRow("Covenant ID", item.covenantId)}${item.templateHash ? detailRow("Template hash", item.templateHash) : ""}${item.inputCount != null ? detailRow("Covenant inputs", fmt(item.inputCount, 0)) : ""}${item.outputCount != null ? detailRow("Covenant outputs", fmt(item.outputCount, 0)) : ""}${item.lockedKasSompi != null ? detailRow("KAS in token inputs", sompiLabel(item.lockedKasSompi)) : ""}${Number(item.lockedKasTopUpSompi) ? detailRow("KAS reserve top-up", sompiLabel(item.lockedKasTopUpSompi)) : ""}${Number(item.lockedKasReleasedSompi) ? detailRow("KAS returned to wallet", sompiLabel(item.lockedKasReleasedSompi)) : ""}${item.lockedKasOutputSompi != null ? detailRow("KAS in new token cells", sompiLabel(item.lockedKasOutputSompi)) : ""}${item.computeMass != null ? detailRow("Compute mass", fmt(item.computeMass, 0)) : ""}${item.storageMass != null ? detailRow("Storage mass", fmt(item.storageMass, 0)) : ""}${item.transientMass != null ? detailRow("Transient mass", fmt(item.transientMass, 0)) : ""}${item.feeMass != null ? detailRow("Fee mass", fmt(item.feeMass, 0)) : ""}</section>${Number(item.lockedKasTopUpSompi) ? '<p class="reserve-note">The reserve top-up adds only the KAS needed to keep the new token cells spendable. It is not a network fee.</p>' : ""}`
      : "";
  const rawJson =
    item.rawJson ?? {
      transactionId: item.transactionId,
      assetKind: item.assetKind,
      inputs: item.inputs ?? item.from ?? [],
      outputs: item.outputs ?? item.to ?? [],
      payload: item.payload ?? "",
      feeSompi: item.feeSompi,
      mass: item.mass,
    };
  const rawOutput = `<details class="raw-json"><summary>Raw JSON output</summary><pre>${esc(prettyJson(rawJson))}</pre></details>`;
  shell(
    `<section class="transaction-detail"><header class="tx-detail-head"><span class="activity-direction ${item.incoming ? "incoming" : "outgoing"}">${item.incoming ? "↙" : "↗"}</span><span><h1>${direction}</h1><b>${status.settings.hideBalances ? "••••••" : `${item.incoming ? "+" : "-"}${esc(amount)}`}</b></span></header><section class="detail-section"><h3>Transfer</h3>${detailRow("Direction", direction)}${detailRow("Asset", `${item.assetKind}${item.assetSymbol && item.assetSymbol !== item.assetKind ? ` · ${item.assetSymbol}` : ""}`)}${detailRow("Amount", amount)}${detailRow("Status", item.isAccepted ? "Confirmed" : "Pending")}${detailRow("Date", item.blockTime ? new Date(item.blockTime).toLocaleString() : "Pending")}</section>${parties("From", item.from)}${parties("To", item.to)}${kcc}<section class="detail-section"><h3>Network</h3>${item.feeSompi != null ? detailRow("Fee", sompiLabel(item.feeSompi)) : ""}${item.totalInputSompi != null ? detailRow("Total inputs", sompiLabel(item.totalInputSompi)) : ""}${item.totalOutputSompi != null ? detailRow("Total outputs", sompiLabel(item.totalOutputSompi)) : ""}${item.inputCount != null ? detailRow("Inputs", item.inputCount) : ""}${item.outputCount != null ? detailRow("Outputs", item.outputCount) : ""}${item.mass != null ? detailRow("Effective mass", fmt(item.mass, 0)) : ""}${item.blockDaaScore ? detailRow("Block DAA score", item.blockDaaScore) : ""}${detailRow("Coinbase", item.isCoinbase ? "Yes" : "No")}</section><section class="copy-detail"><label>Transaction ID</label><code>${esc(item.transactionId)}</code><button id="copy-detail">Copy transaction ID</button></section>${item.tokenId ? `<section class="copy-detail"><label>Token / Asset ID</label><code>${esc(item.tokenId)}</code></section>` : ""}</section>`,
    "Transaction details",
    true,
  );
  document
    .querySelector(".transaction-detail")!
    .insertAdjacentHTML("beforeend", rawOutput);
  if (item.assetKind === "KAS" && item.walletBalanceChangeSompi != null) {
    const detail = document.querySelector(".transaction-detail")!;
    if (item.amountIsWalletChange) {
      detail.querySelector(".detail-section .detail-row:nth-of-type(3) span")!.textContent = "Wallet balance change";
    }
    const summary = document.createElement("section");
    summary.className = "detail-section wallet-movement";
    summary.innerHTML = `<h3>Your wallet</h3>${detailRow("Wallet inputs", sompiLabel(item.walletInputSompi))}${detailRow("Returned to wallet", sompiLabel(item.walletOutputSompi))}${detailRow("KAS balance change", sompiLabel(item.walletBalanceChangeSompi))}${item.amountIsWalletChange ? '<p>The balance change already includes fees and reserve changes paid or received by your wallet. Do not add the network fee again.</p>' : ""}`;
    detail.querySelector(".detail-section")!.after(summary);
    if (item.amountIsWalletChange) {
      const full = document.createElement("details");
      full.className = "raw-json full-transaction";
      full.innerHTML = '<summary>Full transaction details</summary><p>These totals include other participants, pool reserves and covenant cells. They are not the amount sent by your wallet. The network fee is for the complete transaction.</p>';
      // Keep all original chain data available, but separate it from wallet spend.
      const sections = Array.from(detail.querySelectorAll<HTMLElement>(":scope > .detail-section"))
        .filter((section) => ["From", "To", "Network"].includes(section.querySelector("h3")?.textContent ?? ""));
      summary.after(full);
      full.append(...sections);
    }
    if (item.selfTransfer && !status.settings.hideBalances)
      detail.querySelector(".tx-detail-head b")!.textContent = amount;
  }
  document.querySelector<HTMLButtonElement>("#copy-detail")!.onclick = () =>
    copy(item.transactionId, "Transaction ID copied");
}
function detailRow(label: string, value: any) {
  return `<div class="detail-row"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
}
async function command(name: string, values: Record<string, unknown> = {}, signal?: AbortSignal) {
  const guarded = name==='dex'&&['submit','resume','recover'].includes(String(values.action)) || [
    "sendKas",
    "sendAsset",
    "confirmPreparedAsset",
    "compound",
    "resumeInscription",
    "exportSecret",
    "submitEvmTransfer",
    "submitDotkMarket",
    "nftMarketOperation",
    "nexusConnect",
    "submitRocketSwap",
    "resumeRocketSwap",
    "prepareRocketSwap",
    "kronDexPrepare",
    "kronDexSubmit",
    "kronDexResume",
    "kassealSubmit",
    "kassealResume",
    "covenantVaultSubmit",
    "p2shSubmit",
  ].includes(name);
  return guarded
    ? withInAppApprovals(persistentCommand(name, values, signal))
    : name==='dex' || name.startsWith('kasseal') || name.startsWith('covenantVault') || name.startsWith('p2sh') ? persistentCommand(name, values, signal) : rawCommand(name, values);
}
async function withInAppApprovals<T>(task: Promise<T>) {
  const completed = new AbortController();
  let settled = false,
    result: T | undefined,
    failure: unknown;
  void task
    .then((value) => {
      result = value;
      settled = true;
      completed.abort();
    })
    .catch((error) => {
      failure = error;
      settled = true;
      completed.abort();
    });
  while (!settled) {
    const pending = await rawCommand("pendingApproval");
    if (settled) break;
    if (pending) {
      const approved = await approvalModal(pending, completed.signal);
      if (settled) break;
      await rawCommand("resolveWalletApproval", { id: pending.id, approved });
    } else await new Promise((resolve) => setTimeout(resolve, 80));
  }
  if (failure) throw failure;
  return result as T;
}
let approvalDialogTail=Promise.resolve();
function approvalDialog(show:()=>Promise<boolean>):Promise<boolean> {
  const task=approvalDialogTail.then(show);
  approvalDialogTail=task.then(()=>{},()=>{});
  return task;
}
function approvalModal(item: any, signal?: AbortSignal) {
  return approvalDialog(()=>renderApprovalModal(item,signal));
}
function renderApprovalModal(item: any, signal?: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    if (signal?.aborted) { resolve(false); return; }
    const overlay = document.createElement("div");
    overlay.className = "kaspire-modal approval-modal";
    overlay.innerHTML = `<section class="approval-sheet"><p class="eyebrow">SECURE APPROVAL</p><h1>${esc(item.title)}</h1><h2>${esc(item.origin)}</h2><p>${esc(item.description)}</p><div class="approval-details">${item.details.map((detail: string) => `<p>${esc(detail)}</p>`).join("")}</div>${item.rawJson != null ? `<details class="raw-json"><summary>Raw JSON output</summary><pre>${esc(prettyJson(item.rawJson))}</pre></details>` : ""}${item.recoveryCode ? '<button id="copy-recovery-code" class="outline">COPY RECOVERY CODE</button>' : ""}<div class="approval-actions"><button id="reject-approval" class="outline">REJECT</button><button id="accept-approval">APPROVE</button></div><small>Verify every detail. Kaspire never signs silently.</small></section>`;
    document.body.append(overlay);
    const finish = (approved: boolean) => {
      signal?.removeEventListener('abort', abort);
      overlay.remove();
      resolve(approved);
    };
    const abort = () => finish(false);
    signal?.addEventListener('abort', abort, { once: true });
    overlay.querySelector<HTMLButtonElement>("#reject-approval")!.onclick =
      () => finish(false);
    overlay.querySelector<HTMLButtonElement>("#accept-approval")!.onclick =
      () => finish(true);
    overlay.querySelector<HTMLButtonElement>("#copy-recovery-code")?.addEventListener(
      "click",
      () => copy(String(item.recoveryCode), "Recovery code copied"),
    );
  });
}
function panelUnlockModal(item:PanelApproval,signal:AbortSignal):Promise<boolean> {
  return approvalDialog(()=>new Promise<boolean>(resolve=>{
    if(signal.aborted){resolve(false);return;}
    const overlay=document.createElement('div');overlay.className='kaspire-modal approval-modal';
    overlay.innerHTML=`<section class="approval-sheet"><p class="eyebrow">DAPP REQUEST</p><h1>Unlock Kaspire</h1><h2>${esc(item.origin)}</h2><p>${esc(item.description)}</p><label>Wallet password<input id="panel-unlock-password" type="password" autocomplete="current-password"></label><button id="panel-unlock-show" type="button" class="outline" aria-label="Show password">Show password</button><p id="panel-unlock-error" class="error"></p><div class="approval-actions"><button id="panel-unlock-cancel" class="outline">Cancel</button><button id="panel-unlock-submit">Unlock</button></div><small>Unlocking does not authorize a transaction. Review every signing request separately.</small></section>`;
    document.body.append(overlay);
    const input=overlay.querySelector<HTMLInputElement>('#panel-unlock-password')!;
    const submit=overlay.querySelector<HTMLButtonElement>('#panel-unlock-submit')!;
    let finished=false;
    const finish=(unlocked:boolean)=>{if(finished)return;finished=true;input.value='';signal.removeEventListener('abort',abort);overlay.remove();resolve(unlocked);};
    const abort=()=>finish(false);signal.addEventListener('abort',abort,{once:true});
    overlay.querySelector<HTMLButtonElement>('#panel-unlock-cancel')!.onclick=()=>finish(false);
    overlay.querySelector<HTMLButtonElement>('#panel-unlock-show')!.onclick=event=>{
      const showing=input.type==='password';input.type=showing?'text':'password';
      const button=event.currentTarget as HTMLButtonElement;button.textContent=showing?'Hide password':'Show password';button.setAttribute('aria-label',button.textContent);input.focus();
    };
    const unlock=async()=>{
      if(submit.disabled||finished)return;
      submit.disabled=true;
      try {await rawCommand('unlock',{password:input.value});if(!signal.aborted)finish(true);}
      catch(error){if(finished)return;overlay.querySelector<HTMLElement>('#panel-unlock-error')!.textContent=(error as Error).message;input.value='';input.focus();submit.disabled=false;}
    };
    submit.onclick=()=>void unlock();input.onkeydown=event=>{if(event.key==='Enter')void unlock();};input.focus();
  }));
}
async function presentPanelApproval(item:PanelApproval,signal:AbortSignal):Promise<boolean> {
  if(signal.aborted)return false;
  if(item.locked) {
    if(!await panelUnlockModal(item,signal))return false;
    await render();
    if(signal.aborted)return false;
    if(item.unlockOnly)return true;
  }
  if(item.preparing)return approvalDialog(()=>new Promise<boolean>(resolve=>{
    if(signal.aborted){resolve(false);return;}
    const overlay=document.createElement('div');overlay.className='kaspire-modal approval-modal';
    overlay.innerHTML=`<section class="approval-sheet"><p class="eyebrow">NATIVE KCC20</p><h1>${esc(item.title)}</h1><h2>${esc(item.origin)}</h2><p>${esc(item.description)}</p><progress aria-label="Preparing payment"></progress><p data-preparation-id="${esc(item.id)}" role="status">${item.details.map(esc).join('<br>')}</p><button class="outline" id="cancel-kcc20-preparation">CANCEL</button><small>Cancelling does not sign or send tokens.</small></section>`;
    document.body.append(overlay);
    const finish=()=>{signal.removeEventListener('abort',finish);overlay.remove();resolve(false);};
    signal.addEventListener('abort',finish,{once:true});
    overlay.querySelector<HTMLButtonElement>('#cancel-kcc20-preparation')!.onclick=finish;
  }));
  return approvalModal(item,signal);
}
function kaspaTransactionReceipt(result: any, details: any) {
  const ids =
    typeof result === "string"
      ? [result]
      : [
          result?.commitTransactionId,
          result?.revealTransactionId,
          result?.transactionId,
        ].filter(Boolean);
  shell(
    `<section class="receipt-screen"><div class="receipt-check">✓</div><p class="eyebrow">TRANSACTION CONFIRMED</p><h1>Transaction sent</h1><div class="receipt-details"><span>Asset</span><b>${esc(details.symbol ?? details.kind?.toUpperCase())}</b>${details.amount ? `<span>Amount</span><b>${esc(details.amount)}</b>` : ""}<span>Recipient</span><code>${esc(details.recipient ?? status.selectedAddress)}</code>${ids.map((id: string, index: number) => `<span>${ids.length > 1 ? (index === 0 ? "Commit transaction" : "Reveal transaction") : "Transaction ID"}</span><code>${esc(id)}</code><button class="mini receipt-copy" data-id="${esc(id)}">COPY TX ID</button>`).join("")}</div><button id="close-receipt">CLOSE</button></section>`,
    "RECEIPT",
  );
  document
    .querySelectorAll<HTMLButtonElement>(".receipt-copy")
    .forEach(
      (button) =>
        (button.onclick = () =>
          copy(button.dataset.id ?? "", "Transaction ID copied")),
    );
  document.querySelector<HTMLButtonElement>("#close-receipt")!.onclick = () => {
    view = "home";
    void render();
  };
}
function addCompound(core: any) {
  if (
    core.utxoCount < 2 ||
    !document.querySelector(".balance-card") ||
    document.querySelector("#compound")
  )
    return;
  const button = document.createElement("button");
  button.id = "compound";
  button.className = "compound outline";
  button.textContent = `COMPOUND ${core.utxoCount} UTXOS`;
  button.onclick = async () => {
    try {
      const result = await command("compound");
      kaspaTransactionReceipt(result, {
        kind: "compound",
        symbol: "KAS UTXO COMPOUND",
        recipient: status.selectedAddress,
      });
    } catch (error) {
      toast((error as Error).message, true);
    }
  };
  document.querySelector(".balance-card")!.append(button);
}
function nftPreview(nft: any, asset: any) {
  const overlay = document.createElement("div");
  overlay.className = "kaspire-modal";
  overlay.innerHTML = `<section class="nft-preview">${nft.imageUrl ? `<img data-nft-image src="${esc(nft.imageUrl)}" alt="">` : ""}<h2>${esc(nft.ticker)} #${esc(nft.tokenId)}</h2><p id="nft-rarity">Loading rarity rank…</p><div><button id="close-nft" class="outline">CLOSE</button><button id="send-nft">SEND NFT</button></div></section>`;
  document.body.append(overlay);
  const listButton = document.createElement("button");
  nftImageFallback(overlay);
  listButton.textContent = nft.status?.state === "listed" ? "LISTED" : "LIST NFT";
  overlay.querySelector(".nft-preview > div")!.append(listButton);
  listButton.onclick = () => { overlay.remove(); view="marketplace"; context.returnView="home"; void openNftMarket(nftHooks(),nft.status?.state==="listed"?undefined:nft,nft.status?.state==="listed"?"listings":"browse"); };
  if(nft.status?.state === "listed") overlay.querySelector<HTMLButtonElement>("#send-nft")!.disabled=true;
  overlay.querySelector<HTMLButtonElement>("#close-nft")!.onclick = () =>
    overlay.remove();
  overlay.querySelector<HTMLButtonElement>("#send-nft")!.onclick = () => {
    overlay.remove();
    send({
      ...asset,
      raw: { ...asset.raw, tokenId: nft.tokenId },
      tokenId: nft.tokenId,
    });
  };
  void command("nftRarity", { ticker: nft.ticker, tokenId: nft.tokenId })
    .then((value) => {
      const label = overlay.querySelector("#nft-rarity");
      if (label)
        label.textContent =
          value.rarityRank == null
            ? "Rarity rank unavailable"
            : `Rarity rank #${value.rarityRank}`;
    })
    .catch(() => {
      const label = overlay.querySelector("#nft-rarity");
      if (label) label.textContent = "Rarity rank unavailable";
    });
}
function onboarding() {
  shell(
    `<section class="first-run"><div class="first-brand"><img src="kaspire-icon.png" alt=""><b>KASPIRE</b></div><h1>YOUR KASPA.<br>YOUR CONTROL.</h1><p>The Kaspa wallet that makes no compromises. Fully open source and secure.</p><div class="first-actions"><button id="first-create">＋ CREATE 24-WORD WALLET</button><button id="first-seed" class="outline">◆ IMPORT 12 / 24 WORDS</button><button id="first-key" class="outline">▣ IMPORT PRIVATE KEY</button></div><div class="watch-divider"><span></span><b>OR WATCH ONLY</b><span></span></div><div class="form"><label>Watch a Kaspa address or name<input id="first-watch-address" placeholder="kaspa:q… / name.kas / name.k"></label><label>Wallet name<input id="first-watch-name" value="Watch wallet"></label><label>Vault password<input id="first-watch-password" type="password" minlength="12"></label><label>Confirm password<input id="first-watch-confirm" type="password" minlength="12"></label><button id="first-watch">WATCH WALLET</button><p id="first-error" class="error"></p></div></section>`,
  );
  document.querySelector<HTMLButtonElement>("#first-create")!.onclick = () =>
    legacyOnboarding("create");
  document.querySelector<HTMLButtonElement>("#first-seed")!.onclick = () =>
    legacyOnboarding("seed");
  document.querySelector<HTMLButtonElement>("#first-key")!.onclick = () =>
    legacyOnboarding("key");
  document.querySelector<HTMLButtonElement>("#first-watch")!.onclick =
    async () => {
      try {
        const password = value("first-watch-password");
        if (password !== value("first-watch-confirm"))
          throw new Error("Passwords do not match.");
        await command("createWatch", {
          address: value("first-watch-address"),
          name: value("first-watch-name"),
          password,
        });
        view = "home";
        await render();
      } catch (error) {
        document.querySelector("#first-error")!.textContent = (
          error as Error
        ).message;
      }
    };
}
function go(next: View) {
  if (!context.returnView) context.returnView = view;
  view = next;
  void render();
}
const casingObserver = new MutationObserver((records) => {
  for (const record of records)
    for (const added of Array.from(record.addedNodes)) {
      if (added instanceof HTMLElement) classicCase(added);
      else if (added.parentElement) classicCase(added.parentElement);
    }
});
casingObserver.observe(document.body, { childList: true, subtree: true });
let originRefresh:number|undefined;
chrome.runtime.onMessage.addListener(message=>{
  if(message?.kind==='wallet-activity-origins-ready'&&message.address===status?.selectedAddress&&view==='activity') {
    clearTimeout(originRefresh);
    originRefresh=setTimeout(()=>refreshStandardActivity?.(),800) as unknown as number;
  }
  if(message?.kind==='wallet-session-locked') {view='home';context={};void render();}
});
chrome.storage.onChanged.addListener((changes,area)=>{
  const before=changes.walletState?.oldValue,after=changes.walletState?.newValue;
  if(area==='local'&&before&&after&&(before.selectedAddress!==after.selectedAddress||before.network!==after.network)) {
    view='home';context={};snapshot=undefined;void render();
  }
});
// The background lifetime ports enforce Immediately locking after the last
// wallet view closes. Closing a popup must not lock a still-open side panel.
startSidePanelApprovals(presentPanelApproval);
void render();
export {};
