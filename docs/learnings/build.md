# Build and toolchain learnings (append-only)

## 2026-10-03 · RCH 2.1.15 silently builds on the Mac when every worker declares an `os` (P1-F01)

- **Symptom:** `rch exec -- cargo check --workspace` "succeeds" in under a second and `rch status` shows
  `Builds: 0 total` plus `local fallback build(s) … no admissible workers: os_gate_excluded=1
  required_os=none`. The command ran on the Mac, not devbox.
- **Cause:** rch 2.1.15 admits a worker that declares `os = "…"` in `~/.config/rch/workers.toml` only for
  commands that target that OS; plain `cargo check/test` is "unqualified", and devbox is our only worker
  and is tagged `os = "linux"`. Passing `--target x86_64-unknown-linux-gnu` doesn't qualify the command.
- **Check before trusting a receipt:** `rch status | grep -i fallback` after the run. A receipt that claims
  RCH must name the worker.
- **Fix (owner, shared config):** remove the `os` line from the devbox worker (or add an untagged worker)
  and restart the daemon. Until then, build one crate at a time on the Mac (`cargo … -p <crate>`), never the
  whole workspace.

## 2026-10-03 · dcg blocks `>` redirects to computed paths

- `cat > "$VAR"` and loops writing `web/$p/…` are blocked by dcg (`redirect-truncate-dynamic-path`). Write
  files with the Write tool or a Python script, and redirect only to literal paths.

## 2026-10-03 · Playwright's browser revision must match the installed browsers (P1-U01)

- Root tooling pinned Playwright 1.57 (Chromium build 1200) while the Mac only had build 1234 (Playwright
  1.62.1). `npx playwright install chromium` then hung for over 10 minutes and left a 428 KB stub
  `chromium-1200/` folder. The fix was to move root Playwright to 1.62.1, matching what was installed.
- Check with `ls ~/Library/Caches/ms-playwright/` before installing: the browser folder's number must match
  the version's `playwright-core/browsers.json`.

## 2026-10-03 · Push LFS objects before the branch

- GitHub declines a push (`pre-receive hook declined`) whose commits reference LFS objects it doesn't have yet. Run
  `git lfs push --all origin <branch>` first, then `git push`.

## 2026-10-03 · RCH: don't `rch daemon start` while launchd runs the daemon; eris needs the canonical-root wrapper

- `rch daemon restart --drain` killed by a timeout leaves admission paused ("restart remediation is active");
  `rch daemon reload` doesn't clear it, and a plain restart is refused by the admission barrier even when nothing
  is in flight. `rch daemon restart -y --force` with no builds running stops it cleanly.
- The Mac's daemon is a launchd agent (`com.rch.daemon`, KeepAlive). Running `rch daemon start` beside it starts
  a second `rchd`, which fails and unlinks the live socket: `rch status` then says the socket is missing while
  `rchd` is running. Fix: `launchctl kickstart -k gui/$(id -u)/com.rch.daemon`, and never `rch daemon start` here.
- A worker fails the hard preflight `canonical_missing` unless rch-wkr's canonical root exists on it (default
  `/data/projects` + `/dp`). eris uses a wrapper at `~/.local/bin/rch-wkr` that exports
  `RCH_WKR_CANONICAL_ROOT=/Users/cdilga/Documents/dev` (re-install it after `rch workers deploy-binary`), then
  `rch workers probe eris` refreshes the cached result. devbox drops to 0 slots under disk pressure (< ~8% free).

## 2026-10-03 · RCH and WASM tests (P1-M01)

- `rch exec -- cargo run …` succeeds remotely but exits **102** (RCH-E327): it brings Linux binaries back to an aarch64
  Mac and flags them. The program's own output is above the error. For a one-off run use
  `RCH_ALLOW_FOREIGN_ARTIFACTS=1`; tests (`cargo test`) aren't affected.
- `wasm-bindgen-test-runner` writes CommonJS glue into `$TMPDIR`. RCH sets `TMPDIR` inside the repo, and the root
  `package.json` says `"type": "module"`, so Node loads the glue as ESM and dies ("exports is not defined"). The WASM test
  runner is `scripts/wasm-test-runner.sh` (`.cargo/config.toml`), which runs it with `TMPDIR=/tmp`.
- cargo-deny (P1-M01): `scripts/ci/deny.sh | tail -1` hides deny's exit code in a shell chain; check `${PIPESTATUS[0]}` or run it bare. deny.toml lists the real targets, since an emscripten-only optional Tokio otherwise fails the ban.
- Staging `Cargo.lock` by hand (P1-V01): leaving out another agent's dev-dependency line isn't enough; their manifest
  edits add lines too (a `jj-types` dep under `jj-wasm-input`), and a lock that doesn't match the committed manifests
  fails CI's `--locked` at the first step. Check the staged tree before committing: export the index's manifests and lock
  (`git checkout-index --prefix=<scratch>/ Cargo.toml Cargo.lock rust-toolchain.toml` plus `crates/`) and run
  `cargo metadata --locked --offline` there.
- `cargo test -q --target wasm32-unknown-unknown` passes `--quiet` to `wasm-bindgen-test-runner`, which rejects it; run
  the WASM tests without `-q`.
- `rch exec -- cargo run …` returns the program's stdout on stderr (mixed with RCH's logs) and pulls the worker's Linux
  binaries into the local `target/debug/`, where a later local `cargo run` can find them fresh and fail with an exec
  format error. Extract the output from stderr, and delete a pulled binary (`file target/debug/jj`) before running locally.
