import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium, webkit } from 'playwright';

const root = path.resolve(process.env.KASPIRE_TEST_DIST ?? 'dist');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'build.json'), 'utf8'));
const csp = fs.readFileSync(process.env.KASPIRE_CSP_FILE, 'utf8')
  .match(/add_header Content-Security-Policy "([^"]+)" always;/)?.[1];
assert(csp);
const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css',
  '.wasm':'application/wasm','.json':'application/json','.webmanifest':'application/manifest+json',
  '.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ttf':'font/ttf','.woff2':'font/woff2'};
const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const asset = url.pathname === '/' ? '/index.html' : url.pathname;
  if (request.method !== 'GET' || !Object.hasOwn(manifest.assets, asset)) {
    response.writeHead(404);
    return response.end();
  }
  response.writeHead(200, {
    'Content-Type': types[path.extname(asset)] ?? 'application/octet-stream',
    'Content-Security-Policy': csp, 'Cache-Control': 'no-store',
  });
  response.end(fs.readFileSync(path.join(root, asset)));
});
const sockets = new Set();
server.on('connection', socket => {
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://localhost:${server.address().port}`;
const useWebKit = process.env.PWA_TEST_ENGINE === 'webkit';
const engine = useWebKit ? webkit : chromium;
let browser;
try {
  browser = await engine.launch({
    executablePath: useWebKit ? process.env.PWA_WEBKIT : process.env.PWA_CHROMIUM,
    args: useWebKit ? [] : ['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking'],
  });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    viewport: {width:320,height:844}, hasTouch:true, isMobile:true, serviceWorkers:'block',
  });
  await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
  const submissions = [];
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin) return route.continue();
    if (request.method() === 'POST' && /(?:broadcast|\/transactions)$/.test(url.pathname)) submissions.push(url.pathname);
    return route.fulfill({ status:503,
      headers:{'Access-Control-Allow-Origin':'*'}, contentType:'application/json',
      body:'{"error":"Intentional offline UI fixture"}',
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin+'/');
  await page.getByLabel('Watch a Kaspa address or name', {exact:true})
    .fill('kaspa:qp0mtdvzscrkfft702j85s8yzdl8a87n5d6pgtm8vrxg6hqu0wywzvwkevdk3');
  await page.getByRole('button', {name:'Open Wallet',exact:true}).click();
  await page.getByLabel('Wallet password (12–256 characters)', {exact:true}).fill('Disposable browser notice fixture 2026!');
  await page.getByLabel('Repeat password', {exact:true}).fill('Disposable browser notice fixture 2026!');
  await page.getByRole('button', {name:'Continue',exact:true}).click();
  const home = () => page.getByRole('navigation').getByRole('button',{name:'Wallet',exact:true}).click();
  const action = name => page.locator('.dashboard-actions').getByRole('button',{name,exact:true});
  const showNotice = async () => {
    await action('Browser').click();
    await page.getByRole('heading',{name:'dApp Browser is Android only'}).waitFor();
    assert.equal(await page.locator('.catalogue-card, a[target="_blank"]').count(), 0);
    assert.equal(await page.getByLabel('WalletConnect pairing URI').count(), 0);
    assert.match(await page.locator('.pairing-intro').innerText(), /KaspaCom and Kaspire Agora/);
    assert.match(await page.locator('.pairing-intro').innerText(), /KCC20 DEXes/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  };
  await showNotice();
  await page.getByRole('button',{name:'Open K-Agora',exact:true}).click();
  await page.getByText('Kaspire Markets & Offers',{exact:true}).waitFor();
  const market = page.locator('.catalogue-card button');
  await market.filter({hasText:'KaspaCom Marketplace'}).click();
  await page.getByRole('tab',{name:'KRC-20',exact:true}).waitFor();
  await page.getByRole('button',{name:'← K-Agora',exact:true}).click();
  await market.filter({hasText:'NFT Market'}).click();
  await page.getByRole('tab',{name:'Browse',exact:true}).waitFor();
  await page.getByRole('button',{name:'← K-Agora',exact:true}).click();
  await market.filter({hasText:'dot.k Market'}).click();
  await page.getByRole('tab',{name:'My listings',exact:true}).waitFor();

  await home();
  await showNotice();
  await page.getByRole('button',{name:'Open Swaps',exact:true}).click();
  await page.getByText('Choose a DEX',{exact:true}).waitFor();
  const dex = await page.locator('.catalogue-title').allTextContents();
  assert.deepEqual(dex, ['KAS / kUSDT','KaspaRocket','Kasseal DEX','Braid Aggregator','KForge','Kron DEX','KasForge']);
  await page.locator('.catalogue-card button').filter({hasText:'Kron DEX'}).click();
  await page.getByRole('tab',{name:'DEX swaps',exact:true}).waitFor();

  await home();
  await action('Pair dApp').click();
  await page.getByLabel('WalletConnect pairing URI',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Scan pairing QR',exact:true}).count(),1);
  assert.equal(await page.getByRole('heading',{name:'Active sessions',exact:true}).count(),1);
  assert.deepEqual(errors,[]);
  assert.deepEqual(submissions,[]);
  console.log(`${useWebKit?'WebKit':'Chromium'}: Android-only browser notice, direct Agora and Swaps routes, all seven venues, separate WalletConnect and no submissions passed.`);
} finally {
  await browser?.close();
  server.close();
  for (const socket of sockets) socket.destroy();
}
