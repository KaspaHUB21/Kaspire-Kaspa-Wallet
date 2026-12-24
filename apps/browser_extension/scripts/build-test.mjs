import { build as esbuild } from "esbuild";
import { mkdir, rename, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
const build = (options) => esbuild({...options,external:[...(options.external??[]),'@kronsdk/kron-sdk/wasm']});

const cargoTargetDir = process.env.CARGO_TARGET_DIR
  ? resolve(process.env.CARGO_TARGET_DIR)
  : resolve("../../target");

await rm("tests/generated", { recursive: true, force: true });
await mkdir("tests/generated/wasm", { recursive: true });
execFileSync(process.execPath,['scripts/build-pool-core.mjs','tests/generated/trestly'],{stdio:'inherit'});
for(const entry of ['background/state','background/nativeSwapResponse','background/nativeSwapJournal','background/nativeSwapBackup','ui/nativeSwap'])await build({entryPoints:[`src/${entry}.ts`],outfile:`tests/generated/${entry.split('/').at(-1)}.mjs`,bundle:true,format:'esm',platform:'node',target:'node20'});
await build({entryPoints:["src/shared/psktTokenReview.ts"],outfile:"tests/generated/psktTokenReview.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
execFileSync(process.execPath,['scripts/build-dex-engine.mjs'],{stdio:'inherit'});
for(const entry of ['background/kcc20Kascov','background/dexEngine','shared/publicCrypto','ui/dexPresentation'])await build({entryPoints:[`src/${entry}.ts`],outfile:`tests/generated/${entry.split('/').at(-1)}.mjs`,bundle:true,format:'esm',platform:'node',target:'node20'});
for(const entry of ['shared/activityFeed','shared/walletPage','background/activity','background/sidePanelApprovals'])await build({entryPoints:[`src/${entry}.ts`],outfile:`tests/generated/${entry.split('/').at(-1)}.mjs`,bundle:true,format:'esm',platform:'node',target:'node20'});
await build({entryPoints:["src/background/kasseal.ts"],outfile:"tests/generated/kasseal.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/shared/kcc20Metadata.ts"],outfile:"tests/generated/kcc20Metadata.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/shared/operationDeadline.ts"],outfile:"tests/generated/operationDeadline.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/shared/kcc20Compound.ts"],outfile:"tests/generated/kcc20Compound.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/shared/kcc20Plan.ts"],outfile:"tests/generated/kcc20Plan.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/shared/kcc20Abort.ts"],outfile:"tests/generated/kcc20Abort.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/background/standardKcc20.ts"],outfile:"tests/generated/standardKcc20.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/background/secretInputs.ts"],outfile:"tests/generated/secretInputs.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/shared/nexusListings.ts"],outfile:"tests/generated/nexusListings.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/background/kronDex.ts"],outfile:"tests/generated/kronDex.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/background/kronHoldings.ts"],outfile:"tests/generated/kronHoldings.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/background/nexus.ts"],outfile:"tests/generated/nexus.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/background/dotk.ts"],outfile:"tests/generated/dotk.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/shared/assetPresentation.ts"],outfile:"tests/generated/assetPresentation.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/shared/protocol.ts"],outfile:"tests/generated/protocol.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/shared/tokenAmount.ts"],outfile:"tests/generated/tokenAmount.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/background/api.ts"],outfile:"tests/generated/api.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/background/krc721Reads.ts"],outfile:"tests/generated/krc721Reads.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/background/kasparocket.ts"],outfile:"tests/generated/kasparocket.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
await build({entryPoints:["src/background/rocketSwaps.ts"],outfile:"tests/generated/rocketSwaps.mjs",bundle:true,format:"esm",platform:"node",target:"node20"});
execFileSync("cargo",["build","--locked","--release","--lib","-p","kaspa_secure_core","--target","wasm32-unknown-unknown"],{cwd:"../..",stdio:"inherit"});
execFileSync("/root/.cargo/bin/wasm-bindgen",[resolve(cargoTargetDir,"wasm32-unknown-unknown/release/kaspa_secure_core.wasm"),"--target","web","--out-dir","tests/generated/wasm","--no-typescript"],{stdio:"inherit"});
await rename("tests/generated/wasm/kaspa_secure_core.js","tests/generated/wasm/kaspa_secure_core.mjs");
for (const entry of ["background/dotkMarket", "shared/dotkMarketPolicy"]) {
  await build({entryPoints:[`src/${entry}.ts`],outfile:`tests/generated/${entry.split('/').at(-1)}.mjs`,
    bundle:true,format:"esm",platform:"node",target:"node20",alias:{"kaspire-wasm":resolve("tests/generated/wasm/kaspa_secure_core.mjs")}});
}
await build({entryPoints:["src/background/vault.ts"],outfile:"tests/generated/vault.mjs",bundle:true,format:"esm",platform:"node",target:"node20",alias:{"kaspire-wasm":resolve("tests/generated/wasm/kaspa_secure_core.mjs")}});
await build({entryPoints:["src/background/covenantVaults.ts"],outfile:"tests/generated/covenantVaults.mjs",bundle:true,format:"esm",platform:"node",target:"node20",plugins:[{name:"shared-test-wasm-instance",setup(builder){
  builder.onResolve({filter:/^kaspire-wasm$/},()=>({path:"./wasm/kaspa_secure_core.mjs",external:true}));
}}]});
await build({entryPoints:["src/background/p2sh.ts"],outfile:"tests/generated/p2sh.mjs",bundle:true,format:"esm",platform:"node",target:"node20",alias:{"kaspire-wasm":resolve("tests/generated/wasm/kaspa_secure_core.mjs")}});
await build({entryPoints:["src/background/nftMarket.ts"],outfile:"tests/generated/nftMarket.mjs",bundle:true,format:"esm",platform:"node",target:"node20",alias:{"kaspire-wasm":resolve("tests/generated/wasm/kaspa_secure_core.mjs")}});
