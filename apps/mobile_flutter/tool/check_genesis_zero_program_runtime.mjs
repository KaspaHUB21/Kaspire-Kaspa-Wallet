import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [upstream, generated, sampled] = process.argv.slice(2);
const load = (base, file) => import(pathToFileURL(resolve(base, file)));
const { openGenesis } = await load(upstream, 'docs/integration/genesis_read.mjs');
const { firstMintRequest } = await load(upstream, 'docs/examples/prepare-mint.mjs');
const upstreamCompiler = await openGenesis({ root: upstream });
const { record, facts, request } = firstMintRequest(upstreamCompiler);
const recordHex = Buffer.from(upstreamCompiler.record.encode(record)).toString('hex');
globalThis.window = globalThis;
globalThis.self = globalThis;
const runtime = await load(generated, 'programs.mjs');
assert.throws(() => runtime.compileRecord(recordHex, facts.D), /COLLECTION_COMPILER_INPUT/);
const bytes = await readFile(resolve(generated, 'kaspa_bg.wasm'));
await assert.rejects(runtime.installBundledCompiler('kaspa_bg.wasm'), /COMPILER_BYTES/);
const ready = runtime.installBundledCompiler(bytes);
assert.throws(() => runtime.compileRecord(recordHex, facts.D), /COLLECTION_COMPILER_INPUT/);
await assert.rejects(runtime.installBundledCompiler(bytes), /ALREADY_INITIALIZED/);
await ready;
const clockLane = runtime.marketOfferClockLane();
assert.match(clockLane, /^[0-9a-f]{64}$/);
console.log('PUBLIC_OFFER_LANE ' + clockLane);
assert.deepEqual(runtime.compileRecord(recordHex, facts.D), {
  D: facts.D, capacity: facts.N, width: facts.width, templateHash: facts.tplHex,
  itemProgram: facts.P, counterProgram: facts.programHex,
});
assert.throws(() => runtime.compileRecord(recordHex, 'ff'.repeat(32)), /OTHER_COLLECTION/);
assert.throws(() => runtime.compileRecord(recordHex + '00', facts.D));
assert.throws(() => runtime.inspectBindProjection('ff'.repeat(128)));
// SHA and projection code must reach the original structure decoder. It may
// not interpret a plausible head with a dummy suffix as an authenticated BIND.
const badProjection = Buffer.from('{"t":"genesis0/collection/publish"}').toString('hex') + '11'.repeat(180);
assert.throws(() => runtime.inspectBindProjection(badProjection), /STRUCTURE_NOT_FOUND/);
console.log('Portable compiler reconstructed the official TN10 item and counter programs byte for byte; wrong collection, malformed record and fake BIND rejected.');

const mk = (coin, program, covenantId) => ({
  ...coin, spk: program, covenantId, isCoinbase: false,
});
const sourceMint = upstreamCompiler.lane.buildMint(request);
const mintInput = {
  recordHex, collectionId: facts.D,
  counter: mk(request.counter, '0000aa20' +
    Buffer.from(upstreamCompiler.hash(Buffer.from(facts.programHex, 'hex'))).toString('hex') + '87', facts.D),
  payer: mk(request.payer, '000020' + request.payer.pubHex + 'ac', null),
  quote: request.quote, feeCeiling: String(sourceMint.fee),
};
const mintDraft = runtime.draftOrdinaryMint(mintInput);
const sameJson = o => JSON.stringify(o, (_, v) => typeof v === 'bigint' ? String(v) : v);
assert.equal(sameJson(mintDraft.fixture), sameJson(sourceMint.fixture));
assert.equal(mintDraft.unsignedPayerIndex, 1);
assert.throws(() => runtime.draftOrdinaryMint({...mintInput, feeCeiling: '1'}), /MINT_PLAN/);
assert.throws(() => runtime.draftOrdinaryMint({...mintInput, counter: {...mintInput.counter, covenantId: 'aa'.repeat(32)}}), /MINT_INPUTS/);
console.log('Portable ordinary mint fixture matches the upstream unsigned transaction; wrong counter and over-ceiling fee refused.');

