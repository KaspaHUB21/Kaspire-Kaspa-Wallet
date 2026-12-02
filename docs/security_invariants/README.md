# Security invariants

These requirements are release blockers, not recommendations.

1. Mnemonics and derived private keys never enter Dart, JavaScript, WebViews, logs, crash reports, clipboard, analytics or backups.
2. Android Keystore/StrongBox protects the AES-256-GCM wrapping key. Routine authorized operations transfer the decrypted Kaspa secret through short-lived mutable JNI byte buffers that are wiped on both the Android and Rust sides; Rust signing material is additionally held in zeroizing memory. Explicit recovery and backup exports necessarily render the user-approved secret.
3. Every sign, secret export and wallet deletion requires fresh native biometric/device-credential or Kaspire PIN approval on supported Android 11–16 devices. Kotlin, not Dart, supplies fixed prompt language; value-moving prompts use fields cached from the Rust-prepared review, while KIP-5 signing first displays the exact address and message in a native review dialog. Kotlin binds the resulting random, one-use, 20-second capability to the exact operation and review hash/message/wallet and atomically consumes it before the operation. Session connection approval never authorizes a later transaction.
4. The signer accepts only a fully decoded transaction whose network, inputs, outputs, change, fee, payload, scripts and Toccata fields were rendered for confirmation.
5. Unknown covenants, payloads, scripts, unresolved inputs, wrong network, stale requests and replayed requests are rejected.
6. Deep links may carry only a short-lived, one-use WalletConnect pairing URI. Pairing URIs are redacted and never persisted.
7. WalletConnect results return through the encrypted session, never through a callback URL.
8. RPC and indexer responses are untrusted. Every returned UTXO must match the sender script. Before KCC20 preparation, a local-node-only route independently confirms each cell's accepted creation transaction, exact covenant binding, output index, value, script and present unspent state; it is forbidden from falling back to a public API. The native core then verifies the reviewed covenant ID and compiled owner/state script and independently reconstructs all outputs, fees and mass before signing. General redundant endpoint comparison remains a production-release blocker.
9. Signing-core dependencies are reproducibly locked; no OTA update may replace signing code.
10. Until the signer passes differential, fuzz, replay, manipulated-RPC and MASVS testing, the public API must fail closed.
11. Every signing request is matched to the encrypted wallet that controls its sender address; switching the visible wallet must never select a different key implicitly.
12. A registered HD sender retains its exact coin type, account, change branch and address index. Address-index subwallets and BIP-44 accounts must never be substituted for one another during selection or signing.
