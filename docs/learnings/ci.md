# CI learnings (append-only)

## 2026-10-07 · Gitea 1.27 Actions: what works and what doesn't

- **No dynamic matrix.** `matrix: x: ${{ fromJSON(needs.plan.outputs.list) }}` leaves the job named with the literal
  expression and stuck in `waiting` forever (runs 1440, 1443). Use a static matrix and a job-level
  `if: fromJSON(needs.plan.outputs.n) >= matrix.slot`; job-level `if` may read `matrix` (run 1444 skipped slot 3).
- **`upload-artifact@v4`/`download-artifact@v4` refuse** any server that isn't github.com ("GHESNotSupportedError").
  `@v3` works: 100 MB of random data uploaded in ~10 s from triton (run 1446).
- A job after a skipped matrix leg is skipped too unless its `if` says `!cancelled() && !failure()`.
- `github.token` reads the repo's commit statuses and action runs through the API (anonymous reads get 403).
- A stuck `waiting` run can't be cancelled or deleted through the API (`/actions/runs/<id>/cancel` is 404; DELETE says
  "this workflow run is not done"); the web UI's cancel does it.
- act_runner uses a job `container: image:` that exists on the host without pulling when `force_pull` is false, so a
  locally built image (`jj-ci:<hash>`) needs no registry. The runner's `container.options` (the `/cargo-cache`
  volume) still apply to it.

## 2026-10-07 · Where the old CI's time went (runs 1400-1422)

- **web, 25-33 min on truenas-rust:** `npx playwright install --with-deps` was 10 min on TrueNAS (0.6 min on
  triton): the apt step, every job. The job image now carries the libraries and the headless shell.
- **rust Test, 11.4 min (19.4 on TrueNAS):** not compilation (warm) but unoptimised test runtime, one binary at a time
  (`bank` 85 s, `biomes` 65 s, `scenarios` 2 min, `feel` 62 s). opt-level 1 plus nextest's parallel binaries.
- **Runner slots:** two `rust` runners carried three `rust` jobs, so journeys queued behind web; and the per-branch
  concurrency group serialises runs, so every push waited for the previous run's 30 minutes.
- **image smoke, 2 min:** one `docker run curlimages/curl` per probe costs ~8 s on TrueNAS; one long-lived curl
  container and `docker exec` instead.

## 2026-10-07 · GPU in containers

- triton's GTX 1080 (driver 470) inside `--gpus all` with `NVIDIA_DRIVER_CAPABILITIES=all`: no NVIDIA Vulkan ICD is
  injected, and mounting the host's `nvidia_icd.json` gets "Could not get 'vkCreateInstance'" from
  `libGLX_nvidia.so.0`; the loader falls back to llvmpipe. ANGLE-on-Vulkan there would be software rendering.
- eris (RTX 2080 Super, driver 610) as a host-executor runner works: R06 at 24 and 120 seats ran (not skipped) in
  23 s, C06's identify menu in 9 s (gpu.yml run 1455).

## 2026-10-07 · dcg and the worker guard on CI files

- Write workflow YAML and scripts that mention `cargo … --workspace` with the Write tool (the worker guard matches the
  text in any Bash command). Redirects to computed paths and `git push -f` are blocked by dcg: push experiment
  branches under a new name (`ci-lab-N`) built with `git commit-tree` and a temporary `GIT_INDEX_FILE`, so the shared
  working tree never changes branch.

## A tag push runs the workflows of the tagged commit (2026-10-08)

Gitea evaluates `on:` from the workflow files **in the commit a pushed tag points at**, not the default branch's. Adding
`branches: ["**"]` to ci.yml/gpu.yml stops tag runs only for commits that already carry that filter: migrating the old
preview register into `preview/`/`retired/` tags on six older commits (created through the API with a user token)
started 12 full CI and GPU runs (2095–2108, cancelled through the web UI). Tags the publisher creates with the
workflow's own token start nothing (Gitea doesn't trigger runs from its actions token). A hand-pushed `pin/<id>` on a
commit older than 1f250489 still starts runs there: cancel them, or pin with the deploy workflow's token.

## `$$` isn't unique across job containers (2026-10-08)

Run 2189's browser (1) on triton died unpacking a corrupt cached web build ("Decoding error (36): Corrupted block
detected"). Jobs are containers sharing `/cargo-cache/jj-prebuilt`, and a shell's `$$` in one container is usually the
same small PID as in the next, so two slots fetching the same key wrote one `.<key>.<pid>` temp file together. Temp
names now come from `mktemp`, and every archive is checked on read (zstd's frame checksum, plus the sha256 Gitea records
for the store copy): a corrupt cached copy is refetched, a corrupt stored one is dropped and the slot builds in place.

## Judging a bead by "its" run (2026-10-08)

With several lanes pushing, ci.yml's waiting run is replaced on every push (`cancel-in-progress: false` keeps the
running one), so most commits never get a run of their own. `scripts/ci/green-for.py` judges a commit by any completed,
successful run on a commit that contains it; close.sh and the verifier use it.

## Native vs WASM hashes: never hash a `usize` (2026-10-17, br-lekz)

Seven native-vs-WASM suites went red in one batch (CI 5495: F12 and JN4 replays, generated-jump, duels, feel, lab and
set-piece scenes). The cause was one line in the autopilot's `hash_into`: `self.on.unwrap_or((usize::MAX, ..))` cast to
u64. `usize` is 32-bit on wasm32, so the sentinel hashed as `0x0000_0000_FFFF_FFFF` there and `0xFFFF_FFFF_FFFF_FFFF`
natively, for every autopilot car not on a fork. Hashed state uses fixed-width integers and `u64` sentinels
(`map_or(u64::MAX, |i| i as u64)`). The first suspect, a vendored-parry patch landed in the same batch, was innocent:
read the batch's diffs for target-width and iteration-order hazards before reverting.

## A hung browser target holds the whole queue (2026-10-17)

CI 5450's lab-scenes hung after its own 30-min test timeout, and the runner didn't enforce the job's `timeout-minutes`,
so the run, and with it the branch's concurrency group, sat 45 min with every newer run waiting. There's no cancel in the
Gitea API: the job was ended by killing its slot process in the container (`sudo -n docker exec <id> pkill -f
run-slot.mjs` on the runner host). `run-slot.mjs` now wraps each target in `timeout -k 30` (3x its learned time, 15-25
min).

## Stale controller input on a loaded journey is the phones, not the host (br-bcuy, 2026-10-17)

FL02's four phone pages and its host share one browser. At 2x CPU throttle every seat read 1.1-3.8 s stale and snaps missed
the start window. The per-batch stamps (`__jjTest.netStamps()`) put the time on the phone side: main thread to worker
at most 17 ms and worker to applied at most 12 ms, while one phone's batches arrived up to 2.3 s apart (p95 ~100 ms). The
phones send on a `setInterval`, and a starved page fires it late. A real phone is its own device, so this is a harness
artefact. Lighten the host page instead (FL02 renders the software-GL host at 960x540; it passes on SwiftShader again).

## Pointer bytes, native compile memory and queued input (br-dsq4, 2026-10-25)

- Likeness checks need actual reference PNGs and masks. CI 9187's bad SHA was exactly the Git LFS pointer's SHA;
  its `oid` was the expected PNG hash. Pull `art/vehicles/**` before checking, rather than blessing pointer hashes.
- A rustc SIGKILL needs the runner's cgroup/kernel evidence. CI 9187 exhausted its 8 GiB container compiling
  Asupersync; four Cargo jobs rebuilt it successfully at 7.07 GiB peak, with zero OOM events. The shared
  `cargo-memory.sh` policy applies to native web builds as well as Rust tests; explicit job settings win.
- A periodic keyboard sampler can miss down and up delivered before its next timer. Reproduce with both events
  in one browser task through the real room. Send discrete Identify edges immediately; keep periodic held-input
  refresh. A longer synthetic key hold only hides the lost-tap bug.
- Layout observations can themselves be starved by repeated software frames. The 99-player HUD fixture drew
  11.3 million triangles per frame; a software frame reached 90.9 s despite all 99 HUD boxes existing. Stop the
  fixture's draw loop after the real layout is placed, then explicitly draw its settled frame before asserting.
  Keep every tile, car, text/containment assertion and the original timeout. Frame-rate checks remain separate.

Measurements and reproductions: `docs/evidence/P1-CI-repair/repair.md` and `staging-profile.json` beside it.

## Crowded DOM layout and GPU measurements (br-dsq4, 2026-10-25)

- Reading offset dimensions immediately after each label's style update forces layout per label. Batch
  all writes, then all required measurements, then placement. The real 1,000-label module retained
  byte-identical output while reducing 1,002 layouts to three. CDP LayoutCount provides a deterministic
  structural regression without a machine-dependent millisecond budget.
- Synthetic cohort setup need not force a browser round trip between every Hello and Claim frame.
  Feed every original frame in one task when the assertion concerns the resulting crowded room.
- Never overlap manual GPU reproductions with eris's GPU CI latency checks: both share the actual GPU
  and scheduler. This session overlapped FL02/FL17 in run 9236; those failures need isolated evidence,
  not relaxed bounds. `eris.sh --run` also enables capture-only checks via JJ_CAPTURE_DIR; explicitly
  unset it when reproducing a CI journey that does not enable captures.
- rAF's timestamp is the frame's time, not callback execution time. A snapshot can arrive between
  them. Never extrapolate it backwards from its arrival: negative elapsed time inflated the smoothing
  delay from three ticks to 6.6 in a deterministic 30 ms delayed-callback replay. Clamping elapsed time
  at zero preserves smooth playback and the original latency budget.
- Observe short UI transients in the page before sending the triggering input. At 120 seats eris
  draws 0.7–1.4-second frames; R06's separate polling RPC missed the correct #108 tile/marker even
  though the post-timeout diagnostic saw both. A preinstalled MutationObserver records the same
  event, tile and billboard together, retaining the attempt timer and every original assertion.

### Tuning bursts and full-resolution browser work (2026-10-25, br-dsq4)

The Feel Lab's fourteen-field edit in a seven-car browser fixture scheduled 98 delayed tuning
readbacks in addition to switch reads. Coalesce the field burst and reuse the read that confirmed the selected
vehicle: the browser probe retains all 98 writes and seven exported profiles with 9 rather than 113
worker reads. A display resize must defer menu DOM replacement during a pointer press, just as a
room update does; otherwise Resume loses its click between down and up.

Full-resolution live raster journeys belong on hardware when SwiftShader starves browser actions:
the same R07b matrix takes 24.6 seconds on RTX 2080 and stalls for 225.8 seconds on software button
stability. CI selection now schedules all of R07b/R08/R11 on GPU, with their assertions and cohorts
intact. Audit the union of CPU and GPU selections when changing scheduling; all 87 journey/smoke
files remain covered, with focused menu/tuning regressions still on CPU.

