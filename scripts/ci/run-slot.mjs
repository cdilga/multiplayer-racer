#!/usr/bin/env node
// Run one CI browser slot (docs/infra/ci.md). The targets scripts/ci/plan.mjs selected (whole files, or single tests
// of a long file: scripts/ci/targets.mjs) are one queue that every slot of the run works through: a slot takes a
// target only while its host has spare CPU, its own packed share first and then the longest of what the other slots
// have not taken, and runs it with the environment its suite always had in CI. So a host that is busy with something
// else (CI 30187 and 30244: another project's solver held triton's 20 cores) leaves its share to the hosts that are
// not. Every target a slot takes runs even if an earlier one fails; the slot fails if any did. Prints one
// `slot-timing: <s>s <pass|FAIL|STARVED> <target>` line per target, which scripts/ci/durations.mjs and carry.mjs read.
//
// A red slot means one of two things, and its log says which (scripts/ci/pickup.py reads it):
//   `slot-timing: … FAIL`       the target failed on a host that had spare CPU: a fault in the game or its tests;
//   `::error::RUNNER STARVED`   the target failed while the host had none, and no slot with spare CPU could run it
//                               again: the runner, not the test. The next batch still owes the target (carry.mjs).
// `slot-verdict:` at the end counts both.
//
// Usage: node scripts/ci/run-slot.mjs <slot> '<slots JSON from plan>'   (env: JJ_SOAK_S for the SSE soak)
// Env: GITHUB_RUN_ID with JJ_STORE_TOKEN or GITEA_TOKEN (the queue is in Gitea's package store), or JJ_CLAIM_DIR (a
//   directory, for one host and the tests). With neither, the slot runs its own packed targets and nothing else.
//   JJ_SLOT_MIN_IDLE (4): the hardware threads the host must have idle before a target is taken;
//   JJ_SLOT_MIN_SHARE (0.9): the share of a core a new process must then get;
//   JJ_SLOT_STARVED_IDLE (1): under this many idle over a failed target's run, the failure is the host's.
//   JJ_SLOT_PROC (/proc), JJ_SLOT_POLL_MS, JJ_SLOT_STAY_MS: for the tests.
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
// A target is tried at most three times, and a second or third time only after a starved host gave it back
// (`x<i>.<try>`, below): `c<i>` is its first try taken, `c<i>.2` its second. `p<i>` or `f<i>` says how it ended.
const MAX_TRIES = 3;
const claimName = (i, n) => (n === 1 ? `c${i}` : `c${i}.${n}`);
const settled = (names, i) => names.has(`p${i}`) || names.has(`f${i}`);
/** The try of target i a slot may take now, or 0: it is running somewhere, or it has ended. */
function openTry(names, i) {
  if (settled(names, i)) return 0;
  for (let n = 1; n <= MAX_TRIES; n++) {
    if (!names.has(claimName(i, n))) return n;
    if (!names.has(`x${i}.${n}`)) return 0;
  }
  return 0;
}
const untaken = (names) => all.filter((x) => openTry(names, x.i));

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
//
// That share is not what a browser host needs (measured on triton, 15 Dec 2026, load 38 on its 20 hardware threads,
// from inside a CI container): one new process got 0.99 of a core, five 0.82, eight 0.60, twelve 0.33 and twenty 0.29,
// with no hardware thread idle at all. Every CI container there is in one CPU group that the kernel weighs as one against the
// group the solver is in, so the slots share half the host between them however many threads they start. A journey's
// software-rendered host, its sim worker and its phone pages need several cores at the same moment: the targets taken
// there at 0.90 to 0.94 ran at 2 to 3 times their learned seconds and four batches went red on them (30459 to 30514).
// So the first question is what the host has idle, read from the kernel's counters (no load made): on eris and TrueNAS
// 7.6 to 8.9 hardware threads were idle while they ran the same batch. Under JJ_SLOT_MIN_IDLE (4) the slot waits.
const minShare = Number(process.env.JJ_SLOT_MIN_SHARE ?? 0.9);
const minIdle = Number(process.env.JJ_SLOT_MIN_IDLE ?? 4);
const procDir = process.env.JJ_SLOT_PROC ?? '/proc';
/** The kernel's running totals: the host's CPU time and how much of it was idle, the time tasks waited for a CPU, this container's CPU time. */
function counters() {
  const c = { at: Date.now(), total: null, idle: null, cpus: 0, stall: null, own: null };
  try {
    const rows = readFileSync(`${procDir}/stat`, 'utf8').split('\n');
    const v = rows[0].trim().split(/\s+/).slice(1, 9).map(Number);
    c.total = v.reduce((a, b) => a + b, 0);
    c.idle = v[3] + v[4];
    c.cpus = rows.filter((l) => /^cpu\d/.test(l)).length;
    if (!Number.isFinite(c.total + c.idle) || !c.cpus) c.total = c.idle = null;
  } catch {}
  try {
    c.stall = Number(/some .*total=(\d+)/.exec(readFileSync(`${procDir}/pressure/cpu`, 'utf8'))[1]) / 1e6;
  } catch {}
  // This container's own CPU time (cgroup v2, then v1); not read beside a test's counters.
  for (const [file, re, per] of process.env.JJ_SLOT_PROC ? [] : [['/sys/fs/cgroup/cpu.stat', /usage_usec (\d+)/, 1e6], ['/sys/fs/cgroup/cpuacct/cpuacct.usage', /(\d+)/, 1e9]]) {
    try {
      c.own = Number(re.exec(readFileSync(file, 'utf8'))[1]) / per;
      break;
    } catch {}
  }
  return c;
}
/** Between two readings: hardware threads idle (mean), the share of the time some task waited for a CPU, the cores this container used. */
function span(a, b) {
  const s = (b.at - a.at) / 1000;
  const known = (x, y) => x !== null && y !== null && s > 0;
  return {
    cpus: b.cpus,
    idle: known(a.total, b.total) && b.total > a.total ? ((b.idle - a.idle) / (b.total - a.total)) * b.cpus : null,
    stall: known(a.stall, b.stall) ? (b.stall - a.stall) / s : null,
    own: known(a.own, b.own) ? (b.own - a.own) / s : null,
  };
}
const hostWords = (h) =>
  [
    h.idle === null ? 'no CPU counters here' : `${h.idle.toFixed(1)} of ${h.cpus} hardware threads idle`,
    h.stall !== null && `tasks waited for a CPU ${(100 * h.stall).toFixed(0)} % of the time`,
    h.own !== null && `this slot used ${h.own.toFixed(1)} cores`,
  ].filter(Boolean).join(', ');
