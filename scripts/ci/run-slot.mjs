#!/usr/bin/env node
// Run one CI browser slot (docs/infra/ci.md): the targets scripts/ci/plan.mjs packed into this slot (whole files, or
// single tests of a long file: scripts/ci/targets.mjs), one after another, each with the environment its suite always
// had in CI. Every target runs even if an earlier one fails; the slot fails if any did. Prints one
// `slot-timing: <s>s <pass|FAIL> <target>` line per target, which scripts/ci/durations.mjs learns from.
//
// Usage: node scripts/ci/run-slot.mjs <slot> '<slots JSON from plan>'   (env: JJ_SOAK_S for the SSE soak)
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { fileOf, nodeArgs } from './targets.mjs';

const [slot, json] = process.argv.slice(2);
const targets = JSON.parse(json || '{}')[slot] ?? [];
if (!targets.length) {
  console.log(`slot ${slot}: nothing selected`);
  process.exit(0);
}
let durations = {};
try {
  durations = JSON.parse(readFileSync(join(import.meta.dirname, 'durations.json'), 'utf8'));
} catch {}
const bin = resolve('.ci-bin');
// A slot on a runner that passes a GPU through (eris-browser, docs/infra/ci-runners.md) renders the journeys on it
// (JJ_CHROMIUM_GPU=render: same assertions as SwiftShader, rendering off the CPU), so more slots fit on a host.
const gpuSlot = !process.env.JJ_CHROMIUM_GPU && spawnSync('nvidia-smi', ['-L'], { encoding: 'utf8' }).status === 0;
if (gpuSlot) console.log(`slot ${slot}: GPU present, journeys render with JJ_CHROMIUM_GPU=render`);
// The slot gate (CI 30112 and 30138, docs/learnings/ci.md): a host without a GPU runs at most one software-GL slot per
// five cores at once, whatever its runner's capacity is set to; the others wait their turn here. triton-ci's capacity
// went from 4 to 8 on 12 Dec 2026 and seven slots started together on its 20 cores: every one of them ran 3 to 5 times
// slower than its learned time and the timing-bound journeys failed. Each turn is a flock in the host's shared
// /cargo-cache, so a killed slot gives its turn back; a host without that volume, or without flock, is not gated.
const gateDir = process.env.JJ_SLOT_GATE_DIR ?? '/cargo-cache/jj-slot-gate';
const turns = Number(process.env.JJ_SLOT_TURNS ?? Math.max(3, Math.floor(availableParallelism() / 5)));
if (!gpuSlot && !process.env.JJ_SLOT_TURN && turns > 0) {
  const BUSY = 75;
  const began = Date.now();
  let gated = true;
  try {
    mkdirSync(gateDir, { recursive: true });
  } catch {
    gated = false;
  }
  // 25 minutes of waiting is longer than any slot runs when the host is not starved: then run rather than hang the job.
  while (gated && Date.now() - began < 25 * 60_000) {
    for (let turn = 1; turn <= turns && gated; turn++) {
      const waited = ((Date.now() - began) / 1000).toFixed(0);
      const r = spawnSync('flock', ['-n', '-E', String(BUSY), join(gateDir, `${turn}.lock`), process.execPath, ...process.argv.slice(1)], {
        stdio: 'inherit',
        env: { ...process.env, JJ_SLOT_TURN: `${turn} of ${turns}, waited ${waited} s` },
      });
      if (r.error) gated = false;
      else if (r.status !== BUSY) process.exit(r.status ?? 1);
    }
    if (gated) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
  }
  console.log(`slot ${slot}: not gated (${gated ? 'waited 25 min for a turn' : `no flock or no ${gateDir}`})`);
} else if (process.env.JJ_SLOT_TURN) console.log(`slot-gate: slot ${slot} has turn ${process.env.JJ_SLOT_TURN}`);
const base = {
  ...process.env,
  ...(gpuSlot ? { JJ_CHROMIUM_GPU: 'render' } : {}),
  JJ_BIN: `${bin}/jj`,
  JJ_SERVER_BIN: `${bin}/jj-server`,
  ...(existsSync(`${bin}/jj-input-helper`) ? { JJ_INPUT_HELPER_BIN: `${bin}/jj-input-helper` } : {}),
};
const envFor = (f) => {
  if (f.startsWith('web/host/tests/')) return { JJ_NO_WEBKIT: '1', JJ_NO_CAPTURES: '1' };
  if (f.startsWith('web/shared/transport/tests/')) return { JJ_COTURN_REQUIRED: '1' };
  if (f === 'crates/jj-server/tests/sse.test.mjs') return { JJ_SOAK_S: process.env.JJ_SOAK_S ?? '300' };
  return {};
};
// One target at a time within a slot: host pages render on the CPU (software GL) here, and parallel files starve each
// other's timers, so the timing tests would measure the runner, not the host.
// A hung target is killed, not waited for: the runner didn't enforce the job's timeout-minutes, and one hung
// lab-scenes (CI run 5450) held the job, and with it every queued CI run, for 45 min. Three times the target's learned
// time, between 15 and 25 min (under the job's 40); GNU timeout signals its whole process group, so the browsers go too.
const limitS = (t) => Math.min(25 * 60, Math.max(15 * 60, 3 * (durations[t] ?? 0)));
let failed = 0;
for (const t of targets) {
  const f = fileOf(t);
  const start = Date.now();
  console.log(`::group::${t}`);
  const r = spawnSync('timeout', ['-k', '30', String(limitS(t)), 'node', ...nodeArgs(durations, t, !f.endsWith('sse.test.mjs'))], { stdio: 'inherit', env: { ...base, ...envFor(f) } });
  if (r.status === 124 || r.status === 137) console.log(`run-slot: ${t} killed after ${limitS(t)} s (hung)`);
  console.log('::endgroup::');
  const s = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`slot-timing: ${s}s ${r.status === 0 ? 'pass' : 'FAIL'} ${t}`);
  if (r.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
