#!/usr/bin/env bash
set -euo pipefail
# Use the newest successful fast run on this branch. Changes from failed or
# superseded pushes stay in the diff. With no verified ancestor, test broadly.
event_before=$(node -p 'require(process.env.GITHUB_EVENT_PATH).before || ""')
base=$(node --input-type=module <<'JS'
const repo = process.env.GITHUB_REPOSITORY;
const branch = process.env.GITHUB_REF.replace('refs/heads/', '');
const url = new URL(`/api/v1/repos/${repo}/actions/workflows/ci.yml/runs`, process.env.GITHUB_SERVER_URL);
url.search = new URLSearchParams({ branch, status: 'success', limit: 30 });
const res = await fetch(url, { headers: { Authorization: `token ${process.env.GITEA_TOKEN}` }, signal: AbortSignal.timeout(10_000) });
if (!res.ok) throw Error(`CI runs: HTTP ${res.status}`);
const { workflow_runs: runs } = await res.json();
process.stdout.write(runs.find(r => r.conclusion === 'success' && r.head_branch === branch &&
  r.id !== Number(process.env.GITHUB_RUN_ID))?.head_sha ?? '');
JS
) || base=
# Bootstrap from the parent push when this workflow is first installed.
if [[ -n $event_before ]] && git cat-file -e "$event_before^{commit}" 2>/dev/null &&
    ! git cat-file -e "$event_before:scripts/ci/fast-tests.sh" 2>/dev/null; then
    base=$event_before
fi
changed() {
    [[ -z $base ]] || ! git merge-base --is-ancestor "$base" HEAD 2>/dev/null ||
        ! git diff --quiet "$base" HEAD -- "$@"
}

if changed infra/previews scripts/ci .gitea/workflows docker; then
    scripts/ci/check-deploy-secrets.sh
    node --test scripts/ci/{native-check,fetch-web,cargo-memory,run-slot}.test.mjs
    python3 -m unittest discover -s infra/previews/tests -q
fi

# Chaos compiles and tests its own crate in the image build. Keep legacy game
# tests in the scheduled suite once the new entry point is in use.
if [[ -f web/chaos/main.ts && -f crates/jj-chaos/Cargo.toml ]]; then exit 0; fi

if changed crates vendor Cargo.toml Cargo.lock rust-toolchain.toml maps scenarios; then
    scripts/ci/toolchain.sh
    packages=()
    if ! changed vendor Cargo.toml Cargo.lock rust-toolchain.toml maps scenarios; then
        while IFS= read -r crate; do
            [[ -f crates/$crate/Cargo.toml ]] && packages+=(-p "$crate")
        done < <(git diff --name-only "$base" HEAD -- crates | cut -d/ -f2 | sort -u)
    fi
    if [[ ${#packages[@]} == 0 ]]; then packages=(--workspace); fi
    cargo nextest run --locked --lib "${packages[@]}"
fi
if changed web/host web/shared web/package.json web/package-lock.json package-lock.json; then
    npm ci --no-audit --no-fund --prefer-offline
    npm --prefix web ci --no-audit --no-fund --prefer-offline
    node --test web/host/tests/{air-camera,clusters,favourites,loop-camera,map-soup,reel-frame,reel-recorder}.test.mjs
fi
if changed web/shared/transport web/controller web/package.json web/package-lock.json; then
    node --test web/shared/transport/tests/{backoff,ice,rejoin}.test.mjs
fi