// A slot was starved over a target when the host had under one hardware thread idle on average and work that was not
// this slot's held at least half the host (JJ_SLOT_STARVED_IDLE, 1). On triton under the solver both read 0.0 and 15 to 18
// of 20; a host that runs only our slots within its turns keeps threads idle.
const starvedIdle = Number(process.env.JJ_SLOT_STARVED_IDLE ?? 1);
const starvedBy = (h) => h.idle !== null && h.idle < starvedIdle && (h.own === null || h.cpus - h.idle - h.own >= h.cpus / 2);

let lastFit = null;
/** Whether this host can carry a target now: enough hardware threads idle, then a whole core for a new process. */
function fit() {
  if (lastFit && Date.now() - lastFit.at < 30_000) return lastFit; // measured a moment ago, before the last target
  const a = counters();
  if (a.total !== null && minIdle > 0) sleep(1000);
  const idle = minIdle > 0 ? span(a, counters()).idle : null;
  const need = Math.min(minIdle, a.cpus / 2);
  const f = { at: Date.now(), idle, need, share: null, ok: false };
  if (idle !== null && idle < need) return f;
  const k = Math.max(2, Math.floor(availableParallelism() / 4));
  const spin = 'const t=Date.now();while(Date.now()-t<1000);const u=process.cpuUsage();console.log((u.user+u.system)/1e6)';
  const r = spawnSync('sh', ['-c', `${Array(k).fill(`"${process.execPath}" -e "${spin}" &`).join(' ')} wait`], { encoding: 'utf8' });
  const got = (r.stdout ?? '').trim().split('\n').map(Number).filter(Number.isFinite);
  f.share = got.length ? Math.min(1, got.reduce((x, y) => x + y, 0) / got.length) : 1;
  f.ok = f.share >= minShare;
  if (f.ok) lastFit = f;
  return f;
}
const fitWords = (f) => (f.share === null ? `${f.idle.toFixed(1)} hardware threads idle here (${f.need} needed)` : `a new process gets ${f.share.toFixed(2)} of a core here (${minShare} needed)`);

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
// A target that fails while its host was starved (above) is not a verdict on the test: its line says STARVED, not FAIL
// (carry.mjs and durations.mjs read pass lines only, so the next batch still owes it), with what the host measured.
let failed = 0; // targets that failed on a host with spare CPU: faults in the game or its tests
let unjudged = 0; // targets a starved host failed and no slot could run again: the runner, not the test
function run(t) {
  const f = fileOf(t);
  const start = Date.now();
  const before = counters();
  console.log(`::group::${t}`);
  const r = spawnSync('timeout', ['-k', '30', String(limitS(t)), 'node', ...nodeArgs(durations, t, !f.endsWith('sse.test.mjs'))], { stdio: 'inherit', env: { ...base, ...envFor(f) } });
  if (r.status === 124 || r.status === 137) console.log(`run-slot: ${t} killed after ${limitS(t)} s (hung)`);
  console.log('::endgroup::');
  const s = (Date.now() - start) / 1000;
  const host = span(before, counters());
  const result = r.status === 0 ? 'pass' : starvedBy(host) ? 'STARVED' : 'FAIL';
  const learned = durations[t] ? `, ${(s / durations[t]).toFixed(1)} times its learned ${durations[t]} s` : '';
  if (result !== 'pass' || s >= 30) console.log(`slot-host: ${hostWords(host)} over these ${s.toFixed(0)} s${learned}`);
  console.log(`slot-timing: ${s.toFixed(1)}s ${result} ${t}`);
  return result;
}
const starvedError = (t, why) => {
  unjudged++;
  console.log(`::error::RUNNER STARVED, not a test failure: ${t} failed while this host had no spare CPU (the slot-host line above has the numbers), ${why}`);
};
const end = () => {
  console.log(`slot-verdict: slot ${slot}: ${failed} failed, ${unjudged} left unjudged by a starved runner`);
  process.exit(failed || unjudged ? 1 : 0);
};

