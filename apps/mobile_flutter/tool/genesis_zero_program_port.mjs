// App-owned boundary appended by build_genesis_zero_program_runtime.mjs.
// Invoke only with bytes from the packaged SDK. No implicit network loader.
let kzCompilerReady = false;
let kzCompilerStarting = false;
export async function installBundledCompiler(wasmBytes) {
  if (kzCompilerReady || kzCompilerStarting) throw Error('ALREADY_INITIALIZED');
  if (!(wasmBytes instanceof Uint8Array) || wasmBytes.byteLength > 20_000_000) {
    throw Error('COMPILER_BYTES');
  }
  // Chromium rejects both synchronous compilation and synchronous
  // instantiation of this SDK on its main thread. Pass the packaged bytes
  // explicitly so the SDK's async initializer never falls back to a URL.
  kzCompilerStarting = true;
  try {
    await kaspa.default({ module_or_path: wasmBytes });
    kzCompilerReady = true;
  } finally {
    kzCompilerStarting = false;
  }
}

function kzHex(value, min, max) {
  return typeof value === 'string' && value.length >= min * 2 &&
    value.length <= max * 2 && /^(?:[0-9a-f]{2})+$/.test(value);
}
function kzBytes(hex) {
  return Uint8Array.from(hex.match(/../g), byte => parseInt(byte, 16));
}
function kzHexOf(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
class KzSha256Stream {
  #chunks = [];
  #total = 0;
  update(bytes) {
    if (!(bytes instanceof Uint8Array) || this.#chunks === null ||
      this.#total + bytes.byteLength > 256000) throw Error('HASH_LIMIT');
    this.#chunks.push(bytes.slice());
    this.#total += bytes.byteLength;
  }
  digest() {
    if (this.#chunks === null) throw Error('HASH_CLOSED');
    const bytes = new Uint8Array(this.#total);
    let offset = 0;
    for (const chunk of this.#chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    this.#chunks = null;
    return kzBytes(kaspa.sha256FromBinary(bytes));
  }
}
let kzContent;
function kzProjection(payloadHex) {
  if (!kzCompilerReady || !kzHex(payloadHex, 65, 240000)) throw Error('PROJECTED_BIND');
  kzContent ??= genesisContentCodec.create(genesisHash, () => new KzSha256Stream());
  return collectionRecordCodec.readProjection(
    kzBytes(payloadHex), genesisHash.blake2b256, kzContent,
  );
}
export function inspectBindProjection(payloadHex) {
  const answer = kzProjection(payloadHex);
  // No program or signer authorization is derived from a projection alone.
  return {
    name: answer.record.name,
    capacity: answer.record.s_lane_data.N,
    network: answer.record.s_launch.network,
    recordHash: answer.recordHashHex,
    contentRoot: collectionRecordCodec.decodeContentGroup(answer.record.content).contentRoot,
  };
}
function kzU64(value) {
  if ((typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,19})$/.test(value)) &&
    !Number.isSafeInteger(value)) throw Error('BODY_NUMBER');
  const n = BigInt(value);
  if (n < 0n || n >= (1n << 64n)) throw Error('BODY_NUMBER');
  return n;
}
function kzPublicV1Body(tx, id, expectedLockTime = 0n) {
  if (!kzHex(id, 32, 32) || tx?.transaction_id !== id || tx.version !== 1 ||
    tx.subnetwork_id !== '00'.repeat(20) ||
    !kzHex(tx.payload, 1, 240000) ||
    kzU64(tx.lock_time ?? String(expectedLockTime)) !== expectedLockTime ||
    kzU64(tx.gas ?? '0') !== 0n ||
    !Array.isArray(tx.inputs) || tx.inputs.length < 1 || tx.inputs.length > 32 ||
    !Array.isArray(tx.outputs) || tx.outputs.length < 1 || tx.outputs.length > 64) {
    throw Error('BODY_SHAPE');
  }
  const inputs = tx.inputs.map((row, i) => {
    const txid = row.previous_outpoint_hash;
    const index = Number(kzU64(row.previous_outpoint_index));
    if (row.transaction_id !== id || row.index !== i || !kzHex(txid, 32, 32) ||
        index > 0xffffffff) throw Error('BODY_INPUT');
    return { txid, index, sequence: kzU64(row.sequence ?? '0') };
  });
  const outputs = tx.outputs.map((row, i) => {
    const covenantId = row.covenant_id;
    const auth = row.covenant_authorizing_input;
    if (row.transaction_id !== id || row.index !== i ||
        !kzHex(row.script_public_key, 1, 10000) ||
        kzU64(row.script_public_key_version ?? '0') !== 0n ||
        (covenantId === null ? auth !== null :
          !kzHex(covenantId, 32, 32) || !Number.isSafeInteger(auth) ||
          auth < 0 || auth >= inputs.length)) throw Error('BODY_OUTPUT');
    return {
      amount: kzU64(row.amount), spk: '0000' + row.script_public_key,
      covenantId, authorizingInput: auth,
    };
  });
  let native;
  const sdkOutputs = [];
  try {
    for (const row of outputs) {
      let sp, binding, hash;
      try {
        sp = new kaspa.ScriptPublicKey(0, row.spk.slice(4));
        if (row.covenantId !== null) {
          hash = new kaspa.Hash(row.covenantId);
          binding = new kaspa.CovenantBinding(row.authorizingInput, hash);
          hash = undefined;
        }
        sdkOutputs.push(new kaspa.TransactionOutput(row.amount, sp, binding ?? null));
        binding = undefined;
      } finally {
        for (const value of [sp, binding, hash]) value?.free();
      }
    }
    native = new kaspa.Transaction({
      version: 1,
      inputs: inputs.map(a => ({
        previousOutpoint: { transactionId: a.txid, index: a.index },
        signatureScript: '', sequence: a.sequence, sigOpCount: 0, computeBudget: 0,
      })),
      outputs: sdkOutputs, lockTime: expectedLockTime, subnetworkId: '00'.repeat(20),
      gas: 0n, payload: tx.payload,
    });
    native.finalize().free();
    if (native.id !== id) throw Error('BODY_ID_MISMATCH');
  } finally {
    for (const value of [native, ...sdkOutputs]) value?.free();
  }
  return { txid: id, inputs, outputs };
}
export function verifyPublicV1Body(tx, expectedId, expectedLockTime = 0n) {
  if (!kzCompilerReady) throw Error('COMPILER_NOT_READY');
  return kzPublicV1Body(tx, expectedId, expectedLockTime);
}
function kzOutpointHash(outpoint) {
  const bytes = new Uint8Array(36);
  bytes.set(kzBytes(outpoint.txid));
  new DataView(bytes.buffer).setUint32(32, outpoint.index, true);
  return kzHexOf(genesisHash.blake2b256(bytes));
}
function kzBindOpenCollection({ initTx, bindTx, initId, bindId, collectionId }) {
  const projection = kzProjection(bindTx?.payload);
  if (projection.head !== 'collection/publish' || projection.record.staking_pool != null ||
    projection.record.mint_gates != null || projection.record.s_launch.network !== 'testnet-10' ||
    !kzHex(collectionId, 32, 32)) throw Error('UNSUPPORTED_BIND_VARIANT');
  const init = kzPublicV1Body(initTx, initId);
  const bind = kzPublicV1Body(bindTx, bindId);
  const root = init.outputs[0];
  if (init.inputs.length !== 1 || init.outputs.length !== 2 ||
    root.covenantId !== collectionId || root.authorizingInput !== 0 ||
    !/^0000aa20[0-9a-f]{64}87$/.test(root.spk) ||
    bind.inputs[0]?.txid !== initId || bind.inputs[0]?.index !== 0 ||
    init.inputs[0].txid !== projection.record.s_launch.o.txid ||
    init.inputs[0].index !== projection.record.s_launch.o.index) throw Error('BIND_PREDECESSOR');
  const rec = JSON.parse(JSON.stringify(projection.record));
  rec.s_launch.root_hash = root.spk.slice(8, -2);
  const canonical = collectionRecordCodec.decode(collectionRecordCodec.encode(rec));
  const facts = genesisFamilyLaunchVerifier.verifyLaunch(canonical, kaspa);
  if (facts.D !== collectionId) throw Error('BIND_COLLECTION_ID');
  const binding = collectionRecordCodec.bindsLaunch({
    record: canonical, recordTx: bind, initTx: bind,
    rootPrev: { ...root, outpoint: { txid: initId, index: 0 } },
  }, {
    o32Of: kzOutpointHash,
    p2shSpkOf: program => '0000aa20' + kzHexOf(genesisHash.blake2b256(
      typeof program === 'string' ? kzBytes(program) : program,
    )) + '87',
    familyOf: record => record === canonical ? facts : null,
  });
  if (binding.bound !== true) throw Error('BIND_PROGRAM_MISMATCH: ' + binding.why);
  return { canonical, facts };
}
export function bindOpenCollection(request) {
  const { canonical, facts } = kzBindOpenCollection(request);
  const mintLanes = kzBoundMintLocators(canonical, facts, request.bindTx);
  const mintTerms = mintLanes.length && canonical.family_terms.flavor === 'STANDARD'
    ? {
        creatorSompi: String(BigInt(canonical.family_terms.mint_price_sompi)),
        protocolSompi: String(BigInt(NETWORK_PROFILE.economics.mintMakerSompi) +
          BigInt(NETWORK_PROFILE.economics.mintPoolSompi)),
        nftFundingSompi: String(NETWORK_PROFILE.economics.nftShellSompi),
      }
    : null;
  return { ...compileRecord(kzHexOf(collectionRecordCodec.encode(canonical)), request.collectionId),
    recordIndex: facts.bindLayout.recordIndex, bindId: request.bindId, initId: request.initId,
    revealVersion: canonical.reveal?.mode === 'per-mint' ? canonical.reveal.version : null,
    mintLanes, mintTerms };
}

// Display verification only. The caller still proves chain acceptance and
// the complete counter lineage; this method returns no wallet authority.
export function verifyRevealBodies(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 40) throw Error('REVEAL_BODIES');
  const seen = new Set();
  for (const tx of rows) {
    const id = tx?.transaction_id;
    if (tx?.is_accepted !== true || seen.has(id)) throw Error('REVEAL_BODY');
    kzPublicV1Body(tx, id, kzU64(tx.lock_time ?? '0'));
    seen.add(id);
  }
  return [...seen];
}

function kzMintLaneLocators(facts) {
  const m = facts.lanes;
  if (!m || !Number.isSafeInteger(m.L) || m.L < 1 || m.L > 64 ||
      !Array.isArray(m.lanes) || m.lanes.length !== m.L ||
      typeof m.delta !== 'bigint' || m.delta <= 0n) return [];
  const seen = new Set();
  const lanes = m.lanes.map((lane, i) => {
    if (lane.l !== i || !Number.isSafeInteger(lane.q) || lane.q < 1 ||
        typeof lane.V !== 'bigint' || typeof lane.floor !== 'bigint' ||
        lane.floor <= 0n || lane.V - lane.floor !== m.delta * BigInt(lane.q) ||
        !/^0000aa20[0-9a-f]{64}87$/.test(lane.spk) || seen.has(lane.spk)) {
      throw Error('MINT_LANE_LOCATOR');
    }
    seen.add(lane.spk);
    return { lane: i, capacity: lane.q, script: lane.spk.slice(4),
      initial: String(lane.V), floor: String(lane.floor), step: String(m.delta) };
  });
  if (lanes.reduce((sum, lane) => sum + lane.capacity, 0) !== facts.N) throw Error('MINT_LANE_LOCATOR');
  return lanes;
}

// A normal per-mint launch with no lanes field still has a counter. Use the
// independently rebuilt program and prove that the original BIND funds it.
function kzBoundMintLocators(canonical, verified, bindTx, singleFacts = null) {
  if (canonical.family_terms.flavor !== 'STANDARD') return [];
  if (canonical.lanes != null) return kzMintLaneLocators(verified);
  if (canonical.reveal?.mode !== 'per-mint' ||
      canonical.reveal?.version !== 'genesis0-reveal') return [];
  const mint = singleFacts ?? familyMintLanes.collectionFacts(canonical, { sdk: kaspa });
  const counter = bindTx?.outputs?.[0];
  if (mint.D !== verified.D || mint.revealMode !== 'per-mint' ||
      mint.pendingSpkHex !== null || mint.lanes?.L > 1 ||
      mint.programHex !== verified.counter ||
      !/^aa20[0-9a-f]{64}87$/.test(mint.counterScript) ||
      !Number.isSafeInteger(verified.N) || verified.N < 1 ||
      mint.floor <= 0n || mint.dec <= 0n ||
      mint.initial - mint.floor !== mint.dec * BigInt(verified.N) ||
      counter?.script_public_key !== mint.counterScript ||
      counter?.covenant_id !== verified.D ||
      kzU64(counter?.amount) !== mint.initial ||
      Number(counter?.covenant_authorizing_input) !== 0 ||
      (counter?.script_public_key_version != null &&
        Number(counter.script_public_key_version) !== 0)) throw Error('MINT_SINGLE_LOCATOR');
  return [{ lane: 0, capacity: verified.N, script: mint.counterScript,
    initial: String(mint.initial), floor: String(mint.floor), step: String(mint.dec) }];
}

// Rebuild the carry programs from the BIND, not from indexer-supplied scripts.
// This result is an offline drafting input, not a spending authorization.
function kzOpenMarket(launch) {
  const { canonical, facts } = kzBindOpenCollection(launch);
  const market = familyMarketReader.marketOf(canonical);
  if (market.answer !== 'MARKET' || market.D !== launch.collectionId ||
      market.offerGeneration !== 4 || market.settings.staking ||
      market.P !== facts.P) throw Error('MARKET_LAUNCH');
  return { market, canonical, facts };
}
export function verifyOpenMarketCohort(launch, style, head, entries) {
  const { market, canonical } = kzOpenMarket(launch);
  if (![0, 1, 2].includes(style)) throw Error('MARKET_LAUNCH');
  const group = familyMarketReader.carryOf(market, style, head, entries);
  const codec = familyMintCompiler.marketCarry;
  const { baseSompi, counterSaltHex } = market.marketCarry;
  const config = { style, baseSompi, counterSaltHex };
  const carryInputs = group.coins.map(({ txid, index, spkHex }, role) => {
    const derived = codec.compileRole(kaspa, config, role);
    if (derived.spkHex !== spkHex) throw Error('MARKET_ROLE_SCRIPT');
    return { txid, index, redeemHex: derived.redeemHex, budget: market.marketBudgets.carry.listingCell };
  });
  return { market, canonical, capacity: canonical.s_lane_data.N, group, carryInputs };
}

export function marketListingFacts(launch) {
  const { market, facts, canonical } = kzOpenMarket(launch);
  return { market, canonical, width: facts.width, capacity: facts.N, flavor: canonical.family_terms.flavor };
}
export function marketListingPlan(market, style, terms) {
  const { baseSompi, counterSaltHex } = market.marketCarry;
  const codec = familyMintCompiler.marketCarry;
  const config = { style, baseSompi, counterSaltHex };
  const layout = codec.layout(style, baseSompi);
  const amounts = codec.encodeValues(layout, 0n, terms);
  const roles = amounts.map((amount, role) => ({
    amount, spkHex: codec.compileRole(kaspa, config, role).spkHex,
  }));
  return { roles, capital: layout.capital, args: familySale.listArgs(market, style) };
}

function kzOfferPlan(launch) {
  const { market, facts, canonical } = kzOpenMarket(launch);
  if (facts.width !== 8576 || canonical.family_terms.flavor !== 'STANDARD') throw Error('OFFER_PROFILE');
  const payees = market.payees;
  const profile = { newFamily: true, sT: facts.width, ...market.settings,
    creatorSpkHash: market.settings.royaltyBps === 0 ? new Uint8Array(32) : kzBytes(payees.royaltyDestHash),
    makerSpkHash: kzBytes(payees.makerHash), poolInboxSpkHash: kzBytes(payees.holdersHash),
    poolCovenantId: kzBytes(payees.protocolPoolId), stakingInboxSpkHash: null };
  const { baseSompi, counterSaltHex } = market.marketCarry;
  const carry = { baseSompi, counterSaltHex };
  const format = familyMintCompiler.offerWireFormat;
  const limits = [NETWORK_PROFILE.offerLifetimeDaa, NETWORK_PROFILE.offerReturnFeeCapSompi,
    NETWORK_PROFILE.offerReturnsMax];
  const protocol = format.forProfile(kaspa, profile, false, 4, carry, ...limits);
  const tailHashHex = kzHexOf(protocol.tailHash());
  if (!market.P.includes('04' + protocol.TAG + '876375') || !market.P.includes('20' + tailHashHex)) {
    throw Error('OFFER_PROGRAM');
  }
  return { market, facts, profile, protocol, carry, format, limits, tailHashHex };
}
function kzExportOffer(plan, made) {
  if (made.record[4] !== 9 || !made.carry || !Array.isArray(made.carry.cells) || made.carry.cells.length !== 6) {
    throw Error('OFFER_FORMAT');
  }
  return { recordHex: kzHexOf(made.record), redeemHex: kzHexOf(made.redeem),
    coinSpkHex: kzHexOf(made.coinSpk), fundingSompi: made.fundingSompi,
    expectedTailHash: plan.tailHashHex, carryOutputs: made.carry.cells };
}

export function makeBoundOffer(launch, { actorKey, itemSalt, scope, price, reserve }) {
  const plan = kzOfferPlan(launch);
  const { market, protocol } = plan;
  const made = protocol.make({ priceSompi: price, nf0Sompi: reserve,
    buyerXonly: kzBytes(actorKey), collectionId: kzBytes(market.D), templateHash: kzBytes(market.tplHex),
    itemSalt: scope === 'COLLECTION' ? null : kzBytes(itemSalt), scope, marketRoot: kzBytes(market.marketRoot) });
  return kzExportOffer(plan, made);
}

export function verifyBoundOffer(launch, payload, expectedBuyer) {
  const plan = kzOfferPlan(launch);
  const { market, protocol, format, limits, carry, facts } = plan;
  const decoded = format.forPayload(kaspa, kzBytes(payload), ...limits);
  const made = protocol.decode(decoded.record);
  const p = made.params;
  if (kzHexOf(p.buyerXonly) !== expectedBuyer || kzHexOf(p.collectionId) !== market.D ||
      kzHexOf(p.templateHash) !== market.tplHex || kzHexOf(p.marketRoot) !== market.marketRoot) {
    throw Error('OFFER_IDENTITY');
  }
  const qualified = familyMintCompiler.marketTail.offerCancelBudgets(kaspa, {
    width: facts.width, settings: market.settings,
    creatorHash: market.settings.royaltyBps === 0 ? market.payees.makerHash : market.payees.royaltyDestHash,
    holdersHash: market.payees.holdersHash, stakingHash: null, protocolPoolId: market.payees.protocolPoolId,
  }, carry, null, { tplHex: market.tplHex }, 4);
  const codec = familyMintCompiler.marketCarry;
  const parameters = codec.offerNamespace(kaspa, carry, 9);
  const roles = Array.from({ length: 6 }, (_, role) => codec.compileRole(kaspa, parameters, role));
  if (roles.some((role, i) => role.spkHex !== made.carry.cells[i].spkHex)) throw Error('OFFER_CARRY_PROGRAM');
  const carryInputs = roles.map(({ redeemHex }, i) => ({ index: 3 + i, redeemHex }));
  return { ...kzExportOffer(plan, made), qualified, carryInputs };
}

const kzCoinbaseLane = '01' + '00'.repeat(19);
export function marketActionMasses(tx, coins) {
  const { feeMass, computeMass, transientMass } = feeTxMasses({ serializeToObject: () => tx });
  const cell = (value, script, covenant) => genesisKip9Cell(value, script.length / 2 - 2, covenant !== null);
  const storageMass = genesisFeeStorageMass(
    coins.map(c => cell(c.amount, '0000' + c.script, c.covenantId)),
    tx.outputs.map(o => cell(o.value, o.scriptPublicKey, o.covenant ?? null)),
  );
  if (computeMass > 500000n || transientMass > 1000000n || storageMass > 450000n) {
    throw Error('MARKET_NON_STANDARD_MASS');
  }
  return { feeMass, storageMass };
}

/** Pure signature digest for the byte-preserving native PSKT descriptor.
    No key or signer exists in this compiler. Android verifies it again. */
export function marketActionSighash(tx, index) {
  const snap = kzPublicSigningDigest.snapshotOf({
    ...tx, lockTime: BigInt(tx.lockTime), gas: BigInt(tx.gas),
    inputs: tx.inputs.map(i => ({ ...i, sequence: BigInt(i.sequence),
      utxo: { ...i.utxo, amount: BigInt(i.utxo.amount) } })),
    outputs: tx.outputs.map(o => ({ ...o, value: BigInt(o.value) })),
  });
  return kzHexOf(kzPublicSigningDigest.sighashAll(kaspa.TransactionSigningHash, snap, index));
}

export function marketOfferClockLane() {
  return genesisSealWitness.laneKey(kzCoinbaseLane);
}

const kzOfferClockDepth = 432000n;
/** Verify an observed public proof with the unmodified upstream verifier.
    The application must keep its exact TN10 node/peer context and re-read
    anchor eligibility after the review. This function performs no network IO. */
export function verifyOfferClock({ network, virtualDaa, birthDaa, margin, sink, anchor, mergedBlocks, proof }) {
  if (!kzCompilerReady || network !== 'testnet-10' || !Array.isArray(mergedBlocks) ||
      mergedBlocks.length < 1 || mergedBlocks.length > 248 || !proof || typeof proof !== 'object') {
    throw Error('OFFER_CLOCK_CONTEXT');
  }
  const expire = kzU64(birthDaa) + NETWORK_PROFILE.offerLifetimeDaa;
  const now = kzU64(virtualDaa);
  const buffer = kzU64(margin);
  if (kzU64(birthDaa) > now || now >= expire || expire - now < buffer || expire < kzOfferClockDepth) {
    throw Error('OFFER_CLOCK_EXPIRED');
  }
  function block(raw) {
    const h = raw?.header;
    const v = raw?.verboseData;
    if (!kzHex(h?.hash, 32, 32) || h.hash !== v?.hash) throw Error('OFFER_CLOCK_HEADER');
    let header;
    try {
      header = new kaspa.Header({ ...h, nonce: kzU64(h.nonce), timestamp: kzU64(h.timestamp),
        daaScore: kzU64(h.daaScore), blueScore: kzU64(h.blueScore) });
      if (header.finalize() !== h.hash) throw Error('OFFER_CLOCK_HEADER');
      const work = header.getBlueWorkAsHex().toLowerCase();
      if (!/^[0-9a-f]{1,48}$/.test(work)) throw Error('OFFER_CLOCK_WORK');
      return { h, v, workHex: work, work: BigInt('0x' + work) };
    } finally { header?.free(); }
  }
  const tip = block(sink);
  const root = block(anchor);
  const blue = kzU64(root.h.blueScore), tipBlue = kzU64(tip.h.blueScore), daa = kzU64(root.h.daaScore);
  if (root.v.isChainBlock !== true || blue > tipBlue || blue + kzOfferClockDepth <= tipBlue ||
      daa > expire - kzOfferClockDepth) throw Error('OFFER_CLOCK_ANCHOR');
  const parent = root.v.selectedParentHash;
  const blues = root.v.mergeSetBluesHashes, reds = root.v.mergeSetRedsHashes;
  if (!Array.isArray(blues) || !Array.isArray(reds) || blues[0] !== parent) throw Error('OFFER_CLOCK_MERGESET');
  const hashes = [...blues, ...reds];
  if (hashes.length !== mergedBlocks.length || hashes.includes(root.h.hash) || new Set(hashes).size !== hashes.length ||
      !hashes.every(hash => kzHex(hash, 32, 32))) throw Error('OFFER_CLOCK_MERGESET');
  const smt = proof.smtProof;
  if (!Array.isArray(smt) || smt.length < 33 || smt.length > 8290 ||
      smt.some(n => !Number.isInteger(n) || n < 0 || n > 255) ||
      ![proof.parentSeqCommit, proof.inactivityShortcut, proof.payloadAndCtxDigest].every(h => kzHex(h, 32, 32))) {
    throw Error('OFFER_CLOCK_PROOF');
  }
  const lane = proof.lane === null ? null : { tipHex: proof.lane?.tip, blueScore: kzU64(proof.lane?.blueScore) };
  if (lane !== null && (!kzHex(lane.tipHex, 32, 32) || lane.blueScore > blue)) throw Error('OFFER_CLOCK_PROOF');
  const built = mergedBlocks.map((raw, i) => {
    const data = block(raw);
    const coin = raw.transactions?.[0];
    if (data.h.hash !== hashes[i] || coin?.subnetworkId !== kzCoinbaseLane || !kzHex(coin.payload, 1, 250000)) {
      throw Error('OFFER_CLOCK_COINBASE');
    }
    return { ...data, hash: data.h.hash, leaf: genesisSealWitness.minerPayloadLeaf(data.h.hash, data.workHex, coin.payload) };
  });
  const [first, ...rest] = built;
  if (first.h.acceptedIdMerkleRoot !== proof.parentSeqCommit || !kzHex(root.h.acceptedIdMerkleRoot, 32, 32)) {
    throw Error('OFFER_CLOCK_PARENT');
  }
  rest.sort((a, b) => a.work === b.work ? (a.hash < b.hash ? -1 : 1) : a.work < b.work ? -1 : 1);
  const timestamp = kzU64(first.h.timestamp);
  const checked = genesisSealWitness.witness({
    header: { parentTimestamp: timestamp, daaScore: daa, blueScore: blue, seqCommitHex: root.h.acceptedIdMerkleRoot },
    proof: { smtProofHex: kzHexOf(Uint8Array.from(smt)), lane, parentSeqCommitHex: proof.parentSeqCommit,
      inactivityShortcutHex: proof.inactivityShortcut, payloadAndCtxDigestHex: proof.payloadAndCtxDigest },
    laneKeyHex: marketOfferClockLane(), payloadLeaves: [first.leaf, ...rest.map(b => b.leaf)],
  });
  if (checked.ok !== true) throw Error('OFFER_CLOCK_PROOF: ' + checked.why);
  const le = value => {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigUint64(0, value, true);
    return kzHexOf(bytes);
  };
  return { anchorHash: root.h.hash, commitment: root.h.acceptedIdMerkleRoot, blue: String(blue), daa: String(daa),
    witness: [root.h.hash, checked.context.parentSeqCommitHex, checked.context.activityRootHex,
      checked.context.payloadRootHex, le(timestamp), le(daa), le(blue)] };
}
export function compileRecord(recordHex, expectedCollection) {
  if (!kzCompilerReady || !kzHex(recordHex, 1, 15500) || !kzHex(expectedCollection, 32, 32)) {
    throw Error('COLLECTION_COMPILER_INPUT');
  }
  const record = collectionRecordCodec.decode(kzBytes(recordHex));
  if (record.s_launch.network !== 'testnet-10' || NETWORK_PROFILE.networkId !== 'testnet-10') {
    throw Error('WRONG_NETWORK');
  }
  if (kzHexOf(collectionRecordCodec.encode(record)) !== recordHex) throw Error('NON_CANONICAL_RECORD');
  const facts = familyMintLanes.collectionFacts(record, { sdk: kaspa });
  if (facts.D !== expectedCollection) throw Error('OTHER_COLLECTION');
  if (!kzHex(facts.P, 1, 10000) || !kzHex(facts.programHex, 1, 65535) ||
      !kzHex(facts.tplHex, 32, 32) || ![3776, 8576, 8960].includes(facts.width)) {
    throw Error('UNSUPPORTED_COLLECTION_PROGRAM');
  }
  return {
    D: facts.D, capacity: facts.N, width: facts.width, templateHash: facts.tplHex,
    itemProgram: facts.P, counterProgram: facts.programHex,
  };
}

// Transport-neutral preview only. This is intentionally not exposed by the
// Android compiler channel: it needs independently observed coins and a
// real fee/view policy before a wallet review can use its result.
export function draftOrdinaryMint({recordHex, collectionId, counter, payer, quote, feeCeiling}) {
  const compiled = compileRecord(recordHex, collectionId);
  const record = collectionRecordCodec.decode(kzBytes(recordHex));
  const facts = familyMintLanes.collectionFacts(record, { sdk: kaspa });
  if (record.mint_gates != null || facts.lanes?.L !== 1 ||
      record.family_terms.flavor !== 'STANDARD' || BigInt(facts.priceSompi) !== 0n ||
      !kzHex(payer?.pubHex, 32, 32) || !kzHex(counter?.txid, 32, 32) ||
      !kzHex(payer?.txid, 32, 32) || counter.covenantId !== collectionId ||
      payer.covenantId !== null || counter.isCoinbase !== false || payer.isCoinbase !== false ||
      counter.spk !== '0000aa20' + kzHexOf(genesisHash.blake2b256(kzBytes(compiled.counterProgram))) + '87' ||
      payer.spk !== '000020' + payer.pubHex + 'ac') throw Error('MINT_INPUTS');
  return kzDraftMint({ facts, programHex: facts.programHex, collectionId, counter, payer, quote, feeCeiling,
    poolSpk: familyMintLanes.poolInbox('testnet-10').spkHex });
}

function kzDraftMint({ facts, programHex, collectionId, counter, payer, quote, feeCeiling, poolSpk, creatorSpk }) {
  for (const coin of [counter, payer]) {
    if (!Number.isSafeInteger(coin.index) || coin.index < 0 || coin.index > 0xffffffff ||
      kzU64(coin.amount) <= 0n || kzU64(coin.daaScore) <= 0n) throw Error('MINT_INPUTS');
  }
  if (counter.txid === payer.txid && counter.index === payer.index) throw Error('MINT_INPUTS');
  let maker;
  let makerScript;
  try {
    maker = kaspa.payToAddressScript(NETWORK_PROFILE.makerAddress);
    if (maker.version !== 0) throw Error('MINT_MAKER_SCRIPT');
    makerScript = '0000' + maker.script;
  } finally { maker?.free(); }
  const safeCoin = coin => ({
    txid: coin.txid, index: coin.index, amount: String(kzU64(coin.amount)),
    daaScore: String(kzU64(coin.daaScore)),
    ...(coin.pubHex ? { pubHex: coin.pubHex } : {}),
  });
  const minted = familyMintLanes.buildMint({
    programHex, D: collectionId, P: facts.P,
    counter: safeCoin(counter), payer: safeCoin(payer), makerSpk: makerScript,
    poolSpk, ...(creatorSpk ? { creatorSpk } : {}),
    outputContract: 'FAMILY-COUNTER-OUT', quote,
  });
  const fee = kzU64(minted.fee);
  const fixture = minted.fixture;
  if (fee <= 0n || fee > kzU64(feeCeiling) || fixture?.version !== 1 ||
    fixture.inputs?.length !== 2 || fixture.outputs?.length < 4 ||
    minted.toSign?.length !== 1 || minted.toSign[0].input !== 1 ||
    minted.toSign[0].kind !== 'SIGHASH_ALL' ||
    fixture.inputs[0].covenantId !== collectionId ||
    fixture.inputs[1].covenantId !== null || !fixture.inputs[0].witness ||
    !fixture.outputs[0] || !fixture.outputs[1] ||
    [fixture.outputs[0], fixture.outputs[1]].some(o =>
      o.covenantId !== collectionId || o.authorizingInput !== 0)) throw Error('MINT_PLAN');
  if (!fixture.payloadHex.endsWith(minted.stHex) ||
      !minted.stHex.startsWith('20' + payer.pubHex)) throw Error('MINT_RECIPIENT');
  const walletInput = kzU64(counter.amount) + kzU64(payer.amount);
  if (walletInput - fixture.outputs.reduce((sum, o) => sum + kzU64(o.amount), 0n) !== fee) {
    throw Error('MINT_FEE_MISMATCH');
  }
  return { fixture, slot: minted.slot, feeSompi: String(fee), unsignedPayerIndex: 1 };
}

// Draft a plain mint on a lane chosen by the official weighted picker. This
// uses the exact node cohort given by the caller, not an indexer slot hint.
// Language/runtime boundary only; not exposed to the Android host or signer.
export function draftBoundMint({ launch, live, payer, quote, feeCeiling }) {
  const { canonical, facts: verified } = kzBindOpenCollection(launch);
  const facts = familyMintLanes.collectionFacts(canonical, { sdk: kaspa });
  const collectionId = launch.collectionId;
  const lanes = kzBoundMintLocators(canonical, verified, launch.bindTx, facts);
  if (canonical.family_terms.flavor !== 'STANDARD' || canonical.mint_gates != null ||
      !lanes.length || !Array.isArray(live) || live.length !== lanes.length ||
      !kzHex(payer?.txid, 32, 32) || !kzHex(payer?.pubHex, 32, 32) ||
      payer.covenantId !== null || payer.isCoinbase !== false ||
      payer.spk !== '000020' + payer.pubHex + 'ac') throw Error('BOUND_MINT_CONTEXT');
  const tips = [];
  const allOutpoints = new Set([`${payer.txid}:${payer.index}`]);
  for (const locator of lanes) {
    const matches = live.filter(c => c.spk === '0000' + locator.script);
    if (matches.length !== 1) throw Error('BOUND_MINT_COHORT');
    const [row] = matches;
    const key = `${row.txid}:${row.index}`;
    if (!kzHex(row.txid, 32, 32) || !Number.isSafeInteger(row.index) || row.index < 0 ||
        row.index > 0xffffffff || allOutpoints.has(key) || row.covenantId !== collectionId ||
        row.isCoinbase !== false || kzU64(row.daaScore) <= 0n) throw Error('BOUND_MINT_COIN');
    allOutpoints.add(key);
    const value = kzU64(row.amount);
    const spent = kzU64(locator.initial) - value;
    const step = kzU64(locator.step);
    if (spent < 0n || value < kzU64(locator.floor) || spent % step !== 0n) throw Error('BOUND_MINT_GRID');
    const t = Number(spent / step), left = locator.capacity - t;
    if (left > 0) tips.push({ l: locator.lane, t, left, row });
  }
  if (!tips.length) throw Error('BOUND_MINT_EMPTY');
  const single = canonical.lanes == null;
  const selected = single ? tips[0] : familyMintLanes.pickLane({ L: lanes.length, live: tips });
  const tip = tips.find(row => row.l === selected.l && row.row === selected.row);
  if (!tip) throw Error('BOUND_MINT_LANE');
  let creatorSpk;
  if (facts.priceSompi > 0n) {
    const destination = canonical.mint_funds_to;
    if (destination == null) {
      const owner = canonical.family_terms.deployer_key;
      if (!kzHex(owner, 32, 32)) throw Error('BOUND_MINT_PAYEE');
      creatorSpk = '000020' + owner + 'ac';
    } else {
      if (typeof destination !== 'string' || !destination.startsWith('kaspatest:')) throw Error('BOUND_MINT_PAYEE');
      let output;
      try {
        output = kaspa.payToAddressScript(destination);
        if (output.version !== 0) throw Error('BOUND_MINT_PAYEE');
        creatorSpk = '0000' + output.script;
      } finally { output?.free(); }
    }
  }
  const pool = familyMintLanes.poolInboxByHash('testnet-10', facts.poolHashHex);
  const draft = kzDraftMint({ facts, programHex: single ? facts.programHex : verified.lanes.lanes[tip.l].program,
    collectionId, counter: tip.row, payer, quote, feeCeiling, poolSpk: pool.spkHex, creatorSpk });
  if (draft.slot !== lanes.length * tip.t + tip.l || draft.slot >= verified.N) throw Error('BOUND_MINT_SLOT');
  return { ...draft, lane: tip.l, mintPriceSompi: String(facts.priceSompi) };
}
