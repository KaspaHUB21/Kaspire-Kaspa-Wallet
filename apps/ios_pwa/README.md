# Kaspire iOS PWA 0.2.63

The official iPhone and iPad build is served at [ios.kaspire.me](https://ios.kaspire.me/).
It requires iOS/iPadOS 18 or later. Open the site in Safari, use **Add to Home
Screen**, and then open Kaspire from its icon. The Safari tab shows the
installation guide. This is a Home Screen web app, not an App Store package.

## What this tag contains

This is the reviewed source snapshot for the existing public 0.2.63 build, not a
new deployment. It includes the React app, locked dependencies, tests, and the
shared Rust, TypeScript, Dart and asset inputs used by the build. Some of those
inputs differ from the current Android or extension sources on `main`. Build
those products from their own release tags.

The official build's
[asset manifest](../../docs/ios-pwa/releases/0.2.63/build.json) and
[source manifest](../../docs/ios-pwa/releases/0.2.63/source-manifest.json) are
preserved unchanged. The older base revision recorded by the WASM metadata was
not the complete build source; verify this snapshot against the published
hashes. The [GitHub release](https://github.com/KaspaHUB21/Kaspire-Kaspa-Wallet/releases/tag/ios-v0.2.63)
includes the original static archive and the exact generated WASM build inputs
(both binaries, bindings and their identity files), with SHA-256 checksums.

## Reproduce the released browser package

Use Node.js 22.23.1 / npm 10.9.8 and Dart 3.13.4. Install locked dependencies
from the official registries and prepare an offline Dart package cache. The
published WASM inputs reproduce the shipping frontend without substituting a
new signing binary. From this tag, run:

```sh
cd apps/ios_pwa
npm ci --ignore-scripts --no-audit --no-fund
mkdir -p generated
# Put the GitHub WASM input archive and its checksum in this directory.
downloads=/path/to/downloads
(cd "$downloads" && sha256sum -c Kaspire-iOS-0.2.63-wasm-build-inputs.tar.gz.sha256)
tar -xzf "$downloads/Kaspire-iOS-0.2.63-wasm-build-inputs.tar.gz" -C generated
node scripts/build.mjs vendor
node scripts/build.mjs assets
KASPIRE_DART=/path/to/dart node scripts/build.mjs planners
npm run typecheck
npm run lint
npm run test:unit
node node_modules/vite/bin/vite.js build --configLoader runner
node scripts/finalize.mjs
npm run test:dist
cmp dist/build.json ../../docs/ios-pwa/releases/0.2.63/build.json
```

Keep the `generated/` directory out of Git. The build is served from `/`
at an HTTPS origin and relies on the
release's browser transport policy and public API endpoints; do not install
it alongside an unrelated wallet on the same origin. Wallet data and
deploy-time credentials are not part of this release archive.

To compile the Rust modules independently, use the locked Cargo dependencies,
`wasm32-unknown-unknown`, and the wasm-bindgen version pinned in `Cargo.lock`.
See `scripts/build.mjs core` and `scripts/build.mjs trestly-core`. A fresh
compiler build is not a substitute for the pinned binaries when comparing release
bytes.

## Browser-specific behavior

- The encrypted wallet vault lives in IndexedDB. A dedicated worker and
  Rust/WASM handle wallet operations. A compatible WebAuthn PRF provider is
  required for optional Face ID/passkey unlock; a wallet password is supported.
- An external dApp gives the user its raw WalletConnect v2 URI. The user
  opens the installed web app, pastes the URI, and approves the connection
  there. The PWA does not inject a browser wallet provider or auto-open from
  a dApp pairing link.
- On-chain approvals and platform features vary by network and product.
  The iOS web app does not emulate Android Keystore, NFC or the extension's
  browser integration.
