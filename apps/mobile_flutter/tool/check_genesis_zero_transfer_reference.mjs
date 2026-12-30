import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Use the pinned upstream tree in the offline test jail. No key or node.
const root = resolve(process.argv[2]);
const { signatureScript, transferBody } = await import(
  pathToFileURL(resolve(root, 'docs/integration/build.mjs')).href
);
const { MAKER_SCRIPT } = await import(
  pathToFileURL(resolve(root, 'docs/integration/marketplace.mjs')).href
);
const vectors = JSON.parse(readFileSync(resolve(root, 'docs/integration/vectors.json'), 'utf8'));
const owner = '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const newOwner = 'c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5';
const state = '20' + owner + vectors.groups.tokenAndMint['slot 7'].state.slice(66);
for (const ticket of [false, true]) {
  const draft = transferBody({
    D: vectors.chainIdentity[0].D,
    item: { txid: '12'.repeat(32), index: 1, amount: 110000000n, stateHex: state },
    payer: { txid: '23'.repeat(32), index: 2 },
    newOwnerKey: newOwner,
    ticket,
    tokenBudget: 26,
    makerScript: MAKER_SCRIPT,
    changeSompi: 79987655n,
    changeScript: '20' + owner + 'ac',
  });
  const normalized = {
    version: draft.version, lockTime: draft.lockTime, gas: draft.gas,
    subnetworkId: draft.subnetworkId, payloadHex: draft.payloadHex,
    inputs: draft.inputs.map(({ txid, index, sequence, computeBudget }) =>
      ({ txid, index, sequence, computeBudget })),
    outputs: draft.outputs,
    itemWitnessTemplate: signatureScript(draft.inputs[0], '00'.repeat(65)),
  };
  const json = JSON.stringify(normalized, (_, value) => typeof value === 'bigint' ? value.toString() : value);
  console.log(`reference-${ticket ? 'ticket' : 'nft'} sha256 ${createHash('sha256').update(json).digest('hex')}`);
}
