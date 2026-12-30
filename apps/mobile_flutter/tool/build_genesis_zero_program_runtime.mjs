import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Generate an offline compiler, not a copy of the Genesis wallet or website.
// No generated code is evaluated by this assembler.
const revision = '98f7bae887adc0c81a9259b24b0ec56522cdef41';
const [rootArg, outputArg] = process.argv.slice(2);
if (!rootArg || !outputArg) throw Error('usage: node build... UPSTREAM NEW_OUTPUT_DIR');
const root = await realpath(rootArg);
const out = resolve(outputArg);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function pinned(name, digest) {
  const file = resolve(root, name);
  if (await realpath(file) !== file) throw Error('Unexpected upstream file link');
  const bytes = await readFile(file);
  if (sha(bytes) !== digest) throw Error(`Unexpected upstream file: ${name}`);
  return bytes;
}
await pinned('src/ASSEMBLY.json', 'b7795db43e921c913541e101ac849df02735ea8bdd22f8fc48fa57c92d361290');
const reader = (await pinned('docs/integration/genesis_read.mjs', '32902a965f74f18c483a9e1c412b9ffa7024bef20124bc8098e563e3705df9d3')).toString('utf8');
await pinned('docs/integration/source.mjs', 'c406b1ed09e51791872dff1b8802715d07cce2206fc793a357dd1320ff62308a');
const { sourceReader } = await import(pathToFileURL(resolve(root, 'docs/integration/source.mjs')));
const src = sourceReader(root);
const kitUnitBlock = reader.match(/^const READER_UNITS = Object\.freeze\(\[([\s\S]*?)^\]\);/m)?.[1];
if (!kitUnitBlock) throw Error('Genesis unit list differs');
const units = ['money1', ...Array.from(kitUnitBlock.matchAll(/^  "([\w-]+)",$/gm), m => m[1])];
if (!units.includes('family-identity') || !units.includes('content-codec')) {
  throw Error('Missing required compiler units');
}
const profile = src.partTextWithHash('src/app/app.js', 'src/app/network-profile.js.inc').text;
const begin = profile.indexOf('const NETWORK_PROFILE_BASE = Object.freeze({');
const end = profile.indexOf("/** localStorage key of the origin's profile marker");
const masses = src.partTextWithHash('src/app/app.js', 'src/protocol/transaction-masses.js.inc').text;
const relayMass = masses.match(/^function feeTxMasses\(tx\) \{[\s\S]*?^\}/m)?.[0];
const listingHelpers = src.partTextWithHash('src/app/app.js', 'src/market/listing-record-helpers.js.inc').text;
const storageStart = listingHelpers.indexOf('const genesisKip9Plurality');
const storageEnd = listingHelpers.indexOf('/* The official scalars');
const redeemCheck = src.partTextWithHash('src/units/16j.js', 'src/tickets/ticket-redeem-check.js.inc').text;
const sealWitness = (await pinned('src/protocol/seal-witness.js.inc',
  'bac7ef74e4caf3454b6f87c549734d94b8d240c487bee968c7e1f97647de6796')).toString('utf8');
if (begin < 0 || end <= begin || !relayMass || storageStart < 0 || storageEnd <= storageStart ||
    !redeemCheck.includes('function sighashAll(Hasher, snap, inputIndex)')) {
  throw Error('Genesis assembly boundaries differ');
}
const walletRuntime = await readFile(new URL('./genesis_zero_program_port.mjs', import.meta.url), 'utf8');
const artifact = [
  `// Genesis Zero ${revision}; see LICENSE.txt.`,
  "import * as kaspa from './kaspa.mjs';",
  profile.slice(begin, end), relayMass,
  ...units.map(unit => src.textWithHash(`src/units/${unit}.js`).text),
  listingHelpers.slice(storageStart, storageEnd),
  'const kzPublicSigningDigest = (() => { const window = Object.create(null);',
  redeemCheck,
  'return window._gzRedeemCheck; })();',
  sealWitness,
  walletRuntime,
].join('\n\n');
const sdk = await pinned('public/kaspa/kaspa.js', '7c7ccaa470c98e6c60c0aad4da8b721c50d59c649245dc3837e9278487a93bf6');
const wasm = await pinned('public/kaspa/kaspa_bg.wasm', 'a0e2f48d05519b438e4248d8c8728010af6049af0d41290c1d01c674efcd5eff');
const license = await readFile(resolve(root, 'LICENSE'));
if (!license.includes(Buffer.from('Copyright (c) 2026 Genesis Zero'))) throw Error('Missing upstream license');
const marketFiles = [];
for (const [file, hash] of [
  ['reference.mjs', '0b2c592ad71af5b08d18ce37f3819a075ce40e61ec5c0cceef251388a80bbbec'],
  ['build.mjs', 'b6127e44a93b0b28538e2bf8315139763a3babcb4e7542f06e82d3dfbe923615'],
  ['marketplace.mjs', '5e3f9b53021abda551597ba8b97cfc04f4ea98191ea64949e17e4f7196f64b23'],
]) {
  marketFiles.push([file, await pinned(`docs/integration/${file}`, hash)]);
}
const marketPort = await readFile(new URL('./genesis_zero_market_port.mjs', import.meta.url));
await mkdir(out);
for (const [file, contents] of [
  ['programs.mjs', artifact], ['kaspa.mjs', sdk], ['kaspa_bg.wasm', wasm], ['LICENSE.txt', license],
  ['market-port.mjs', marketPort], ...marketFiles,
]) {
  await writeFile(resolve(out, file), contents, { flag: 'wx' });
}
