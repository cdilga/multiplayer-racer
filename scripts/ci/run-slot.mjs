#!/usr/bin/env node
// Run one CI browser slot (docs/infra/ci.md). The targets scripts/ci/plan.mjs selected (whole files, or single tests
// of a long file: scripts/ci/targets.mjs) are one queue that every slot of the run works through: a slot takes a
// target only while its host has spare CPU, its own packed share first and then the longest of what the other slots
// have not taken, and runs it with the environment its suite always had in CI. So a host that is busy with something
// else (CI 30187 and 30244: another project's solver held triton's 20 cores) leaves its share to the hosts that are
// not. Every target a slot takes runs even if an earlier one fails; the slot fails if any did. Prints one
// `slot-timing: <s>s <pass|FAIL> <target>` line per target, which scripts/ci/durations.mjs and carry.mjs read.
//
// Usage: node scripts/ci/run-slot.mjs <slot> '<slots JSON from plan>'   (env: JJ_SOAK_S for the SSE soak)
// Env: GITHUB_RUN_ID with JJ_STORE_TOKEN or GITEA_TOKEN (the queue is in Gitea's package store), or JJ_CLAIM_DIR (a
//   directory, for one host and the tests). With neither, the slot runs its own packed targets and nothing else.
//   JJ_SLOT_MIN_SHARE (0.9): the share of a core a new process must get here before a target is taken.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { fileOf, nodeArgs } from './targets.mjs';

const [slot, json] = process.argv.slice(2);
const plan = JSON.parse(json || '{}');
// Every job computes the same plan, so a target's place in it names the target to every slot.
const all = Object.keys(plan)
  .sort((a, b) => a - b)
  .flatMap((home) => plan[home].map((t) => ({ t, home })))
  .map((x, i) => ({ ...x, i }));
if (!all.length) {
  console.log(`slot ${slot}: nothing selected`);
  process.exit(0);
}
let durations = {};
try {
  durations = JSON.parse(readFileSync(join(import.meta.dirname, 'durations.json'), 'utf8'));
} catch {}
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// The queue: `c<i>` is target i taken (the store refuses a second upload of a name, so one slot gets it) and
// `s<slot>.<i>` says which slot meant to, so a rerun of that slot's job runs again what its first attempt took.
async function giteaStore() {
  const run = process.env.GITHUB_RUN_ID;
  if (!/^\d+$/.test(run ?? '')) return null;
  const server = process.env.GITHUB_SERVER_URL ?? 'http://192.168.11.12:3001';
  const [owner, pkg] = ['cdilga', 'jj-ci-claims'];
  for (const tok of [process.env.JJ_STORE_TOKEN, process.env.GITEA_TOKEN]) {
    if (!tok) continue;
    const headers = { Authorization: `Basic ${Buffer.from(`${owner}:${tok}`).toString('base64')}` };
    const get = (path) => fetch(`${server}/api/v1/packages/${owner}${path}`, { headers });
    if (!(await get('?type=generic&limit=1').then((r) => r.ok, () => false))) continue;
    return {
      where: `${pkg}/${run} in the package store`,
      async list() {
        const r = await get(`/generic/${pkg}/${run}/files`);
        if (r.status === 404) return [];
        if (!r.ok) throw new Error(`the claim list answered ${r.status}`);
        return (await r.json()).map((f) => f.name);
      },
      async put(name) {
        const r = await fetch(`${server}/api/packages/${owner}/generic/${pkg}/${run}/${name}`, { method: 'PUT', headers, body: `slot ${slot}\n` });
        if (r.status !== 201 && r.status !== 409) throw new Error(`claim ${name} answered ${r.status}`);
        return r.status === 201;
      },
      // Old runs' claims go (slot 1 only): a few hundred tiny files a run would otherwise stay for good.
      async prune() {
        const r = await get(`?type=generic&q=${pkg}&limit=100`);
        for (const v of r.ok ? await r.json() : []) {
          if (v.name === pkg && /^\d+$/.test(v.version) && Number(v.version) < Number(run) - 30) await fetch(`${server}/api/v1/packages/${owner}/generic/${pkg}/${v.version}`, { method: 'DELETE', headers }).catch(() => {});
        }
      },
    };
  }
  return null;
}
function dirStore(dir) {
  mkdirSync(dir, { recursive: true });
  return {
    where: dir,
    list: async () => readdirSync(dir),
    async put(name) {
      try {
        writeFileSync(join(dir, name), `slot ${slot}\n`, { flag: 'wx' });
        return true;
      } catch (e) {
        if (e.code === 'EEXIST') return false;
        throw e;
      }
    },
    prune: async () => {},
  };
}
/** A store call, tried again for a minute: a hiccup in Gitea must not turn into a slot that took nothing. */
async function steady(call) {
  for (let n = 0; ; n++) {
    try {
      return await call();
    } catch (e) {
      if (n >= 6) throw e;
      console.log(`slot ${slot}: ${e.message}; again in 10 s`);
      sleep(10_000);
    }
  }
}
let store = null;
try {
  store = process.env.JJ_CLAIM_DIR ? dirStore(process.env.JJ_CLAIM_DIR) : await giteaStore();
} catch (e) {
  console.log(`slot ${slot}: no queue (${e.message})`);
}
const taken = async () => new Set(await steady(() => store.list()));
const untaken = (names) => all.filter((x) => !names.has(`c${x.i}`));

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
// A slot waiting for a turn leaves when the queue is empty: the other slots took everything.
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
  // Without a queue nobody else can run this slot's targets: after 25 minutes it runs them rather than hang the job.
  for (let pass = 0; gated && (store || Date.now() - began < 25 * 60_000); pass++) {
    for (let turn = 1; turn <= turns && gated; turn++) {
      const waited = ((Date.now() - began) / 1000).toFixed(0);
      const r = spawnSync('flock', ['-n', '-E', String(BUSY), join(gateDir, `${turn}.lock`), process.execPath, ...process.argv.slice(1)], {
        stdio: 'inherit',
        env: { ...process.env, JJ_SLOT_TURN: `${turn} of ${turns}, waited ${waited} s` },
      });
      if (r.error) gated = false;
      else if (r.status !== BUSY) process.exit(r.status ?? 1);
    }
    if (gated && store && pass % 6 === 0 && !untaken(await taken()).length) {
      console.log(`slot ${slot}: the other slots took every target while this one waited for a turn; nothing to run`);
      process.exit(0);
    }
    if (gated) sleep(5000);
  }
  console.log(`slot ${slot}: not gated (${gated ? 'waited 25 min for a turn' : `no flock or no ${gateDir}`})`);
} else if (process.env.JJ_SLOT_TURN) console.log(`slot-gate: slot ${slot} has turn ${process.env.JJ_SLOT_TURN}`);

