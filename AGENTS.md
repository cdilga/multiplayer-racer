# Agent Instructions

This repository uses `br` (Beads Rust) for task tracking and `bv` for graph-aware triage.

> `CLAUDE.md` is a symlink to this file. Claude Code and other agent tools read the same instructions.

## Sessions

R151 allows at most two agents at once. Prefer OpenAI Codex with Sol or OpenCode with DeepSeek.
Use Sonnet when those are unavailable. Use one shared checkout and scoped file reservations
when another agent is active. Keep build output on the runner and read only the relevant tail.

## ⚠️ Owner direction: read first, overrides everything below

Joystick Jammers is developed on `main`. 0.3 "Chaos" is being built (R151/R152). Precedence:
**owner ruling → 0.3 plan → Playtest-1 and master plans → beads → code.** A bead, old test or older doc can't
override a ruling; flag the conflict instead of changing the ruling.

| Doc | Role |
|---|---|
| `docs/policies/owner-direction-2026-09-29.md` | **Normative rules** (short form; the newest ruling wins). |
| `docs/plans/v0.3-chaos-plan.md` | **What we're building now** (R143–R152). |
| `docs/plans/v0.2-playtest-1-plan.md` | Design reference where the 0.3 plan and rulings don't differ. |
| `docs/plans/v0.2-revamp-plan-2026-09-28.md` | Master plan and design reference up to Full 0.2. |
| `docs/plans/v0.2-experience-direction.md` | Website/host/controller/game design brief. |

Most important rules:

- **No arbitrary gameplay-count caps anywhere** (players, seats, controllers, tiles, cars, live debris).
  No temporary/MVP limits, queues or truncated arrays. Test cohort sizes are samples, not limits.
- Debris stays **dynamic** for the round: never static, merged, deleted, expired or count-budgeted.
- **Rust** game server (day 0, Asupersync, no Tokio) and Rust/WASM simulation core. Asupersync's licence is
  **approved by the owner, absolutely and finally (R112)**, and since R115 (2026-10-07) every
  Jeffrey Emanuel licence is accepted and any agent may read, build and test Asupersync like any other dependency.
- Completely **separate from Physical Soccer**: borrow ideas, never code or dependencies.
- Two-stick controls; no tap-to-fire or accelerometer boost; one player per phone touchscreen.
- No runtime CDNs; all runtime assets/libraries are self-hosted. Cloudflare STUN/TURN is the
  explicitly approved connectivity service (R79).
- Vehicles are **code-built** from reference sheets (R81); damage is **intact → loose → detached**,
  no denting (R86).
- **Host recovery is deferred** (R84): a dead host ends the room.
- **Previews never freeze** (R85): a playtest is a pinned rainbow preview; development continues.
- **Validation in the loop** (R90): every part of the game must be introspectable as data, settable,
  steppable/replayable and fixture-testable by agents. How is your call; that it exists is not
  optional (Playtest-1 plan §13a).
- **TURN** (R88): self-hosted coturn at `turn.dilger.dev` first, Cloudflare TURN as fallback; only TURN
  has a WAN hole, everything else rides Cloudflare tunnels (`docs/infra/turn-and-previews.md`).

## Where we are now (2026-12-24)

- **Phase:** 0.3 "Chaos". A new game core (`crates/jj-chaos`, `web/chaos`) replaces the old one with no
  compatibility layer (R152), proven by running it. Old build, render, procgen and physics method rules
  no longer bind; R4, the caps ban, persistent debris, two-stick controls and code-built vehicles do.
- **Previews:** a push to `main` builds, publishes and smoke-drives a preview, listed on
  `https://jammers-preview.dilger.dev/`. See [CI and previews](docs/infra/ci.md). Production is promoted
  by hand with `scripts/promote.sh`; agents don't promote unasked.
- **Infra:** coturn runs on TrueNAS. Audio is generated on **eris** (`ssh eris`, workspace
  `~/Work/dev/jammers-audio`), never in this repo (R89).
- **Machines:** the working tree, `br` and Agent Mail live on the Mac; heavy builds run on CI or eris.
  Gitea (`tea`, login `gitea-lan`) is primary; GitHub is a passive mirror.
- **Canonical vehicle evidence:** `spikes/art-pipeline/J-cruze-lowpoly/` (see `spikes/README.md`).

### Repository map

| Path | What |
|---|---|
| `docs/` | Policy, plans, process (`docs/README.md` is the index) |
| `crates/`, `web/`, `tools/` | Game code; `crates/jj-chaos` and `web/chaos` are the 0.3 core |
| `art/` | References, style, vehicle sources, contracts; `art/audio/v0.1-music/` is the vibe reference for regenerated music (R13) |
| `spikes/` | Evidence from art/model spikes; nothing imports from here at runtime |
| `.beads/` | Tracker |
| `.claude/skills/`, `.claude/agents/`, `.claude/hooks/` | Project skills, agents, hooks |
| `package.json` (root) | Tooling only: the spikes and skills import three/Playwright from root `node_modules` |

## Architecture (roles): read before reasoning about rendering/perf

- **The host renders the full 3D world** on its screen: usually a laptop driving a TV, but any GPU
  phone or laptop at any resolution/aspect. It owns the simulation (Rust/WASM `jj-sim` in a worker),
  room authority, scores and rendering. Rendering budgets for many cars/tiles are a **host**
  concern, and they never become player caps.
