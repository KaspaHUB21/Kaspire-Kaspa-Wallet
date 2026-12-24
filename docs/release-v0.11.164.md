# Kaspire for Android 0.11.164 · Build 312

- The ZKAS wallet now shows **Available to send**, **Pending change**, and **Waiting to mature** separately. If a payment uses a note larger than the amount sent, the expected change is no longer mistaken for missing funds.
- Pending change is rebuilt from the local checkpoint and transaction details when the app reopens. It is not available to spend and is cleared from the pending line when the local wallet settles the payment or returns the original note.
- The on-device send flow requires the ZKAS engine to report viewing-only mode. The local signer verifies the exact payment, including its empty memo. This release does not send keys to a hosted wallet service.

This is a cumulative Android release: KaspaCom legacy escrow, GothDAG Covenant Wyrms, ZKAS local sync and SwapDusk, read-only dot.k trading, Vaults 2.0, and the TN10-only experimental OTS Vault remain included. iOS and the browser extension are unchanged.
