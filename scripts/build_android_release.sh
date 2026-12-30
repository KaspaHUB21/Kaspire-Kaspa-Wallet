#!/usr/bin/env bash
set -euo pipefail
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
client_configuration="${KASPIRE_ANDROID_CLIENT_CONFIGURATION:-/srv/kaspire/release-signing/android-public-clients.json}"
flutter_binary="${KASPIRE_FLUTTER_BINARY:-/srv/kaspire/toolchains/flutter/bin/flutter}"
genesis_zero_source="${KASPIRE_GENESIS_ZERO_UPSTREAM:?Set KASPIRE_GENESIS_ZERO_UPSTREAM to the pinned Genesis Zero source tree}"

python3 "$project_root/scripts/android_release_config.py" check --configuration "$client_configuration"
python3 "$project_root/scripts/android_release_config.py" check-mainnet
cd "$project_root/apps/mobile_flutter"
genesis_stage=$(mktemp -d)
trap 'rm -f -- "$genesis_stage"/bundle/{programs.mjs,kaspa.mjs,kaspa_bg.wasm,LICENSE.txt,market-port.mjs,reference.mjs,build.mjs,marketplace.mjs}; rmdir -- "$genesis_stage"/bundle "$genesis_stage" 2>/dev/null || true' EXIT
node tool/build_genesis_zero_program_runtime.mjs "$genesis_zero_source" "$genesis_stage/bundle"
install -d android/app/src/main/assets/genesis
install -m0644 "$genesis_stage"/bundle/* android/app/src/main/assets/genesis/
install -m0644 tool/genesis_zero_program_host.html android/app/src/main/assets/genesis/index.html
install -m0644 tool/genesis_zero_program_host.mjs android/app/src/main/assets/genesis/host.mjs
"$flutter_binary" build apk --release --no-pub \
    --target-platform android-arm,android-arm64 \
    --dart-define-from-file="$client_configuration" \
    --dart-define=KASPIRE_ANDROID_OTS_TN10=true \
    --dart-define=KASPIRE_ANDROID_GENESIS_ZERO_TN10=true \
    --dart-define=KASPIRE_ANDROID_DAGDEX_TN10=true "$@"
python3 "$project_root/scripts/android_release_config.py" verify-apk \
    --configuration "$client_configuration" \
    --apk "$project_root/apps/mobile_flutter/build/app/outputs/flutter-apk/app-release.apk"
