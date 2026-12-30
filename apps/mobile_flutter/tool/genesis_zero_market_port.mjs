import {
  buildSignatureScript, carriedBuyBody, carriedCancelBody, carriedListBody, discoverMarketplaceCandidates, inspectListingBatch,
  englishBidBody, englishCancelBody, englishEscrowFloor, englishSettleBody, inspectListingState,
  leastAdmittedPrice, MAKER_SCRIPT, MARKET_LIMITS, offerAcceptBody, offerCancelBody, offerMakeBody, offerReturnBody,
  registeredHoldersPoolByHash, verifySaleFees,
} from './marketplace.mjs';
import { SIGN, toTransaction, transferBody } from './build.mjs';
import * as kaspa from './kaspa.mjs';
import { bytesOf, dutchPrice, listingRecord, p2pkScript, p2shScript, readAuctionHead, readListPayload, readTokenState,
  SALE, saleOutputs, spkHash } from './reference.mjs';
import { draftBoundMint, makeBoundOffer, marketActionMasses, marketActionSighash, marketListingFacts, marketListingPlan, verifyBoundOffer, verifyOfferClock,
  verifyOpenMarketCohort, verifyPublicV1Body } from './programs.mjs';

const h32 = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const spk = value => typeof value === 'string' && /^aa20[0-9a-f]{64}87$/.test(value);
function exactCoin(tx, index, script, amount, covenantId) {
  if (!h32(tx) || !Number.isSafeInteger(index) || index < 0 ||
      index > 0xffffffff || !spk(script) || !h32(covenantId) ||
      typeof amount !== 'bigint' || amount <= 0n) throw Error('MARKET_CELL');
  return { txid: tx, index, script, amount: String(amount), covenantId };
}
function authenticatedCandidate({ tx, txid, collectionId }) {
  if (!h32(txid) || !h32(collectionId)) throw Error('MARKET_CONTEXT');
  // The public history API can omit lockTime. Dutch LIST commits its lock
  // time in the fourth term. The candidate must still match the exact SDK ID.
  const list = readListPayload(tx.payload);
  const lockTime = list?.style === 1 ? list.terms[3] : 0n;
  verifyPublicV1Body(tx, txid, lockTime);
  const body = { ...tx, lockTime: String(lockTime) };
  const found = discoverMarketplaceCandidates([body], {
    collectionId,
    recomputeTxid: input => input === body ? txid : null,
  });
  const alternatives = [...found.listings, ...found.offers];
  if (alternatives.length !== 1 || found.rejected.length !== 0 ||
      alternatives[0].collectionId !== collectionId ||
      alternatives[0].txidAuthenticated !== true) throw Error('MARKET_CANDIDATE');
  return alternatives[0];
}

/** Stage 1: a canonical listing transaction supplies locators, not spendability. */
export function marketCoinLocators(context) {
  return marketCandidateCells(authenticatedCandidate(context));
}
function marketCandidateCells(item) {
  const cells = [exactCoin(item.escrowOutpoint.txid, item.escrowOutpoint.index,
    item.kind === 'offer' ? item.offerScript : item.escrowScript,
    item.kind === 'offer' ? item.fundingSompi : item.escrowAmount,
    item.kind === 'offer' ? item.offerCovenantId : item.covenantId)];
  for (const role of item.carryCells) {
    const [tx, index] = role.outpointKey.split(':');
    cells.push(exactCoin(tx, Number(index), role.script, role.amount, role.covenantId));
  }
  if (cells.length > 32 || new Set(cells.map(o => `${o.txid}:${o.index}`)).size !== cells.length ||
    cells.some(o => o.txid !== item.txid)) throw Error('MARKET_COHORT');
  return { txid: item.txid, collectionId: item.collectionId, kind: item.kind, cells };
}

/** Stage 2: caller must supply independently fetched node coins, never indexer rows.
    No lineage traversal yet: absent originals are unknown, not "sold". */
export function inspectMarketCoins(context, nodeCoins) {
  const item = authenticatedCandidate(context);
  if (!Array.isArray(nodeCoins) || nodeCoins.length > 32) throw Error('MARKET_COHORT');
  const { rows: [report] } = inspectListingBatch([item], nodeCoins, {
    nodeVerified: true, coverage: 'PARTIAL', verifyCohort: true,
  });
  return {
    txid: item.txid,
    collectionId: item.collectionId,
    kind: item.kind,
    state: report.state,
    reason: report.reason ?? null,
    fundingComplete: report.state === 'LIVE' &&
      report.trust === 'NODE_AND_TXID_VERIFIED' && report.cohortVerified === true,
  };
}

const rankedSaltPrefix = '67656e65736973302d6974656d2d73616c74' + '00'.repeat(10);
function amount(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,18})$/.test(value) ||
      BigInt(value) > (1n << 63n) - 1n) throw Error('MARKET_AMOUNT');
  return BigInt(value);
}
function rankedSlot(salt) {
  if (!h32(salt) || !salt.startsWith(rankedSaltPrefix)) throw Error('MARKET_ITEM_SALT');
  return parseInt(salt.slice(-8).match(/../g).reverse().join(''), 16);
}
function addressScript(address) {
  if (typeof address !== 'string' || !address.startsWith('kaspatest:')) throw Error('MARKET_ROYALTY');
  let script;
  try {
    script = kaspa.payToAddressScript(address);
    if (script.version !== 0) throw Error('MARKET_ROYALTY');
    return script.script;
  } finally { script?.free(); }
}

function qualifiedInput(coin) {
  return h32(coin?.txid) && Number.isSafeInteger(coin?.index) && coin.index >= 0 &&
    coin.index <= 0xffffffff && coin.scriptVersion === 0 && coin.isCoinbase === false &&
    amount(coin.blockDaaScore) > 0n && amount(coin.amount) > 0n;
}
function listingTerms(style, settings, requested, clock) {
  const payable = value => {
    const price = amount(value);
    if (price < leastAdmittedPrice(settings) || saleOutputs(price, settings) === null) throw Error('MARKET_LIST_PRICE');
    return price;
  };
  if (style === 0) return [payable(requested.price)];
  if (clock == null) throw Error('MARKET_DUTCH_CLOCK');
  const daa = dutchClock(clock);
  // TN10 produces 10 DAA/s. Use the same margin and duration limits as
  // Genesis Zero's pinned listing executor, not a local wall clock.
  if (daa <= 100n) throw Error('MARKET_LIST_CLOCK');
  if (style === 1) {
    const start = payable(requested.start), floor = payable(requested.floor);
    const hours = amount(requested.hours);
    if (hours < 1n || hours > 8760n || start < floor) throw Error('MARKET_LIST_TERMS');
    const quotient = (start - floor) / (hours * 36000n);
    const rate = quotient > 0n ? quotient : 1n;
    if (rate > MARKET_LIMITS.dutchMaxRate) throw Error('MARKET_LIST_TERMS');
    return [start, rate, floor, daa - 100n];
  }
  const minutes = amount(requested.minutes), increment = amount(requested.increment);
  const end = daa + minutes * 600n;
  if (minutes < 5n || minutes > 525600n || increment < 1n || end >= maxDaa) throw Error('MARKET_LIST_TERMS');
  return [payable(requested.reserve), end, increment];
}

