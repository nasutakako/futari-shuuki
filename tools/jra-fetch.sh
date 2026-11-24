#!/usr/bin/env bash
# クラウド環境（プロキシ経由）でも動くように環境変数を設定して jra-fetch.mjs を実行する
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -n "${HTTPS_PROXY:-${https_proxy:-}}" ]; then export NODE_USE_ENV_PROXY=1; fi
if [ -f /root/.ccr/ca-bundle.crt ]; then export NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt; fi
exec node --no-warnings "$DIR/jra-fetch.mjs" "$@"