- Two builds of one wasm crate (P1-F05b): `cargo build -p jj-wasm-host` and `… --features testing` both write
  `target/wasm32-unknown-unknown/<profile>/jj_wasm_host.wasm`, so run wasm-bindgen after each build, before the next
  overwrites it (`scripts/build-host-wasm.sh`). `--out-name` gives the testing build distinct file names, which the vite
  config uses to route it under `dist/test/`.
- Vite (8, rolldown) names a dynamically imported chunk, a `new Worker(new URL(…))` worker and the worker's
  `new URL('*.wasm', import.meta.url)` asset after their source files. `web/vite.config.ts` sends anything whose name
  contains `testing` to `test/` through `entryFileNames`, `chunkFileNames` and `assetFileNames`, in both
  `build.rollupOptions.output` and `worker.rollupOptions.output`. `scripts/ci/bundle-check.mjs` catches a slip.
- The worker guard hook (`.claude/hooks/worker-guard.sh`) matches the text `cargo … --workspace` anywhere in a Bash
  command, heredoc bodies included. Write files that mention it (CI YAML, scripts) with the Write tool instead.
- Emulating pads in Playwright (P1-C05): `Object.defineProperty(navigator, 'getGamepads', { value: () => pads })` in an
  init script, plus `gamepadconnected`/`gamepaddisconnected` events built as `new Event(type)` with
  `Object.defineProperty(e, 'gamepad', { value: pad })`. Plain assignment to `navigator.getGamepads` doesn't stick.
  Pad objects need `index`, `connected`, `mapping: 'standard'`, `axes` and `buttons[{pressed, value}]`. The Gamepad
  API's stick y is negative up, so flip it.
- `1 << 31` in JS is negative (int32). A wasm-bindgen `u32` parameter still receives the bit pattern (`LOCAL_UNAVAILABLE`
  arrives as 0x8000_0000), but don't compare it with `>` in JS.
- Two clocks: main's and a worker's `performance.now()` have different origins. Ages across them use
  `performance.timeOrigin + performance.now()` on both sides.

## 2026-10-07 · A new crate dependency needs `Cargo.lock` in the same commit (P1-C02)

- **Symptom:** CI (`--locked`) and `scripts/remote/eris.sh` builds fail right after a push that added a dependency to a
  crate's `Cargo.toml`; an unlocked build on eris rewrites its clone's `Cargo.lock`, and eris.sh then refuses to run
  ("eris's clone has local changes").
- **Fix:** commit `Cargo.lock` with the manifest change (`git commit -- … Cargo.lock`); build on eris with `--locked`.
  If the clone is already dirty, `git stash push -- Cargo.lock` there (never discard), then push the lock from the Mac.

## 2026-10-12 · RCH must fail closed for workspace builds on the Mac

- An explicit `rch exec` can still fall back to local Cargo when no worker is admissible. Set
  `RCH_REQUIRE_REMOTE=1` for workspace builds/tests and inspect the worker receipt, rather than assuming the wrapper
  proves offloading. A roof validation run accidentally started locally; it was stopped and rerun on eris with the
  requirement enabled. Retryable exit 103 means wait for the worker, not rerun Cargo locally.

## 2026-10-17 · eris journeys run whatever host wasm was built last (br-b2sv)

- **Symptom:** every journey on eris times out waiting for the host's Lobby, in Chromium and WebKit, with no page
  errors: the page loads the testing worker and its wasm, then `client.start` never resolves and `__jjNet` never appears.
  The same journey passes on the Mac.
- **Cause:** `web/host/src/{worker,testing}/pkg` and `web/controller/src/pkg` are git-ignored build output, and neither
  `scripts/remote/eris.sh` nor the journeys rebuild them. After a sim or profile change (here the bike variant in
  7058ebb7), eris's pkg from an earlier run no longer matches the pushed tree.
- **Fix:** start a browser run on eris with `scripts/build-host-wasm.sh` when the sim, profiles or roster changed since the
  last build there.

## RCH on eris: /tmp cleanup breaks the cargo cache (2026-11-09, br-8h3u.18)

eris's systemd-tmpfiles ages out files in /tmp after 10 days (`q /tmp 1777 root root 10d`), and RCH keeps its cargo
registry at `/tmp/rch-cargo-cache-eris`. Old extracted crates lose their source files but keep `.cargo-ok`, so cargo
fails with "failed to parse manifest ... no targets specified" (247 of 787 crates on 2026-11-09). Fix at the time: move
`/tmp/rch-cargo-cache-eris/registry/src/index.crates.io-*` aside (a literal /tmp path; dcg blocks `rm -rf` and
variable paths) and cargo re-extracts. Durable fix (owner, root on eris): a tmpfiles exclusion such as
`x /tmp/rch-*` in `/etc/tmpfiles.d/rch.conf`, or RCH's cache outside /tmp. Also: `ssh eris` (LAN) can time out while
`ssh eris-remote` works; RCH doesn't forward env vars, so use `rch exec -- env JJ_SEEDS=30 cargo ...`.

## 2026-12-14 · RCH says "all workers unreachable" while eris answers ssh (br-654o.1)

- `rch status` showed eris offline ("Health probe failed ... after retrying without ControlMaster") and devbox's circuit
  open, while `ssh eris-remote` and `rch workers probe --all` both reached eris. `rch workers enable eris`, then about
  20 s, brought it back (posture "degraded", 1 of 2 healthy). No daemon restart.
- RCH runs one job per project at a time: a second `rch exec` while one is running is refused ("no admissible workers:
  active_project_exclusion=1") and, with local fallback off, exits 1 in under a second. Queue them yourself.
- `cargo test` stops at the first failing test binary; `--no-fail-fast` lists every fixture a sim change moved in one
  run.
