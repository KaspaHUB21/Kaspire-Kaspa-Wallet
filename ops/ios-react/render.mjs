import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const templateDir = new URL('./templates/', import.meta.url);
const paths = {
  configDir: 'CONFIG_DIR', webRoot: 'WEB_ROOT', acmeRoot: 'ACME_ROOT',
  tlsCert: 'TLS_CERT', tlsKey: 'TLS_KEY', caBundle: 'CA_BUNDLE',
  errorLog: 'ERROR_LOG',
};
const ports = {
  gatewayPort: ['GATEWAY_PORT', 8010], relayPort: ['RELAY_PORT', 8016],
  tokenIndexPort: ['TOKEN_INDEX_PORT', 8111], covenantPort: ['COVENANT_PORT', 8114],
};
const names = [
  'nginx-ios.conf', 'http-zones.conf', 'headers.conf', 'sw-headers.conf',
  'explorer-headers.conf', 'explorer-proxy.conf', 'nginx-explorer.conf',
  'nginx-wallet-reads.conf', 'nginx-swap-browser.conf', 'nginx-native-kusdt.conf',
  'upstream-cors/nginx-cors-map.conf', 'upstream-cors/nginx-shared-cors.conf',
  'upstream-cors/nginx-explorer-cors-map.conf', 'upstream-cors/nginx-explorer-reads.conf',
  'upstream-cors/nginx-covenant-cors-map.conf', 'upstream-cors/nginx-covenant-broadcast-cors.conf',
];

export function render(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config))
    throw new Error('Expected a JSON configuration object.');
  const allowed = new Set(['host', ...Object.keys(paths), ...Object.keys(ports)]);
  if (Object.keys(config).some(key => !allowed.has(key)))
    throw new Error('Unexpected config key; this file does not accept credentials or upstream URLs.');
  if (typeof config.host !== 'string' || config.host.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(config.host))
    throw new Error('host must be a lowercase DNS hostname without a scheme, port or wildcard.');
  const macros = { WALLET_HOST: config.host };
  for (const [key, name] of Object.entries(paths)) {
    const value = config[key];
    if (typeof value !== 'string' || !/^\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(value) ||
        value.split('/').some(part => part === '.' || part === '..'))
      throw new Error(`${key} must be a simple absolute path (no spaces, variables or directory traversal).`);
    macros[name] = value;
  }
  for (const [key, [name, fallback]] of Object.entries(ports)) {
    const value = Object.hasOwn(config, key) ? config[key] : fallback;
    if (!Number.isInteger(value) || value < 1024 || value > 65535)
      throw new Error(`${key} must be an integer port from 1024 through 65535.`);
    macros[name] = String(value);
  }
  return Object.fromEntries(names.map(name => {
    const source = readFileSync(new URL(name + '.in', templateDir), 'utf8');
    const result = source.replace(/@@([A-Z_]+)@@/g, (_, key) => {
      if (!Object.hasOwn(macros, key)) throw new Error(`Unknown macro ${key} in ${name}.`);
      return macros[key];
    });
    if (result.includes('@@')) throw new Error(`Incomplete template ${name}.`);
    return [name, result];
  }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if (process.argv.length !== 3) throw new Error('Usage: node ops/ios-react/render.mjs <config.json>');
  const config = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const output = render(config);
  // Refuse to overwrite any existing nginx configurations. The operator opts
  // in to the server and http-scope includes as a separate step.
  mkdirSync(config.configDir, { mode: 0o750 });
  mkdirSync(join(config.configDir, 'upstream-cors'), { mode: 0o750 });
  for (const [name, text] of Object.entries(output)) {
    const destination = join(config.configDir, name);
    if (dirname(destination) !== config.configDir &&
        dirname(destination) !== join(config.configDir, 'upstream-cors')) throw new Error('Unexpected template path.');
    writeFileSync(destination, text, { flag: 'wx', mode: 0o644 });
  }
  console.log(`Rendered ${Object.keys(output).length} inactive snippets into ${config.configDir}`);
}
