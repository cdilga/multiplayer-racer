# syntax=docker/dockerfile:1.7
ARG NODE_VERSION=26.10.0
ARG RUST_VERSION=1.99.0
FROM jj-ci:d161a07c0df4 AS tools
FROM node:${NODE_VERSION}-trixie-slim AS node
FROM rust:${RUST_VERSION}-slim-trixie AS wasm
COPY --from=tools /usr/local/bin/wasm-bindgen /usr/local/bin/
RUN rustup target add wasm32-unknown-unknown
WORKDIR /src
ENV CARGO_TARGET_DIR=/src/target
COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
COPY crates crates
COPY vendor vendor
COPY scripts/chaos-wasm.sh scripts/
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,target=/src/target,sharing=locked \
    cargo test --locked -p jj-chaos && scripts/chaos-wasm.sh release

FROM node AS web
WORKDIR /app/web
COPY web ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY --from=wasm /src/web/chaos/pkg chaos/pkg
WORKDIR /app/web/chaos
RUN node ../node_modules/typescript/bin/tsc --ignoreConfig --noEmit --strict --skipLibCheck --target ES2024 \
      --module ESNext --moduleResolution bundler --lib ES2024,DOM,WebWorker main.ts sim.worker.ts \
 && node ../node_modules/vite/bin/vite.js build

FROM caddy:2.11.4-alpine
# The upstream binary carries a low-port file capability. Copy it without
# extended attributes so it can exec with every capability dropped on 8080.
RUN cp /usr/bin/caddy /usr/local/bin/chaos-http
COPY docker/chaos.Caddyfile /etc/caddy/Caddyfile
COPY --from=web /app/web/chaos/dist /srv/game
ENV JJ_BASE_PATH=/ JJ_BUILD=dev JJ_REALM=preview
USER 10001
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s CMD wget -q -O /dev/null "http://127.0.0.1:8080${JJ_BASE_PATH}healthz"
ENTRYPOINT ["/usr/local/bin/chaos-http"]
CMD ["run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
