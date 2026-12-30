# Genesis Zero TN10 integration checkpoint

Target baseline: Kaspire Android 0.11.164 (Build 312), commit
`168a58f76c2e7f03be1e677826eaa79d0db49352`. No public release or network
policy changes. The following checkpoints are historical; see the listed
offer checkout at the end for the current Android test scope.

The internal unsigned package (0.11.165/313) contains the transaction inspector
and BIND-to-INIT collection lookup, gated by Android, TN10 and
`KASPIRE_ANDROID_GENESIS_ZERO_TN10`. It shows historical covenant outputs,
declared market terms and a deterministically derived collection ID. Name and
capacity are declarations. It cannot authorize purchases, minting or item
ownership. Compared with 312, package name and permissions are unchanged,
app assets and non-Dart native libraries are byte-identical, and retained
Dart feature markers and collection entry were checked for both ARM ABIs.
No device or live transaction validation has been performed. It has not been
signed, uploaded or distributed.

## Program and live-read checkpoint

The newer internal package additionally contains a network-isolated Android
compiler host. Only the six named assets are served; there is no wallet or
JavaScript-to-native signing bridge. It verifies current ungated, non-staking
collection records. It independently rebuilds the two v1 transaction IDs,
decodes the committed BIND projection, recompiles the family with the pinned
Genesis compiler, and checks the expected publication layout. Staking and
LIST-backed / gated variants remain out of scope for this verifier.

- Exact transfer reference parity and unsigned ordinary-mint fixture parity
  passed offline. The mint helper is not exposed by the Android host.
- Live, read-only TN10 node confirmations passed for an existing NFT mint,
  ticket transfer, auction listing and fixed-price purchase. No new transaction
  was submitted. Historical acceptance is not evidence that an escrow is
  still unspent.
- The public BIND `aff42598192fd15f0cfd49bdd671de623765b09fe1dd7cf22a4900037185eddb`
  and its INIT independently rebuilt to their advertised IDs. Changed value
  and root-script variants failed the ID checks. For collection
  `8ab6bffffbf621ba07b85c6183c120717cf424f76cdff4bb376503476001c47b`, a live
  TN10 node matched the exact record outpoint BIND:3, script, amount and
  covenant. BIND:0 was not in that UTXO view. An older accepting block could
  not be read from the selected node; do not promote that result to an
  acceptance proof.
- The pure JavaScript host admitted exactly one request and fetched only its
  bundled WASM in a networkless test. The internal Android package was verified
  against Build 312 and against the pinned SDK asset hashes; the Android WebView
  still needs a device run. The separate isolated Chromium process exited
  with SIGTRAP before its browser smoke check could complete.

No signing path is active in the packaged Genesis Zero inspector. The source
also has a sign-only transfer adapter: it uses the existing native review
hash, fresh authorization, two live-input checks and selection revalidation.
It refuses modified signed bodies outside the two exact SIGHASH_ALL slots.
Channel tests simulate a network/wallet change before and during authorization;
they are not real Android signing or broadcasts. This adapter does not accept a
WebView request and is not wired to an unverified collection, a live screen,
or a transaction submit endpoint.

## Market and mint-counter checkpoint

- The canonical open-collection BIND produced eight distinct mint-lane
  scripts for the public TN10 sample. All eight current counters matched the
  live node (779 places on those counters). Missing or folded lanes cannot
  establish zero supply. This check is read-only; it does not select a payer
  or certify eligibility to mint.
- Public fixed, Dutch, and English listing IDs were independently reproduced.
  The selected node matched the respective original escrow groups (7, 16,
  and 16 outputs). The user-facing check distinguishes original, partial, and
  absent escrow; a missing original is not labeled sold.
- Unsigned fixed/Dutch purchase and cancellation rebuild the exact generation
  4 carry programs from BIND, verify royalties and fees, and distinguish payer
  only from seller+ payer signature slots. Tests use captured public listing
  and launch bodies and stand-in payer coins. These routes are not connected
  to the signing UI or a submit path.
