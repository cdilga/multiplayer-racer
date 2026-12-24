#!/usr/bin/env bash
set -euo pipefail
before=$(node -p 'require(process.env.GITHUB_EVENT_PATH).before || ""')
changed() {
    [[ -z $before ]] || ! git cat-file -e "$before^{commit}" 2>/dev/null ||
        ! git diff --quiet "$before" HEAD -- "$@"
}

# The image tests jj-chaos and typechecks the game before its bundle is built.
if changed infra/previews; then
    python3 -m unittest discover -s infra/previews/tests -q
fi
if changed .gitea/workflows scripts/ci/check-deploy-secrets.sh; then
    scripts/ci/check-deploy-secrets.sh
fi
