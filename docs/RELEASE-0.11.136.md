# Kaspire Android 0.11.136 — Vaults 2.0

Changes since Android 0.11.131:

- **Vaults 2.0:** Open Kaspire Covenant Vaults directly from the wallet. New
  Time-Locked Vaults require the owner signature, the on-chain DAA threshold,
  and an opening key protected by a password-encrypted recovery file. The
  recovery format uses Argon2id, ML-KEM-1024, XChaCha20-Poly1305, and ML-DSA-87.
  On-chain wallet signatures remain Schnorr. Back up the file and its password
  separately; a wallet seed alone cannot open a new file-bound Time Lock.
- **Dead Man’s Switch:** Owner Pulse preserves the vault balance and restarts
  the inactivity period on-chain. Only the designated beneficiary can claim
  after the threshold, without a file password. Both vault types offer
  5 minutes (for tests), 1 hour, and 1, 7, 30, 60, 90, 180, or 365 days.
- **Vault recovery:** Import and refresh distinguish active, pending, already
  opened, and unavailable states. Owner and beneficiary scans and status
  checks preserve saved recovery records. Existing vault rules are unchanged.
- **Wallet and payment recovery:** More resilient encrypted backup restore,
  HD subwallet handling and key export. Pending L2 and inscription transfers
  preserve their signed transactions for recovery instead of signing
  replacements. Fixed native MAX estimates for Igra and Kasplex.
- **BIP-39 compatibility:** Optional passphrases for newly generated wallets
  use ASCII. Existing wallets and addresses are unchanged; when restoring a
  wallet with a Unicode passphrase, use the exact original passphrase.
- **One Android update path:** Download and verify the official APK in Kaspire,
  then confirm installation in Android. The second, browser-based option was
  removed from the app’s update dialog.

This release updates Android only.
