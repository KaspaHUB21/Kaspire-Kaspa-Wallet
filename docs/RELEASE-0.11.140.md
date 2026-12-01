# Kaspire Android 0.11.140 — KCC20 Explorer history

This update contains the Explorer changes since the previous public Android
release, 0.11.136.

- Wallet **All** now combines native KAS transactions with KCC20 activity.
  Incoming and outgoing token transfers show their token amount and open the
  corresponding transaction. A transaction present in both sources appears once.
- The **KCC20** tab loads separately from native transaction history, retries
  unavailable history and indicates when the index is still catching up.
- The activity index prioritizes recent transfers while continuing to backfill
  older activity.

The same Explorer is available in Kaspire iOS 0.2.63. Android wallet signing,
vaults, and the extension release channel are unchanged.

**Android build:** 288

**APK SHA-256:** `23dd497acd388e3f4d39ba1d65e82555a58843d5c936ee84a68519b5ebad2ef8`