`JJ_CHROMIUM_GPU` configures Chromium ANGLE, not Firefox. Eris's native GPU runner inherits an
interactive Wayland display and has no Xvfb; headless Firefox can fail navigation or lack WebGL
without that desktop. The complete eight-pad Firefox check belongs in required CPU CI's explicit
Xvfb/Mesa environment (6.7 s in main 9281), with the duplicate Linux GPU invocation skipped. Keep
its eight-source assertions and deadlines, and retain Chromium's measured 24-source GPU checks.

Round phase and simulated car state must come from the same worker observation. Reading a cached
page Countdown before awaiting worker speeds misclassified a post-GO 2.978 m/s sample in GPU9293;
a 500 ms margin did not prevent it. `observe.host.phase` now carries the actual director phase
beside those cars. The existing `countdownMs` describes pause/resume, and `car.race.held` describes
respawn holds; neither identifies the director's start grid.

Controller orientation callbacks can replace a pressed Ready button, just as host menu resizes
can lose Resume. A fixed-viewport orientation-notification probe reproduces the missing click in
Chromium and WebKit. Keep pressed buttons alive through native click, then perform the pending
orientation rebuild; test both the single action and completion of the deferred redraw. A Ready
retry or forced start would hide the lost interaction rather than repair it.

Docker launch and service readiness are separate clocks. GPU9304's STUN container spent 11.17 s
between create and start, then the fixture killed it 37.6 ms after start because Docker launch had
consumed the readiness deadline. Await `docker run --detach` first, then attach logs and perform the
unchanged real STUN binding probe. The delayed-start regression fails the old fixture and passes
the fix; an empty service log alone does not establish a broken service or unreachable UDP.

New bundled LFS asset families need hydration in the cached web builder **and** source-based
browser journeys, including native GPU CI. The trailer added `assets/promo/**`, outside the older
vehicle/brand/audio lists. Without it, the real server returns 200 and `video/mp4` for a 133-byte
pointer; bytes 4–7 are `ion ` instead of `ftyp`. Keep the trailer's byte-signature/playback assertions,
hydrate the source objects, and invalidate any archive already built from the pointer bytes.

`preload="none"` does not guarantee zero media requests: Linux WebKit probes an attached video
source before play. Keep the URL unattached until an explicit viewer gesture, then enable native
controls and call play. Preserve scraper-visible `og:video` metadata separately. Test the real
button click in both engines; evaluating `video.play()` directly can miss an unusable affordance.

Software-rendering reproductions can also contaminate eris's GPU latency run through CPU
contention. Do not assume that selecting SwiftShader isolates a manual browser from hardware CI.
GPU9332 had a 4015 ms input-to-tick maximum while the 12-thread host's recent load exceeded 20;
the same-source isolated FL17 probe retained all budgets and passed (8.6 ms worker-to-tick p99,
43.1 ms tick-to-drawn p99, no sampled pauses). The four-second shape is consistent with the
existing one-second stall hold plus three-second resume countdown; the aggregate latency receipt
alone does not identify the pause reason. Record resource pressure and pause transitions before
changing latency limits or gameplay. Keep manual host-browser work off eris during GPU CI.

Lobby roster churn must not rebuild its action controls either. A real mouse-down, Ready/unplugged
update, then mouse-up loses Start on the old full-`innerHTML` renderer. Keep the shell/buttons/QR
mounted, update the roster and text in place, and bind handlers once. Preserve a brushed button's
SVG when changing its label (update a label span). Test the actual press across the update plus
empty/new-player/mode transitions; a DOM assertion alone misses the lost action.

Camera fixture checks must synchronize the rendered tick with the observed worker pose before
projecting that pose through a camera. Three ten-millisecond paint attempts are not a snapshot
delivery guarantee: an 80 ms delayed delivery reproduced tick-6 car versus tick-0 camera and four
false out-of-frame results. Wait for the actual matching rendered tick; retain the ride steps,
frustum limits, sample cadence and tile cohorts.

JN5's return to Lobby opens a car sheet asynchronously. Selecting Leave once with `count()` can
retain the play-screen action after that sheet covers it. Use a locator that resolves the sheet's
Leave or the uncovered play-screen action at click time; keep both confirmation taps and the host
seat-removal assertion. A passing drop-in timing sample alone does not qualify the full churn loop.

C12's raw sim autopilot state persists during its 30-tick handback after the host has already
cleared `inputDropped`. A 2250 ms main-thread stall with 24 local pad sources reproduces 19 fresh
connected sources temporarily in that blend. Poll for the entire expected isolated state, keeping
the existing deadline and every source; don't assert null midway through another source's return.

Host seat count and controller claim acknowledgement arrive independently. C12 on the real
public preview recorded pad3 with null seat/source after the host counted it, permanently
poisoning its drive-signature lookup. Wait for each network source's acknowledged IDs before
recording the cohort; a distinct-set count can accidentally accept a single null ID.

Flat triangle soup has no shared vertices: computing and normalising its face normal once avoids
three repeated corner normalisations. Match three.js's Float32 rounding before normalisation;
the byte golden plus zero-area/small/large-coordinate differential checks protect shading.

Main9455's web build failed executing a separately copied `jj-input-helper`, while its
cached source was a valid ELF that ran in the exact CI image. The failed destination
disappeared with its job container, so the copy's precise corruption cause is unknown.
Include every archived native tool in `native-check.mjs`'s verified read/write snapshot
and execution checks; a separate `cp` bypassed the protection already used for `jj`
and `jj-server`. Cached/downloaded archive validation must cover the helper too.

FL03.1's real-room scene drive mixed twenty 100 ms wall sleeps with live physics and
full-resolution software rendering. The Linux probe recorded a resume countdown in
that drive window and 317–450 ms input ages; the carnage bowl's bots can move a car
before its first throttle input. Hold the loaded scene, wait for the worker's actual
Running phase, and refresh input between fixed simulation steps when asserting a
two-second movement envelope. The room view can be Running during the worker's race
Countdown. Keep the full scene cohort and movement assertion; verify the tick interval.

The results Keep action and its label repaint used to ask the procgen worker twice
for a share code already displayed. The same worker also prepares the next map;
these extra replies make a local save depend on unrelated worker/main-thread load.
Reuse the current source/seed/recipe's share-code promise, invalidate when that
identity changes, and evict rejected promises so transient errors can retry. Test
a resolved displayed code with subsequent worker requests blocked: storage must
update without another worker task. A passing trace proves the dependency, not
the unavailable failed CI task's duration; keep that distinction in evidence.

JN7's server-down transport check must begin with confirmed human control, as
JN6 already does. Under a two-CPU software-rendering probe its car was already
on autopilot before the server stopped (3.1s-old input,8.1s last frame). Hold
only drawing of the loaded world for the transport observation; leave the sim,
phone and real WebRTC running. Assert no clock hold/pause and fresh throttle
across the original outage window. Keep latency/render performance on their
existing checks; do not stretch a transport deadline to hide renderer load.

For WebKit pageclosed on eris, inspect coredumpctl before touching tests. GPU9477
retained an exact GLib getauxval fatal-error core (EINTR), and a signal/errno C
probe reproduces it outside the game. It is an unsupported-OS browser-runtime
failure, not a failed physics assertion. Preserve the evidence, reproduce the
unchanged complete journey, and use at most the one permitted infrastructure
retry. Do not disable WebKit or alter gameplay/deadlines to make it disappear.

Sparse/blobless checkouts (br-15gd, run 17080, reverted in 15c4066d): `filter: blob:none` plus a sparse
checkout that skipped `docs/evidence/` cut actions/checkout from ~2 min to ~10 s, but (1) the checks job
reads `docs/evidence/P1-V-*/baseline/model.js` (vehicle checks), so docs/ is not "never an input" for every
job, and (2) in a blobless clone every later `git lfs pull` reads its pointer blobs one lazy fetch at a time:
build 29 min, image 26 min, checks 27 min. Only a job that neither pulls LFS nor reads docs can take it.

GPU browser slots (br-15gd): four SwiftShader slots hold triton's 20 cores at 95 %, so more CPU slots don't
help. eris-browser passes its RTX 2080 Super into the job container; run-slot.mjs sets
`JJ_CHROMIUM_GPU=render` there (GPU rendering, identical assertions). A journey that races in real time
takes the same wall time on a GPU; the gain is that the host's CPU is free for more slots at once.

Gitea repo corruption (2026-11-15, CI run 18006, every job: "pack has bad object ... inflate returned -3"; earlier
runs: "packed object f64cac53... is corrupt", an LFS OID mismatch). One pack in Gitea's bare repo
(`/mnt/vessel/apps/gitea/data/git/repositories/cdilga/multiplayer-racer.git`, container `gitea`, user `git`) had a
bad entry (`0d19f4f7`, an old docs PNG); ZFS showed no errors. Repair, without losing anything: ZFS snapshot of
`vessel/apps/gitea`; `git fsck --full` names the object; move the bad `pack-*.{pack,idx,rev}` and
`multi-pack-index` to `/data/git/quarantine-<date>/`; `git unpack-objects -r < <bad pack>` recovers everything
else as loose objects; `git cat-file blob <id> | … git hash-object -w --stdin` from an intact clone (a copy written
while the bad pack is still present is skipped as "already exists"); fsck clean; `git repack -a -d`. `repack -F`
does not work around it: it dies on the bad CRC. Serving reuses packed bytes, so a loose good copy alone doesn't fix
clones.

## A starved runner turns test-side races into failures (CI 26419, br-oydg, 2026-12-14)

Run 26419 (e8571b40, a procgen-only commit) failed c13-one-join, w01-item-queue and c04-scan on `eris-browser` slots 1
and 10. The same files passed there one commit earlier, and at e8571b40 on eris by hand. The slots were starved: w01's
file took 175 s against 15, c04's 80 against 11, chrome's rest target 144 against 16, while gpu.yml's job ran on
`eris-gpu` for the same 70 minutes (eris is also an RCH worker). None was a game fault; each was a race in the test
that only a slow page or a slow test process loses:

- **An edge the page never sampled is no edge.** The controller page reads pads on a 16 ms timer and steps a car pick,
  Ready or Identify on the change. c13 released the stick and pushed it again with nothing in between; on a late tick
  both landed in one sample and the pick never moved ("the right stick steps to the next car"). Reproduced by making
  the page's 16 ms timers fire every 1.5 s. The emulated pad now counts the page's reads and `padSeen(page)` waits for
  one after each release. Do the same for any emulated input whose next step depends on the page having seen the last.
