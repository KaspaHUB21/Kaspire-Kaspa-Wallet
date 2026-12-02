import test from 'node:test';import assert from 'node:assert/strict';
import {dotkDisplayName,dotkBareDisplayName} from '../src/domain/dotk-orders';
test('dot.k owned and listing names receive exactly one suffix without changing contract inputs',()=>{
 for(const name of ['hub21','hub21.k','steppenwolf','steppenwolf.k']){assert.equal(dotkDisplayName(name),name.replace(/\.k$/,'')+'.k');assert.equal(dotkBareDisplayName(name),name.replace(/\.k$/,''));}
});
