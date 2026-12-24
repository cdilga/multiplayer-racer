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
COPY assets/profiles/input.json assets/profiles/
COPY scripts/chaos-wasm.sh scripts/
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,target=/src/target,sharing=locked \
    cargo test --locked -p jj-chaos \
 && scripts/chaos-wasm.sh release \
 && cargo build --locked --release -p jj-server --bin jj-server \
 && cargo build --locked --release --target wasm32-unknown-unknown -p jj-wasm-input \
 && wasm-bindgen --target web --out-dir web/controller/src/pkg /src/target/wasm32-unknown-unknown/release/jj_wasm_input.wasm \
 && cp /src/target/release/jj-server /usr/local/bin/jj-server

FROM node AS web
WORKDIR /app/web
COPY web ./
COPY art/ui /app/art/ui
COPY art/vehicles /app/art/vehicles
COPY assets/promo /app/assets/promo
COPY assets/profiles /app/assets/profiles
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY --from=wasm /src/web/chaos/pkg chaos/pkg
COPY --from=wasm /src/web/controller/src/pkg controller/src/pkg
RUN node node_modules/typescript/bin/tsc --ignoreConfig --noEmit --strict --skipLibCheck --target ES2024 \
      --module ESNext --moduleResolution bundler --lib ES2024,DOM,DOM.Iterable \
      --resolveJsonModule --types vite/client,node chaos/main.ts controller/src/main.ts \
 && node node_modules/typescript/bin/tsc --ignoreConfig --noEmit --strict --skipLibCheck --target ES2024 \
      --module ESNext --moduleResolution bundler --lib ES2024,DOM,WebWorker \
      --resolveJsonModule --types vite/client,node chaos/sim.worker.ts \
 && JJ_CHAOS_PARTY=1 JJ_COMMIT=chaos node node_modules/vite/bin/vite.js build \
 && printf '{"game":"chaos"}\n' > dist/assets/chaos-build.json

FROM debian:trixie-slim
WORKDIR /app
COPY --from=wasm /usr/local/bin/jj-server /app/jj-server
COPY --from=web /app/web/dist /app/web
ENV JJ_BIND=0.0.0.0:8080 JJ_DIST=/app/web JJ_BASE_PATH=/ JJ_BUILD=dev JJ_REALM=preview
USER 10001
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s CMD ["/app/jj-server", "--healthcheck"]
ENTRYPOINT ["/app/jj-server"]