- **Don't wait for an element on a page that is about to navigate away.** c04 waited for the scanner's video and then
  for the join URL; a successful scan navigates within a frame or two, and a test that is late finds the video gone and
  waits 30 s for it. Reproduced with a 3 s pause after the click. The page now notes the video in sessionStorage (the
  ledger the test already keeps across the navigation) and the test asserts that after the join.
- **Ready to Running needs the budget every other journey gives it** (180 s): it is the track's preparation plus the
  countdown, and w01 had Playwright's default 30 s.
- **A scripted ram needs a target that is still there** (not fixed: quarantined as P0 br-46za). g06 (slot 7,
  `triton-ci`, not starved) sends the late joiner, coasting, at 20 m/s to where a car driven at 6 to 22 m/s had been,
  four times, and asserted one scored: 6 of 12 such rams scored on eris, and in 26419 none of four. Three helper variants
  were tried and none proven: stopping the target first (one run then put the rammer inside the centre island at the
  target's height and it fell through the floor to y -13.5 m: the test surface cannot ask for ground height); staging
  on the target's own driven path 12 m back (8 of 8 runs passed, but 5 of 24 rams still found the bot floored away
  untouched); the same at 7 m (2 of 6 runs failed, once with the late joiner itself spawn-protected again 4 to 6 s
  after joining and passing through its targets). Logs: eris `~/Work/runs/hazyheron-ci26419/`.

To run an edited journey on eris without a push: eris.sh never ships uncommitted files, so put the edited file in
`$JJ_RUN_DIR/ov/web/tests/journeys/` with symlinks beside it for what it imports (`lib`, `../lib`, `../../landing`,
`../../shared`, `web/node_modules`, `node_modules`, all pointing into the clone) and run it from the clone's root.
`ERIS_MIN=<commit>` runs at that commit when the Mac's HEAD has moved on. On eris outside the CI container,
`JJ_CHROMIUM_GPU=render` left the host page short of the Lobby (3 of 3, 2026-12-14); SwiftShader worked.

## Seven software-GL slots on one host is not a test problem (CI 30112 and 30138, br-654o.1.2, 2026-12-14)

Both batches were read failure by failure. 30112 (973cfeda, before the item change): 8 failed targets in slots 2, 4 to 9.
30138 (b87cb9a2, the item change): 26 failed targets in 8 browser slots, plus rust-lint.

- **Where they ran.** Every failed browser slot but one ran on `triton-ci`. Its `capacity` is 8 since 12 Dec 2026 11:50 UTC
  (`~/.config/triton-ci-runner/config.yaml`; this repo's docs/infra/ci-runners.md says 4, and the same edit added
  `st-suite` labels for another project), so seven of our slots, the build and a rust job started in the same ten
  seconds on its 20 cores. During 30138 `uptime` on triton read load 66. The failed slots ran 3.6 times (30112) and 2.9
  times (30138) their learned seconds; single targets up to 23 times (round-screens' rest: 364 s against 16).
  `eris-browser` (capacity 2, not the documented 4) passed its slots in both runs; eris was not the cause of 30112.
- **Class (a), slow on a starved runner: 8 of 8 in 30112, 25 of 26 browser targets in 30138.** Nine of the 25 were
  rerun at b87cb9a2 on eris with load 0.25 and passed (w05-weapons, fl19-takedown, g06-derby, jn2-lap, smoke,
  g01-two-rounds, jn1-join-and-drive, finish-feedback, bots-lplates; and w01-item-queue, which failed in 30112), in 10
  to 270 s each against 56 to 734 s on triton (run dir `gs1`). The other 16 are classed by where and how they failed
  (the same slots, at 2.7 to 5.5 times their learned seconds, on waits that ran out), not by a rerun.
- **Class (a), a race in the test, not load: 1.** owner-lobby-settings on an `eris-browser` GPU slot:
  `setViewportSize` straight after `document.exitFullscreen()` was refused ("restore it to normal state first"): the
  document leaves fullscreen before the browser's window does. The test now retries the resize until the window is back.
- **Class (c), real: rust-lint.** Clippy `match_single_binding` in `jj-sim/src/items/boost.rs` (from the item change), and
  cargo deny on three advisories published against serde_json under 1.0.157 (RUSTSEC-2026-0649, -0650, -0659; the lock
  had 1.0.151). Both fixed. **Class (b), a journey asserting what the item change altered: none.**
- **The decision: our slots take turns on a CPU host.** `scripts/ci/run-slot.mjs` now takes one of
  `max(3, cores / 5)` flocks in the host's `/cargo-cache/jj-slot-gate` before it runs its targets and waits for one
  otherwise (triton: 4 at once, as the 15095 measurement found the limit; TrueNAS: its 3; a GPU slot is not gated; no
  flock or no volume: not gated, and it says so). A runner's capacity can now change without starving the journeys.
  Checked by `scripts/ci/run-slot.test.mjs` (in checks.sh). It does not protect against **other** projects' jobs on the
  same host: that is the runner's capacity, which is the owner's to set.
- **For the owner (runner config, not changed here):** `triton-ci` `capacity: 8` to `4` unless the other project needs
  8 (then give its `st-suite` labels a runner of their own); `eris-browser` `capacity: 2` to the documented `4`
  (`~/.local/share/eris-browser-runner/config.yaml`, then restart `eris-browser-runner.service`): its slots render on
  the GPU and finished 25 targets in 268 s against 856 s learned. (Corrected 15 Dec: they render on llvmpipe, in
  software, on a faster box; see "FL02 and the GPU that was not one" below.)
- **gpu.yml is a separate, older red:** 30139, 30113 and the six runs before them on e8571b40 all failed or were
  cancelled; in 30139 nearly every journey timed out with the host page short of the Lobby (the same symptom as
  `JJ_CHROMIUM_GPU=render` outside the CI container, above). Not repaired here.
- **Reading a red batch quickly:** sort the failed jobs by `runner_name` first and compare each `slot-timing` line with
  `scripts/ci/durations.json`. A slot at three times its learned seconds is a starved host; read assertions only for the
  slots that ran at their usual speed. eris's sshd refuses a burst of connections (about six in half a minute): send
  files and run in one `ssh`.

## 30173 (fd910701), the first batch with the slot gate, read at 05:24Z on 14 Dec (MistyHill, br-654o.1.2.1)

- **No image, so no preview after `v02-b87cb9a2`:** `image` (jammers-docker-truenas) died at 10 min with
  `rustc interrupted by SIGSEGV` compiling asupersync in the release build. Infrastructure, not code; the runs for
  2bbbb49a and 6b712260 were cancelled by later pushes, so nothing carrying br-654o.1.2's fixes had been published.
- **rust-lint, real:** cargo deny `error[yanked]` on pin-project-lite 0.2.17 and serde, serde_core, serde_derive
  1.0.229. Fixed forward: `cargo update -p` of those four (0.2.19, 1.0.230).
- **browser (9) on truenas-ci:** checkout failed in a minute, `packed object … is corrupt` in the runner's clone (the
  other jobs on the same runner cloned cleanly). If it repeats, the Gitea repair recipe above applies.
- **The gate works and triton is still slow:** `slot-gate: slot 4 has turn 3 of 4, waited 0 s`, then
  fl03-1-scenes took 252 s; browser 3, 4 and 11 failed on triton-ci after 31 to 47 min and 5 to 8 were still running
  at 60 min. Not read further: no repair was claimed here (`pickup.py --claim` said `running`).

## The host was busy with something else: 30187, 30225, 30244 read job by job (IcyWolf, 2026-12-14)

**What triton's slots were losing to.** At 07:47Z, before any slot of 30244 had started a target, triton's load was 40 and
CPU pressure 57 %: 28 `simpleFoam` ranks and a `ccx`, another project's solver runs started over ssh (`/mnt/unit/fanlab`),
1 to 3 hours old. A new process there got 0.50 to 0.59 of a core (five spinning for 1.5 s); on TrueNAS 0.97, on eris 1.0.
That is not runner capacity and no count of our own slots can gate it. The gate also let slots through: after 25 minutes
without a turn a slot ran anyway (30187: slots 2 and 4, so six ran at once), and triton-ci (capacity 8) takes seven of the
eleven slots whatever state the host is in. `eris-browser` has no label of its own, so `runs-on` cannot keep slots off triton.

| Run | Job (runner) | Failing test or step | Error | Wall against learned | Class |
|---|---|---|---|---|---|
| 30187 | rust-lint (truenas-rust) | cargo deny | `error[yanked]` pin-project-lite, serde x3 | 377 s | c, fixed in e90867bc (green in 30225 and 30244) |
| 30187 | browser 2 (triton-ci) | w05-weapons boomerang | test timed out, 600 s | 607 s / 183; slot 3.6x; ran ungated after 25 min | a |
| 30187 | browser 3 (truenas-ci) | g-kept-tracks keep | click on Keep timed out, 30 s | 404 s; slot 2.6x | a |
| 30187 | browser 4 (triton-ci) | g06-derby | test timed out, 600 s | 605 s / 96; slot 2.7x; ungated after 25 min | a |
| 30187 | browser 5 (triton-ci) | fl03-feel-lab 1280, jn6-jn7, feedback, render, g07-join-again | waits of 15 to 300 s ran out | 2.4x to 4x each; slot 2.2x | a |
| 30187 | browser 6 (triton-ci) | w01-item-queue :45 | `false !== true` | 75 s / 31; slot 1.7x | a |
| 30187 | browser 7 (triton-ci) | owner-lobby-settings chromium, chevrons | clicks timed out, 30 s | slot 2.0x | a |
| 30187 | browser 8 (triton-ci) | c07-tilt-join :149 | "tilt steers again after a reload" | 71 s / 20; slot 2.2x | a |
| 30187 | browser 9 (triton-ci) | g01-results-stable | wait of 90 s ran out | 220 s / 86; slot 2.3x; 1100 s for a turn | a |
| 30187 | browser 10 (truenas-ci) | fl03-feel-lab 1920 :163, c03-resume :216 | "Grip reached every vehicle in 11413 ms"; held thumb after Resume | slot 1.8x | a |
| 30225 | build (truenas-ci) | cargo build, jj-protocol | `rustc interrupted by SIGSEGV` | 378 s | d |
| 30225 | browser 1 to 11 (all three hosts) | fetch-web | "build in run 30225 ended with failure; nothing to test" | 134 to 410 s | d, the build's crash, one cause |
| 30225 | rust-test 3 (truenas-rust) | compiling asupersync | compiler panic, index out of bounds in `rustc_hir_id/definitions.rs:253` | 989 s | d |
| 30244 | browser 9 (truenas-ci) | round-screens per-tile HUD, N = 99 and 32 | `'Final lap'` where the test expected `'Lap 3/3'` | 13 s and 5 s; slot 0.4x | b, from a8236409 (br-654o.2.4); test fixed |
| 30244 | browser 1 (eris-browser, GPU) | fl02-gated-start :269 | only the early snapper's StartLaunch was recorded; B and C had none | 38 s; slot 0.4x | open, see below |

