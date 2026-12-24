#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
profile=dev
[[ ${1:-} == build ]] && profile=release
scripts/chaos-wasm.sh "$profile"
cd web/chaos
exec node ../node_modules/vite/bin/vite.js "$@"
