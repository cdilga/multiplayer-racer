#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
profile=${1:-dev}
case "$profile" in
    dev) artifact=debug ;;
    release) artifact=release ;;
    *) echo "usage: scripts/chaos-wasm.sh [dev|release]" >&2; exit 2 ;;
esac
export CARGO_INCREMENTAL=${CARGO_INCREMENTAL:-1}
export CARGO_PROFILE_DEV_OPT_LEVEL=${CARGO_PROFILE_DEV_OPT_LEVEL:-1}
cargo build --locked -p jj-chaos --lib --target wasm32-unknown-unknown --profile "$profile"
target_dir=${CARGO_TARGET_DIR:-$(cargo metadata --locked --no-deps --format-version 1 |
    node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).target_directory')}
module="$target_dir/wasm32-unknown-unknown/$artifact/jj_chaos.wasm"
wasm-bindgen --target web --out-dir web/chaos/pkg "$module"
