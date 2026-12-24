# Android ZKAS integration · build 312

The Android client uses Kotlin/Flutter and the embedded Rust daemon, not the JavaScript SDK. The locally pinned engine is `fd447a3c3fd3835272f41e06f62a55a2cd1d97c4`; the signer is `d09bdd3a700993003fdf19383f5f3f2f3916a98a`. Both descend from the pins in the reference wallet at documentation revision [`9721e1f6`](https://github.com/firecash/zkas-wallet/blob/9721e1f63211328a8544e4c4e5590c4687b1a83f/docs/INTEGRATION.md). Do not downgrade to the documentation example pins or replace Android's authenticated loopback with a hosted daemon.

Apply [the Android engine patch](zkas-walletd-fd447a3-android.patch) from the root of a clean engine checkout at the pinned revision. The patch also retains the prior Kaspire Android compatibility adjustments for loading a checkpoint and retrying an unhealthy node.

The native bridge verifies the exact memo (empty for this UI), recipient, amount and fee before signing. Kotlin enforces `keys_in_engine == "viewing"` at its spend gate; the engine's existing signed-chain-file sync stays local. Scan receipt import/export and hosted wallet removal are not enabled in Kaspire Android.

`pending_change_sompi` is display-only, from the wallet daemon. It is recovered only for persisted, still-parked inputs that match locally stored send details by transaction ID. No checkpoint-format change, estimate from arbitrary incoming funds, or change to spend authorizations is needed. The daemon keeps its existing node-based confirmation and reclaim rules.
