#!/bin/sh
set -eu
export KASPACOM_KEY_FILE="$CREDENTIALS_DIRECTORY/api-key"
export KASPACOM_ESCROW_PILOT_FILE="$CREDENTIALS_DIRECTORY/escrow.json"
exec /opt/node-v22.23.1/bin/node /srv/kaspire/kaspacom-escrow-public/kaspacom-market-server.mjs