- Two distinct synced TN10 peers corroborated the Dutch price clock. Tested
  refusal cases include peer replacement, disagreement, clock rollback and
  stale quotes. The clock adapter is read-only.
- Flutter tests covered malformed, partial and duplicate counter/market
  views, clock freshness, existing OTS networking and simulated authorization.
  No new TN10 transaction was sent or proved accepted from Kaspire.

## Native fixture and discovery checkpoint

- The mobile inspector reads recent maker history over the public TN10 REST
  API, validates its beacon and declared output shape, and pages/deduplicates
  partial results. The live smoke found 3 and 5 candidates on its first two
  pages. These are historical candidates, not an inventory of live listings.
- The isolated host txscript harness executed 14 positive fixtures and
  rejected their modified output destinations. The fixtures cover a moved
  mint lane; an NFT transfer; new fixed, Dutch, and English listings; fixed and Dutch buys;
  first bid, outbid/refund, and settlement; wire-9 make, cancel, mature
  return, and held-NFT acceptance. These used synthetic spends and a public
  fixture key, not any wallet or on-chain payment.
- A separate read verified that the public TN10 node serves the documented
  lane proof. The actual public selected-chain header, coinbase payload and
  sequence proof matched the upstream verifier. Dart wRPC retains the unsigned
  64-bit header nonce as an exact decimal string before decoding. A clock
  fixture uses a synthetic offer birth, and does not permit live acceptance.
- The sign-only ordinary-payer adapter compares the native PSKT review with
  the local plan, rechecks wallet and live inputs before authorizing, and
  refuses any change outside the one authorized SIGHASH_ALL slot. A separate
  local journal persists the exact body before dispatch and does not resend
  an ambiguous submission. Neither is called from the inspector.
- The newest internal APK built from 312 retained both ARM ABIs, permissions,
  earlier Dart feature markers and byte-identical native/Flutter assets.
  It adds the history/counter view only. It was not signed or published.

A live mint still needs a freshly verified counter, eligible wallet funding,
and a current quote bound to the exact review. Active entry points, native
mass/consensus preflight, exact submission/readback and device testing remain
open; listed-offer acceptance, automatic release blocks, and some collection
variants still need dedicated planners. No Android device is attached on this
host. Therefore the unsigned preview is not the requested test APK and was not
linked or published.