// Spare CPU, measured: a few processes spin for a second and report the CPU time they got. On an idle host each gets
// a whole core; on triton under another project's 28 solver ranks they got 0.5 to 0.6 (14 Dec 2026) and the journeys
// there ran at 2 to 3.6 times their learned time and timed out. In 30252 (the first batch with the queue) triton's one
// failure was a target taken at 0.83 to 0.89 that ran at 4.9 times; its targets taken at 0.96 and over passed, as did
// every target on hosts at 0.94 to 1.0. Under 0.9 the slot waits and leaves the queue alone.
const minShare = Number(process.env.JJ_SLOT_MIN_SHARE ?? 0.9);
let lastFit = { at: 0, got: 1 };
function share() {
  if (Date.now() - lastFit.at < 30_000) return lastFit.got; // measured a moment ago, before the last target
  const k = Math.max(2, Math.floor(availableParallelism() / 4));
  const spin = 'const t=Date.now();while(Date.now()-t<1000);const u=process.cpuUsage();console.log((u.user+u.system)/1e6)';
  const r = spawnSync('sh', ['-c', `${Array(k).fill(`"${process.execPath}" -e "${spin}" &`).join(' ')} wait`], { encoding: 'utf8' });
  const got = (r.stdout ?? '').trim().split('\n').map(Number).filter(Number.isFinite);
  const mean = got.length ? Math.min(1, got.reduce((a, b) => a + b, 0) / got.length) : 1;
  if (mean >= minShare) lastFit = { at: Date.now(), got: mean };
  return mean;
}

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
// time, between 15 and 25 min; GNU timeout signals its whole process group, so the browsers go too.
const limitS = (t) => Math.min(25 * 60, Math.max(15 * 60, 3 * (durations[t] ?? 0)));
let failed = 0;
function run(t) {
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

if (!store) {
  console.log(`slot ${slot}: no queue here (no run id or no store token): its own ${plan[slot]?.length ?? 0} targets`);
  for (const t of plan[slot] ?? []) run(t);
  process.exit(failed ? 1 : 0);
}
console.log(`slot ${slot}: ${all.length} targets queued as ${store.where}`);
if (slot === '1') await store.prune().catch(() => {});
const mine = `s${slot}.`;
const before = await taken();
// A rerun of this slot's job: what its earlier attempt took runs again, so a rerun never passes by doing nothing.
const again = all.filter((x) => before.has(mine + x.i));
if (again.length) console.log(`slot ${slot}: a rerun of this job: the ${again.length} targets it took before run again`);
for (const x of again) run(x.t);
const order = [...all.filter((x) => x.home === slot), ...all.filter((x) => x.home !== slot).sort((a, b) => (durations[b.t] ?? 60) - (durations[a.t] ?? 60))];
// A slot on a busy host waits for as long as the queue keeps moving; if nothing has been taken by any slot for 30 minutes
// no host can run what is left, and the slot fails saying so (a busy host, not a test).
let waiting = null;
for (;;) {
  const names = await taken();
  const next = order.find((x) => !names.has(`c${x.i}`));
  if (!next) break;
  const got = share();
  if (got < minShare) {
    const left = untaken(names).length;
    if (!waiting || waiting.left !== left) {
      if (!waiting) console.log(`slot-fit: slot ${slot} waits: a new process gets ${got.toFixed(2)} of a core here (${minShare} needed); ${left} targets untaken`);
      waiting = { left, since: Date.now() };
    } else if (Date.now() - waiting.since > 30 * 60_000) {
      console.log(`::error::slot ${slot}: no host had spare CPU: ${left} targets untaken for 30 min, and here a new process gets ${got.toFixed(2)} of a core (${minShare} needed). A busy host, not a failed test.`);
      failed++;
      break;
    }
    sleep(Number(process.env.JJ_SLOT_POLL_MS ?? 20_000));
    continue;
  }
  waiting = null;
  await steady(() => store.put(mine + next.i));
  if (!(await steady(() => store.put(`c${next.i}`)))) continue;
  console.log(`slot-fit: ${got.toFixed(2)} of a core; slot ${slot} takes ${next.home === slot ? 'its own' : `slot ${next.home}'s`} target ${next.i}`);
  run(next.t);
}
process.exit(failed ? 1 : 0);
