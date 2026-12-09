## Kaspire Browser Extension 0.5.35

Changes since the public Extension 0.5.34 release:

- **KCC20 recovery:** Abort an interrupted saved transfer directly from the extension. Confirming the abort deletes the locally saved plan for the selected wallet, including older supported continuation plans. A new payment can be reviewed right away. Aborting cannot recall an already submitted transaction; check its status before paying again.
- **Vaults 2.0:** New Time-Locked Vaults require a password-protected recovery file with post-quantum encryption. The extension verifies the saved copy before funding. To open a protected vault after its deadline, use the matching recovery file and password, together with the original wallet. Uses the same Vaults 2.0 format as Android and iOS. The encryption protects recovery data; it does not replace Kaspa transaction signatures.
- **Legacy compatibility:** Existing unprotected vaults do not get a new password or encryption requirement. Dead Man’s Switch retains its existing heartbeat and beneficiary paths.

Extension ZIP and SHA-256 checksum are attached. Android, iOS, and Chrome Web Store distribution are not changed by this ZIP release.

Verification: 289 automated tests passed (7 environment-dependent checks skipped), plus TypeScript checks and packaged Chromium runs. The packaged runs cover a node-rejected KCC20 payment, abort after reopening, a fresh payment review, exact recovery file verification, protected opening, legacy opening without a new password, and late/reopened KCC20 holdings. The shipped iOS WASM core opens the extension-exported Vaults 2.0 file. No live payments were used.
