#!/usr/bin/env bash
# Deploy secrets stay on the jammers-deploy runner, including the main fast gate's preview job.
set -euo pipefail
cd "$(dirname "$0")/../.."
ALLOWED="REGISTRY_PUSH_TOKEN"
rc=0
for f in .gitea/workflows/*.yml .gitea/workflows/*.yaml; do
  [ -e "$f" ] || continue
  name=$(basename "$f")
  used=$(grep -o 'secrets\.[A-Za-z0-9_]*' "$f" | sed 's/secrets\.//' | sort -u || true)
  if [[ $name == deploy-*.yml ]]; then
    bad=$(grep -E '^\s*runs-on:' "$f" | grep -v 'runs-on: jammers-deploy\s*$' || true)
    [ -z "$bad" ] || { echo "check-deploy-secrets: $f is a deploy workflow but runs elsewhere: $bad"; rc=1; }
    continue
  fi
  if [[ $name == ci.yml ]]; then
    runners=$(awk '/^    runs-on:/{print $2}' "$f")
    [[ $runners == jammers-deploy ]] || { echo "check-deploy-secrets: $f must use jammers-deploy"; exit 1; }
    awk '
      /^      - name:/ { main=0 }
      /^        if: github.ref == / && /refs\/heads\/main/ { main=1 }
      /secrets\./ && !/secrets\.REGISTRY_PUSH_TOKEN/ && !main { bad=1 }
      END { exit bad }
    ' "$f"
    continue
  fi
  for s in $used; do
    [[ " $ALLOWED " == *" $s "* ]] || { echo "check-deploy-secrets: $f references secrets.$s (deploy secrets belong to deploy-*.yml only)"; rc=1; }
  done
done
exit $rc