/** Offline-only first listing from a held, plain NFT; no ticket/gated route. */
export function draftList({ launch, item, payer, actorKey, style, requested, clock,
    networkFeeSompi, feeCeilingSompi }) {
  if (![0, 1, 2].includes(style) || !requested || typeof requested !== 'object' ||
      !h32(actorKey) || actorKey === '00'.repeat(32) || !qualifiedInput(item) || !qualifiedInput(payer) ||
      payer.script !== p2pkScript(actorKey) || payer.covenantId !== null ||
      item.covenantId !== launch?.collectionId || amount(item.amount) !== SALE.shell ||
      (item.txid === payer.txid && item.index === payer.index)) throw Error('MARKET_LIST_INPUTS');
  const { market, width, capacity, flavor } = marketListingFacts(launch);
  if (flavor !== 'STANDARD' || typeof item.stateHex !== 'string' || item.stateHex.length !== width * 2 ||
      !/^[0-9a-f]+$/.test(item.stateHex)) throw Error('MARKET_LIST_ITEM');
  const state = readTokenState(item.stateHex, width);
  if (state === null || state.ownerKey !== actorKey || state.staked !== 0 || state.slot === null ||
      state.slot >= capacity || state.tplHex !== market.tplHex || state.programHex !== market.P ||
      item.script !== p2shScript(item.stateHex)) throw Error('MARKET_LIST_ITEM');
  const terms = listingTerms(style, market.settings, requested, clock);
  // An English LIST payload has three terms; the carry block also commits
  // the current highest bid, which is exactly zero in a new listing.
  const plan = marketListingPlan(market, style, style === 2 ? [...terms, 0n] : terms);
  const fee = amount(networkFeeSompi);
  const change = amount(payer.amount) - fee - SALE.beacon - plan.capital;
  if (fee <= 0n || fee > amount(feeCeilingSompi) || change <= 0n) throw Error('MARKET_LIST_FEE');
  const kind = ['fixed', 'dutch', 'english'][style];
  const body = carriedListBody({ D: market.D, item, payer, style, terms, market: plan.args,
    tokenBudget: market.marketBudgets.list[kind], carryOutputs: plan.roles,
    makerScript: MAKER_SCRIPT, changeSompi: change, changeScript: payer.script });
  const feeCheck = SALE.shell + amount(payer.amount) - body.outputs.reduce((sum, o) => sum + o.amount, 0n);
  if (feeCheck !== fee || body.inputs.length !== 2 || body.inputs.some(i => !i.witness.includes(SIGN)) ||
      body.outputs.length !== plan.roles.length + 3 || body.lockTime !== (style === 1 ? terms[3] : 0n)) {
    throw Error('MARKET_LIST_BODY');
  }
  return { body, kind, slot: state.slot, signerIndices: [0, 1], feeSompi: fee, carryCapitalSompi: plan.capital };
}

const maxDaa = 500000000000n;
const maxDaaDrift = 600n;
function dutchClock({ primaryDaa, peerDaa } = {}) {
  const primary = amount(primaryDaa), peer = amount(peerDaa);
  const low = primary < peer ? primary : peer;
  const high = primary < peer ? peer : primary;
  if (low <= 0n || high >= maxDaa || high - low > maxDaaDrift) throw Error('MARKET_DUTCH_CLOCK');
  return low;
}
// Requires scores from the same authorized node pair as the draft. It does
// not identify peers or fetch scores itself. A stale body must be re-reviewed.
export function marketDutchQuoteHolds({ clockDaa, lockTime }, observed) {
  const seen = dutchClock(observed);
  return seen >= clockDaa && seen > lockTime && seen <= clockDaa + maxDaaDrift;
}

function exactOriginalCohort(context, live) {
  if (!inspectMarketCoins(context, live).fundingComplete) throw Error('MARKET_CLOSE_COHORT');
  return exactCohort(marketCoinLocators(context).cells, live);
}
function exactCohort(expected, live) {
  if (live.length !== expected.length) throw Error('MARKET_CLOSE_COHORT');
  return expected.map(e => {
    const matches = live.filter(n => n.txid === e.txid && n.index === e.index);
    if (matches.length !== 1) throw Error('MARKET_CLOSE_COHORT');
    const [n] = matches;
    if (n.scriptVersion !== 0 || n.script !== e.script || n.amount !== e.amount ||
        n.covenantId !== e.covenantId || amount(n.blockDaaScore) <= 0n) throw Error('MARKET_CLOSE_COHORT');
    return { ...e, amount: amount(e.amount), spkHex: '0000' + e.script, birthDaa: amount(n.blockDaaScore) };
  });
}
function checkOriginalAuction(listing, market, group) {
  const { redeemHex, kind } = listing;
  const head = readAuctionHead(bytesOf(redeemHex));
  return kind === 'english' && head !== null && head.high === 0n &&
    head.bidder === '00'.repeat(32) && head.seller === listing.sellerKey &&
    redeemHex.slice(478) === market.tails.english && group.terms.length === 4 &&
    group.terms[3] === 0n && listing.terms.every((v, i) => v === group.terms[i]);
}

function salePayees(market, canonical, price) {
  const sale = saleOutputs(price, market.settings);
  if (sale === null || canonical.royalty_split != null) throw Error('MARKET_ROYALTY_SPLIT_OR_PRICE');
  const creator = sale.creator === 0n ? null : canonical.royalty_to == null
    ? p2pkScript(canonical.family_terms.deployer_key) : addressScript(canonical.royalty_to);
  const holders = registeredHoldersPoolByHash(market.payees.holdersHash)?.inboxScript;
  if (!holders || (creator !== null && spkHash(creator) !== market.payees.royaltyDestHash)) {
    throw Error('MARKET_PAYEES');
  }
  return { creator, maker: MAKER_SCRIPT, holders };
}