Upstream protocol reference:
[Genesis Zero integration kit at `98f7bae887`](https://github.com/KasRanks/Genesis-Zero/blob/98f7bae887adc0c81a9259b24b0ec56522cdef41/docs/INTEGRATION-KIT.md).

The review module snapshots the exact proposed body and index roles. It
binds the selected account and TN10, uses integer sompi, compares an
independently rebuilt body, and can compare all input coins to an independently
observed TN10 unspent view. Neither comparison authenticates any facts supplied
by an untrusted caller. The module does not sign, assemble witnesses, call a
node or submit a transaction.

For the offline check, obtain
[`covenant-v1-vectors.json`](https://raw.githubusercontent.com/KasRanks/Genesis-Zero/98f7bae887adc0c81a9259b24b0ec56522cdef41/docs/integration/covenant-v1-vectors.json)
and verify SHA-256 `9362f5cf6ee57e6618d09f888db2afb9615f901a6ba05d82f723a80823b93762`.
Run `dart tool/check_genesis_zero_review.dart PATH_TO_VECTORS` offline from
`apps/mobile_flutter`. This checks the structural fixture requests; it does not
recompute their signature digests or establish chain acceptance.

Use the matching
[`vectors.json`](https://raw.githubusercontent.com/KasRanks/Genesis-Zero/98f7bae887adc0c81a9259b24b0ec56522cdef41/docs/integration/vectors.json)
(SHA-256 `2d272ae682f42c7e779c9dfb491059d241209d2ff999eb384a8f1b64c718871f`)
for `tool/check_genesis_zero_payload.dart`,
`tool/check_genesis_zero_collection.dart` and `tool/check_genesis_zero_transfer.dart`.
The collection test derives the launch ID and rejects mismatched history
using fixture responses; it does not authenticate the BIND's complete record.
The transfer test compares the exact unsigned NFT and ticket bodies and
covenant witness templates with the upstream builder, checks versioned
compute budgets, and tests the Dart-to-PSKT mapping and review comparison
against simulated native review data. No signer is wired to that adapter.
`flutter test test/genesis_zero_live_coins_test.dart` checks missing or
conflicting UTXOs with fixtures, not a real node round trip.

Upstream checks run from the exact pinned source in a networkless jail:
`docs/examples/collection-lifecycle.mjs`, `tests/kit_review_mint.mjs`,
`tests/kit_transfer_contract.mjs`, and `tests/kit_marketplace_flow.mjs`
(16/16 marketplace checks). Those verify the reference implementation and
not the Kaspire Android app. `tool/check_genesis_zero_transfer_reference.mjs`
uses the same pinned source to reproduce the unsigned transfer fingerprints.

Before enabling an action:

1. Authenticate the collection launch and program commitments; reconstruct
   the current item, counter, listing, or offer using verified TN10 chain
   evidence and retain the chain view across reads. The UTXO adapter accepts
   explicit candidate outpoints; finding candidates and validating their
   lineage is still required.
2. Rebuild the correct action and witness plan for that covenant, verify
   inputs against the TN10 node, and bind payment, royalty, fee, recipient,
   wallet change and offer or auction terms to the on-device approval.
3. Use existing native signing controls only after route-specific validation.
   Persist the exact approved transaction and reconcile ambiguous broadcast
   outcomes before allowing a repeat.
4. Verify minting, transfer, fixed and Dutch sales, English list/bid/settle/
   cancel, and offer make/accept/cancel/return in the Android build. Do not
   surface a placeholder, built-in Genesis wallet or generic P2SH signature
   as completed integration.

## Build 313: listed offer checkout (Android TN10 test)

In the Genesis Zero screen, choose **Accept listed NFT offer**. Enter the
collection BIND, original LIST and direct offer MAKE transaction IDs. The
supported route is a current generation-4, non-staking standard NFT listed
at a fixed price, Dutch auction, or English auction without a bid.

The local compiler validates the publication against the synced TN10 node's
live record cell, reconstructs the exact listing and offer cohorts, validates
the expiry proof and independently quotes a bounded fee. The Android review
shows the seller's proceeds, returned listing capital, fee and exact output
set. Android requires fresh wallet authorization. The prebuilt covenant
witness descriptor has one zeroed signature slot and an independent
SIGHASH_ALL digest; the signing core checks the digest and the app refuses
all signed changes outside that slot.

Submission only uses the same synced TN10 node. The exact signed transaction
is saved before transport; a timeout or restart does not resend it. Only
verified selected-chain acceptance of its exact transaction ID clears the
pending entry. An entry that never reached submission can instead be
discarded explicitly.

Offline tests cover 17 positive routes and tampered destinations. The three
listed acceptance packets also match Rusty Kaspa's transaction IDs, storage
mass and signature digests, with response and RPC field tampering covered
at the Dart boundary. Live node tests were read-only. This is not a
physical Android or live settlement validation. Minting, NFT transfer,
listing creation and the remaining market transactions are not exposed as
checkout actions in this build. The public release channels are unchanged.

## Build 314: open standard NFT actions (Android TN10 test)

Build 313 remains the baseline, including the dedicated acceptance screen for
listed NFTs. **Mint, transfer & trade · TN10** adds the following actions:

- Mint using a verified live counter and transfer a held standard NFT.
- List or cancel a fixed-price listing, Dutch listing or unbid English
  auction; buy fixed-price or Dutch; bid, outbid, and settle an ended English
  auction that has a valid bid.
- Create direct collection or item offers, cancel them, return expired offers
  and accept a direct offer for a held NFT.

Enter the collection's BIND ID and the selected NFT/market transaction IDs.
An English bid successor requires the chronological bid transaction IDs
back to the original LIST. The maker-history view remains partial. Ordinary
tKAS funding uses a confirmed UTXO from the selected wallet address, not a
third-party or covenant coin. All applicable actions recheck the relevant
escrow/counter, quote, expiry and wallet selection before signing and before
submission. Permissionless settlement requires explicit send confirmation
but does not spend the wallet's coins or ask for a wallet signature.

Gated collections, tickets and staking workflows are not enabled. The native
tests execute the exact app-produced packets with a public fixture key and
reject tampering. Live checks are read-only; a physical-device signing and
settlement test has not been run. This build is not on the public updater.

## Build 315: automatic English-auction history (Android TN10 test)

Select an English auction from Recent market history to open its bid screen
without entering the listing ID. Bid history follows the exact spent head
outpoint, rebuilds each accepted bid body and checks the resulting head and
all carry outputs on the synced TN10 node. The display shows confirmed bids,
the highest bid and the minimum next bid. Bid and settlement preparation
resolve the current evidence again; a stale history page cannot authorize
a fallback to the original escrow. A missing spender, conflicting spends,
incomplete cohort or a closed escrow refuses the action. Discovery is
bounded by the existing 16-bid validation limit.

The collection publication is located automatically by following the NFT
covenant authorizing inputs back to BIND; bounded maker history is a fallback.
BIND/INIT and the live publication cell are still verified independently.
An optional BIND override remains under Advanced if older public data cannot
be located. No manual bid transaction-ID input remains.

Checks include pagination, two bids, invalid/reversed lineage, history lag,
conflicting spends, and a view change. Real TN10 readbacks verified a live
original auction and its BIND, and found the exact spender of a completed
market escrow. Neither check made a transaction. The listed-offer path and
other Build 314 flows are retained.

## Build 324: standard single-counter mint (Android TN10 test)

Collections published with the standard single-counter per-mint program
(`genesis0-reveal`, no staking or mint gate) now expose the usual mint
checkout. Android verifies the public INIT/BIND and rebuilds the official
counter script before looking up its exact live UTXO and counter grid.
The existing wallet review, exact debit disclosure and authorization still
apply. The older sell-out reveal, staking, tickets and gated mint
workflows are not enabled by this change. The NFT artwork reveal reader
is unchanged.

Altbaddies supplied a live TN10 record and counter for the test. The
offline test used a synthetic payer and verified the review and the native
scripts; it also rejected a wrong script or covenant, an off-grid or
exhausted counter, and checked a synthetic last mint at the counter floor.
The 64-counter MGB-01 mint and reveal remain covered. Nothing was
broadcast and the public update channel is unchanged.

## Build 325: single-counter Per-Mint-Reveal (Android TN10 test)

My NFTs can now resolve standard collections published with the
`genesis0-reveal` mode, including Altbaddies. The single counter must start
at BIND output zero, and every authenticated transition must fill the next
slot without a gap. The Android reader derives the item in slot order
using the accepting block hash and the official single-counter domain.
The existing multi-counter calculation, ordering and published mode are
unchanged. An unverified or unsettled reveal remains pending; the collection
cover is not presented as the NFT image.

Two live owned Altbaddies items were compared against the official media
reader for name and bytes in both thumbnail and detail sizes. Official
vectors cover both reveal versions. There was no signing or broadcast.

## Public Android 0.11.178 (build 326)

Genesis Zero and DagDex ship in the Android APK as Testnet 10 features.
Genesis Zero is experimental: staking, ticket and gated mints are not
enabled, and the full collection catalogue, artwork resolution and
marketplace availability depend on the protocol variant and TN10 history.
None of these Genesis Zero or DagDex transaction flows are enabled on
Mainnet.

Releasing the APK requires the Genesis Zero source pinned to commit
`98f7bae887adc0c81a9259b24b0ec56522cdef41`. Pass its local path as
`KASPIRE_GENESIS_ZERO_UPSTREAM` to `scripts/build_android_release.sh`.
The hash-checking assembler bundles the offline compiler and the upstream
license. Do not copy test accounts, wallet data or generated build
artifacts into the repository.
