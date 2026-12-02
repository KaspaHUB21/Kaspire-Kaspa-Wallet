import {test} from 'node:test';import assert from 'node:assert/strict';
import {currencies,fiatEstimate} from '../src/domain/currencies';
test('Android currencies and approximate fiat formatting never turn missing data into zero',()=>{assert.equal(Object.keys(currencies).length,27);assert.equal(fiatEstimate('100000000000',.1,1,'USD'),'$100.00 USD');assert.equal(fiatEstimate('0',.1,1,'EUR'),'€0.00 EUR');assert.equal(fiatEstimate(undefined,.1,1,'USD'),null);assert.equal(fiatEstimate('100000000',undefined,1,'USD'),null);assert.equal(fiatEstimate('100000000',.1,0,'USD'),null);});
