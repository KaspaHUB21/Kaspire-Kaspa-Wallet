import {defineConfig} from 'vite';
import {fileURLToPath, URL} from 'node:url';
import {readFileSync} from 'node:fs';
const identity=JSON.parse(readFileSync(new URL('./generated/core/identity.json',import.meta.url),'utf8'));
const trestly=JSON.parse(readFileSync(new URL('./generated/trestly/identity.json',import.meta.url),'utf8'));
const {version}=JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8'));
if(!/^[a-f0-9]{64}$/.test(identity.wasmSha256))throw Error('Build the verified signing core first.');
if(!/^[a-f0-9]{64}$/.test(trestly.wasmSha256)||trestly.profile!=='trestly-mainnet-v2')throw Error('Build the verified native swap core first.');
export default defineConfig({
  base:'/',
  resolve:{alias:{'kaspire-wasm':fileURLToPath(new URL('./generated/core/kaspa_secure_core.js',import.meta.url)),'kaspire-wasm-bytes':fileURLToPath(new URL('./generated/core/kaspa_secure_core_bg.wasm',import.meta.url))+'?url','kaspire-trestly-wasm':fileURLToPath(new URL('./generated/trestly/trestly_web_core.js',import.meta.url)),'kaspire-trestly-bytes':fileURLToPath(new URL('./generated/trestly/trestly_web_core_bg.wasm',import.meta.url))+'?url'}},
  build:{target:'safari16.4',manifest:true,sourcemap:false,assetsInlineLimit:0,chunkSizeWarningLimit:1000},
  worker:{format:'es'},server:{host:'127.0.0.1',strictPort:true},
  define:{__PWA_VERSION__:JSON.stringify(version),KASPIRE_WASM_SHA256:JSON.stringify(identity.wasmSha256),KASPIRE_TRESTLY_WASM_SHA256:JSON.stringify(trestly.wasmSha256)}
});
