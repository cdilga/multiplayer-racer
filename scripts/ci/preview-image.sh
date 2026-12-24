#!/usr/bin/env bash
set -euo pipefail
tag=$(git rev-parse --short=12 HEAD)
if [[ $GITHUB_REF == refs/heads/main ]]; then
    export DOCKER_CONFIG
    DOCKER_CONFIG=$(mktemp -d)
    trap 'rm -rf "$DOCKER_CONFIG"' EXIT
    printf '%s\n' "$REGISTRY_PUSH_TOKEN" | docker login "${IMAGE%%/*}" -u cdilga --password-stdin
fi

# The build stamp comes from the deployer's environment. A docs-only commit
# can reuse its parent's tested image when all game inputs match.
dockerfile=docker/jj-chaos.Dockerfile
inputs=("$dockerfile" "$dockerfile.dockerignore" rust-toolchain.toml Cargo.toml Cargo.lock
    crates vendor scripts/chaos-wasm.sh web/chaos web/shared web/controller web/landing web/public
    web/{package.json,package-lock.json,vite.config.ts,host} art/ui art/vehicles assets/promo assets/profiles)
if [[ $GITHUB_REF == refs/heads/main ]]; then
    if git rev-parse -q --verify HEAD^ >/dev/null && git diff --quiet HEAD^ HEAD -- "${inputs[@]}"; then
        parent="$IMAGE:$(git rev-parse --short=12 HEAD^)"
        if docker image inspect "$parent" >/dev/null 2>&1 || docker pull -q "$parent" 2>/dev/null; then
            docker tag "$parent" "$IMAGE:$tag"
            docker push -q "$IMAGE:$tag"
            exit 0
        fi
    fi
fi
git lfs pull --include "art/ui/brand/**,art/vehicles/*/*.lod?.glb,assets/promo/**"
DOCKER_BUILDKIT=1 docker build -f "$dockerfile" -t "$IMAGE:$tag" .
[[ $(docker inspect -f '{{.Config.User}}' "$IMAGE:$tag") == 10001 ]]
if [[ $GITHUB_REF == refs/heads/main ]]; then
    docker push -q "$IMAGE:$tag"
fi
