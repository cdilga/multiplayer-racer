#!/usr/bin/env bash
set -euo pipefail
tag=$(git rev-parse --short=12 HEAD)
if [[ $GITHUB_REF == refs/heads/main ]]; then
    export DOCKER_CONFIG
    DOCKER_CONFIG=$(mktemp -d)
    trap 'rm -rf "$DOCKER_CONFIG"' EXIT
    printf '%s\n' "$REGISTRY_PUSH_TOKEN" | docker login "${IMAGE%%/*}" -u cdilga --password-stdin
fi

# The runtime build stamp is set by the deployer. Reuse a verified build only
# while every Docker input is identical, even when an intervening push failed.
inputs=(docker/jj-server.Dockerfile .dockerignore rust-toolchain.toml Cargo.toml Cargo.lock deny.toml crates vendor assets maps scenarios scripts/build-host-wasm.sh web art tools/audio/cues-playtest1.tsv)
dockerfile=docker/jj-server.Dockerfile
if [[ -f web/chaos/main.ts && -f crates/jj-chaos/Cargo.toml ]]; then
    dockerfile=docker/jj-chaos.Dockerfile
    inputs=("$dockerfile" "$dockerfile.dockerignore" docker/chaos.Caddyfile rust-toolchain.toml
        Cargo.toml Cargo.lock crates/jj-chaos scripts/chaos-wasm.sh web/chaos
        web/{package.json,package-lock.json} web/{host,shared,controller,landing}/package.json)
    echo "game=chaos" >> "$GITHUB_OUTPUT"
fi
reused=false
if [[ $GITHUB_REF == refs/heads/main ]]; then
    for commit in $(git rev-list --first-parent --max-count=8 HEAD); do
        git diff --quiet "$commit" HEAD -- "${inputs[@]}" || break
        candidate="$IMAGE:${commit:0:12}"
        if docker image inspect "$candidate" >/dev/null 2>&1 || docker pull -q "$candidate" 2>/dev/null; then
            docker tag "$candidate" "$IMAGE:$tag"
            reused=true
            break
        fi
    done
fi
if [[ $reused == false ]]; then
    build_args=()
    if [[ $dockerfile == docker/jj-server.Dockerfile ]]; then
        command -v git-lfs >/dev/null || (apt-get update -qq && apt-get install -y -qq git-lfs)
        git lfs pull --include "art/**,assets/**"
        build_args+=(--build-arg "JJ_BUILD=$tag")
    fi
    DOCKER_BUILDKIT=1 docker build -f "$dockerfile" "${build_args[@]}" -t "$IMAGE:$tag" .
fi
[[ $(docker inspect -f '{{.Config.User}}' "$IMAGE:$tag") == 10001 ]]
if [[ $GITHUB_REF == refs/heads/main ]]; then
    docker push -q "$IMAGE:$tag"
fi
