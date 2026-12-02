# Self-host Kaspire iOS

These are the public deployment templates for the
[Kaspire iOS 0.2.63 release](https://github.com/KaspaHUB21/Kaspire-Kaspa-Wallet/releases/tag/ios-v0.2.63).
The tagged [wallet source and build instructions](https://github.com/KaspaHUB21/Kaspire-Kaspa-Wallet/tree/ios-v0.2.63/apps/ios_pwa)
are unchanged. These templates are for a dedicated origin you control. They
are not credentials or a copy of the official hosting environment.

## What you can host yourself

| Component | Source or dependency |
| --- | --- |
| PWA, Service Worker, Explorer UI, Rust/WASM wallet signer | The [iOS release tag](https://github.com/KaspaHUB21/Kaspire-Kaspa-Wallet/tree/ios-v0.2.63). Signs locally; the web server does not hold wallet keys. |
| Nginx static site, security headers, same-origin routes | [Templates in this directory](templates). Uses fixed HTTPS providers and local loopback services; it is not a generic proxy. |
| Local-node reads at `/read-v1/node/` | Kaspire's [REST gateway](../kaspa-api/gateway.py), loopback port 8010 by default, with a matching Kaspa REST/node service. See the [gateway service](../kaspa-api/kaspa-gateway.service) and [node service](../kaspa-api/kaspad.service). |
| Native kUSDT status and signed submission | Kaspire's [relay source, service and setup](../kaspa-api/NATIVE_KUSDT.md), loopback port 8016 by default, with a compatible local Mainnet wRPC node. Optional: these routes fail if the relay is not installed. |
| Explorer BlockDAG/NFT traits and market server code | [Explorer services](../explorer), [NFT market](../../scripts/nft-market-server.mjs), [.k market](../../scripts/dotk-market-server.mjs) and [KaspaCom adapter](../../scripts/kaspacom-market-server.mjs) are in this repository. |
| Indexers, DEX and L2 infrastructure, WalletConnect | The release still uses the configured external providers. In particular, its Explorer reads KaspaToken and Kaspa NFT Nexus, L2 history reads the Kasplex/Igra explorers, and Kasseal submission goes to the network-specific Kasseal service. WalletConnect also needs the relay and a valid public project ID. These services are not bundled or made self-hostable by the templates. |

The [wallet CSP](templates/headers.conf.in) lists permitted network origins.
The [Explorer routes](templates/nginx-explorer.conf.in),
[wallet reads](templates/nginx-wallet-reads.conf.in) and
[swap adapters](templates/nginx-swap-browser.conf.in) specify the actual
same-origin route restrictions. Some integrations call a provider directly
from the browser and depend on that provider's CORS and availability. Changing
hosts or providers requires reviewing the source, CSP, network identity and
validation policy; do not merely allow all origins or change destinations in Nginx.

## 1. Install a verified static release package

Use Nginx 1.26 or newer, Node.js 22, and a valid TLS certificate for the
dedicated DNS hostname. Set up HTTPS and certificate renewal before enabling
the TLS server. Do not serve other apps or untrusted files on the same origin.

Download the original archive and checksum from the GitHub release. From the
directory containing both files, run:

```sh
sha256sum -c Kaspire-React-PWA-0.2.63.tar.gz.sha256
build_id=61b7dae2aa301feee7c3b32e9830d82f93aeac99d473ddf2609c1420667ccea7
release_dir="/var/www/kaspire-ios/releases/$build_id"
mkdir -p /var/www/kaspire-ios/releases
mkdir "$release_dir"
tar -xzf Kaspire-React-PWA-0.2.63.tar.gz -C "$release_dir" --no-same-owner
node /path/to/checkout/ops/ios-react/verify-dist.mjs "$release_dir" "$build_id"
```

Only extract the authenticated release archive into a new directory. The
archive checksum covers the full payload, including the Service Worker;
the verifier also checks the asset ledger. Serve the release directory as
immutable, with read access for the Nginx worker and no write access for it.
Do not put the source tree, backups, certificate keys or logs under the web root.

For activation, set the `webRoot` configuration to the verified directory
or to a `current` symlink pointing to it. On upgrades, retain validated
immutable hashed assets that existing clients still request and leave the
previous release available for rollback. An atomic symlink switch changes
only the served files, not browser storage. Never delete existing IndexedDB
data, or sweep another wallet's caches as part of deployment.

## 2. Render and enable the site

Copy [config.example.json](config.example.json) to a local configuration file.
Set your hostname, certificate paths, static root and loopback ports. Keep
`configDir` a new directory under a parent you control; the renderer will not
overwrite an existing installation. No credentials, remote upstream URLs, or
arbitrary Nginx snippets are accepted in the JSON file.

```sh
node ops/ios-react/render.mjs /path/to/wallet-host.json
# Enable these two generated files at nginx http scope, in this order:
# include /etc/nginx/kaspire-ios/http-zones.conf;
# include /etc/nginx/kaspire-ios/nginx-ios.conf;
nginx -t
```

Use the rendered paths, not the example paths, if different. Reload Nginx
only after validation. The vhost serves `/`, `/sw.js` and the manifest from
the same origin. It uses separate CSP for the wallet, the sandboxed Explorer
and the Service Worker. The explorer proxy allows fixed public reads and
the specifically allowlisted read-only POSTs; it never exposes a wallet signer.
The Kasseal and native kUSDT routes forward reviewed, already-signed
submissions; they enforce the configured browser Origin plus size/method
limits, and do not rewrite or automatically retry transactions.

The files in `upstream-cors/` are **optional, for upstreams you operate**.
Install each relevant map at HTTP scope of its upstream Nginx config; install
its matching snippet only at the intended upstream location/vhost. The
shared wallet CORS include is for known public wallet API paths only.
Do not include these snippets wholesale in the wallet vhost, authenticated
routes or third-party deployments. CORS is not transaction authorization.

## 3. Use your own origin and verify without sending funds

- The byte-identical release shows the official installation hostname and
  WalletConnect metadata. For an independently branded deployment, rebuild
  from source with your own URL in `public/compat.js` and
  `src/walletconnect/session.ts`; configure your WalletConnect project's
  allowed origin as needed. Do not edit the verified compiled package in
  place or advertise its original build ID for a modified build.
- A new hostname starts with separate IndexedDB, Service Worker caches,
  passkeys and pairing state. Use an intentional encrypted backup restore and
  enroll passkeys again; there is no automatic migration. Verify on a
  compatible iPhone/iPad with a disposable wallet. Do not carry a pending
  signed payment across origins without checking its status.
- Run `node --test ops/ios-react/render.test.mjs`, `nginx -t`, and verify
  over HTTPS that `/build.json` matches the activated release, that
  `/sw.js` is root-scoped and not cached, and that absent JS assets return
  404. Confirm the Explorer can load its sandbox, but its frame cannot make
  direct network requests. Validate write routes only against local fixtures;
  never use live payments or publish private keys as a deployment check.

Kaspire's own templates and source are covered by the repository's
[Apache-2.0 license](../../LICENSE), subject to the [third-party notices](../../NOTICE).
