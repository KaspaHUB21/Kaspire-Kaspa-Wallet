import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {marketOffers, publishOffer, rememberSellerOffers, saveOffer, savedOffers} from './generated/dotkMarket.mjs';
import {isDotkMarketWrite, requireDotkMarketWrites} from './generated/dotkMarketPolicy.mjs';

const seller = 'kaspa:seller', other = 'kaspa:other';
const offer = (i, owner = seller) => ({
  terms: {name: `domain-${i}`, seller: owner, feeAddress: 'kaspa:fee', priceSompi: 1000000000},
  listingTxId: String(i).padStart(64, '0'),
  saleId: 'b'.repeat(64),
});

function storage(t, initial) {
  const previous = globalThis.chrome;
  const key = 'dotkMarketRecoveryV1';
  let state = {[key]: initial};
  let fail = false;
  globalThis.chrome = {storage: {local: {
    async get() { const snapshot = structuredClone(state); await delay(5); return snapshot; },
    async set(value) {
      await delay(5);
      if (fail) { fail = false; throw Error('disk error'); }
      state = structuredClone(value);
    },
  }}};
  t.after(() => { globalThis.chrome = previous; });
  return () => { fail = true; };
}

test('nine simultaneous restores cannot overwrite one another or another wallet', async t => {
  storage(t, [offer(1), offer(99, other)]);
  await Promise.all([
    rememberSellerOffers([offer(2), offer(3), offer(4), offer(5)], seller),
    rememberSellerOffers([offer(4), offer(5), offer(6), offer(7), offer(8)], seller),
    saveOffer(offer(9)),
  ]);
  assert.deepEqual((await savedOffers(seller)).map(o => o.terms.name).sort(),
    Array.from({length: 9}, (_, i) => `domain-${i + 1}`));
  assert.deepEqual(await savedOffers(other), [offer(99, other)]);
  await assert.rejects(rememberSellerOffers([offer(99, other)], seller), /another wallet/);
});

test('an interrupted local write does not break the next restore', async t => {
  const failNext = storage(t, [offer(1)]);
  failNext();
  await assert.rejects(rememberSellerOffers([offer(2)], seller), /disk error/);
  assert.deepEqual(await rememberSellerOffers([offer(3)], seller), [offer(1), offer(3)]);
});

test('directory returns partial results if a later page fails', async t => {
  const fetchBefore = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetchBefore; });
  let fail = true;
  globalThis.fetch = async url => new URL(url).searchParams.get('offset') === '0'
    ? Response.json({offers: [offer(1)], nextOffset: 50})
    : fail ? Response.json({}, {status: 404})
      : Response.json({offers: [offer(1), offer(2)], nextOffset: null});
  assert.deepEqual(await marketOffers(), {offers: [offer(1)], complete: false});
  fail = false;
  assert.deepEqual(await marketOffers(), {offers: [offer(1), offer(2)], complete: true});
});

test('the three write commands are frozen, while discovery and recovery are not', async t => {
  const fetchBefore = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetchBefore; });
  globalThis.fetch = async () => assert.fail('Freeze attempted a remote request');
  for (const command of ['prepareDotkMarket', 'submitDotkMarket', 'dotkMarketPublish'])
    assert.equal(isDotkMarketWrite(command), true);
  for (const command of ['resolveDotkName', 'dotkMarketSaved', 'dotkMarketStatus', 'dotkMarketSave', 'dotkMarketRemember'])
    assert.equal(isDotkMarketWrite(command), false);
  assert.throws(requireDotkMarketWrites, /At Supertypo’s request/);
  await assert.rejects(publishOffer(offer(1)), /At Supertypo’s request/);
});
