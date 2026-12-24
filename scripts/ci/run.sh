#!/usr/bin/env bash
set -euo pipefail
workflow=ci.yml
case "${1:-}" in
  --full) workflow=nightly.yml ;;
  "") ;;
  *) echo "usage: scripts/ci/run.sh [--full]" >&2; exit 2 ;;
esac
tea api --login gitea-lan -X POST "/repos/cdilga/multiplayer-racer/actions/workflows/$workflow/dispatches" \
    -d '{"ref":"main"}' >/dev/null
echo "dispatched $workflow on main"