// Transport-neutral unsigned preview; intentionally not a compiler-channel command.
// The caller must independently verify freshness/lineage, native approval and
// transaction mass before it can ever authorize or submit these bytes.
export function draftListingClose({ context, launch, live, payer, actorKey, action,
    networkFeeSompi, feeCeilingSompi, clock }) {
  const listing = authenticatedCandidate(context);
  const cancel = action === 'cancel';
  if (!(cancel || action === 'buy') || !(cancel ? [0, 1, 2] : [0, 1]).includes(listing.style) ||
      listing.ticket || listing.collectionId !== launch?.collectionId ||
      !h32(actorKey) || actorKey === '00'.repeat(32) ||
      (cancel && actorKey !== listing.sellerKey) || (!cancel && actorKey === listing.sellerKey)) {
    throw Error('MARKET_CLOSE_ROUTE');
  }
  const exact = exactOriginalCohort(context, live);
  const payerScript = p2pkScript(actorKey);
  if (!h32(payer?.txid) || !Number.isSafeInteger(payer?.index) || payer.index < 0 ||
      payer.index > 0xffffffff || payer.scriptVersion !== 0 || payer.script !== payerScript ||
      payer.covenantId !== null || payer.isCoinbase !== false || amount(payer.blockDaaScore) <= 0n ||
      exact.some(e => e.txid === payer.txid && e.index === payer.index)) throw Error('MARKET_PAYER');
  const payerValue = amount(payer.amount);
  const { market, canonical, capacity, group, carryInputs } = verifyOpenMarketCohort(
    launch, listing.style, exact[0], exact.slice(1),
  );
  const auction = listing.style === 2;
  const programMatches = auction ? checkOriginalAuction(listing, market, group) :
    group.terms.length === listing.terms.length &&
      group.terms.every((term, i) => term === listing.terms[i]) &&
      listing.redeemHex === listingRecord(listing.terms, spkHash(p2pkScript(listing.sellerKey)),
        listing.itemSalt, listing.tplHex) + market.tails[listing.kind];
  if (listing.escrowAmount !== SALE.shell || listing.tplHex !== market.tplHex ||
      group.capitalSompi !== listing.carryCapitalSompi || !programMatches) throw Error('MARKET_ESCROW_PROGRAM');
  const slot = rankedSlot(listing.itemSalt);
  if (!Number.isSafeInteger(capacity) || slot >= capacity) throw Error('MARKET_ITEM_SLOT');
  const networkFee = amount(networkFeeSompi);
  const fee = networkFee + (cancel ? 0n : SALE.miner);
  let price = cancel ? 0n : listing.priceSompi;
  let dutchQuote = null;
  if (!cancel && listing.style === 1) {
    if (clock == null) throw Error('MARKET_DUTCH_CLOCK');
    const clockDaa = dutchClock(clock);
    const anchor = listing.terms[3];
    const lockTime = clockDaa - 15n > anchor ? clockDaa - 15n : anchor;
    if (clockDaa <= lockTime) throw Error('MARKET_DUTCH_NOT_REACHED');
    price = dutchPrice(listing.terms, lockTime);
    dutchQuote = { clockDaa, lockTime };
  }
  const sale = cancel ? null : saleOutputs(price, market.settings);
  if (!cancel && sale === null) throw Error('MARKET_CLOSE_PRICE');
  const debit = fee + (cancel ? SALE.beacon : sale.roles.reduce(
    (n, [role, value]) => role === 'token' ? n : n + value, 0n,
  ));
  const change = payerValue - debit;
  if (networkFee <= 0n || fee > amount(feeCeilingSompi) || change <= 0n) throw Error('MARKET_CLOSE_FEE');
  const args = {
    D: market.D, style: listing.style, listing: { ...listing.escrowOutpoint, redeemHex: listing.redeemHex },
    item: { saltHex: listing.itemSalt, tplHex: market.tplHex, programHex: market.P },
    sellerKey: listing.sellerKey, payer, carryInputs, carryCapitalSompi: group.capitalSompi,
    changeSompi: change, changeScript: payerScript,
    listingBudget: market.marketBudgets.sale[cancel ? 'cancel' : 'buy'],
  };
  let body;
  if (cancel) {
    body = auction
      ? englishCancelBody({ ...args, escrowBudget: market.marketBudgets.english.cancel, makerScript: MAKER_SCRIPT })
      : carriedCancelBody({ ...args, makerScript: MAKER_SCRIPT });
  } else {
    // Splitter and staking collections require their own positive proof; do
    // not substitute a creator address for either of those destinations.
    const payees = salePayees(market, canonical, price);
    body = carriedBuyBody({ ...args, price, lockTime: dutchQuote?.lockTime ?? 0n,
      buyerKey: actorKey, settings: market.settings, payees });
    const verify = verifySaleFees(canonical, price, body.outputs, {
      sellerKey: listing.sellerKey, creatorScript: payees.creator, D: market.D, sdk: kaspa,
      royaltyDestHash: market.payees.royaltyDestHash, feeSompi: fee, networkFeeSompi: networkFee,
    });
    if (!verify.ok) throw Error('MARKET_PAYOUTS:' + verify.errors.map(e => e.code).join(','));
  }
  const inputSompi = exact.reduce((n, o) => n + o.amount, payerValue);
  const actualFee = inputSompi - body.outputs.reduce((n, o) => n + o.amount, 0n);
  const signerIndices = body.inputs.flatMap((i, index) => i.witness.includes(SIGN) ? [index] : []);
  if (actualFee !== fee || signerIndices.join(',') !== (cancel ? '0,1' : '1') ||
      body.inputs.length !== exact.length + 1 ||
      body.outputs.at(-1)?.amount !== group.capitalSompi ||
      body.outputs.at(-1)?.script !== p2pkScript(listing.sellerKey)) throw Error('MARKET_CLOSE_BODY');
  return { body, slot, signerIndices, priceSompi: price, feeSompi: fee, changeSompi: change, dutchQuote };
}

/** An original, as-yet unbid auction. A successor needs lineage validation. */
export function draftFirstAuctionBid({ context, launch, live, payer, actorKey, clock,
    bidSompi, settlementFeeSompi, networkFeeSompi, feeCeilingSompi }) {
  const listing = authenticatedCandidate(context);
  const payerScript = p2pkScript(actorKey);
  if (listing.style !== 2 || listing.ticket || listing.collectionId !== launch?.collectionId ||
      listing.sellerKey === actorKey || !qualifiedInput(payer) || payer.script !== payerScript ||
      payer.covenantId !== null || listing.escrowAmount !== SALE.shell || clock == null) {
    throw Error('MARKET_BID_INPUTS');
  }
  const exact = exactOriginalCohort(context, live);
  const { market, capacity, group, carryInputs } = verifyOpenMarketCohort(launch, 2, exact[0], exact.slice(1));
  if (exact.some(o => o.txid === payer.txid && o.index === payer.index) ||
      listing.tplHex !== market.tplHex || rankedSlot(listing.itemSalt) >= capacity ||
      !checkOriginalAuction(listing, market, group) || group.capitalSompi !== listing.carryCapitalSompi) {
    throw Error('MARKET_BID_PROGRAM');
  }
  const [, end, increment] = listing.terms;
  const now = dutchClock(clock);
  if (now >= end || end <= now + 15n) throw Error('MARKET_BID_CLOSED');
  if (exact[0].birthDaa > now || end > exact[0].birthDaa + 315360000n) throw Error('MARKET_BID_BIRTH');
  const bid = amount(bidSompi), reserve = listing.terms[0];
  const settleFee = amount(settlementFeeSompi), fee = amount(networkFeeSompi);
  if (bid < reserve || fee <= 0n || settleFee <= 0n || fee + settleFee > amount(feeCeilingSompi)) {
    throw Error('MARKET_BID_FEE');
  }
  const next = marketListingPlan(market, 2, [reserve, end, increment, bid]);
  const escrow = englishEscrowFloor(bid, market.settings.royaltyBps) + settleFee;
  const change = amount(payer.amount) - fee - SALE.beacon + SALE.shell - escrow;
  if (change <= 0n || next.capital !== group.capitalSompi) throw Error('MARKET_BID_FUNDING');
  const body = englishBidBody({ D: market.D, listing: { ...listing.escrowOutpoint, redeemHex: listing.redeemHex },
    bidderKey: actorKey, bidAmount: bid, settlementNetworkFeeSompi: settleFee, settings: market.settings,
    makerScript: MAKER_SCRIPT, payer, escrowBudget: market.marketBudgets.english.bid,
    oldCarryInputs: carryInputs, newCarryOutputs: next.roles, changeSompi: change, changeScript: payerScript });
  const actualFee = exact.reduce((n, o) => n + o.amount, amount(payer.amount)) -
    body.outputs.reduce((sum, o) => sum + o.amount, 0n);
  const signers = body.inputs.flatMap((i, index) => i.witness.includes(SIGN) ? [index] : []);
  if (actualFee !== fee || body.outputs[0].amount !== escrow || signers.join(',') !== '1' ||
      body.outputs.length !== 18) throw Error('MARKET_BID_BODY');
  return { body, signerIndices: signers, feeSompi: fee, bidSompi: bid, settlementFeeSompi: settleFee, clockDaa: now };
}

// Linear, bounded lineage, uniquely tied to the originating LIST. All follow
// bodies must be derived from independently acquired public chain evidence.
function auctionBidChain(context, follow) {
  const root = authenticatedCandidate(context);
  if (root.kind !== 'english' || root.ticket || !Array.isArray(follow) || follow.length < 1 || follow.length > 16) {
    throw Error('AUCTION_CHAIN');
  }
  let prev = root;
  const verified = new Map();
  const history = [];
  const seen = new Set([root.txid]);
  for (const tx of follow) {
    const id = tx?.transaction_id;
    if (!h32(id) || seen.has(id)) throw Error('AUCTION_CHAIN');
    seen.add(id);
    verifyPublicV1Body(tx, id);
    const result = discoverMarketplaceCandidates([tx], {
      collectionId: root.collectionId, recomputeTxid: value => value === tx ? id : null,
    });
    const bid = result.bids.length === 1 && result.rejected.length === 0 ? result.bids[0] : null;
    if (!bid || bid.txidAuthenticated !== true || bid.previousOutpoint.key !== prev.escrowOutpoint.key ||
        bid.auction.seller !== root.sellerKey || bid.auction.reserve !== root.terms[0] ||
        bid.auction.end !== root.terms[1] || bid.auction.increment !== root.terms[2] ||
        bid.auction.itemSalt !== root.itemSalt || bid.auction.tpl !== root.tplHex ||
        bid.redeemHex.slice(478) !== root.redeemHex.slice(478) ||
        bid.auction.high < (prev === root ? root.terms[0] : prev.auction.high + root.terms[2])) {
      throw Error('AUCTION_CHAIN_STEP');
    }
    verified.set(tx, id);
    history.push({ txid:id, amountSompi:String(bid.auction.high), bidderKey:bid.auction.bidder });
    prev = bid;
  }
  return { root, latest: prev, verified, history };
}

