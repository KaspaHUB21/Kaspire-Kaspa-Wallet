## KaspaCom legacy escrow on Android

KaspaCom collections show legacy KRC-721 escrow listings alongside decentralized PSKT listings for every wallet. Purchases no longer need an invitation. The review shows the listing price, escrow payment, network fee, and total debit before signing. Legacy escrow is custodial: KaspaCom delivers the NFT after receiving the KAS payment; it is not an atomic PSKT swap.

After payment, Kaspire checks progress automatically and distinguishes a confirmed payment, a completed purchase with delivery pending, and a received NFT. The incoming Activity entry uses the verified NFT delivery transaction. Existing saved escrow purchases can be reconciled by opening KaspaCom again. Checking a saved payment does not create or send another payment.

## Network selection and updates

- Switching to Kasplex or Igra no longer waits for dApp session disconnection. The last active network is saved and restored on reopening; WalletConnect can still perform authorized network changes.
- On TN10 the dApp Browser, Pair dApp, K-Agora, and Vaults explain that those screens require Kaspa Layer 1 Mainnet. The information dialog does not change networks.
- Android keeps both update routes: verified in-app download and installation, or APK download in the browser from the official website. Both use the same release APK and signing identity.
