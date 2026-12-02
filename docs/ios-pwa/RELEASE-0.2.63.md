# Kaspire iOS 0.2.63

[Install on iPhone or iPad](https://ios.kaspire.me/) from Safari on
iOS/iPadOS 18 or later. Add Kaspire to the Home Screen, then open it there.
The installed app provides local wallet creation, import and encrypted
restore, supported Kaspa Layer 1 and L2 activities, swaps, K-Agora, the
Explorer and Covenant Vaults. Connecting a dApp uses manual WalletConnect v2
pairing via its raw `wc:` URI; installation and session approval are separate.

## Changes since the previous public PWA build (0.2.62)

- Explorer **All** combines native Kaspa transactions and indexed KCC20
  wallet activity. Amounts and directions are displayed on the corresponding
  transaction; transactions found by both sources appear once.
- The dedicated **KCC20** view loads and pages independently, keeps available
  entries when a source is slow, and indicates unfinished indexing.
- The shared KCC20 history index gives recent activity priority while
  continuing older backfills.

## GitHub source and artifacts

This release publishes the source of the already deployed PWA. It does not
deploy an update or touch Android, the extension, Windows, or wallet data.
The archived website and its SHA-256 correspond to this exact published
build, which is served at the official domain. The separate WASM input
archive contains the bindings and binaries needed to reproduce the frontend.

- Live build ID:
  `61b7dae2aa301feee7c3b32e9830d82f93aeac99d473ddf2609c1420667ccea7`
- [Build and verification instructions](https://github.com/KaspaHUB21/Kaspire-Kaspa-Wallet/blob/ios-v0.2.63/apps/ios_pwa/README.md)
- [Build manifest](https://github.com/KaspaHUB21/Kaspire-Kaspa-Wallet/blob/ios-v0.2.63/docs/ios-pwa/releases/0.2.63/build.json)
- [Source manifest](https://github.com/KaspaHUB21/Kaspire-Kaspa-Wallet/blob/ios-v0.2.63/docs/ios-pwa/releases/0.2.63/source-manifest.json)

The Android release remains GitHub's Latest release.
