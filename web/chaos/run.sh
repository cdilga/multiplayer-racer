#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
cargo build --locked --release --target wasm32-unknown-unknown -p jj-chaos
target=$(cargo metadata --format-version 1 --no-deps | node -pe 'JSON.parse(require("fs").readFileSync(0)).target_directory')
wasm-bindgen --target web --out-dir web/chaos/pkg "$target/wasm32-unknown-unknown/release/jj_chaos.wasm"
cd web/chaos
exec node ../node_modules/vite/bin/vite.js "$@"