export function movedAuctionLocators(context, follow) {
  return marketCandidateCells(auctionBidChain(context, follow).latest);
}

/** The unspent assertion is made separately by the Android node reader.
    All history rows here are backed by exact IDs and predecessor outpoints. */
export function auctionHistoryHead(context, follow) {
  if (!Array.isArray(follow)) throw Error('AUCTION_CHAIN');
  if (follow.length === 0) {
    const root = authenticatedCandidate(context);
    if (root.kind !== 'english' || root.ticket || root.terms.length !== 3) throw Error('AUCTION_CHAIN');
    return { ...marketCandidateCells(root), slot: rankedSlot(root.itemSalt),
      reserveSompi:String(root.terms[0]), endsDaa:String(root.terms[1]),
      incrementSompi:String(root.terms[2]), bids:[] };
  }
  const { root, latest, history } = auctionBidChain(context, follow);
  return { ...marketCandidateCells(latest), slot:rankedSlot(root.itemSalt),
    reserveSompi:String(root.terms[0]), endsDaa:String(root.terms[1]),
    incrementSompi:String(root.terms[2]), bids:history };
}

function exactMovedAuction(context, follow, launch, live, now) {
  const { root, latest, verified } = auctionBidChain(context, follow);
  if (root.collectionId !== launch?.collectionId || !Array.isArray(live) || live.length > 32) {
    throw Error('AUCTION_MOVED_CONTEXT');
  }
  const report = inspectListingState(root, live, {
    followTxs: follow, recomputeTxid: tx => verified.get(tx) ?? null,
    nodeVerified: true, verifyCohort: true, currentDaaScore: now,
  });
  if (report.state !== 'MOVED' || report.trust !== 'NODE_AND_TXID_VERIFIED' || report.cohortVerified !== true ||
      report.currentOutpoint?.key !== latest.escrowOutpoint.key) throw Error('AUCTION_SETTLE_LIVE');
  const exact = exactCohort(marketCandidateCells(latest).cells, live);
  const checked = verifyOpenMarketCohort(launch, 2, exact[0], exact.slice(1));
  const { market, capacity, group } = checked;
  const { high, reserve, end, increment, tpl, itemSalt } = latest.auction;
  const terms = [reserve, end, increment, high];
  if (latest.redeemHex.slice(478) !== market.tails.english || tpl !== market.tplHex ||
      group.terms.length !== 4 || !group.terms.every((v, i) => v === terms[i]) || rankedSlot(itemSalt) >= capacity ||
      group.capitalSompi !== latest.carryCapitalSompi ||
      latest.escrowAmount < englishEscrowFloor(high, market.settings.royaltyBps)) throw Error('AUCTION_SETTLE_PROGRAM');
  return { latest, exact, ...checked };
}

export function draftAuctionOutbid({ context, follow, launch, live, payer, actorKey, clock,
    bidSompi, settlementFeeSompi, networkFeeSompi, feeCeilingSompi }) {
  if (clock == null || !h32(actorKey) || actorKey === '00'.repeat(32) || !qualifiedInput(payer) ||
      payer.script !== p2pkScript(actorKey) || payer.covenantId !== null) throw Error('AUCTION_OUTBID_INPUTS');
  const now = dutchClock(clock);
  const { latest, exact, market, group, carryInputs } = exactMovedAuction(context, follow, launch, live, now);
  const { reserve, end, increment, high, seller, bidder } = latest.auction;
  if (seller === actorKey || bidder === actorKey || now + 15n >= end || exact[0].birthDaa > now ||
      end > exact[0].birthDaa + 315360000n || exact.some(o => o.txid === payer.txid && o.index === payer.index)) {
    throw Error('AUCTION_OUTBID_CONTEXT');
  }
  const bid = amount(bidSompi), settleFee = amount(settlementFeeSompi), fee = amount(networkFeeSompi);
  if (bid < high + increment || fee <= 0n || settleFee <= 0n || fee + settleFee > amount(feeCeilingSompi)) {
    throw Error('AUCTION_OUTBID_FEE');
  }
  const next = marketListingPlan(market, 2, [reserve, end, increment, bid]);
  const escrow = englishEscrowFloor(bid, market.settings.royaltyBps) + settleFee;
  const refund = latest.escrowAmount - SALE.shell;
  const change = amount(payer.amount) - fee - SALE.beacon + SALE.shell - escrow;
  if (change <= 0n || refund <= 0n || next.capital !== group.capitalSompi) throw Error('AUCTION_OUTBID_FUNDING');
  const body = englishBidBody({ D: market.D, listing: { ...latest.escrowOutpoint, redeemHex: latest.redeemHex },
    bidderKey: actorKey, bidAmount: bid, settlementNetworkFeeSompi: settleFee, previousEscrowSompi: latest.escrowAmount,
    settings: market.settings, makerScript: MAKER_SCRIPT, payer, escrowBudget: market.marketBudgets.english.bid,
    oldCarryInputs: carryInputs, newCarryOutputs: next.roles, changeSompi: change, changeScript: payer.script });
  const feeCheck = exact.reduce((n, o) => n + o.amount, amount(payer.amount)) -
    body.outputs.reduce((sum, o) => sum + o.amount, 0n);
  if (feeCheck !== fee || body.outputs[1]?.amount !== refund || body.outputs[1]?.script !== p2pkScript(bidder) ||
      body.inputs.flatMap((i, index) => i.witness.includes(SIGN) ? [index] : []).join(',') !== '1') {
    throw Error('AUCTION_OUTBID_BODY');
  }
  return { body, signerIndices: [1], feeSompi: fee, previousBidderRefund: refund, bidSompi: bid, clockDaa: now };
}

/** Offline settlement draft, no wallet signatures and no automatic broadcast. */
export function draftAuctionSettlement({ context, follow, launch, live, clock, feeCeilingSompi }) {
  if (clock == null) throw Error('AUCTION_SETTLE_CONTEXT');
  const now = dutchClock(clock);
  const { latest, exact, market, canonical, group, carryInputs } = exactMovedAuction(context, follow, launch, live, now);
  const { high, end, seller } = latest.auction;
  if (now <= end) throw Error('AUCTION_SETTLE_EARLY');
  const payees = salePayees(market, canonical, high);
  const body = englishSettleBody({ D: market.D, listing: { ...latest.escrowOutpoint, redeemHex: latest.redeemHex },
    item: { programHex: market.P }, settings: market.settings, payees,
    escrowBudget: market.marketBudgets.english.settle, carryInputs, carryCapitalSompi: group.capitalSompi });
  const actualFee = exact.reduce((n, o) => n + o.amount, 0n) -
    body.outputs.reduce((sum, o) => sum + o.amount, 0n);
  if (actualFee < SALE.miner || actualFee > amount(feeCeilingSompi) || body.lockTime !== end ||
      body.inputs.some(i => i.witness.includes(SIGN))) throw Error('AUCTION_SETTLE_FEE');
  const verifiedFees = verifySaleFees(canonical, high, body.outputs, {
    sellerKey: seller, creatorScript: payees.creator, D: market.D, sdk: kaspa,
    royaltyDestHash: market.payees.royaltyDestHash, feeSompi: actualFee, networkFeeSompi: actualFee - SALE.miner,
  });
  if (!verifiedFees.ok) throw Error('AUCTION_SETTLE_PAYOUTS:' + verifiedFees.errors.map(e => e.code).join(','));
  return { body, signerIndices: [], priceSompi: high, feeSompi: actualFee };
}

