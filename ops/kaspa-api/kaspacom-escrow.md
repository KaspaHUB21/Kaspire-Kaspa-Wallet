# KaspaCom legacy KRC-721 escrow relay

Run this separately from the decentralized marketplace. Install the four KaspaCom relay modules from `scripts/` into the service runtime directory and install `kaspacom-escrow-start.sh` there as `start-relay.sh`. The systemd service reads its credentials from root-owned files. The escrow configuration uses `mode: "public"` and a private 32-byte hex receipt key. Keep the receipt key stable across deployments to preserve recovery. Never include these credentials in the client or Git.

The public relay requires a wallet signature and an address-bound session for order operations. It verifies the current provider quote, wallet funds, escrow owner, and reservation before the app can review payment. Settlement verifies the accepted payment, buyer inputs, and exact destination and amount. The read-only status endpoint does not ask the provider to process another settlement, and the app never broadcasts a replacement when checking an existing payment.

Use the service health and wallet authentication with empty synthetic wallets for deployment checks. Do not reserve a real listing or broadcast a payment as a health check.
