import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const expectedBuild = process.argv[3];
if (!dir || (expectedBuild && !/^[a-f0-9]{64}$/.test(expectedBuild)))
  throw new Error('Usage: node ops/ios-react/verify-dist.mjs <dist-directory> [expected-build-id]');
const root = realpathSync(dir);
const sha256 = value => createHash('sha256').update(value).digest('hex');
function regular(file) {
  const target = join(root, file);
  assert.equal(realpathSync(target), target, 'Unexpected symlink: ' + file);
  assert(lstatSync(target).isFile(), 'Not a regular file: ' + file);
  return target;
}
const manifest = JSON.parse(readFileSync(regular('build.json'), 'utf8'));
assert.equal(manifest.base, '/');
assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
assert.match(manifest.buildId, /^[a-f0-9]{64}$/);
if (expectedBuild) assert.equal(manifest.buildId, expectedBuild, 'Wrong release build ID.');
assert.equal(sha256(JSON.stringify(manifest.assets)), manifest.buildId, 'Asset inventory hash differs.');
for (const required of ['/index.html', '/manifest.webmanifest', '/source-manifest.json']) {
  assert(Object.hasOwn(manifest.assets, required), 'Missing mandatory asset ' + required);
}
const registered = Object.entries(manifest.assets);
for (const [url, item] of registered) {
  assert.match(url, /^\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/);
  assert(!url.split('/').some(part => part === '.' || part === '..'));
  const file = regular(url.slice(1));
  assert.equal(lstatSync(file).size, item.bytes, 'File size differs: ' + url);
  assert.equal(sha256(readFileSync(file)), item.sha256, 'File checksum differs: ' + url);
}
assert(readFileSync(regular('sw.js'), 'utf8').includes('kaspire-react-' + manifest.buildId), 'Service Worker build ID differs.');
console.log(`Kaspire ${manifest.version}: verified ${registered.length} files for ${manifest.buildId}.`);