export function draftOfferMake({ launch, payer, actorKey, scope, itemSalt = null,
    priceSompi, reserveSompi, networkFeeSompi, feeCeilingSompi }) {
  if (!h32(actorKey) || actorKey === '00'.repeat(32) || !qualifiedInput(payer) ||
      payer.script !== p2pkScript(actorKey) || payer.covenantId !== null ||
      !['ITEM', 'COLLECTION'].includes(scope)) throw Error('OFFER_MAKE_INPUTS');
  if (scope === 'ITEM' ? rankedSlot(itemSalt) >= marketListingFacts(launch).capacity : itemSalt !== null) {
    throw Error('OFFER_MAKE_ITEM');
  }
  const price = amount(priceSompi), reserve = amount(reserveSompi), fee = amount(networkFeeSompi);
  if (price <= 0n || reserve <= 0n || fee <= 0n || fee + reserve > amount(feeCeilingSompi)) {
    throw Error('OFFER_MAKE_FEE');
  }
  const offer = makeBoundOffer(launch, { actorKey, scope, itemSalt, price, reserve });
  const capital = offer.carryOutputs.reduce((sum, role) => sum + role.amount, 0n);
  const change = amount(payer.amount) - offer.fundingSompi - capital - SALE.beacon - fee;
  if (change <= 0n) throw Error('OFFER_MAKE_FUNDING');
  const body = offerMakeBody({ payer, offer, carryOutputs: offer.carryOutputs, makerScript: MAKER_SCRIPT,
    changeSompi: change, changeScript: payer.script });
  if (body.inputs.length !== 1 || !body.inputs[0].witness.includes(SIGN) || body.outputs.length !== 9 ||
      body.outputs[0].covenant?.covenantId !== body.offerCovenantId ||
      body.outputs[0].script !== offer.coinSpkHex.slice(4) ||
      amount(payer.amount) - body.outputs.reduce((sum, o) => sum + o.amount, 0n) !== fee) throw Error('OFFER_MAKE_BODY');
  return { body, signerIndices: [0], feeSompi: fee, fundingSompi: offer.fundingSompi, carryCapitalSompi: capital };
}

export function draftOfferClose({ context, launch, live, actorKey, action,
    clock, networkFeeSompi, feeCeilingSompi }) {
  const row = authenticatedCandidate(context);
  if (row.kind !== 'offer' || row.collectionId !== launch?.collectionId ||
      !h32(actorKey) || actorKey === '00'.repeat(32) || !['cancel', 'return'].includes(action)) throw Error('OFFER_CLOSE_INPUTS');
  const exact = exactOriginalCohort(context, live);
  const offer = verifyBoundOffer(launch, context.tx.payload, actorKey);
  if (exact[0].spkHex !== offer.coinSpkHex || exact[0].amount !== offer.fundingSompi ||
      offer.carryOutputs.some((o, i) => o.amount !== exact[i + 1]?.amount || o.spkHex !== exact[i + 1]?.spkHex ||
        offer.carryInputs[i].index !== exact[i + 1]?.index)) throw Error('OFFER_CLOSE_COHORT');
  const returning = action === 'return';
  const budget = offer.qualified[returning ? 'returnHead' : 'cancel'];
  const carryBudget = offer.qualified[returning ? 'returnCell' : 'offerCell'];
  if (returning && (clock == null || dutchClock(clock) < exact[0].birthDaa + MARKET_LIMITS.offerLifetimeDaa)) {
    throw Error('OFFER_RETURN_IMMATURE');
  }
  const fee = amount(networkFeeSompi);
  if (fee <= 0n || fee > amount(feeCeilingSompi) || (returning && fee > MARKET_LIMITS.offerReturnFeeCapSompi)) {
    throw Error('OFFER_CLOSE_FEE');
  }
  const args = { offerCoin: row.escrowOutpoint, offerRedeemHex: offer.redeemHex, buyerKey: actorKey,
    offerBudget: budget, carryCapitalSompi: row.carryCapitalSompi,
    carryInputs: offer.carryInputs.map(({ index, redeemHex }) => ({ txid: row.txid, index, redeemHex, budget: carryBudget })) };
  const body = returning ? offerReturnBody({ ...args, offerSompi: row.fundingSompi,
    refundSompi: row.fundingSompi + row.carryCapitalSompi - fee }) : offerCancelBody({ ...args,
    refundSompi: row.fundingSompi - SALE.beacon - fee, makerScript: MAKER_SCRIPT });
  const actualFee = exact.reduce((sum, o) => sum + o.amount, 0n) -
    body.outputs.reduce((sum, o) => sum + o.amount, 0n);
  if (actualFee !== fee || body.inputs.length !== 7 ||
      body.inputs.flatMap((i, index) => i.witness.includes(SIGN) ? [index] : []).join(',') !== '0') {
    throw Error('OFFER_CLOSE_BODY');
  }
  return { body, signerIndices: [0], feeSompi: fee, refundSompi: body.outputs[0].amount };
}

/** Offline held-NFT acceptance. Piggyback releases are out of scope. */
export function draftHeldOfferAcceptance({ context, launch, live, item, actorKey,
    witnessSnapshot, refundSompi, feeCeilingSompi }) {
  const row = authenticatedCandidate(context);
  if (row.kind !== 'offer' || row.collectionId !== launch?.collectionId || row.buyerKey === actorKey ||
      !qualifiedInput(item) || item.covenantId !== row.collectionId || amount(item.amount) !== SALE.shell ||
      !h32(actorKey) || actorKey === '00'.repeat(32)) throw Error('OFFER_ACCEPT_INPUTS');
  const { market, width, capacity, flavor, canonical } = marketListingFacts(launch);
  const stateHex = item.stateHex;
  if (flavor !== 'STANDARD' || typeof stateHex !== 'string' || stateHex.length !== width * 2 ||
      item.script !== p2shScript(stateHex)) throw Error('OFFER_ACCEPT_ITEM');
  const state = readTokenState(stateHex, width);
  if (!state || state.staked !== 0 || state.slot === null || state.slot >= capacity || state.ownerKey !== actorKey ||
      state.programHex !== market.P || state.tplHex !== market.tplHex ||
      (row.scope === 'ITEM' && row.itemSalt !== state.saltHex)) throw Error('OFFER_ACCEPT_ITEM');
  const exact = exactOriginalCohort(context, live);
  const offer = verifyBoundOffer(launch, context.tx.payload, row.buyerKey);
  if (exact.some(o => o.txid === item.txid && o.index === item.index) ||
      exact[0].spkHex !== offer.coinSpkHex || exact[0].amount !== offer.fundingSompi ||
      offer.carryOutputs.some((o, i) => o.amount !== exact[i + 1]?.amount || o.spkHex !== exact[i + 1]?.spkHex ||
        offer.carryInputs[i].index !== exact[i + 1]?.index) ||
      String(exact[0].birthDaa) !== witnessSnapshot?.birthDaa) throw Error('OFFER_ACCEPT_COHORT');
  const clock = verifyOfferClock(witnessSnapshot);
  const refund = amount(refundSompi);
  const fee = SALE.miner + row.reserveSompi - refund;
  if (refund > row.reserveSompi || fee > amount(feeCeilingSompi)) throw Error('OFFER_ACCEPT_FEE');
  const payees = salePayees(market, canonical, row.priceSompi);
  const body = offerAcceptBody({ D: market.D, itemCoin: { ...item, redeemHex: stateHex },
    offerCoin: row.escrowOutpoint, item: { ...state, redeemHex: stateHex },
    offer, sellerKey: actorKey, sourceKind: 'HELD', clockWitness: clock.witness, settings: market.settings,
    payees, itemBudget: market.marketBudgets.shapeB.item, offerBudget: market.marketBudgets.shapeB.offer,
    offerCarryCapitalSompi: row.carryCapitalSompi, refundSompi: refund,
    offerCarryInputs: offer.carryInputs.map(({ index, redeemHex }) => ({ txid: row.txid,
      index, redeemHex, budget: market.marketBudgets.carry.offerCell })) });
  const actualFee = exact.reduce((sum, o) => sum + o.amount, SALE.shell) -
    body.outputs.reduce((sum, o) => sum + o.amount, 0n);
  const verified = verifySaleFees(canonical, row.priceSompi, body.outputs, { route: 'offer',
    sellerKey: actorKey, creatorScript: payees.creator, D: market.D, sdk: kaspa,
    royaltyDestHash: market.payees.royaltyDestHash, feeSompi: actualFee, networkFeeSompi: actualFee - SALE.miner });
  if (actualFee !== fee || !verified.ok || body.inputs.length !== 8 ||
      body.inputs.flatMap((i, index) => i.witness.includes(SIGN) ? [index] : []).join(',') !== '0') {
    throw Error('OFFER_ACCEPT_BODY');
  }
  return { body, signerIndices: [0], sellerReceivesSompi: row.priceSompi, feeSompi: fee, clock };
}

