# CI and previews

Run `scripts/dev.sh` to drive Copper Creek at `http://localhost:5173/`. Vite
applies web edits as you save them. Rust edits rebuild only `jj-chaos` incrementally
and reload the game after WASM generation succeeds. The first run installs web
dependencies and needs the pinned Rust toolchain and `wasm-bindgen`.

Run `scripts/push.sh`. Gitea builds and typechecks the game and runs focused tests in
parallel. On main the same run publishes the image by digest and races it in a browser
through the public edge. A passing smoke makes the build playable on
[the preview index](https://jammers-preview.dilger.dev/). The gate aims for five minutes.
The Gitea run shows which step failed.

Full journey, Rust scenario, GPU and soak suites run nightly. Use the corresponding
workflow dispatch to run them on demand. They never gate preview publication.

Use `scripts/promote.sh` for production promotion, or supply a playable preview ID.