- **Phones, pads, keyboards and hubs are *controllers*, not renderers.** They send input and show a
  light HUD. Controller routes never download the world renderer or simulation.
- **The Rust server** serves bundles and creates/resolves rooms, relays WebRTC signalling and issues
  TURN credentials. Controllers exchange gameplay with the browser host over WebRTC, directly on the
  LAN where possible, through Cloudflare TURN otherwise. No per-input Rust forwarding, media SFU,
  mandatory WSS gameplay fallback or coturn prerequisite (R77/R79).
- **Efficient controls from day one:** compact binary input, fair batching on one connection per
  browser endpoint, fresh queues and two semantic channels; measure actual bytes/packets and input
  age. No participant/source caps or custom FEC prerequisite (R80).
- **One screen first:** extra displays require **explicit owner approval at G-SCREENS** before any
  implementation or replication spike (R78).

## Development loop

- Use `br ready` and `br update <id> --claim` when picking tracker work. Use `br close <id>`
  when the work is done. Coordinate concurrent edits through Agent Mail with narrow paths.
- Run the checks that can catch breakage in your change. For gameplay, keep setup,
  step/replay, scenario banks and `jj` probes in the loop. Inspect visible changes in the
  running game and save captures or measurements when they help verify a result.
- Start Chaos with `scripts/dev.sh`. Vite handles web edits and the Rust watcher
  rebuilds only `jj-chaos` before reloading the game.
- Commit only your paths and use `scripts/push.sh`. The push gate builds and typechecks,
  runs focused tests, then smokes a playable preview on main. Full journeys, GPU and soak run
  independently on a schedule. See [CI and previews](docs/infra/ci.md).
- Promote explicitly with `scripts/promote.sh`.
- Use `scripts/plan-ref.sh` for specific Playtest-1 tasks, sections or rulings.

## Skills

- **`game-asset-reference-modelling`** (`.claude/skills/game-asset-reference-modelling/`): reference
  likeness workflow for any game asset: consistent cameras, measured sections/transitions, geometry
  allocation, local shape tests and target-renderer review. Hawk is a worked example; vehicle work
  still follows the canonical method and validation gate below.
- **`lowpoly-model-from-refs`** (`.claude/skills/lowpoly-model-from-refs/`): **the canonical vehicle
  modelling method (R81)**: per-tier reference sheets → silhouette masks → three.js model script →
  IoU score + optimiser → bake to contract. Use it for any new or redone roster vehicle.
- **`vehicle-model-validation`** (`.claude/skills/vehicle-model-validation/`): the 0.2 acceptance gate.
  Run it before calling any vehicle model, LOD, damage-part, paint/identity, sidecar, loader or
  in-game vehicle-rendering task done.
- **`game-model-prep`** (`.claude/skills/game-model-prep/`): engine-generic background (rigging,
  collider fit, visual QA). Its debris-lifetime advice defers to project policy; JJ debris persists.
- **`threejs-primitive-modelling`**: the Spike H/I method; reference only for vehicles since R81.
- Agents: `.claude/agents/architect.md` (module boundaries, data vs code, decomposition) and
  `.claude/agents/documentor.md`.

## Engineering principles

- **Physics:** find the root cause (units, order of operations, missing setup) instead of scaling by
  large factors. Sustained forces integrate with `dt` once; impulses apply once.
- **Dependencies:** everything bundled and self-hosted. No CDN imports, import maps to CDNs, remote
  fonts, or test-time CDN interception (R70).
- **Logging:** default to none. Never log per frame or per tick; use overlays, receipts, captures or
  one-time logs.
- **Data over code:** profiles, rules, maps and asset contracts are versioned data with validators.
- **Builds:** use CI or remote compute for heavy work. Use focused tests and scenario fixtures
  locally where storage allows.
- **Evidence:** state which build and environment you actually checked.

## Code rules

Preserve other people's edits. Stage specific paths and commit with `git commit -- <paths>`.
Use `scripts/push.sh` to publish the same commit to both remotes with its LFS objects.
Only force-pushing or rewriting published history needs owner approval.

## Default voice for future work

Owner selection, 26 October 2026: **Stevo Australian Announcer Voice** (`stevo-australian-announcer-v1`) is the default for new voice work. It is the QUALITY FrankenTTS recovery of Aussie Maya1; aliases `stevo` and `aussie-maya1-frankentts-v1` resolve to the same unchanged pack. Explicit alternatives remain selectable: original `aussie-maya1-v1` or `chris-announcer-combined-v1`.

Use the user-local skill `/Users/cdilga/.codex/skills/shared-voice-packs/SKILL.md` and shared private registry `/Users/cdilga/Documents/dev/Voices/voices.json`. Generate new Stevo lines with `python3 /Users/cdilga/Documents/dev/Voices/render-frankentts.py --text "Your line" --out /path/to/fresh.wav`; `--voice` selects a local alternative. Original Maya1 uses its separate renderer. This owner instruction permits the shared local workflow on the Mac or eris. Retain the repo's cue, mastering and export checks. Existing paid Maya1 batches, caches and shipped media keep their actual provenance; the commands below that explicitly name Maya1 reproduce those batches and do not implement Stevo batch generation. No automatic regeneration or asset installation follows from the new default.