if (!store) {
  console.log(`slot ${slot}: no queue here (no run id or no store token): its own ${plan[slot]?.length ?? 0} targets`);
  for (const t of plan[slot] ?? []) {
    const result = run(t);
    if (result === 'FAIL') failed++;
    else if (result === 'STARVED') starvedError(t, 'and without a queue no other slot can run it.');
  }
  end();
}
console.log(`slot ${slot}: ${all.length} targets queued as ${store.where}`);
if (slot === '1') await store.prune().catch(() => {});
const mine = `s${slot}.`;
const before = await taken();
// A rerun of this slot's job: what its earlier attempt took runs again, so a rerun never passes by doing nothing.
const again = all.filter((x) => before.has(mine + x.i));
if (again.length) console.log(`slot ${slot}: a rerun of this job: the ${again.length} targets it took before run again`);
const poll = Number(process.env.JJ_SLOT_POLL_MS ?? 20_000);
const mark = (name) => steady(() => store.put(name));
for (const x of again) {
  for (const t0 = Date.now(); !fit().ok && Date.now() - t0 < 30 * 60_000; ) sleep(poll);
  const result = run(x.t);
  await mark(result === 'pass' ? `p${x.i}` : `f${x.i}`);
  if (result === 'FAIL') failed++;
  else if (result === 'STARVED') starvedError(x.t, 'on a rerun of this job too.');
}
const order = [...all.filter((x) => x.home === slot), ...all.filter((x) => x.home !== slot).sort((a, b) => (durations[b.t] ?? 60) - (durations[a.t] ?? 60))];
// A slot on a busy host waits for as long as the queue keeps moving; if nothing has been taken by any slot for 30 minutes
// no host can run what is left, and the slot fails saying so (a busy host, not a test).
// A target that failed while this host was starved goes back to the queue once (`x<i>.<try>`) for a slot whose host
// has spare CPU, and that slot's result is the verdict: a real fault fails there too, and is red there. This slot never
// takes it again. So a slot with nothing to take stays while targets are still running elsewhere (one may come back),
// until every target has ended or the queue has not changed for as long as a target may run.
const gaveBack = new Map();
let waiting = null;
let quiet = { n: -1, since: Date.now() };
let staying = false;
for (;;) {
  const names = await taken();
  if (names.size !== quiet.n) quiet = { n: names.size, since: Date.now() };
  const next = order.map((x) => ({ ...x, n: openTry(names, x.i) })).find((x) => x.n && !gaveBack.has(x.i));
  if (!next) {
    const running = all.filter((x) => !settled(names, x.i)).length;
    if (!running || Date.now() - quiet.since > Number(process.env.JJ_SLOT_STAY_MS ?? 27 * 60_000)) break;
    if (!staying) console.log(`slot ${slot}: nothing to take; staying while ${running} targets are running elsewhere or waiting for a host with spare CPU`);
    staying = true;
    sleep(poll);
    continue;
  }
  staying = false;
  const got = fit();
  if (!got.ok) {
    const left = untaken(names).length;
    if (!waiting || waiting.left !== left) {
      if (!waiting) console.log(`slot-fit: slot ${slot} waits: ${fitWords(got)}; ${left} targets untaken`);
      waiting = { left, since: Date.now() };
    } else if (Date.now() - waiting.since > 30 * 60_000) {
      unjudged += left;
      console.log(`::error::RUNNER STARVED, not a test failure: no host had spare CPU: ${left} targets untaken for 30 min, and slot ${slot} has ${fitWords(got)}.`);
      break;
    }
    sleep(poll);
    continue;
  }
  waiting = null;
  await mark(mine + next.i);
  if (!(await mark(claimName(next.i, next.n)))) continue;
  const idle = got.idle === null ? '' : `, ${got.idle.toFixed(1)} hardware threads idle`;
  console.log(`slot-fit: ${got.share.toFixed(2)} of a core${idle}; slot ${slot} takes ${next.home === slot ? 'its own' : `slot ${next.home}'s`} target ${next.i}${next.n > 1 ? ` (try ${next.n}: a starved host gave it back)` : ''}`);
  const result = run(next.t);
  if (result === 'pass') await mark(`p${next.i}`);
  else if (result === 'FAIL') {
    failed++;
    await mark(`f${next.i}`);
  } else if (next.n < MAX_TRIES) {
    gaveBack.set(next.i, next.t);
    lastFit = null;
    await mark(`x${next.i}.${next.n}`);
    console.log(`slot-starved: slot ${slot} gives target ${next.i} back to the queue for a host with spare CPU (try ${next.n} of ${MAX_TRIES})`);
  } else {
    await mark(`f${next.i}`);
    starvedError(next.t, `as on ${MAX_TRIES - 1} hosts before it.`);
  }
}
const ended = gaveBack.size ? await taken() : new Set();
for (const [i, t] of gaveBack) {
  if (ended.has(`p${i}`)) console.log(`slot-starved: ${t} passed on another slot after this host starved it`);
  else if (ended.has(`f${i}`)) console.log(`slot-starved: ${t} was run again on another slot and ended there: that slot has its verdict`);
  else starvedError(t, 'and no slot with spare CPU ran it again.');
}
end();