/** Accept a direct offer against an authenticated, original LIST cohort.
    Bid-bearing and relisted auction predecessors are not interchangeable. */
export function draftListedOfferAcceptance({ context, launch, live, listingContext, listingLive,
    actorKey, witnessSnapshot, refundSompi, feeCeilingSompi }) {
  const row = authenticatedCandidate(context);
  const listing = authenticatedCandidate(listingContext);
  if (row.kind !== 'offer' || ![0, 1, 2].includes(listing.style) || listing.ticket ||
      row.collectionId !== launch?.collectionId || listing.collectionId !== row.collectionId ||
      !h32(actorKey) || actorKey === '00'.repeat(32) || listing.sellerKey !== actorKey ||
      row.buyerKey === actorKey || (row.scope === 'ITEM' && row.itemSalt !== listing.itemSalt)) {
    throw Error('LISTED_OFFER_IDENTITY');
  }
  const exact = exactOriginalCohort(context, live);
  const listed = exactOriginalCohort(listingContext, listingLive);
  const offer = verifyBoundOffer(launch, context.tx.payload, row.buyerKey);
  if (row.txid === listing.txid || exact[0].spkHex !== offer.coinSpkHex ||
      exact[0].amount !== offer.fundingSompi ||
      offer.carryOutputs.some((o, i) => o.amount !== exact[i + 1]?.amount ||
        o.spkHex !== exact[i + 1]?.spkHex || offer.carryInputs[i].index !== exact[i + 1]?.index) ||
      String(exact[0].birthDaa) !== witnessSnapshot?.birthDaa) {
    throw Error('LISTED_OFFER_COHORT');
  }
  const { market, canonical, capacity, group, carryInputs } = verifyOpenMarketCohort(
    launch, listing.style, listed[0], listed.slice(1));
  const programMatches = listing.style === 2 ? checkOriginalAuction(listing, market, group) :
    group.terms.length === listing.terms.length && group.terms.every((v, i) => v === listing.terms[i]) &&
    listing.redeemHex === listingRecord(listing.terms, spkHash(p2pkScript(actorKey)),
      listing.itemSalt, listing.tplHex) + market.tails[listing.kind];
  if (!programMatches || listed[0].amount !== SALE.shell || listing.tplHex !== market.tplHex ||
      group.capitalSompi !== listing.carryCapitalSompi || rankedSlot(listing.itemSalt) >= capacity) {
    throw Error('LISTED_OFFER_ESCROW');
  }
  const clock = verifyOfferClock(witnessSnapshot);
  const refund = amount(refundSompi), fee = SALE.miner + row.reserveSompi - refund;
  if (refund > row.reserveSompi || fee > amount(feeCeilingSompi)) throw Error('LISTED_OFFER_FEE');
  const payees = salePayees(market, canonical, row.priceSompi);
  const itemBudget = market.marketBudgets.shapeB[['fixed', 'dutch', 'englishUnbid'][listing.style]];
  // The pinned shared offer budget is insufficient for the English listed
  // branch (which authenticates the auction head). Budget the longer path.
  const offerBudget = listing.style === 2 ? Math.max(700, market.marketBudgets.shapeB.offer) :
    market.marketBudgets.shapeB.offer;
  const body = offerAcceptBody({ D: market.D,
    itemCoin: { ...listing.escrowOutpoint, redeemHex: listing.redeemHex }, offerCoin: row.escrowOutpoint,
    item: { saltHex: listing.itemSalt, tplHex: market.tplHex, programHex: market.P }, offer,
    sellerKey: actorKey, sourceKind: ['FIXED', 'DUTCH', 'ENGLISH_UNBID'][listing.style],
    marketProofSiblings: market.siblings[listing.kind], clockWitness: clock.witness,
    settings: market.settings, payees, itemBudget, offerBudget,
    offerCarryCapitalSompi: row.carryCapitalSompi, refundSompi: refund,
    offerCarryInputs: offer.carryInputs.map(({ index, redeemHex }) => ({ txid: row.txid,
      index, redeemHex, budget: market.marketBudgets.carry.offerCell })),
    listingCarryInputs: carryInputs, listingCarryCapitalSompi: group.capitalSompi });
  const actualFee = [...exact, ...listed].reduce((sum, o) => sum + o.amount, 0n) -
    body.outputs.reduce((sum, o) => sum + o.amount, 0n);
  const verified = verifySaleFees(canonical, row.priceSompi, body.outputs, { route: 'offer',
    sellerKey: actorKey, creatorScript: payees.creator, D: market.D, sdk: kaspa,
    royaltyDestHash: market.payees.royaltyDestHash, feeSompi: actualFee, networkFeeSompi: actualFee - SALE.miner });
  const sellerCapital = body.outputs.at(-1), buyerCapital = body.outputs.at(-2);
  const buyerRefund = body.outputs.at(-3);
  if (actualFee !== fee || !verified.ok || body.inputs.length !== exact.length + listed.length ||
      !body.inputs.every((i, index) => {
        const c = [listed[0], ...exact, ...listed.slice(1)][index];
        return c.txid === i.txid && c.index === i.index;
      }) ||
      sellerCapital?.amount !== group.capitalSompi || sellerCapital?.script !== p2pkScript(actorKey) ||
      buyerCapital?.amount !== row.carryCapitalSompi || buyerCapital?.script !== p2pkScript(row.buyerKey) ||
      (refund > 0n && (buyerRefund?.amount !== refund || buyerRefund?.script !== buyerCapital.script)) ||
      body.inputs.flatMap((i, index) => i.witness.includes(SIGN) ? [index] : []).join(',') !== '0') {
    throw Error('LISTED_OFFER_BODY');
  }
  return { body, signerIndices: [0], slot: rankedSlot(listing.itemSalt),
    sellerReceivesSompi: row.priceSompi, sellerCapitalSompi: group.capitalSompi, feeSompi: fee, clock };
}

/** Fully specified local review, still without any key or network access.
    The listed covenant's large pushes require Android's byte-preserving
    descriptor, with an independently recomputed SIGHASH_ALL digest.
    Nonselected inputs are fixed and compared byte for byte after signing. */