if (sampled) {
  let publicClockSnapshot = null;
  const clockBytes = await readFile(resolve(sampled, 'offer-clock.json'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (clockBytes !== null) {
    const snapshot = JSON.parse(clockBytes);
    publicClockSnapshot = snapshot;
    const accepted = runtime.verifyOfferClock(snapshot);
    assert.equal(accepted.anchorHash, snapshot.anchor.header.hash);
    assert.equal(accepted.witness.length, 7);
    const badProof = structuredClone(snapshot);
    badProof.proof.parentSeqCommit = 'ff'.repeat(32);
    assert.throws(() => runtime.verifyOfferClock(badProof), /OFFER_CLOCK_PARENT/);
    assert.throws(() => runtime.verifyOfferClock({ ...snapshot, virtualDaa: String(BigInt(snapshot.birthDaa) + 6000n) }),
      /OFFER_CLOCK_EXPIRED/);
    console.log('The real TN10 header, coinbase payload and sequence proof rebuilt the published selected-chain commitment.');
  }
  const bindTx = JSON.parse(await readFile(resolve(sampled, 'bind.json'), 'utf8'));
  const initTx = JSON.parse(await readFile(resolve(sampled, 'init.json'), 'utf8'));
  const collectionId = '8ab6bffffbf621ba07b85c6183c120717cf424f76cdff4bb376503476001c47b';
  const p = runtime.inspectBindProjection(bindTx.payload);
  assert.equal(p.network, 'testnet-10');
  assert.match(p.recordHash, /^[0-9a-f]{64}$/);
  const req = {
    initTx, bindTx, collectionId,
    bindId: 'aff42598192fd15f0cfd49bdd671de623765b09fe1dd7cf22a4900037185eddb',
    initId: '3389701821d04523ef97bfd8368a37835ae885bd76e8e361367383b78203fa18',
  };
  const launch = runtime.bindOpenCollection(req);
  assert.equal(launch.D, collectionId);
  assert.equal(launch.recordIndex, 3);
  assert.equal(launch.capacity, p.capacity);
  assert.equal(launch.mintLanes.reduce((sum, lane) => sum + lane.capacity, 0), launch.capacity);
  console.log('PUBLIC_MINT_LOCATORS ' + JSON.stringify({
    collectionId, capacity: launch.capacity, lanes: launch.mintLanes,
  }));
  const liveCounters = launch.mintLanes.map(({ lane, script, initial, floor, step }) => ({
    txid: (lane + 30).toString(16).padStart(2, '0').repeat(32), index: 0,
    amount: lane === 2 ? String(BigInt(initial) - 2n * BigInt(step)) : floor,
    daaScore: '10000000', spk: '0000' + script, isCoinbase: false, covenantId: collectionId,
  }));
  // Public synthetic test scalar 1, never a wallet key or spending input.
  const testX = '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
  const boundMintRequest = { launch: req, live: liveCounters,
    payer: { ...mintInput.payer, txid: '71'.repeat(32), pubHex: testX, spk: '000020' + testX + 'ac',
      amount: '10000000000' }, quote: request.quote, feeCeiling: '255000000' };
  const boundMint = runtime.draftBoundMint(boundMintRequest);
  assert.equal(boundMint.lane, 2);
  assert.equal(boundMint.slot, 2 * launch.mintLanes.length + 2);
  assert.equal(boundMint.fixture.inputs[0].spk.script, launch.mintLanes[2].script);
  assert.equal(boundMint.unsignedPayerIndex, 1);
  assert.equal(boundMint.fixture.outputs[0].covenantId, collectionId);
  assert.equal(boundMint.fixture.outputs[1].covenantId, collectionId);
  assert.throws(() => runtime.draftBoundMint({ ...boundMintRequest, live: liveCounters.slice(0, -1) }), /BOUND_MINT_CONTEXT/);
  const offGrid = structuredClone(liveCounters);
  offGrid[2].amount = String(BigInt(offGrid[2].amount) - 1n);
  assert.throws(() => runtime.draftBoundMint({ ...boundMintRequest, live: offGrid }), /BOUND_MINT_GRID/);
  console.log('Bound collection mint rebuilt on a moved, nonzero lane; absent and off-grid counters refused.');
  console.log('SYNTHETIC_MINT_ENGINE_VECTOR ' + sameJson(boundMint.fixture));
  const changedBind = structuredClone(bindTx);
  changedBind.outputs[0].amount++;
  assert.throws(() => runtime.bindOpenCollection({...req, bindTx: changedBind}), /BODY_ID_MISMATCH/);
  const changedInit = structuredClone(initTx);
  changedInit.outputs[0].script_public_key = 'aa20' + '99'.repeat(32) + '87';
  assert.throws(() => runtime.bindOpenCollection({...req, initTx: changedInit}), /BODY_ID_MISMATCH/);
  console.log('Captured public TN10 INIT/BIND IDs rebuilt, canonical projection bound to original programs, and altered output or root rejected.');

  const { marketCoinLocators, inspectMarketCoins, draftList, draftListingClose, draftFirstAuctionBid,
    marketDutchQuoteHolds, movedAuctionLocators, draftAuctionOutbid, draftAuctionSettlement, draftOfferMake, draftOfferClose,
    draftHeldOfferAcceptance, draftListedOfferAcceptance, prepareListedOfferReview, prepareMarketAction, auctionHistoryHead } =
    await load(generated, 'market-port.mjs');
  const kitMarket = await load(upstream, 'docs/integration/marketplace.mjs');
  const portableMarket = await load(generated, 'marketplace.mjs');
  const portableBuilder = await load(generated, 'build.mjs');
  const portableSdk = await load(generated, 'kaspa.mjs');
  const kit = await load(upstream, 'docs/integration/reference.mjs');
  function fixture(kind, body, coinOf) {
    const placeholder = '00'.repeat(64) + '01';
    return { kind, version: 1, lockTime: body.lockTime, payloadHex: body.payloadHex,
      inputs: body.inputs.map((input, i) => {
        const coin = coinOf(input, i);
        assert.ok(coin);
        return { spk: { version: 0, script: coin.script }, covenantId: coin.covenantId,
          amount: coin.amount, utxoDaaScore: coin.blockDaaScore,
          outpoint: { transactionId: input.txid, index: input.index },
          computeBudget: String(input.computeBudget), sequence: String(input.sequence),
          witness: portableMarket.buildSignatureScript(input, placeholder) };
      }),
      outputs: body.outputs.map(output => ({ amount: output.amount,
        spk: { version: 0, script: output.script }, ...output.covenant })),
    };
  }
  function publicFixture(body) {
    const sdkTx = portableBuilder.toTransaction(portableSdk, body);
    let id;
    try { sdkTx.finalize().free(); id = sdkTx.id; }
    finally { sdkTx.free(); }
    return { transaction_id: id, version: 1, subnetwork_id: body.subnetworkId, payload: body.payloadHex,
      lock_time: String(body.lockTime),
      inputs: body.inputs.map((i, index) => ({ index, transaction_id: id,
        previous_outpoint_hash: i.txid, previous_outpoint_index: i.index,
        sequence: String(i.sequence), signature_script: portableMarket.buildSignatureScript(i, '00'.repeat(64) + '01') })),
      outputs: body.outputs.map((o, index) => ({ index, transaction_id: id, amount: String(o.amount),
        script_public_key: o.script, covenant_id: o.covenant?.covenantId ?? null,
        covenant_authorizing_input: o.covenant?.authorizingInput ?? null })),
    };
  }
  // The held NFT is output 1 of the synthetic mint, not a production wallet.
  const nft = boundMint.fixture.outputs[1];
  const mintTx = publicFixture({
    version: 1, lockTime: 0n, gas: 0n, subnetworkId: '00'.repeat(20), payloadHex: boundMint.fixture.payloadHex,
    inputs: boundMint.fixture.inputs.map(i => ({txid:i.outpoint.transactionId, index:i.outpoint.index,
      computeBudget:Number(i.computeBudget), sequence:BigInt(i.sequence), witness:[]})),
    outputs: boundMint.fixture.outputs.map(o => ({amount:BigInt(o.amount), script:o.spk.script,
      ...(o.covenantId ? { covenant:{authorizingInput:o.authorizingInput,covenantId:o.covenantId} } : {})})),
  });
  const standard = { txid: mintTx.transaction_id, index: 1, amount: nft.amount,
    script: nft.spk.script, scriptVersion: 0, blockDaaScore: '10000000',
    isCoinbase: false, covenantId: collectionId,
    stateHex: boundMint.fixture.payloadHex.slice(-launch.width * 2) };
  const listBase = { launch: req, item: standard, actorKey: testX, networkFeeSompi: '120000',
    payer: { txid: '71'.repeat(32), index: 0, amount: '10000000000000', script: kit.p2pkScript(testX),
      scriptVersion: 0, blockDaaScore: '10000000', isCoinbase: false, covenantId: null },
    feeCeilingSompi: '255000000', clock: { primaryDaa: '10000033', peerDaa: '10000034' } };
  const transferKey = 'c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5';
  const itemArgs = { launch:req, itemTx:mintTx, itemId:mintTx.transaction_id, itemIndex:1,
    itemCoin:standard, payer:listBase.payer, actorKey:testX, ratePerKg:'100000' };
  function testReview(action, input, roster, rate = '100000') {
    const r = prepareMarketAction({ launch:req, actorKey:testX, ...input, action, ratePerKg:rate,
      live: (input.live ?? []).map(c => ({isCoinbase:false, ...c})) });
    assert.deepEqual(r.slots.map(s => s.index), roster);
    assert.match(r.tx.id, /^[0-9a-f]{64}$/);
    assert.ok(BigInt(r.tx.storageMass) <= 450000n);
    for (const script of r.scripts) {
      const { at, expectedSighash } = r.slots.find(s => s.index === script.inputIndex);
      assert.equal(script.prebuiltSignatureScript.slice(at * 2, at * 2 + 130), '00'.repeat(65));
      assert.equal(script.expectedSighash, expectedSighash);
    }
    console.log('SYNTHETIC_GZ_ACTION_PACKET ' + sameJson(r));
    if ((input.actorKey ?? testX) === testX) {
      console.log('SYNTHETIC_GZ_NATIVE_ACTION ' + sameJson(r));
    }
    return r;
  }
  testReview('mint', { payer:listBase.payer,
    live:liveCounters.map(c => ({...c, script:c.spk.slice(4), scriptVersion:0, blockDaaScore:c.daaScore})) }, [1]);
  testReview('transfer', {...itemArgs, recipientKey:transferKey}, [0,1]);
  const transfer = portableBuilder.transferBody({ D: collectionId, item: standard,
    newOwnerKey: transferKey, payer: listBase.payer, tokenBudget: 26, makerScript: kitMarket.MAKER_SCRIPT,
    changeScript: listBase.payer.script, changeSompi: BigInt(listBase.payer.amount) - kit.SALE.beacon - 120000n });
  console.log('SYNTHETIC_GZ_ENGINE_VECTOR ' + sameJson(fixture('nft-transfer', transfer,
    (_input, i) => i === 1 ? listBase.payer : standard)));
  for (const [style, terms] of [ [0, { price: '2000000000' }],
    [1, { start: '2500000000', floor: '2000000000', hours: '1' }],
    [2, { reserve: '2000000000', increment: '10000000', minutes: '5' }],
  ]) {
    const listed = draftList({ ...listBase, style, requested: terms });
    testReview('list', {...itemArgs, style, requested:terms, clock:listBase.clock}, [0,1]);
    const tx = publicFixture(listed.body);
    const syntheticContext = {tx, txid:tx.transaction_id, collectionId};
    const cohort = marketCoinLocators(syntheticContext).cells.map(c => ({...c,scriptVersion:0,blockDaaScore:'10000000'}));
    testReview('cancel', { context:syntheticContext, live:cohort, payer:listBase.payer }, [0,1]);
    assert.deepEqual(listed.signerIndices, [0, 1]);
    assert.equal(listed.slot, boundMint.slot);
    assert.equal(listed.body.outputs[0].covenant.covenantId, collectionId);
    assert.equal(listed.body.outputs[2].script, listBase.payer.script);
    assert.equal(listed.body.outputs.length, style === 0 ? 9 : 18);
    assert.equal(kit.readListPayload(listed.body.payloadHex).style, style);
    assert.throws(() => draftList({ ...listBase, style, requested: terms,
      item: { ...standard, script: 'aa20' + '99'.repeat(32) + '87' } }), /MARKET_LIST_ITEM/);
    console.log('SYNTHETIC_GZ_ENGINE_VECTOR ' + sameJson(fixture(listed.kind + '-list', listed.body,
      (_input, i) => i === 1 ? listBase.payer : standard)));
  }
  const offerRequest = { launch: req, payer: listBase.payer, actorKey: testX, scope: 'COLLECTION',
    priceSompi: '2600000000', reserveSompi: '3000000', networkFeeSompi: '120000', feeCeilingSompi: '255000000' };
  const offerDraft = draftOfferMake(offerRequest);
  testReview('make-offer', {...offerRequest}, [0]);
  testReview('make-item-offer', {...itemArgs, priceSompi:offerRequest.priceSompi}, [0]);
  assert.deepEqual(offerDraft.signerIndices, [0]);
  assert.equal(offerDraft.body.outputs.length, 9);
  const itemOffer = draftOfferMake({ ...offerRequest, scope: 'ITEM', itemSalt: standard.stateHex.slice(76, 140) });
  assert.notEqual(itemOffer.body.offerCovenantId, offerDraft.body.offerCovenantId);
  const offerTx = publicFixture(offerDraft.body);
  const offerContext = { tx: offerTx, txid: offerTx.transaction_id, collectionId };
  const offerLocators = marketCoinLocators(offerContext);
  assert.equal(offerLocators.cells.length, 7);
  const offerLive = offerLocators.cells.map(coin => ({ ...coin, scriptVersion: 0, blockDaaScore: '10000000' }));
  const closeBase = { ...offerRequest, context: offerContext, live: offerLive };
  const actions = [
    ['cancel', {}],
    ['return', { clock: { primaryDaa: '10006005', peerDaa: '10006006' } }],
  ];
  for (const [action, extra] of actions) {
    const closed = draftOfferClose({ ...closeBase, ...extra, action });
    testReview(action + '-offer', {...closeBase, ...extra}, [0]);
    assert.deepEqual(closed.signerIndices, [0]);
    assert.equal(closed.body.outputs[0].script, listBase.payer.script);
    assert.throws(() => draftOfferClose({ ...closeBase, ...extra, action, actorKey: '19'.repeat(32) }), /OFFER_IDENTITY/);
    console.log('SYNTHETIC_GZ_ENGINE_VECTOR ' + sameJson(fixture('offer-' + action, closed.body,
      (input) => offerLive.find(c => c.txid === input.txid && c.index === input.index))));
  }
  assert.throws(() => draftOfferClose({ ...closeBase, action: 'return',
    clock: { primaryDaa: '10005999', peerDaa: '10006000' } }), /OFFER_RETURN_IMMATURE/);
  console.log('SYNTHETIC_GZ_ENGINE_VECTOR ' + sameJson(fixture('offer-make', offerDraft.body, () => listBase.payer)));
  if (publicClockSnapshot !== null) {
    const buyer = 'c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5';
    const listedReserve = 60000000n;
    const buy = draftOfferMake({ ...offerRequest, actorKey: buyer, scope: 'ITEM', reserveSompi: String(listedReserve),
      itemSalt: standard.stateHex.slice(76, 140), payer: { ...listBase.payer, script: kit.p2pkScript(buyer) } });
    const made = publicFixture(buy.body);
    const ctx = { tx: made, txid: made.transaction_id, collectionId };
    const live = marketCoinLocators(ctx).cells.map(coin => ({ ...coin, scriptVersion: 0,
      blockDaaScore: publicClockSnapshot.birthDaa }));
    const request = { context: ctx, launch: req, live, item: standard, actorKey: testX,
      witnessSnapshot: publicClockSnapshot, refundSompi: '59600000', feeCeilingSompi: '300000000' };
    const accept = draftHeldOfferAcceptance(request);
    testReview('accept-held', {...itemArgs, context:ctx, live, witnessSnapshot:publicClockSnapshot}, [0]);
    assert.deepEqual(accept.signerIndices, [0]);
    assert.equal(accept.sellerReceivesSompi, 2600000000n);
    assert.equal(accept.body.outputs[1].script, kit.p2pkScript(testX));
    assert.throws(() => draftHeldOfferAcceptance({ ...request, refundSompi: String(listedReserve + 1n) }), /OFFER_ACCEPT_FEE/);
    const f = fixture('offer-accept', accept.body, (input, i) => i === 0 ? standard : live.find(c =>
      c.txid === input.txid && c.index === input.index));
    f.clock = { anchor: accept.clock.anchorHash, commitment: accept.clock.commitment };
    console.log('SYNTHETIC_GZ_ENGINE_VECTOR ' + sameJson(f));
    for (const [style, terms] of [[0, { price: '2000000000' }],
      [1, { start: '2500000000', floor: '2000000000', hours: '1' }],
      [2, { reserve: '2000000000', increment: '10000000', minutes: '5' }],
    ]) {
      const listing = draftList({ ...listBase, style, requested: terms });
      const tx = publicFixture(listing.body);
      const listingContext = { tx, txid: tx.transaction_id, collectionId };
      const listingLive = marketCoinLocators(listingContext).cells.map(coin => ({
        ...coin, scriptVersion: 0, blockDaaScore: listBase.clock.primaryDaa,
      }));
      const args = { ...request, listingContext, listingLive };
      const listed = draftListedOfferAcceptance(args);
      assert.deepEqual(listed.signerIndices, [0]);
      assert.equal(listed.slot, boundMint.slot);
      assert.equal(listed.sellerReceivesSompi, 2600000000n);
      assert.equal(listed.body.outputs.at(-1).script, kit.p2pkScript(testX));
      assert.throws(() => draftListedOfferAcceptance({ ...args, actorKey: buyer }), /LISTED_OFFER_IDENTITY/);
      assert.throws(() => draftListedOfferAcceptance({ ...args, listingLive: listingLive.slice(0, -1) }),
        /MARKET_CLOSE_COHORT/);
      assert.throws(() => draftListedOfferAcceptance({ ...args, refundSompi: String(listedReserve + 1n) }), /LISTED_OFFER_FEE/);
      const prepared = prepareListedOfferReview(args, '100000');
      assert.equal(prepared.tx.inputs[0].signatureScript, '');
      assert.equal(prepared.itemWitness.slice(prepared.signatureOffset * 2, prepared.signatureOffset * 2 + 130),
        '00'.repeat(64) + '01');
      assert.match(prepared.tx.id, /^[0-9a-f]{64}$/);
      assert.ok(BigInt(prepared.tx.storageMass) <= 450000n);
      const actual = draftListedOfferAcceptance({ ...args,
        refundSompi: String(listedReserve + kit.SALE.miner - BigInt(prepared.feeSompi)) });
      const vec = fixture('offer-accept-' + listing.kind, actual.body, i =>
        [...listingLive, ...live].find(c => c.txid === i.txid && c.index === i.index));
      vec.clock = { anchor: listed.clock.anchorHash, commitment: listed.clock.commitment };
      vec.prepared = prepared;
      console.log('SYNTHETIC_GZ_ENGINE_VECTOR ' + sameJson(vec));
    }
  }
  for (const kind of ['fixed', 'dutch', 'english']) {
    const tx = JSON.parse(await readFile(resolve(sampled, kind + '-list.json'), 'utf8'));
    const context = { tx, txid: tx.transaction_id, collectionId };
    const group = marketCoinLocators(context);
    assert.equal(group.kind, kind);
    assert.equal(group.cells[0].index, 0);
    const list = kit.readListPayload(tx.payload);
    const birthDaa = kind === 'english' ? String(list.terms[1] - 36000n) : '10000000';
    const syntheticNodeCoins = group.cells.map(coin => ({ ...coin, scriptVersion: 0, blockDaaScore: birthDaa }));
    const live = inspectMarketCoins(context, syntheticNodeCoins);
    assert.equal(live.state, 'LIVE');
    assert.equal(live.fundingComplete, true);
    const partial = inspectMarketCoins(context, syntheticNodeCoins.slice(0, -1));
    assert.equal(partial.state, 'PARTIAL_COHORT');
    assert.equal(partial.fundingComplete, false);
    assert.equal(inspectMarketCoins(context, []).state, 'UNKNOWN');
    const changed = structuredClone(tx);
    changed.outputs[0].amount++;
    assert.throws(() => marketCoinLocators({...context, tx: changed}), /BODY_ID_MISMATCH/);

    const normalized = { ...tx, lockTime: String(kind === 'dutch' ? list.terms[3] : 0n) };
    const candidate = kitMarket.discoverMarketplaceCandidates([normalized], {
      collectionId, recomputeTxid: () => tx.transaction_id,
    }).listings[0];
    const payer = (key) => ({ txid: '71'.repeat(32), index: 0, amount: '10000000000000',
      script: kit.p2pkScript(key), scriptVersion: 0, covenantId: null,
      isCoinbase: false, blockDaaScore: '10000000' });
    const request = { context, launch: req, live: syntheticNodeCoins,
      payer: payer(candidate.sellerKey), actorKey: candidate.sellerKey, action: 'cancel',
      networkFeeSompi: '120000', feeCeilingSompi: '255000000' };
    const cancel = draftListingClose(request);
    testReview('cancel', request, [0,1]);
    assert.deepEqual(cancel.signerIndices, [0, 1]);
    assert.equal(cancel.feeSompi, 120000n);
    assert.equal(cancel.body.outputs[0].covenant.covenantId, collectionId);
    assert.equal(cancel.body.outputs[2].script, request.payer.script);
    assert.equal(cancel.body.outputs[3].amount, candidate.carryCapitalSompi);
    assert.throws(() => draftListingClose({ ...request, actorKey: '11'.repeat(32) }), /MARKET_CLOSE_ROUTE/);
    assert.throws(() => draftListingClose({ ...request, live: request.live.slice(0, -1) }), /MARKET_CLOSE_COHORT/);
    assert.throws(() => draftListingClose({ ...request, feeCeilingSompi: '119999' }), /MARKET_CLOSE_FEE/);
    assert.throws(() => draftListingClose({ ...request, payer: { ...request.payer, covenantId: collectionId } }), /MARKET_PAYER/);

    const buyerKey = testX;
    const buyRequest = { ...request, payer: payer(buyerKey), actorKey: buyerKey, action: 'buy' };
    if (kind === 'english') {
      assert.throws(() => draftListingClose(buyRequest), /MARKET_CLOSE_ROUTE/);
      const end = list.terms[1];
      const bidRequest = { ...buyRequest, bidSompi: String(list.terms[0]), settlementFeeSompi: '120000',
        clock: { primaryDaa: String(end - 99n), peerDaa: String(end - 100n) } };
      const bid = draftFirstAuctionBid(bidRequest);
      testReview('bid', bidRequest, [1]);
      assert.deepEqual(bid.signerIndices, [1]);
      assert.equal(bid.body.outputs.length, 18);
      assert.equal(bid.body.outputs[0].covenant.covenantId, collectionId);
      assert.throws(() => draftFirstAuctionBid({ ...bidRequest,
        clock: { primaryDaa: String(end), peerDaa: String(end + 1n) } }), /MARKET_BID_CLOSED/);
      console.log('SYNTHETIC_GZ_ENGINE_VECTOR ' + sameJson(fixture('english-bid', bid.body,
        (input, i) => i === 1 ? bidRequest.payer : syntheticNodeCoins.find(c =>
          c.txid === input.txid && c.index === input.index))));
      const successor = publicFixture(bid.body);
      const bareAuction = auctionHistoryHead(context, []);
      assert.equal(bareAuction.kind, 'english');
      assert.deepEqual(bareAuction.bids, []);
      const firstHistory = auctionHistoryHead(context, [successor]);
      assert.equal(firstHistory.kind, 'english-bid');
      assert.equal(firstHistory.bids[0].txid, successor.transaction_id);
      assert.equal(firstHistory.bids[0].amountSompi, String(list.terms[0]));
      const moved = movedAuctionLocators(context, [successor]);
      assert.equal(moved.txid, successor.transaction_id);
      assert.equal(moved.cells.length, 16);
      const live = moved.cells.map(coin => ({ ...coin, scriptVersion: 0, blockDaaScore: String(end - 98n) }));
      const settlement = { context, launch: req, follow: [successor], live,
        feeCeilingSompi: '255000000', clock: { primaryDaa: String(end + 1n), peerDaa: String(end + 2n) } };
      const result = draftAuctionSettlement(settlement);
      const fundedBid = publicFixture(draftFirstAuctionBid({ ...bidRequest, settlementFeeSompi:'50000000',
        feeCeilingSompi:'300000000' }).body);
      const fundedLive = movedAuctionLocators(context, [fundedBid]).cells.map(c => ({...c, scriptVersion:0,
        blockDaaScore:String(end - 98n) }));
      testReview('settle', {...settlement, follow:[fundedBid], live:fundedLive}, []);
      assert.deepEqual(result.signerIndices, []);
      assert.equal(result.body.lockTime, end);
      assert.equal(result.feeSompi, kit.SALE.miner + 120000n);
      assert.throws(() => draftAuctionSettlement({ ...settlement, live: live.slice(0, -1) }), /AUCTION_SETTLE_LIVE/);
      assert.throws(() => draftAuctionSettlement({ ...settlement, clock: bidRequest.clock }), /AUCTION_SETTLE_EARLY/);
      console.log('SYNTHETIC_GZ_ENGINE_VECTOR ' + sameJson(fixture('english-settle', result.body,
        (input) => live.find(c => c.txid === input.txid && c.index === input.index))));
      const previousBidder = 'c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5';
      const previous = draftFirstAuctionBid({ ...bidRequest, actorKey: previousBidder,
        payer: { ...payer(previousBidder), txid: '73'.repeat(32) } });
      const previousTx = publicFixture(previous.body);
      const followed = movedAuctionLocators(context, [previousTx]);
      const followedLive = followed.cells.map(coin => ({ ...coin, scriptVersion: 0, blockDaaScore: String(end - 98n) }));
      const outbid = draftAuctionOutbid({ ...bidRequest, follow: [previousTx], live: followedLive,
        bidSompi: String(list.terms[0] + list.terms[2]),
        clock: { primaryDaa: String(end - 70n), peerDaa: String(end - 69n) } });
      const outbidTx = publicFixture(outbid.body);
      const history = auctionHistoryHead(context, [previousTx, outbidTx]);
      assert.deepEqual(history.bids.map(b => b.txid), [previousTx.transaction_id, outbidTx.transaction_id]);
      assert.equal(history.bids.at(-1).amountSompi, String(list.terms[0] + list.terms[2]));
      assert.throws(() => auctionHistoryHead(context, [outbidTx, previousTx]), /AUCTION_CHAIN_STEP/);
      console.log('Verified auction history from original LIST through two authenticated bids; reversed lineage refused.');
      testReview('bid', {...bidRequest, follow:[previousTx], live:followedLive,
        bidSompi:String(list.terms[0] + list.terms[2]), clock:{primaryDaa:String(end - 70n),peerDaa:String(end - 69n)}}, [1]);
      assert.equal(outbid.body.outputs[1].script, kit.p2pkScript(previousBidder));
      assert.equal(outbid.previousBidderRefund, previous.body.outputs[0].amount - kit.SALE.shell);
      console.log('SYNTHETIC_GZ_ENGINE_VECTOR ' + sameJson(fixture('english-outbid', outbid.body,
        (input, i) => i === 1 ? bidRequest.payer : followedLive.find(c => c.txid === input.txid && c.index === input.index))));
      continue;
    }
    if (kind === 'dutch') {
      const score = list.terms[3] + 30n;
      const at = (primary, peer) => ({ primaryDaa: String(primary), peerDaa: String(peer) });
      assert.throws(() => draftListingClose(buyRequest), /MARKET_DUTCH_CLOCK/);
      assert.throws(() => draftListingClose({ ...buyRequest, clock: at(score, score + 601n) }), /MARKET_DUTCH_CLOCK/);
      assert.throws(() => draftListingClose({ ...buyRequest, clock: at(list.terms[3], score) }), /MARKET_DUTCH_NOT_REACHED/);
      buyRequest.clock = at(score + 1n, score);
    }
    const buy = draftListingClose(buyRequest);
    testReview('buy', buyRequest, [1]);
    assert.deepEqual(buy.signerIndices, [1]);
    assert.equal(buy.feeSompi, kit.SALE.miner + 120000n);
    if (kind === 'dutch') {
      const { clockDaa, lockTime } = buy.dutchQuote;
      assert.equal(lockTime, list.terms[3] + 15n);
      assert.equal(buy.body.lockTime, lockTime);
      assert.equal(buy.body.outputs[1].amount, kit.dutchPrice(list.terms, lockTime));
      assert.equal(marketDutchQuoteHolds(buy.dutchQuote, buyRequest.clock), true);
      assert.equal(marketDutchQuoteHolds(buy.dutchQuote, { primaryDaa: String(clockDaa + 601n), peerDaa: String(clockDaa + 602n) }), false);
    } else {
      assert.equal(buy.dutchQuote, null);
      assert.equal(buy.body.outputs[1].amount, candidate.priceSompi);
    }
    assert.equal(buy.body.outputs[1].script, kit.p2pkScript(candidate.sellerKey));
    assert.equal(buy.body.outputs.at(-2).script, buyRequest.payer.script);
    assert.equal(buy.body.outputs.at(-1).script, kit.p2pkScript(candidate.sellerKey));
    assert.equal(buy.body.outputs.at(-1).amount, candidate.carryCapitalSompi);
    console.log('SYNTHETIC_GZ_ENGINE_VECTOR ' + sameJson(fixture(kind + '-buy', buy.body,
      (input, i) => i === 1 ? buyRequest.payer : syntheticNodeCoins.find(c =>
        c.txid === input.txid && c.index === input.index))));
  }
  console.log('Three real TN10 LIST bodies matched their IDs and exact cohort locators. Simulated complete, partial and missing node states stayed distinct.');
  console.log('Unsigned fixed/Dutch purchase and cancellation rebuilt from captured TN10 listings and BIND, with synthetic payer coins and Dutch clocks only; no signing or broadcast.');
}
