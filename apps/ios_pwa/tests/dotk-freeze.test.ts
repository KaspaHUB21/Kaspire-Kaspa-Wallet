import test from 'node:test';
import assert from 'node:assert/strict';
import {dotkFreezeNotice,guardDotkFreeze} from '../src/domain/dotk-freeze';

test('all built-in dot.k write paths stop before review, signature or publication',()=>{
 for(const method of ['market.dotk.operation','market.dotk.publish','wallet.prepareDotkMarket','wallet.signDotkMarket','wallet.authorizeOperation','wallet.authorizeOperationBiometric','wallet.authorizeSessionTransaction'])
  assert.throws(()=>guardDotkFreeze(method,'signDotkMarket'),{message:dotkFreezeNotice});
 for(const method of ['market.dotk.browse','market.dotk.status','market.dotk.saved','market.dotk.restore','market.dotk.remember','api.dotkDetail','wallet.describeDotkMarket','provider.request'])
  assert.doesNotThrow(()=>guardDotkFreeze(method));
 assert.doesNotThrow(()=>guardDotkFreeze('wallet.authorizeOperation','signTransaction'));
});