export function prepareListedOfferReview(request, ratePerKg) {
  const rate = amount(ratePerKg);
  if (rate < 1000n || rate > 100000n) throw Error('LISTED_OFFER_RATE');
  const row = authenticatedCandidate(request.context);
  const placeholder = '00'.repeat(64) + '01';
  const prepare = (refund, forMeasurement = false) => {
    const draft = draftListedOfferAcceptance({ ...request, refundSompi: String(refund),
      feeCeilingSompi: forMeasurement ? String(SALE.miner + row.reserveSompi) : request.feeCeilingSompi });
    const { body } = draft;
    const coins = body.inputs.map(i => {
      const candidates = [...request.live, ...request.listingLive].filter(
        c => c.txid === i.txid && c.index === i.index,
      );
      if (candidates.length !== 1) throw Error('LISTED_OFFER_COHORT');
      return candidates[0];
    });
    const witnesses = body.inputs.map(i => buildSignatureScript(i, placeholder));
    const tx = {
      version: body.version, lockTime: String(body.lockTime), gas: String(body.gas),
      subnetworkId: body.subnetworkId, payload: body.payloadHex,
      inputs: body.inputs.map((i, index) => ({
        transactionId: i.txid, index: i.index, sequence: String(i.sequence),
        computeBudget: i.computeBudget, signatureScript: witnesses[index],
        utxo: { amount: coins[index].amount, scriptPublicKey: '0000' + coins[index].script,
          blockDaaScore: coins[index].blockDaaScore, isCoinbase: false, covenantId: coins[index].covenantId },
      })),
      outputs: body.outputs.map(o => ({ value: String(o.amount), scriptPublicKey: '0000' + o.script,
        ...(o.covenant == null ? {} : { covenant: o.covenant }) })),
    };
    const masses = marketActionMasses(tx, coins);
    return { draft, masses, tx, refund };
  };
  const feeFloor = mass => (mass * rate + 999n) / 1000n;
  const reserve = row.reserveSompi;
  // Measure first with a separate refund output, then without it if it could
  // not be created without violating mass limits or spending more than the reserve.
  let packet;
  if (reserve > 0n) {
    const probe = prepare(0n, true);
    // P2PK refund adds 52 serialized bytes and 36 script-key bytes (plus
    // version already counted as part of the 36) to the compute-mass formula.
    const feeWithRefund = feeFloor(probe.masses.feeMass + 412n);
    if (feeWithRefund < reserve) {
      try { packet = prepare(reserve - feeWithRefund); }
      catch (e) { if (e?.message !== 'MARKET_NON_STANDARD_MASS') throw e; }
    }
    packet ??= probe;
  } else {
    packet = prepare(0n);
  }
  const { draft, masses, tx, refund } = packet;
  if (reserve - refund < feeFloor(masses.feeMass)) throw Error('LISTED_OFFER_RELAY_FEE');
  if (draft.feeSompi > amount(request.feeCeilingSompi)) throw Error('LISTED_OFFER_FEE');
  // Refuse to burn a large reserve just because a tiny refund would be nonstandard.
  if (draft.feeSompi > SALE.miner + feeFloor(masses.feeMass) + 100000n) {
    throw Error('LISTED_OFFER_EXCESS_FEE');
  }
  const [offerRedeem, seller, signature, predecessor, selector, redeem] = draft.body.inputs[0].witness;
  if (seller !== request.actorKey || signature !== SIGN || predecessor !== redeem ||
      typeof selector !== 'string' || selector.length !== 8 || draft.body.inputs[0].witness.length !== 6) {
    throw Error('LISTED_OFFER_WITNESS');
  }
  const prefix = buildSignatureScript({ witness: [offerRedeem, seller] }, placeholder) + '41';
  const itemWitness = tx.inputs[0].signatureScript;
  if (!itemWitness.startsWith(prefix + placeholder)) throw Error('LISTED_OFFER_WITNESS');
  tx.inputs[0].signatureScript = '';
  tx.storageMass = String(masses.storageMass);
  const sdk = toTransaction(kaspa, draft.body);
  try { sdk.finalize().free(); tx.id = sdk.id; } finally { sdk.free(); }
  return {
    tx, signerIndex: 0, signatureOffset: prefix.length / 2, itemWitness,
    script: { inputIndex: 0, signType: 1, scriptHex: '',
      prebuiltSignatureScript: prefix + '00'.repeat(65) + itemWitness.slice(prefix.length + 130),
      signatureOffsets: [prefix.length / 2], expectedSighash: marketActionSighash(tx, 0) },
    slot: draft.slot, sellerReceivesSompi: String(draft.sellerReceivesSompi),
    sellerCapitalSompi: String(draft.sellerCapitalSompi), feeSompi: String(draft.feeSompi),
    clock: { anchorHash: draft.clock.anchorHash, blue: draft.clock.blue, daa: draft.clock.daa,
      commitment: draft.clock.commitment, birthDaa: request.witnessSnapshot.birthDaa },
  };
}

// A historical payload is only a locator. The action subsequently requires a
// matching unspent version-0 covenant cell from the synced TN10 node.
export function marketItemLocator({ launch, itemTx, itemId, itemIndex }) {
  const { market, width, capacity, flavor } = marketListingFacts(launch);
  if (flavor !== 'STANDARD' || !Number.isSafeInteger(itemIndex) || itemIndex < 0 ||
      typeof itemTx?.payload !== 'string' || itemTx.payload.length < width * 2) throw Error('MARKET_ITEM_BODY');
  const checked = verifyPublicV1Body(itemTx, itemId, BigInt(itemTx.lock_time ?? '0'));
  const stateHex = itemTx.payload.slice(-width * 2);
  const state = readTokenState(stateHex, width);
  const output = checked.outputs[itemIndex];
  if (!state || state.staked !== 0 || state.slot === null || state.slot >= capacity ||
      state.tplHex !== market.tplHex || state.programHex !== market.P ||
      !output || output.covenantId !== market.D || output.amount !== SALE.shell ||
      output.spk !== '0000' + p2shScript(stateHex)) throw Error('MARKET_ITEM_PROGRAM');
  return { ...exactCoin(itemId, itemIndex, output.spk.slice(4), output.amount, market.D),
    slot: state.slot, stateHex, ownerKey: state.ownerKey };
}

function boundStandardTransfer({ launch, item, payer, actorKey, recipientKey, networkFeeSompi }) {
  const { market, width } = marketListingFacts(launch);
  const charge = amount(networkFeeSompi);
  const changeSompi = amount(payer.amount) - SALE.beacon - charge;
  const tokenBudget = { 3776: 23, 8576: 26, 8960: 27 }[width];
  if (!tokenBudget || item.ownerKey !== actorKey || !h32(recipientKey) || recipientKey === actorKey ||
      !qualifiedInput(payer) || payer.script !== p2pkScript(actorKey) || payer.covenantId !== null ||
      changeSompi <= 0n) throw Error('TRANSFER_CONTEXT');
  let key;
  try {
    key = new kaspa.XOnlyPublicKey(recipientKey);
  } finally { key?.free(); }
  const body = transferBody({ D: market.D, item, payer, newOwnerKey: recipientKey,
    tokenBudget, makerScript: MAKER_SCRIPT, changeSompi, changeScript: payer.script });
  return { body, signerIndices: [0, 1], feeSompi: charge, slot: item.slot };
}

function proofPlan(body, coins, signers) {
  if (body.version !== 1 || body.gas !== 0n || body.subnetworkId !== '00'.repeat(20) ||
      !Array.isArray(body.inputs) || body.inputs.length < 1 || body.inputs.length > 32 ||
      !Array.isArray(body.outputs) || body.outputs.length < 1 || body.outputs.length > 64 ||
      !Array.isArray(signers) || new Set(signers).size !== signers.length) throw Error('ACTION_PLAN');
  const placeholder = '00'.repeat(64) + '01';
  const rows = body.inputs.map((input, i) => {
    const c = coins.find(x => x.txid === input.txid && x.index === input.index);
    if (!c || !qualifiedInput(c) || !Number.isInteger(input.computeBudget) ||
        input.computeBudget < (signers.includes(i) ? 1 : 0) || input.computeBudget > 65535) throw Error('ACTION_INPUT');
    let template, at = null;
    if (input.rawWitness != null) {
      template = input.rawWitness;
      if (signers.includes(i)) {
        if (template !== '41' + placeholder) throw Error('ACTION_MINT_PAYER');
        at = 1;
      }
    } else {
      template = buildSignatureScript(input, placeholder);
      const signatureIndex = input.witness.indexOf(SIGN);
      if (signatureIndex !== -1) at = buildSignatureScript({witness: input.witness.slice(0, signatureIndex)}, placeholder).length / 2 + 1;
    }
    if (at !== null !== signers.includes(i) || typeof template !== 'string' ||
        !/^(?:[0-9a-f]{2})+$/.test(template) || template.length > 200000 ||
        (at !== null && template.slice(at * 2 - 2, at * 2 + 130) !== '41' + placeholder)) {
      throw Error('ACTION_WITNESS');
    }
    return { c, at, template };
  });
  if (new Set(rows.map(({c}) => c.txid + ':' + c.index)).size !== rows.length) throw Error('ACTION_DUPLICATE');
  const tx = {
    version: 1, lockTime: String(body.lockTime), gas: '0', subnetworkId: body.subnetworkId, payload: body.payloadHex,
    inputs: body.inputs.map((x, i) => {
      const { c, template } = rows[i];
      return { transactionId: x.txid, index: x.index, sequence: String(x.sequence), computeBudget: x.computeBudget,
        signatureScript: template, utxo: { amount: c.amount, scriptPublicKey: '0000' + c.script,
          blockDaaScore: c.blockDaaScore, isCoinbase: false, ...(c.covenantId === null ? {} : { covenantId: c.covenantId }) } };
    }),
    outputs: body.outputs.map(o => ({ value: String(o.amount), scriptPublicKey: '0000' + o.script,
      ...(o.covenant ? { covenant: o.covenant } : {}) })),
  };
  const masses = marketActionMasses(tx, rows.map(r => r.c));
  const actualFee = rows.reduce((z, r) => z + amount(r.c.amount), 0n) - body.outputs.reduce((z, o) => z + amount(String(o.amount)), 0n);
  tx.storageMass = String(masses.storageMass);
  return { tx, rows, masses, actualFee };
}