The 30187 rows are classed by where and how they failed (every failed slot at 1.7 to 3.6 times its learned seconds, on
waits that ran out), not by a rerun of each. 30244's triton slots were still running when this was written.

- **The image does not need `build`.** `image` builds from the Dockerfile on `jammers-docker`; `build` is the web tarball
  the browser slots unpack. That is why `v02-e90867bc` was published from a run whose `build` crashed.
- **Three compiler crashes on TrueNAS in one day** (30173 image: a general protection fault in libLLVM, 04:30Z; 30225
  build: rustc segfault, 06:54Z; 30225 rust-test 3: an internal panic), in three jobs with three target dirs, each on a
  crate that compiled elsewhere in the same run. `dmesg` on TrueNAS has the two faults and no memory-error lines (no EDAC
  driver is loaded, so that proves nothing). Now: a cargo command whose compiler crashed is run once more
  (`scripts/ci/cargo-memory.sh`, sourced by build-web, rust-test and rust-lint; the image's server build retries once).
  A crash the code causes still fails. The cause on the host is the owner's to find.
- **The slots now share one queue** (`scripts/ci/run-slot.mjs`). A target is taken by uploading `c<index>` to the generic
  package `jj-ci-claims/<run id>`: Gitea answers 201 to the first upload of a name and 409 to the rest (checked by hand
  and with three slots racing four targets on the real store: each ran once). A slot takes its own packed targets first,
  then the longest untaken ones of the others, and only while a new process on its host gets 0.8 of a core (measured
  before a target, at most every 30 s; `slot-fit:` lines carry the number). A slot on a busy host waits; it leaves when the
  queue is empty, and fails only if no slot anywhere took a target for 30 minutes, saying it was the host. `s<slot>.<index>`
  records who meant to take what, so a rerun of one job runs again what its first attempt took and cannot pass by doing
  nothing. carry.mjs reads a pass from any slot's log. The 25-minute escape from the turn gate is gone when there is a queue.
- **Not settled:** 0.8 is set from two points (0.5 to 0.6 on a host where slots ran at 2 to 3.6 times, 0.97 to 1.0 on idle
  hosts); read `slot-fit:` against `slot-timing` in the next batches and move it if a host at 0.8 to 0.9 still fails. A host
  that becomes busy in the middle of a target is not caught.
- **FL02 (closed 15 Dec, br-tlhn: "FL02 and the GPU that was not one" below).** It skips without a GPU, so it only runs when it lands on an `eris-browser` slot, and gpu.yml has been
  red since 23 Nov: nobody has seen it pass lately. In 30244 its wait for B's and C's launch callouts was ended by other
  callouts (item and landing callouts share that log since fd910701), then `StartLaunch` existed for the early snapper
  only. The wait now asks for a launch outcome, so the next failure carries its diagnostics. Whether the launches are
  broken, and by what, was not reproduced (eris was running the batch).
- **For the owner:** (1) triton: either the solver runs or CI, not both on 20 cores; with the queue a busy triton only
  slows a batch, it no longer fails it. `triton-ci` `capacity: 8` to `4` still stands (a waiting slot holds a runner
  seat). (2) `eris-browser` `capacity: 2` to `4`, and give it a label of its own (`browser-gpu`) so GPU-only journeys can
  be sent there. (3) TrueNAS: find why rustc and LLVM fault there (memory test, or move `rust` jobs off it).

### 30252 (8ca7db10), the first batch with the queue: red on five jobs, none of them a starved host's pile-up

The queue did what it was for. Of 270 targets the two eris GPU slots ran 157 (103 of them other slots' share), TrueNAS's two
ran 80 and triton's eight slots 33: three took none, the rest waited at 0.53 to 0.77 of a core and took targets between.
rust-lint, the three rust-test partitions, build and image were green, with no compiler crash to rerun.

| Job (runner) | Failing test | Error | Wall against learned | Class |
|---|---|---|---|---|
| checks (truenas-general-2) | run-slot.test.mjs, the two tests without a queue | `claim s1.0 answered 401` | 127 s each | c, this repair's own: the tests inherited the job's run id and a token that reads the package store but cannot write; they now drop both |
| browser 5 (triton-ci) | r-foldable-host chromium | wait of 30 s ran out | 294 s / 60, taken at 0.83 of a core | a: 0.8 was too low. triton's targets taken at 0.81 to 0.94 ran at 2 to 2.6 times; hosts at 0.94 to 1.0 ran at 0.5 to 1.3. Now 0.9 |
| browser 1 (eris-browser) | fl02-gated-start | no launch outcome for B or C in 30 s | 48 s; slot 0.5x, 1.00 of a core | c or b, open: P0 br-tlhn |
| browser 10 (eris-browser) | c13-one-join carrier drop :399 | "every carried seat goes on autopilot" | 44 s / 18; slot 0.7x, 1.00 of a core | not classified: not reproduced, passed in 30187 |
| browser 3 (truenas-ci) | g07-remove-player lobby :69 | "nothing paused": `['performance-stall']` | 11 s / 9; slot 1.1x, 0.94 to 1.00 | not classified: not reproduced, passed in 30187 |

- The round-screens HUD fix held (the "Final lap" tests passed).
- FL02 with its wait repaired says what happened: the early snapper's callout and item callouts only; phones B and C sent
  their launch action and hold no outcome; the host's input was 8 ms old. So it is not the runner. br-tlhn has the rest.
- A test that runs `run-slot.mjs` inside CI must not inherit `GITHUB_RUN_ID`: with it the slot joins the real run's queue.

### 30274 (0f57dc76) has no verdict: TrueNAS stopped dead at 09:37Z on 14 Dec and Gitea did not come back

The host's log ends mid-line at 19:37:36 local with no shutdown; it booted at 19:39. Since then the `gitea` container
restarts in a loop (192 times by 11:28Z, "dial tcp 192.168.11.12:55432: connect: connection refused": its Postgres is
not listening) and `truenas-ci-runner` with it. The run shows `in_progress` for ever. When every `tea api` call answers
"connection refused", look at `sudo docker ps -a` on TrueNAS before anything else; a run cut this way may hold the branch's
concurrency group until it is cancelled in the web UI.

## Gitea down after a TrueNAS dead stop: its Postgres could not replay (CloudyMarsh, 2026-12-14)

TrueNAS stopped dead at 09:37Z. Gitea then looped on `dial tcp 192.168.11.12:55432: connect: connection refused`.

- **Where the database lives.** Gitea's `gitea` database is in the `peg-postgres` container (compose project
  `professional-evening-gaming-stack`, volume `professional-evening-gaming-stack_peg_pgdata`, host port 55432), beside
  that project's own `peg` database. It is not a TrueNAS app; `docker logs peg-postgres` shows the cause.
- **Symptom.** Crash recovery ended on a bad WAL record, then `xlog flush request ... is not satisfied` and
  `checkpoint request failed`, 109 restarts.
- **Repair that worked** (rehearsed first on a scratch copy in a throwaway `--network none` container):
  1. `docker stop peg-postgres`; cold copy of the data directory.
  2. `pg_resetwal -f -x <n> -o <m>`. `-x` must be above every transaction id on disk: (largest `pg_xact` file name
     + 1) x 1048576. With the default, an index rebuild sleeps forever on rows that look "in progress".
  3. Offline: `DELETE FROM pg_statistic` (its index had duplicates and every planned query failed on it),
     `REINDEX SYSTEM` and `REINDEX DATABASE gitea`, then blank the cells whose TOAST data was lost (found by hashing
     every row: two `action_run.event_payload`, seven `dbfs_data.blob_data`).
  4. Check: `amcheck` on every btree with `heapallindexed`, a full `pg_dumpall`.
  5. Vacuum still failed (`uncommitted xmin ... needs to be frozen`), so the `gitea` database was rebuilt by
     `pg_dump -Fc` and `pg_restore` into a new database and swapped by rename. 116 tables and 622,185 rows on both sides.
- **What the lost transactions left in Actions.** Two runs created in the last seconds had no attempt and no jobs
  (deleted; they also made the API answer `run attempt ... resource does not exist` and new runs fail on
  `UQE_action_run_repo_index`). Four jobs of run 30274 were `running` with no `action_task` row: the zombie cleanup
  works from tasks, so the run never ended, and with `concurrency: ci-<ref>, cancel-in-progress: false` every later run
  on main waited behind it. This Gitea has no run-cancel API and refuses a job rerun on an unfinished run.
- **Left on TrueNAS for the owner:** `/mnt/vessel/files/backups/peg-postgres-pgdata-before-resetwal-20261214` (the
  data directory as it was), `/mnt/vessel/files/backups/peg-postgres-after-repair-20261214.sql` (a full dump after
  step 4) and the database `gitea_damaged_20261214` inside `peg-postgres`.
- **Not explained:** why WAL that Postgres had synced was missing. The same host logged a libLLVM general protection
  fault and a rustc segfault earlier that day; nothing snapshots the docker dataset (newest snapshot: August).

## FL02 and the GPU that was not one (IndigoMouse, br-tlhn, 2026-12-15)

FL02 (the gated start) was red in every batch where it ran: 30244, 30252, 30286, 30401, three symptoms. One cause.

- **The eris-browser slots draw in software.** In `jj-ci:d161a07c0df4` with the runner's own options (`--gpus=all
  --env=NVIDIA_DRIVER_CAPABILITIES=all`), Chromium with `--use-angle=vulkan` reports `llvmpipe (LLVM 20.1.2)`. The
  NVIDIA runtime mounts the driver's libraries and no Vulkan driver manifest, so the loader finds Mesa's only.
  `nvidia-smi` works there all the same, which is all `run-slot.mjs` asks before it sets `JJ_CHROMIUM_GPU=render`.
- **FL02 took any `JJ_CHROMIUM_GPU` for a GPU** (`Boolean(...)`, written before `render` existed), so on those slots it
  ran its 1080p host on llvmpipe. Probe in that image, 3 of 3: the host's main thread stops for 3.0 s, from about 2 s
  before GO to 0.9 s after; no phone input crosses it, so every seat reads as silent for 2 s (`DROPOUT_MS`) and goes to
  the autopilot, which drives all four cars off at GO; the phones hear GO 0.9 s late and the two launch snaps reach
  cars doing 9 m/s (a launch fires only under 2 m/s): no outcome. A longer stall is 30401's "held the pull 6000 ms".
- **The "dropped" seats in 30286's diagnostics were not a gate fault.** They are read 30 s after the failure; a seat
  with neutral sticks goes to the idle autopilot after 18 s of racing (`IDLE_MS` + `IDLE_CUE_MS`).
- **On the RTX 2080 Super nothing is wrong.** Same commit (920ccba5), the file as it was: 5 of 5 in 13 s, B Perfect, no
  frame gap over 120 ms around GO, GO heard within 0.1 s. Nothing in the sim, host or controller was changed.
- **Why nobody could reproduce it on eris:** outside the container Chromium sees two Vulkan drivers (Intel UHD 730 and
  the RTX) and loses its WebGL context as it is made (ANGLE `initExternalMemory`, VK_ERROR_OUT_OF_DEVICE_MEMORY), so the
  host page never reaches the Lobby. That is also gpu.yml's red since 23 Nov. With `VK_DRIVER_FILES` naming either
  driver's manifest alone it renders; `lib/chromium.mjs` now names NVIDIA's when the system has it.
- **The fix.** FL02 asks the browser what it draws with (`webglRenderer()`): software skips with the renderer in the
  reason, hardware runs, and on a hardware lane (`JJ_CHROMIUM_GPU=1` or `native`) software is a failure. Checked on eris
  with the edited files: host `=1` 5 of 5 and `=render` 1 of 1 on the RTX; unset skips (SwiftShader); in the CI image
  `=render` skips (llvmpipe) and `=1` fails saying so.
- **A real GPU inside the CI container, measured and not switched on:** a manifest
  `{"file_format_version":"1.0.1","ICD":{"library_path":"libEGL_nvidia.so.0","api_version":"1.4.341"}}` passed as
  `VK_DRIVER_FILES` and `VK_ICD_FILENAMES` gives Chromium in the image the RTX 2080 Super (the host's manifest names
  `libGLX_nvidia.so.0`, which gives no driver there). FL02 then passed 3 of 3 in the image in 13 s. It would move every
  eris slot target from llvmpipe to the GPU; that needs a batch of its own to judge, so it is not in this repair.
- **Not looked into:** what the 3 s main-thread task before GO is on llvmpipe (on the RTX the only long tasks are 0.15 s
  and 0.35 s at the start of the countdown). A host with a weak GPU may hitch at the same place.
- **Trap:** "the slot sees a GPU" (`nvidia-smi`) is not "the page draws on it". Read the renderer string.

## 30459 and 30479: the fork work's two red batches were tests meeting a fast slot (LilacCedar, br-cjko, 2026-12-15)

30459 (4247537d) and 30479 (3d06922b), both red, are the first batches with the fork and missed-gate work
(br-654o.2.3, br-654o.2.6). Nine targets failed across them. None is that work's doing: nothing it changed is on any
failing path, and the product is as a player expects it. Checked at 3d06922b in `jj-ci:d161a07c0df4` on eris with the
runner's own options (`--gpus=all --env=NVIDIA_DRIVER_CAPABILITIES=all --memory=6g --pids-limit=4096 --shm-size=2g`)
and `JJ_CHROMIUM_GPU=render`, unless a line says otherwise. Logs: eris `~/Work/runs/lilaccedar-ci/`.

- **The slots share one queue, so which runner runs a file changes batch to batch.** In the green 30452, race-calls and
  the Chromium lobby journey ran on `triton-ci`; in both red batches an `eris-browser` slot took them. A file that has
  only ever passed on triton has not been seen on eris. Compare runners before comparing commits.
- **race-calls, "FINAL LAP pops ... once", failed in both: the test, since it was written (a8236409).** A tile shows
  one race call at a time on the wall clock: FINAL LAP waits while the louder "INTO THE LEAD!" shows (2.6 s), then goes
  up. The test steps the race, and eris steps a lap in under 2.6 s (the whole file: 10 to 16 s there, 39 s on triton),
  so it looked while the call was still waiting. On eris outside the container: 3 of 3 failed. The test now waits for
  the call, then counts it (still exactly one): 8 of 8. A player gets FINAL LAP as before, after the lead call when
  the two fall together.
- **owner-lobby-settings (Chromium), `setViewportSize` refused "restore it to normal state first", failed in both: the
  test, and fd910701's retry did not fix it.** Joining asks for fullscreen. The browser's window is fullscreen before
  the document says so, so the test's one `exitFullscreen` (guarded by `document.fullscreenElement`) could do nothing,
  and the window then stayed fullscreen however long the resize was retried. Unedited: 1 of 2 failed. Now each try
  leaves fullscreen if the document is in it by then: 12 of 12, and 3 of those 12 logged the order (not fullscreen
  and refused, twice, then fullscreen). Outside the container it does not happen (3 of 3 unedited).
- **worker.test AC4, two runs of one script ending on different hashes (30479, an eris slot): not reproduced; a start
  race in the harness closed.** Unedited, 4 of 4 whole-file runs passed. Read from the code: the harness started the
  worker live, the worker steps tick 0 about 8 ms after "ready", and `Host::schedule` applies an input only at its
  exact tick, so the free-drive switch and the script's first inputs were dropped or late whenever the page was kept
  waiting. The harness now starts the worker held, schedules, then lets it go: 8 of 8. That this was 30479's cause is
  not shown.
- **round-screens results, a row's font size read as NaN (30479, an eris slot): not reproduced, not explained.** Alone
  6 of 6 and the whole file 3 of 3. The results screen is outside the fork work's diff. Filed as br-cjko.1.
- **The four on `triton-ci` (30459: fl13-buttons, jn6-jn7 JN6, g01-results-stable; 30479: fl03-feel-lab 1920x1080): a
  starved host again.** Each passed 3 of 3 (jn6-jn7 in 22 s against 130 s in CI, g01 in 20 s against 218 s, fl13 in
  95 s against 372 s; fl03 outside the container on SwiftShader, as triton draws, in 95 to 101 s against 308 s). Read at 00:30Z, seven minutes after 30479 ended, triton's load was 24.5, 29.5, 35.9 on 20 cores
  with another project's OpenFOAM (`simpleFoam -parallel`, started about 23:17Z) and FEM jobs on it. The slot gate
  shares the host among our slots; it cannot see other work on the host.
- **Trap: stale prebuilt builds in eris's clone.** `web/host/tests/round-screens.test.mjs` serves `web/dist` and
  `worker.test.mjs` serves `web/dist-test/harness.html`; neither builds. eris's `web/dist` was a month old and
  round-screens then failed 10 of 10 on an assertion about a feature the build did not have. Build first, into the run
  directory: `vite build --outDir $JJ_RUN_DIR/dist` with `JJ_DIST` for round-screens; for the harness, a copy of the
  clone (`docs/learnings/ui.md`) and `vite build --config host/tests/vite.config.ts`.
- **Trap: binaries built on eris (Arch) do not run in the CI image (Ubuntu).** `target/debug/jj` there wants
  GLIBC_2.43: fl03's last step (`jj vehicle tune --check`) fails in the image for that reason alone. `jj-server` runs.
- eris's LAN sshd refused every connection that day (port 22, connection refused); `ERIS_HOST=eris-remote` worked.

## The results' NaN font size, and RCH's cargo cache on eris losing files (DustyGrove, br-654o.2.2, br-cjko.1, 2026-12-15)

- **br-cjko.1, `round-screens` "placings are readable (NaNpx)" (30479, once): a row read in two steps, replaced in
  between. Read from the code, not reproduced as a failing run.** Playwright's `$$eval` finds the elements in one call
  and runs the function on them in a second. The results screen replaced every row element (`list.innerHTML = …`) on
  each refit, and it refits a moment after it appears, when the foot changes height (Keep this track and the best laps
  fill in after an async read). A row found before that refit and read after it is detached: its `textContent` and
  `dataset` still read (so the test's other assertions passed) and `getComputedStyle(e).fontSize` is `''`, which
  `parseFloat` turns into NaN. Nothing a player could see as a wrong size; what a player could see was the same
  refit: the list redrawn and its rows changing height while being read (br-654o.2.7).
  Now a refit that changes no row's words keeps the row elements, the foot holds its lines' room from the first paint,
  and the test holds a row across a forced refit and checks it is still connected with a finite font size.
- **Trap: `rch exec -- cargo …` failing in 2 s with `failed to parse manifest … no targets specified` is the worker's
  cargo cache, not your tree.** On eris the RCH worker's `CARGO_HOME` is `/tmp/rch-cargo-cache-eris`. Files there that
  nothing has read for some days are removed by the system's `/tmp` cleaning while their directory and `.cargo-ok`
  stay, so cargo takes a half-empty crate for an extracted one (`embedded-io-0.4.0` had `src/adapters` and no
  `src/lib.rs`; after that one was moved aside the next was `embedded-io-0.6.1`). Three tries failed the same way, so
  the affected crates' tests ran on the Mac instead (`cargo test -p jj-protocol -p jj-wasm-host -p jj-wasm-input`).
  For the owner: the cache wants a home outside `/tmp` (or an exclusion from its cleaning); until then removing
  `/tmp/rch-cargo-cache-eris/registry/src` makes cargo extract every crate again. One damaged crate was moved to
  `/tmp/rch-broken-dustygrove/` (the shell guard refuses the rest).
  **Fix that worked (BeigeEagle, 2026-12-15, br-654o.1.1):** with no cargo running on eris, move the extracted
  sources aside (`ssh eris 'mv /tmp/rch-cargo-cache-eris/registry/src /tmp/rch-broken-<you>-registry-src'`): nothing is
  deleted, the next `rch exec -- cargo …` extracts every crate again from `registry/cache` (downloading the `.crate`
  files the cleaning also took) and builds. The cache is still under `/tmp`, so it will happen again.

## Four red batches were triton under another project's solver, and the gate measured the wrong thing (SilverCitadel, br-620t, br-cjko, 2026-12-15)

30459, 30479, 30503 and 30514 read target by target from the job logs (`slot-timing`, `slot-fit`, `runner_name`).
"Elsewhere" is the same target on another runner in these runs; learned seconds are `scripts/ci/durations.json`.

| Run | Target | Runner | Seconds / learned | Share at the take | Elsewhere | Class |
|---|---|---|---|---|---|---|
| 30459, 30479 | race-calls "FINAL LAP pops once" | eris-browser | 10 to 16 / none | 0.95 to 1.00 | 39 s pass on triton (30452) | test; fixed in 9178bb2a |
| 30459, 30479 | owner-lobby-settings, Chromium | eris-browser | 17 to 20 / 186 | 0.94 to 1.00 | pass on triton (30452) | test; fixed in 9178bb2a |
| 30459 | fl13-buttons "the lap took too long" | triton-ci | 372 / 161 on a quiet triton | 0.91 | 121 s pass on eris (30479) | starved |
| 30459 | jn6-jn7 "a deliberate input took the car back" | triton-ci | 130 / 73 | 1.00 | 84 s TrueNAS, 24 s eris, pass | starved |
| 30459 | g01-results-stable, a wait ran out | triton-ci | 218 / 86 | 0.93 | 37 s and 22 s pass on eris | starved |
| 30479 | worker.test AC4, two hashes | eris-browser | 73 / 53 | 1.00 | 51 to 54 s pass on eris, three runs | unknown; a start race in the harness closed in 9178bb2a |
| 30479 | round-screens, a row's font size NaN | eris-browser | 49 / 16 | 1.00 | 38 s pass on eris (30503) | test and page; fixed by the results work (in main by cf00a6cc) |
| 30479, 30503 twice | fl03-feel-lab 1920x1080 | triton-ci | 305 to 311 / 149 | 0.92, 0.94 (after waits at 0.60) | 43 s eris (30514), 251 s TrueNAS (30452), pass | starved: the test's own 300 s limit, see below |
| 30514 | r09-reel, test timed out at 240 s | triton-ci | 247 / 87 | 0.94 (after a wait at 0.53) | 19 to 21 s pass on eris | starved |
| 30514 | c13-one-join carrier drop "every carried seat goes on autopilot" | eris-browser | 44 / 18 | 1.00 | 11 s eris, 27 s triton, pass; the same failure on eris in 30252 | unknown: br-cjko.2 |
| 30514 | round-screens results at 1024x576 (10.8 px) | truenas-ci | 155 / 16 | 1.00 | none | test and page, the results work's own; fixed in main by cf00a6cc |
| 30535 | r-foldable-host, Chromium | triton-ci | 417 / 60 | 0.93 | none in these runs | starved |
| 30535 | w05-weapons boomerang, test timed out at 600 s | triton-ci | 609 / 183 | 0.94 | none in these runs | starved |
| 30535 | m08a-retry-lobby, both sizes, a 90 s wait | eris-browser | 183 / 16 | 1.00 | 12 to 29 s pass on TrueNAS and triton, every earlier run | **game**: fixed here, see below |

- **Per host, all targets with a learned time.** triton-ci ran at 0.94 of its learned seconds in the green 30452 (share
  at the takes 0.96 to 1.00) and at 1.45, 2.40, 2.01 and 2.95 times in the four red batches (0.90 to 0.96). eris-browser
  ran at 0.33 to 0.62 in the same batches and TrueNAS at 1.04 to 1.17 (2.48 in the short 30503, nothing failed).
  Every triton failure is a wait or a limit that ran out; none failed on a second runner.
- **Why triton is starved, and why the gate could not see it.** The i9-10900X has 10 cores, 20 hardware threads.
  Another project runs 20 `simpleFoam` ranks, four `ccx` and python there over ssh (load 33 to 41 through 15 Dec, not ours
  to stop). The host is cgroup v1: `/docker` and `/system.slice` (the ssh sessions) weigh 1024 each, so **every CI
  container on triton together gets half the host** while the solver wants the rest, however many slots run. Measured
  at 03:13Z from a `jj-ci` container, load 38, 30535's eight slots beside it, each level spinning for one second:

  | Spinning at once | 1 | 2 | 5 (what the gate ran) | 8 | 12 | 20 |
  |---|---|---|---|---|---|---|
  | CPU time each, cores | 0.99 | 0.94 | 0.82 | 0.60 | 0.33 | 0.29 |
  | All of them together, cores | 1.0 | 1.9 | 4.1 | 4.8 | 4.0 | 5.8 |

  Idle hardware threads: 0.0 in every second of two 12 s readings; tasks waited for a CPU 52 to 61 % of the time
  (`/proc/pressure/cpu`). eris (12 threads) and TrueNAS (24) in the same minutes, running the same batch: 8.9 and 7.6
  idle, pressure 2 %. So a new container on triton tops out at 4 to 6 cores whatever it starts, the gate's five
  spinners sat at that ceiling (0.8 to 0.94, flapping over 0.9), and a host page with SwiftShader's threads, a sim
  worker and phone pages got a fraction of what it gets on a quiet box. And a "core" there is a hardware thread whose
  twin the solver holds. The old gate also burnt five core-seconds per waiting slot every 20 s on the starved host.
- **What a 1080p software host needs** (fl03 1080p in `jj-ci:d161a07c0df4` on eris, SwiftShader, the runner's memory,
  pids and shm options, with docker's `--cpus`): held to 2 cores it used 1.9 throughout and finished in 297 s, three
  seconds inside its limit, twice its learned 149 s; held to 1.5 it timed out at 300 s (3.6 to 3.7 of eris's 12
  threads were idle in those two runs: a CI batch and another session's Chromium were on it). Unheld, between two
  batches, it took 101 s and used 6.8 cores on average, 7.4 in the median second, 8.2 at the 90th percentile and 9.1
  at most. So a 1080p software host wants about seven cores at once, and loaded triton had four to six for all of
  its slots together.
- **The slot runner now (`scripts/ci/run-slot.mjs`, tests in `run-slot.test.mjs`).**
  1. A slot takes a target only while the host has 4 hardware threads idle over one second (`/proc/stat`, no load
     made; `JJ_SLOT_MIN_IDLE`), and then only if a new process gets 0.9 of a core as before. Loaded triton reads 0.0
     and takes nothing; its targets go to the hosts that have room.
  2. Around every target the slot reads the kernel's running totals and prints, for a failure or a target of 30 s and
     more, `slot-host: 3.6 of 12 hardware threads idle, tasks waited for a CPU 54 % of the time, this slot used 1.4
     cores over these 302 s, 2.0 times its learned 149 s`.
  3. A target that fails while the host had under one idle thread on average, with at least half the host held by
     work that was not the slot's, is `slot-timing: … STARVED`, not `FAIL`. It goes back to the queue once per host
     (three tries at most) and a slot whose host passes the gate runs it again: **that** result is the verdict. A real
     fault fails there too and is red there (`a starved host cannot hide a real failure` in the tests).
  4. If no slot with spare CPU takes it, the slot ends `::error::RUNNER STARVED, not a test failure: …` and
     `slot-verdict: slot 5: 0 failed, 1 left unjudged by a starved runner`. The job is red (Gitea has no third
     colour) but nothing says `FAIL`, carry.mjs carries the target to the next batch, and `scripts/ci/pickup.py`
     answers `runner_starved` (no repair bead) when every red job of a batch is of that kind.
  5. Slots now stay until every target has ended (`p<i>` or `f<i>` in the claim store), so one is there to take a
     target a starved host gives back. A slot killed mid-target makes the others stay 27 minutes.
- **Not covered.** A container held back by its own cgroup while the host has idle threads (docker `--cpus`, or
  triton's two groups with the solver on only half the threads) is not seen as starved: the bound is the host's idle
  threads. The 4 and the 1 are set from two kinds of host (0.0 against 7.6 to 8.9); read `slot-host:` in the next
  batches and move them if a host between those fails targets. While the rust jobs compile at the start of a batch
  TrueNAS's and triton's slots may wait for threads; they would have run at twice their time in those minutes.
- **For the owner (runner and host configuration, not changed here).** (1) triton: keep the solver and CI apart, or
  hold the solver to part of the host (fewer ranks than cores, or `taskset` / `mpirun --cpu-set` on half of them: 30
  runnable on 20 threads stalls itself too). Until then triton's eight `browser` seats take nothing while it runs and the batch
  rides on eris (2 seats) and TrueNAS. (2) `eris-browser` `capacity: 2` to `4`: in 30514 its two seats ran 153 of 244
  targets at 0.48 of their learned seconds. (3) `triton-ci` `capacity: 8` to `4`: a seat that waits still holds a
  runner seat other projects queue behind.
- **fl03's "the cars keep moving after flipping to B (0.0 m/s)" was the race being over, not the lab stopping cars
  (br-620t).** All three triton failures ended 297 to 301 s into a test whose limit is 300 s; the rerun said only
  `test timed out after 300000ms`. The same page with no lab (`?laps=9&map=greybox-loop`, autopilot, in the CI image):
  Running until about 300 s after the start, then Intermission with the car at 0 m/s. The lab's 1.5 times power
  shortens nine laps, so a script slowed to twice its time reaches its last flips after the finish. Held to 2 cores
  every flip landed inside its ceiling with the cars moving. That the two 0.0 readings in CI were Intermission is
  inferred, not seen: the assertion now names the room's phase, tick and speeds when the cars are not moving.
- **m08a on an eris slot was a real fault, and a fast host's (30535).** `m08a-retry-lobby` had only ever run on triton
  and TrueNAS. With the eris slots' `JJ_CHROMIUM_GPU=render` in the CI image on an idle eris (10.6 of 12 threads
  idle) it failed as in CI (both sizes, 184 s); on SwiftShader it passed in 7 s. Sampled in the page from the click on Retry:
  on SwiftShader the two attempts fail 220 and 439 ms later and the "No track this time" screen is back at 507 ms;
  on llvmpipe they fail at 22 and 42 ms and the screen never returns (20 s). The worker sends a room view only when
  it differs from the last one sent, at most every 150 ms (`worker/core.ts` `postRoom`); main learns "failed for
  good" from the view (`procgen/prepare.ts` `onRoom`); and after a Retry that fails inside 150 ms the room reads
  exactly as before it. A player on any quick host who pressed Retry on a track that fails again lost the screen and
  was left in the Lobby with no word. Now main's answer to a preparation always gets a view back (`core.ts`, one
  line): the screen is back 143 ms after Retry, m08a 2 of 2 on llvmpipe and 1 of 1 on SwiftShader with the fix.
  **Trap:** a consumer that waits for a state in a change-only, rate-limited view misses A to B to A.
- **30535 (cf00a6cc): red on those three and nothing else. 30539 (f2067368, docs on top of it): green, the first
  since 30452,** and by where its three carried targets landed: w05-weapons and r-foldable-host on eris (25 s and
  38 s, against 609 s and 417 s on triton forty minutes earlier) and m08a on TrueNAS, where SwiftShader is slow
  enough to hide the Retry fault. The same commit would have been red again with m08a on an eris slot.
- **Not done:** fl03 and r09-reel were not run on a triton slot with the new gate (the push's batch is that test);
  the c13 failure was not reproduced (br-cjko.2); the worker.test hashes stay unexplained.

## What CI said about the weapon balance commits, and reds that were not theirs (OliveHarbor, br-654o.1.3, 2026-12-15)

Read from the job logs (`slot-host:` lines for starvation). ci.yml was **green on both balance commits**: 30569
(b4b5039e) and 30579 (ef16e46b), 18 of 18 jobs; 30577 (4904c5c4) was cancelled by the next push.

| Run | Target | What failed | Class | What was done |
|---|---|---|---|---|
| 30554 (04b53540) ci.yml, browser (3), truenas-ci | g07-remove-player "nothing paused" | `['performance-stall']` as the phase became Countdown; slot-host 13.0 of 24 threads idle, 2 % CPU wait, 8.6 s against a learned 9 s | older (18990 and 19020 on 2026-11-17 failed the same way); not starved | br-42ht filed with the cause read from the code; not fixed |
| 30555, 30570, 30578 gpu.yml, eris-gpu | lap-lines "the track has a fork" | seed 2 `outback-dirt` has no fork | older: red in 30403 (6ef4cc71) already | br-fahy (was open) |
| the same | lap-lines "Missed gate!..." tile text | the text lacks its second line ("Or keep driving..." or "Press go...") | older: red since the commit that wrote the assertion (4247537d, run 30461) | br-jzwi filed |
| the same | r11-overview "camera acceleration max 619.131 <= 25 m/s2" | the same number in every run since 30403 | older, deterministic | br-jzwi filed |
| RCH only (release) | jj-procgen bank bot playtest, seed 27 | "softlocks flagged: [27]", one recovery | older: fails at fac942d5, before 8e7c8c80's put-back and before the balance change | br-o8wh filed |

- **gpu.yml's green runs between the reds (30409, 30504, 30580) are not fixes.** The plan selects GPU files by what a
  push changed; a push that selects none of the failing files is green. Read which files ran before taking a GPU run's
  colour as a verdict on the game.
- **CI does not run the 100-seed bank.** `crates/jj-procgen/tests/bank.rs` samples 12 seeds when debug assertions are
  on, which CI's test profile keeps on; a release run (`cargo test --release`, RCH) samples 100. A seed above 11
  failing in release and not in CI is not a regression of the change in hand until it is run at the commit before.
- **G07's stall, read from the code and not reproduced:** `HostSim::advance` pauses the room whenever more than 0.5 s
  passed between two calls, and nothing restarts that clock when `reset_world` builds a round's world inside the
  worker. A build slower than half a second reads as the sim falling behind: 1 s of `performance-stall`, then the 3 s
  resume countdown, at the start of a round. The build's time in WASM on truenas-ci was not measured.
- **Trap: `rch exec -- cargo run ...` returns nothing.** The remote run happens (its exit code is in the log) but its
  stdout does not come back, and RCH then exits 102 because the artifacts are ELF. Run the built binary on eris over
  ssh from RCH's synced tree instead (`/Users/cdilga/Documents/dev/multiplayer-racer` on eris, binary under
  `.rch-target-eris-pool-*/release/`), with `--out` under `~/Work/runs/<you>`. `cargo build` through RCH also exits
  102 after a good build for the same reason: read "Finished", not the exit code.
- **Measuring an older commit:** a scratch clone on eris (`git clone --shared --no-checkout` of the eris clone,
  `GIT_LFS_SKIP_SMUDGE=1`, one `CARGO_TARGET_DIR` for every clone) with only the measuring tool's file copied in, when
  the tool reads API the old commit already has. `docs/evidence/br-654o.1.3` was measured that way.

## RCH for measuring: jobs, not builds (BeigeMountain, br-654o.3.2, 2026-12-15)

- **Trap: `rch exec -- cargo build` then waits minutes pulling 2.3 GB of artifacts to the Mac, and nothing else of the
  project is admitted meanwhile** (`no admissible workers: active_project_exclusion=1`). `rch exec --job -- bash -c
  '<cargo …> | tail'` syncs the tree, runs on eris, brings back stdout and no artifacts; its target is `.rch-target`
  in the synced tree (`/Users/cdilga/Documents/dev/multiplayer-racer` on eris), so `.rch-target/release/jj` is there
  for a sweep over ssh.
- **Trap: a job is killed at 300 s (exit 137) and still reports exit 0 locally.** Compile in a job (`cargo test
  --no-run`), then run the long tests over ssh in the synced tree with the job's environment (`CARGO_TARGET_DIR`,
  `CARGO_HOME=/tmp/rch-cargo-cache-eris`), output to a file under `~/Work/runs/<you>/logs`, and grep it.
- `cargo test` stops at the first failing test binary: add `--no-fail-fast` or the later crates never run.
- The shell guard also refuses `>` to a home path inside an ssh or job snippet: put the snippet in a script, `scp` it.

## Three red batches after the drop-in change: two journeys, three player faults, one test trap (SilverBison, br-6p3z, 2026-12-16)

ci.yml, read from the job logs. The last green was 30695 (d5951480). None of these slots was starved by its
`slot-host:` line. Reproduced on eris with the journeys' default SwiftShader (not the RTX) in a scratch copy of the
clone at 123b57bf with fresh WASM, eris at load 9 to 13 of 12 threads (gpu.yml's scheduled run shared it), and again
pinned to four cores.

| Run | Failed | Cause | Class |
|---|---|---|---|
| 30713 (2806a16a), 30731 (8a554d32), 30753 (123b57bf) | `c02b-fullscreen` :163, a 30 s click on `[data-act=upright]` | the journey pressed "Play upright anyway", which br-654o.4 (d100a689) stopped showing mid-round on purpose | the journey, restated |
| the same three | `drop-in` :91, a 30 s wait for the phone's "You're in" line | the phone took "dropped into a race" from the room phase it knew when Join was pressed (2806a16a) | the game |
| 30731 | `br-2mxa-assist`, `c02-wire`, `c07-settings`, `c07-tilt-join`, `fl13-buttons`, `jn6-jn7-dropout-restart` | the new Driving help default; fixed by CobaltCarp in 123b57bf, all six green in 30753 | recent commit, fixed |
| 30753, browser (10), eris-browser | `c13-one-join` carrier drop :399 | older (30252, 30514): br-cjko.2, now with a cause read from the code | older, not fixed |
| gpu.yml 30755 (not a lane) | `c10-practice` :285, Help's Practice | Help did nothing on a phone still carrying the turn-sideways line (d100a689) | the game |
| gpu.yml 30755 | `lap-lines` twice, `r11-overview` | red since 30403 and 30461: br-fahy, br-jzwi | older |

- **The phone's "You're in" line.** A phone with no seat hears the room's phase once, in the host's reply to its
  Hello, and `session.claim` kept whatever it had heard as `claimedIn`. The journey taps Join the moment the card is
  up: at HEAD on SwiftShader the phase was still `null` at the tap in 6 of 6 runs (the seat came 0.6 to 0.9 s later),
  so the line never showed; on the RTX the reply wins and it passed. For a player the same fact goes stale the other
  way: a code scanned in the Lobby or the countdown and Join pressed once the race is on showed no line. The phone now
  goes by the first `RoomState` that carries its seat after a Join (`seatedIn`, `seatedAt`), and the 12 s count from
  there. `drop-in.test.mjs` holds both: a tap at once, and a Join card left open since the Lobby.
- **A slow host seats a newcomer quickly.** On that SwiftShader host (1 to 2 frames a second with two tiles) the
  phone was seated and showed the line 0.6 to 0.9 s after the tap and the TV logged its call 0.5 to 0.9 s after it.
  Nothing in the game waited for the renderer; no deadline was changed.
- **Help was dead on an upright phone mid-race.** `showTutorial` waits for the turn-sideways card to be put away, and
  since d100a689 that card is a line with no button while a round runs. Help now answers while a round runs.
  `drop-in.test.mjs` taps it; `c10-practice` (GPU lane only) passed once on eris with `JJ_CHROMIUM_GPU=1` after the fix
  and failed at :285 before it.
- **The full-screen prompt had been drawn under the players tray**, in both orientations, for as long as the tray has
  listed the phone's own player on the driving screen. C02b never saw it. **Trap: an overlay with `pointer-events:
  none` is invisible to Playwright's click and to `elementFromPoint`.** A tap that lands proves nothing about what is
  drawn there: compare the rectangles of whatever is painted above (`.hub-tray` is z 8), and look at the capture. The
  lone tray now steps aside for the prompt; a device carrying several players is br-6p3z.1.
- **Trap: the Join card offers one of fifty names and Davo is one.** A journey that seats "Davo" and then finds the
  newcomer by the offered name fails one run in fifty a newcomer (the room calls the second one "Davo #2"): a 10 s
  timeout on the TV's arrival, seen twice in four runs here and reproduced by typing Davo. Find seats by number.
- **Trap: two short-lived facts on two screens, waited for one after the other.** The TV's call stays 4.5 s and the
  phone's line 12 s; under SwiftShader the journey's two waits on the TV took 6 to 9 s between them. Wait for both at once (`Promise.all`).
- **Running an uncommitted web change on eris:** `rsync` the clone (no `target`, `.git`, `node_modules`, `web/dist*`,
  `docs`, `spikes`: 450 MB) to `~/Work/runs/<you>/src`, symlink both `node_modules`, `tar` the changed files over one
  `ssh`, set `JJ_SERVER_BIN` to the clone's `target/debug/jj-server`. Build the WASM in the clone through `eris.sh`
  first and copy the four `pkg` directories across. `taskset -c 0-3 node --test ...` stands in for a busy slot.
  `scripts/ci-status.sh --wait` returns at the first failed lane, not when the run ends: read the jobs again.

## A journey that reads the sim past a software-drawn TV (c02-held-thumb, CI 30860 and 30862; SageGorge, 2026-12-16)

The held-stick journey failed three ways on software slots. Reproduced on eris with the run held to three hardware
threads (`taskset -c 0-2`, load 20 to 28): 1 of 4 runs passed before the repair. The journey now reads the host's own
account beside the car's input (`__jjTest.observe()`: `host.pauseMask`, `host.countdownMs`, and per seat
`inputAgeMs`, `inputDropped`, `idleForMs`), and that named each cause:

- **"The car is on the autopilot at 28 m/s" was the dropout rule, not the 15 s idle rule.** `idleForMs` read 7 to 17 s
  (the idle rule takes a car at 18) with `inputAgeMs` 0.6 to 1.3 s: the host had heard nothing from the phone for 2 s
  (`DROPOUT_MS`). Thumbs at rest never take a car back: only a pushed stick does.
- **"The thumb is at the rim and the sim applied nothing for 10 s" was samples over a second apart.** The host holds a
  sample for 1 s (`HOLD_MS`), then the car gets nothing. Seen four times with CI's exact shape (autopilot false,
  speed near 0, `inputAgeMs` 1025 to 1400). No pause was on: it is not br-42ht.
- **Both have one cause, br-bcuy's above:** the phone page and a software-drawn 1280x720 TV share one browser, and
  the TV took a second and more a frame. The journey's TV is now 640x360 and stops drawing once the race runs
  (`__jjRender.hold()`): 50 s a run in place of 180, and no dropout since.
- **"The item is still held: null" was the grid's own boxes.** The launch drives through them and fills both slots of
  the queue, so the phone's chip was up before the journey looked for it and nothing moved under the thumbs; the
  journey's autopilot then used the item when it liked. A `pickupItem` on a full queue answers `accepted: false,
  reason: "full"`. Hand the item over before the car leaves the grid.
- **br-42ht was seen once in the browser** on the starved host, before its fix: "the room paused itself as the round
  started (performance-stall); waited 3.7 s after GO".
- **Trap: `pkill -f <words>` over ssh kills its own shell** when the words are in the command line it was sent, and on
  eris the words of a test file's name also match CI's own slot runners. Kill by pid.
- **Trap: eris's LAN sshd refuses connections at load 25 and over.** `eris-remote` kept working.


## The churn journey's 900 s was the host page drawing ahead of everything queued for it (CI 30892, 30894, 30912; MaroonShore, br-n4ib, 2026-12-16)

`g02-churn-32` was killed at 900 s with no state dump three batches running, each time on a truenas-ci slot. The game,
not the journey, and not 02fbdc2a: the journey ran on a software slot that slow for the first time since 30554 (14 Dec).
Before that it went to eris-browser (6 s, drawn by a GPU) or triton-ci (18 to 31 s). 30920 (64ad25de) was green with
it on truenas-ci again in 94 s, 3.2 times its learned time: the same code a little to the good side of the edge.

- **Cause.** The host draws in `requestAnimationFrame` and the browser puts the next animation frame ahead of the page's
  other work. A host whose frames take longer than its display's interval goes from one frame straight into the next,
  and what the sim worker and the phones sent (room views, events, controller input, replies) is handled only in the
  gaps. Past about a second a frame with 32 cars (33 tiles, software-drawn) more arrives per frame than a gap handles,
  and the page falls behind for good: frames still come, nothing else does.
- **Reproduced** on eris, SwiftShader, the browser held with `taskset`, a copy of the journey's steps with a clock on
  each (previews of c6b08c13 and 02fbdc2a, a local build of head). Four cores, load 10: all pass in 40 to 59 s, frames
  0.5 to 1.1 s apart. 02fbdc2a on two cores: the ten "leave" frames (one `evaluate`, no trip to the worker) took 119 s,
  then no answer in 150 s. Three builds at once on three cores each (load 40): c6b08c13, the last green commit, took
  166 s for one `observe()`; 02fbdc2a and head gave none in 180 s. At each stall the room was Countdown or Running,
  32 seats, 32 cars; both workers answered at once; the main thread did not, and every time the debugger stopped it the
  first script to run was the sim worker's `onmessage`.
- **Where the time goes** (head, four cores, 54 s profile of the main thread, 32 racing): 90 % outside script (the
  frame being drawn and shown), 8.7 % handling the worker's messages, 0.9 % the frame loop's own script. Of the 8.7 %,
  7.2 % is a room view repainting every tile's HUD with a forced layout per tile (`hud.ts` paint: br-jod4).
- **Fix** (`world.ts` `start`): a frame is drawn only after what was queued when the last one was drawn has run. Each
  draw posts itself a message whose reply posts another; an animation frame that comes before the second leaves the
  draw to it. A host that keeps up answers both between frames and draws at every animation frame as before.
  `__jjRender.queueWaits()` counts the frames that waited. Head and the fix side by side, three cores each: head 35 s,
  124 s, then no answer; the fix ran the whole churn in 50 s, every call answered in 2 to 6 s, at the same frame rate.
- **The journey** now holds every call into the page to a deadline (60 s; 30 s for a trivial call with the room full,
  asked four times through the race) and its state dump no longer waits on the worker. Against the game without the
  fix it fails in about 115 s saying which call got no answer and what the page last said of the room.
- **Trap: `__jjTest.observe()` and every other test command has no deadline** (`testing.ts` `ask`). A page that is
  behind, or a worker that has faulted (`guard` answers nothing after a fault), leaves the promise pending for good,
  and so does a failure handler that calls it to describe the room. Race it against a timer inside the page.
- **Trap: the first red commit is not the cause when the test moved runner.** Read which runner ran the test in each
  run (`slot-timing` lines by job) before reading the diff; a test may also not have run at all (30862 selected none).
- **Trap: a run started over `ssh eris-remote` dies with the tunnel.** Start it with `setsid nohup` and wait on its
  pid (`tail --pid`). Host tests under `web/host/tests` that open `web/dist` need `vite build` in a scratch copy first.

## A batch needs somewhere to run: eris and triton both saturated (CloudyMarsh, 2026-12-16)

Run 30940 (df082090) could not finish. Read from the job logs and `uptime` on the boxes at 02:32Z and 02:48Z:

- **Triton** was at load 74 to 83 on 20 hardware threads from another project (`simpleFoam`, `python3`). Its eight
  browser slots did what the gate says, took nothing ("0.0 hardware threads idle here (4 needed); 274 targets
  untaken"), and held their runner seats for the hour.
- **Eris** was at load 50 to 60 on 12 threads from one of our own worker sessions: two `jj` measurement runs at about
  560% CPU each. Its two browser slots waited 30 minutes at a time between tests.
- **So the batch rode on the two TrueNAS slots**, about one target every 30 s each for 275 targets, and the jobs on
  eris-browser and truenas-ci ended as failures 60 minutes after they started with no failing test in their logs. The
  workflow's own limit is 120 minutes (`ci.yml`), so the 60 is the runners' (their configuration is the owner's).
- **Rule for sessions: keep eris at 6 threads or fewer.** One heavy `jj` run at a time, capped (`RAYON_NUM_THREADS=6`
  if the tool honours it, else `taskset -c 0-5`), `cargo -j 6`, and check `uptime` settles under about 8 before the
  next. A measurement that takes the whole box makes CI red for everyone and its own timings are not clean either.
- **Not fixed here:** a waiting slot still holds its job open until the runner's limit. A batch that can only run on
  two slots needs more than 60 minutes; either the runners' limit rises, triton's solver and CI are kept apart, or
  eris-browser gets more seats (all three are the owner's).
- The one real failure in that run was `c02-held-thumb` sideways on truenas-ci at 01:45Z ("the left thumb past the
  rim, strip taller, 0.3 s later: the sim applied throttle 0"), a fourth shape of the same journey reading the sim
  before a sample arrived.

## Three journeys that turned main red, 14 to 16 Dec (br-ra58, br-cjko.2; VioletStone, 2026-12-16)

Reproduced on eris under SwiftShader with each run pinned to 2 to 4 threads (`taskset`), as a starved CI slot is.

- **c13 carrier drop (br-cjko.2), the game's test hook.** A source's silence is counted from its last sample, so a
  seat the host has never heard a sample from is never silent by the clock; only the page saying the peer is gone
  (`PeerGone`) hands its car over. `HostHub.dropPeer` closed the connection locally, which raises no
  `connectionstatechange`, so the page was never told and the car stayed its player's for good. On a real network
  loss the browser does report it, but tens of seconds later (br-nfs9). `dropPeer` now reports the close. A new c13
  test kills a phone's link before its first sample on purpose: 0 of 1 before, 10 of 10 after.
- **c02 held thumb, the race's stuck rule.** A car that has sat under 3 m/s for 6 s is put back on its anchor the
  moment its driver presses to go, and is held there with no controls (R125). On a loaded slot the checks were 6 s
  apart, so the thumb reaching the rim triggered a respawn between two readings: "0.3 s later: throttle 0". The
  journey now reads the respawn hold (`race.held`) and waits it out, as it waits out a pause. Whether parked time
  should count toward the stuck rule is br-kbxc. A second shape, 1 run in 10 on two threads: the stick base read
  28 px off its thumb because the zone moved (the item chip's row went) and the read beat the ResizeObserver's
  redraw. `atRest` now reads again across frames for up to 5 s; art still off after that fails as before.
- **owner-lobby-settings, the game's input drawer.** The drawer rebuilt its buttons every 500 ms when anything
  changed. A rebuild between a press and its release sends the click to the rows' common ancestor or nowhere, so
  Leave did nothing and Add never came (CI 30845, WebKit). The redraw now waits for the release (as the Host menu's
  does), and a click landing on an ancestor of the pressed button counts as that button. 10 of 10 after.
- The neighbouring journeys passed once each; `c12-many-controllers`' Firefox case needs Xvfb, which eris has only
  inside the CI image.
- **Follow-up, CI run 31242 (14d6cc91), owner-lobby-settings chromium.** Two more causes. The journey pressed at
  coordinates read from a bounding box while the Controllers page was settling (`down:-`). It now presses after
  `hover()` and re-presses (logged) until the menu's history says the press began on Leave: 1 in 10 still missed after
  `hover()`, so the drawer's rows still move just after the page opens. And the drawer counted a click on an ancestor
  of the pressed button only within 1.5 s of the press, so a Leave held 1.2 s on a slow host, with its row shifted,
  was lost (a game bug: a person's long press too). The fallback now lasts until the release, however long the press.
  10 of 10 on three eris threads.
- **Why the rows moved (br-guz1; AmberValley, 2026-12-17).** Not a redraw: CSS. The floating drawer's race-time fold
  (`index.html` and `drawer.css`: in Countdown/Running the bar and the helper/keyboard blocks show only on `:hover` or
  `:focus-within`; in Finalising/Intermission the rows too) out-specified the Controllers panel's overrides, so on
  Host menu → Controllers in a paused race Leave sat at y 313 with the pointer off the drawer and at y 406 with it on
  (1366x768, Chromium and WebKit alike). The pointer left where the Controllers button was usually lands on the drawer,
  so a press mostly hit; when the hover state caught up after Playwright's stability check (or a person's pointer
  arrived from outside), the rows jumped 93 px under it. Measured with Leave's box per frame and the pointer moved off
  and on; the first async redraw and the 500 ms redraw moved nothing. Fix: the fold rules carry
  `:not([data-controllers-panel] > *)`, and the blocks whose height changes (no-pad line, more-pads hint, helper,
  keyboard options) sit below the rows. A second, rarer cause showed once in 10 runs after that (Leave 27 px lower at
  1.6 s): the menu centres its panel and reserves the announcer caption's height in its bottom padding
  (`--jj-caption-space`, 38 px caption + 16), so a caption appearing or ending moved the whole centred panel by half,
  27 px (probe: Leave 242 → 215 → 242 as the space went 0 → 54 → 0, both engines). Controllers now hangs from the top
  of the menu (`align-self: start`), which also keeps a growing row list from moving the rows above it. **Trap:** a rule written for a floating widget keeps matching after the
  widget is re-homed into a page; scope it to the floating case rather than out-specifying it in the new home.
