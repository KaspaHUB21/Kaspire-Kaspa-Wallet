import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { render } from './render.mjs';

const config = JSON.parse(readFileSync(new URL('./config.example.json', import.meta.url), 'utf8'));

test('one origin and include directory reach all wallet and optional upstream templates', () => {
  const files = render({ ...config, host: 'ios-test.example.net', configDir: '/etc/nginx/wallet-v1' });
  assert.equal(Object.keys(files).length, 16);
  assert.equal(Object.values(files).some(s => s.includes('@@') || s.includes('ios.kaspire.me')), false);
  assert.match(files['nginx-ios.conf'], /server_name ios-test\.example\.net;/);
  assert.match(files['nginx-ios.conf'], /include \/etc\/nginx\/wallet-v1\/nginx-explorer\.conf;/);
  assert.match(files['explorer-headers.conf'], /frame-ancestors https:\/\/ios-test\.example\.net/);
  assert.match(files['explorer-headers.conf'], /sandbox allow-scripts;.*connect-src 'none'/);
  assert.match(files['nginx-swap-browser.conf'], /\$http_origin != "https:\/\/ios-test\.example\.net"/);
  assert.match(files['upstream-cors/nginx-cors-map.conf'], /"https:\/\/ios-test\.example\.net" "https:\/\/ios-test\.example\.net";/);
});

test('fixed provider destinations and optional loopback ports retain their boundaries', () => {
  const files = render({ ...config, gatewayPort: 18010, relayPort: 18016 });
  assert.match(files['nginx-wallet-reads.conf'], /proxy_pass https:\/\/api-explorer2\.kasplex\.org;/);
  assert.match(files['nginx-swap-browser.conf'], /proxy_pass http:\/\/127\.0\.0\.1:18010;/);
  assert.match(files['nginx-swap-browser.conf'], /proxy_pass https:\/\/testnet\.kasseal\.com\/v1\/tx;/);
  assert.doesNotMatch(files['nginx-swap-browser.conf'], /proxy_pass \$/);
  assert.match(files['nginx-native-kusdt.conf'], /proxy_pass http:\/\/127\.0\.0\.1:18016\/submit;/);
  assert.match(files['nginx-native-kusdt.conf'], /proxy_next_upstream off;/);
  assert.match(files['explorer-proxy.conf'], /proxy_ssl_verify on;/);
});

test('rejects invalid hosts, paths and unknown fields', () => {
  for (const host of ['https://wallet.example.org', '*.example.org', 'wallet.example.org:443', 'wallet.example.org ', 'wallet.example.org\n']) {
    assert.throws(() => render({ ...config, host }), /hostname/);
  }
  for (const configDir of ['/etc/nginx/a b', '/etc/nginx/../test', '/etc//nginx', '/etc/nginx/wallet;', 'relative', '/etc/nginx/test\n']) {
    assert.throws(() => render({ ...config, configDir }), /absolute path/);
  }
  assert.throws(() => render({ ...config, relayPort: '8016' }), /integer port/);
  assert.throws(() => render({ ...config, upstream: 'https://example.net' }), /Unexpected config key/);
});