/** Rebuild a known action, price its exact witness lengths, then form the
    same constrained native PSKT envelope used for listed offer acceptance. */
export function prepareMarketAction(request) {
  const { launch, action, actorKey, payer, clock, ratePerKg, context, follow, live = [] } = request;
  const rate = amount(ratePerKg);
  if (!h32(actorKey) || actorKey === '00'.repeat(32) || rate < 1000n || rate > 100000n) throw Error('ACTION_CONTEXT');
  const feeFloor = mass => (mass * rate + 999n) / 1000n;
  const ceiling = 300000000n;
  const itemState = request.itemTx == null ? null : marketItemLocator(request);
  const item = itemState == null ? null : {
    ...itemState,
    ...exactCohort([itemState], [request.itemCoin]).map(c => ({ amount: String(c.amount),
      scriptVersion: 0, isCoinbase: false, blockDaaScore: String(c.birthDaa) }))[0],
  };
  const allCoins = [...live, ...(item ? [item] : []), ...(payer ? [payer] : [])];
  if (payer && (!qualifiedInput(payer) || payer.covenantId !== null || payer.script !== p2pkScript(actorKey))) {
    throw Error('ACTION_PAYER');
  }
  const bid = action === 'bid';
  const making = action === 'make-offer' || action === 'make-item-offer';
  const reserveBudget = bid || making ? feeFloor(500000n) : 0n;
  const shared = { ...request, item, feeCeilingSompi: String(ceiling), settlementFeeSompi: String(reserveBudget) };
  const draftFor = fee => {
    const args = { ...shared, networkFeeSompi: String(fee) };
    switch (action) {
      case 'mint': {
        const asMint = c => ({ ...c, daaScore: c.blockDaaScore, spk: '0000' + c.script });
        const d = draftBoundMint({ launch, live: live.map(asMint), payer: {...asMint(payer), pubHex: actorKey},
          quote: { purpose: 'STATIC_PREFLIGHT', selectedRate: { numerator: '1', denominator: '1' },
            nodeMinimumRelayFeePerKg: String(rate) }, feeCeiling: String(ceiling) });
        const f = d.fixture;
        const body = { version: 1, lockTime: BigInt(f.lockTime), gas: 0n, subnetworkId: '00'.repeat(20),
          payloadHex: f.payloadHex, inputs: f.inputs.map(i => ({ txid: i.outpoint.transactionId,
            index: i.outpoint.index, sequence: BigInt(i.sequence), computeBudget: Number(i.computeBudget), rawWitness: i.witness })),
          outputs: f.outputs.map(o => ({ script: o.spk.script, amount: BigInt(o.amount),
            ...(o.covenantId ? { covenant: { covenantId: o.covenantId, authorizingInput: o.authorizingInput } } : {}) })) };
        return { body, signerIndices: [1], feeSompi: BigInt(d.feeSompi), slot: d.slot, priceSompi: BigInt(d.mintPriceSompi) };
      }
      case 'transfer': return boundStandardTransfer(args);
      case 'list': return draftList(args);
      case 'buy': return draftListingClose(args);
      case 'cancel': return draftListingClose(args);
      case 'bid': return follow?.length ? draftAuctionOutbid(args) : draftFirstAuctionBid(args);
      case 'settle': return draftAuctionSettlement(args);
      case 'make-offer':
      case 'make-item-offer': return draftOfferMake({ ...args, scope: item ? 'ITEM' : 'COLLECTION',
        itemSalt: item?.stateHex.slice(76, 140) ?? null, reserveSompi: String(reserveBudget) });
      case 'cancel-offer': return draftOfferClose({ ...args, action: 'cancel' });
      case 'return-offer': return draftOfferClose({ ...args, action: 'return' });
      case 'accept-held': {
        const row = authenticatedCandidate(context);
        const refund = row.reserveSompi > fee ? row.reserveSompi - fee : 0n;
        return draftHeldOfferAcceptance({ ...args, refundSompi: String(refund) });
      }
      default: throw Error('ACTION_UNSUPPORTED');
    }
  };
  // Fees only change fixed-width output values, apart from the optional
  // offer refund. Remeasure the final body and refuse an unfunded route.
  const trial = draftFor(1n);
  const probe = proofPlan(trial.body, allCoins, trial.signerIndices);
  const want = feeFloor(probe.masses.feeMass);
  const draft = ['settle','mint'].includes(action) ? trial : draftFor(want);
  const { tx, rows, masses, actualFee } = proofPlan(draft.body, allCoins, draft.signerIndices);
  if (actualFee !== BigInt(draft.feeSompi) || actualFee < feeFloor(masses.feeMass) || actualFee > ceiling ||
      (action === 'accept-held' && actualFee > SALE.miner + want + 100000n)) throw Error('ACTION_RELAY_FEE');
  const scripts = [], slots = [];
  for (const i of draft.signerIndices) {
    const { c, at, template } = rows[i];
    if (c.covenantId === null && c.script !== p2pkScript(actorKey)) throw Error('ACTION_SIGNER');
    const expectedSighash = marketActionSighash(tx, i);
    if (c.covenantId !== null) {
      scripts.push({ inputIndex: i, signType: 1, scriptHex: '', signatureOffsets: [at], expectedSighash,
        prebuiltSignatureScript: template.slice(0, at * 2) + '00'.repeat(65) + template.slice(at * 2 + 130) });
    } else if (at !== 1 || template.length !== 132) throw Error('ACTION_PAYER_WITNESS');
    slots.push({ index: i, at, template, expectedSighash });
    tx.inputs[i].signatureScript = '';
  }
  const txNative = toTransaction(kaspa, draft.body);
  try { txNative.finalize().free(); tx.id = txNative.id; } finally { txNative.free(); }
  const end = bid ? authenticatedCandidate(context).terms[1] : null;
  const marketClock = clock != null ? { daa: String(dutchClock(clock)), lockTime: tx.lockTime,
    deadline: end?.toString() ?? null } : null;
  return { action, tx, slots, scripts, feeSompi: String(actualFee), ratePerKg: String(rate), clock: marketClock,
    expiry: draft.clock?.anchorHash ? { anchorHash: draft.clock.anchorHash, blue: draft.clock.blue,
      daa: draft.clock.daa, commitment: draft.clock.commitment, birthDaa: request.witnessSnapshot.birthDaa } : null,
    slot: draft.slot ?? item?.slot ?? null, priceSompi: draft.priceSompi?.toString() ??
      draft.bidSompi?.toString() ?? draft.sellerReceivesSompi?.toString() ?? request.priceSompi ?? null,
    reserveSompi: String(reserveBudget) };
}
