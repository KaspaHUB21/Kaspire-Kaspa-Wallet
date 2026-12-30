import { bindOpenCollection, installBundledCompiler, marketOfferClockLane, verifyRevealBodies } from './programs.mjs';
import { auctionHistoryHead, inspectMarketCoins, marketCoinLocators, marketItemLocator, movedAuctionLocators,
  prepareListedOfferReview, prepareMarketAction } from './market-port.mjs';

// Sole allowed fetch: compiler WASM served from packaged assets.
async function loadCompiler() {
  const response = await fetch('./kaspa_bg.wasm', {
    credentials: 'omit', cache: 'no-store', redirect: 'error',
  });
  if (!response.ok) throw Error('BUNDLED_COMPILER_UNAVAILABLE');
  await installBundledCompiler(new Uint8Array(await response.arrayBuffer()));
}
let used = false;
let reply = null;
Object.defineProperty(globalThis, 'kzCompilerReply', {
  value: () => reply,
});
Object.defineProperty(globalThis, 'kzCompilerVerify', {
  value: encoded => {
    if (used || typeof encoded !== 'string' || encoded.length > 700000) return false;
    used = true;
    loadCompiler().then(() => {
      const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      const request = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (request.operation === 'reveal-bodies') {
        reply = JSON.stringify({ ok: true, ids: verifyRevealBodies(request.rows) });
        return;
      }
      if (request.operation === 'offer-clock-lane') {
        reply = JSON.stringify({ ok: true, lane: marketOfferClockLane() });
        return;
      }
      if (request.operation === 'listed-offer-review') {
        reply = JSON.stringify({ ok: true, review: prepareListedOfferReview(request, request.ratePerKg) });
        return;
      }
      if (request.operation === 'market-item-locator') {
        reply = JSON.stringify({ ok: true, ...marketItemLocator(request) });
        return;
      }
      if (request.operation === 'moved-auction-locators') {
        reply = JSON.stringify({ ok: true, ...movedAuctionLocators(request.context, request.follow) });
        return;
      }
      if (request.operation === 'auction-history-head') {
        reply = JSON.stringify({ ok: true, ...auctionHistoryHead(request.context, request.follow) });
        return;
      }
      if (request.operation === 'market-action-review') {
        reply = JSON.stringify({ ok: true, review: prepareMarketAction(request) });
        return;
      }
      if (request.operation === 'market-locators') {
        reply = JSON.stringify({ ok: true, ...marketCoinLocators(request) });
        return;
      }
      if (request.operation === 'market-status') {
        reply = JSON.stringify({ ok: true, ...inspectMarketCoins(request, request.live) });
        return;
      }
      if (request.operation !== undefined) throw Error('UNKNOWN_INSPECTOR_OPERATION');
      const evidence = bindOpenCollection(request);
      // The inspector needs only verified facts and the cell ordinal.
      reply = JSON.stringify({ ok: true, collectionId: evidence.D,
        recordIndex: evidence.recordIndex, bindId: evidence.bindId,
        initId: evidence.initId, itemWidth: evidence.width, mintLanes: evidence.mintLanes,
        templateHash: evidence.templateHash, revealVersion: evidence.revealVersion,
        mintTerms: evidence.mintTerms });
    }).catch(() => {
      reply = JSON.stringify({ ok: false });
    });
    return true;
  },
});
