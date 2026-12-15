// The slot gate of scripts/ci/run-slot.mjs (CI 30112, docs/learnings/ci.md): on a host with one turn, two slots started
// together run one after the other; a host with no gate directory runs its slot at once.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const runSlot = join(import.meta.dirname, 'run-slot.mjs');
const hasFlock = spawnSync('flock', ['--version']).status === 0;

/** A target that notes when it began and ended, 1.2 s apart. */
function target(dir, name) {
  const file = join(dir, `${name}.test.mjs`);
  writeFileSync(file, `import { appendFileSync } from 'node:fs';
import { test } from 'node:test';
test('${name}', async () => {
  appendFileSync(${JSON.stringify(join(dir, 'log'))}, 'begin ${name} ' + Date.now() + '\\n');
  await new Promise((r) => setTimeout(r, 1200));
  appendFileSync(${JSON.stringify(join(dir, 'log'))}, 'end ${name} ' + Date.now() + '\\n');
});
`);
  return file;
}
const slot = (file, env, id = '1', plan = { 1: [file] }) => new Promise((done) => {
  let out = '';
  // PATH without nvidia-smi's GPU answer is not ours to arrange: JJ_CHROMIUM_GPU=0 makes the slot a software one.
  // NODE_TEST_CONTEXT is this runner's own: a slot's `node --test` under it never runs the file's tests.
  // In CI these tests run inside a run: without its id and tokens a slot here has no queue but the JJ_CLAIM_DIR a test
  // gives it (30252: the checks job's token can read the package store but not write to it, and every claim got a 401).
  const { NODE_TEST_CONTEXT: _, GITHUB_RUN_ID: _r, JJ_STORE_TOKEN: _s, GITEA_TOKEN: _g, ...clean } = process.env;
  // Nor the CPU counters of the host these tests run on (a CI host may be starved itself): none, unless a test gives some.
  const child = spawn(process.execPath, [runSlot, id, JSON.stringify(plan)], { env: { ...clean, JJ_CHROMIUM_GPU: '0', JJ_SLOT_PROC: '/nonexistent/proc', JJ_SLOT_POLL_MS: '200', ...env } });
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  child.on('close', (status) => done({ status, out }));
});

test('two slots on a one-turn host run one after the other', { skip: !hasFlock && 'no flock here' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-gate-'));
  try {
    const env = { JJ_SLOT_GATE_DIR: join(dir, 'gate'), JJ_SLOT_TURNS: '1' };
    const [a, b] = await Promise.all([slot(target(dir, 'a'), env), slot(target(dir, 'b'), env)]);
    assert.equal(a.status, 0, a.out);
    assert.equal(b.status, 0, b.out);
    assert.match(a.out + b.out, /slot-gate: slot 1 has turn 1 of 1/);
    const order = readFileSync(join(dir, 'log'), 'utf8').trim().split('\n').map((l) => l.split(' ')[0]);
    assert.deepEqual(order, ['begin', 'end', 'begin', 'end'], 'the second slot waited for the first to finish');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a host whose gate directory cannot be made runs the slot at once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-gate-'));
  try {
    writeFileSync(join(dir, 'file'), '');
    const r = await slot(target(dir, 'c'), { JJ_SLOT_GATE_DIR: join(dir, 'file', 'gate') });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /not gated/);
    assert.match(r.out, /slot-timing: [\d.]+s pass/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The queue (CI 30187 and 30244): the run's targets are taken one at a time by whichever slot's host has spare CPU.
const begins = (dir) => readFileSync(join(dir, 'log'), 'utf8').trim().split('\n').filter((l) => l.startsWith('begin')).map((l) => l.split(' ')[1]).sort();

test('a slot on a busy host leaves its targets to a slot whose host has spare CPU', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-queue-'));
  try {
    const plan = { 1: [target(dir, 'a')], 2: [target(dir, 'b')] };
    const env = { JJ_CLAIM_DIR: join(dir, 'claims'), JJ_SLOT_TURNS: '0', JJ_SLOT_POLL_MS: '300' };
    const [free, busy] = await Promise.all([slot(null, { ...env, JJ_SLOT_MIN_SHARE: '0' }, '1', plan), slot(null, { ...env, JJ_SLOT_MIN_SHARE: '2' }, '2', plan)]);
    assert.equal(free.status, 0, free.out);
    assert.equal(busy.status, 0, busy.out);
    assert.equal(free.out.match(/slot-timing: [\d.]+s pass/g)?.length, 2, free.out);
    assert.match(free.out, /takes slot 2's target 1/);
    assert.match(busy.out, /slot-fit: slot 2 waits/);
    assert.doesNotMatch(busy.out, /slot-timing/);
    assert.deepEqual(begins(dir), ['a', 'b'], 'each target ran once');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('two slots with spare CPU run every target once between them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-queue-'));
  try {
    const plan = { 1: [target(dir, 'a'), target(dir, 'c')], 2: [target(dir, 'b')] };
    const env = { JJ_CLAIM_DIR: join(dir, 'claims'), JJ_SLOT_TURNS: '0', JJ_SLOT_MIN_SHARE: '0' };
    const [one, two] = await Promise.all([slot(null, env, '1', plan), slot(null, env, '2', plan)]);
    assert.equal(one.status, 0, one.out);
    assert.equal(two.status, 0, two.out);
    assert.deepEqual(begins(dir), ['a', 'b', 'c']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a slot that waited for a turn while another took everything runs nothing and passes', { skip: !hasFlock && 'no flock here' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-queue-'));
  try {
    const plan = { 1: [target(dir, 'a')], 2: [target(dir, 'b')] };
    const env = { JJ_CLAIM_DIR: join(dir, 'claims'), JJ_SLOT_GATE_DIR: join(dir, 'gate'), JJ_SLOT_TURNS: '1', JJ_SLOT_MIN_SHARE: '0' };
    const [one, two] = await Promise.all([slot(null, env, '1', plan), slot(null, env, '2', plan)]);
    assert.equal(one.status, 0, one.out);
    assert.equal(two.status, 0, two.out);
    assert.equal((one.out + two.out).match(/slot-timing: [\d.]+s pass/g)?.length, 2, one.out + two.out);
    assert.ok(!/slot-timing/.test(one.out) || !/slot-timing/.test(two.out), 'the slot with the turn ran both');
    assert.deepEqual(begins(dir), ['a', 'b']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a rerun of a slot runs again what it took the first time', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-queue-'));
  try {
    const plan = { 1: [target(dir, 'a')] };
    const env = { JJ_CLAIM_DIR: join(dir, 'claims'), JJ_SLOT_TURNS: '0', JJ_SLOT_MIN_SHARE: '0' };
    const first = await slot(null, env, '1', plan);
    const rerun = await slot(null, env, '1', plan);
    assert.equal(first.status, 0, first.out);
    assert.equal(rerun.status, 0, rerun.out);
    assert.match(rerun.out, /a rerun of this job: the 1 targets it took before run again/);
    assert.deepEqual(begins(dir), ['a', 'a']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A starved host (CI 30459 to 30514, docs/learnings/ci.md): the slot reads the host's CPU counters around each target.
/** A host's counters for a slot to read (JJ_SLOT_PROC), eight hardware threads; `move` adds a second of them, all busy or all idle. */
function host(dir, name) {
  const proc = join(dir, name);
  mkdirSync(proc, { recursive: true });
  const stat = join(proc, 'stat');
  writeFileSync(stat, `cpu 1000 0 0 1000 0 0 0 0\n${Array.from({ length: 8 }, (_, i) => `cpu${i} 0 0 0 0 0 0 0 0`).join('\n')}\n`);
  return { proc, env: { JJ_SLOT_PROC: proc } };
}
/** In a target: this slot's host was all busy (or all idle) while the target ran. */
const move = (how) => `
import { readFileSync, writeFileSync } from 'node:fs';
{
  const stat = process.env.JJ_SLOT_PROC + '/stat';
  const rows = readFileSync(stat, 'utf8').split('\\n');
  const v = rows[0].split(' ');
  v[process.env.JJ_TEST_HOST === 'idle' ? 4 : 1] = String(Number(v[process.env.JJ_TEST_HOST === 'idle' ? 4 : 1]) + ${how});
  rows[0] = v.join(' ');
  writeFileSync(stat, rows.join('\\n'));
}`;
/** A target that fails, or fails only the first time it runs, on a host whose counters it moves on. */
function failing(dir, name, { once = false } = {}) {
  const file = join(dir, `${name}.test.mjs`);
  const ran = JSON.stringify(join(dir, `${name}.ran`));
  writeFileSync(file, `${move(800)}
import { existsSync } from 'node:fs';
import { test } from 'node:test';
const first = !existsSync(${ran});
writeFileSync(${ran}, '');
test('${name}', () => { if (first || ${!once}) throw new Error('no'); });
`);
  return file;
}
const queue = (dir) => ({ JJ_CLAIM_DIR: join(dir, 'claims'), JJ_SLOT_TURNS: '0', JJ_SLOT_MIN_SHARE: '0', JJ_SLOT_MIN_IDLE: '0' });

test('a target a starved host failed goes back to the queue and passes on a host with spare CPU: no slot is red', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-starved-'));
  try {
    const plan = { 1: [failing(dir, 'slow', { once: true })], 2: [target(dir, 'b')] };
    const [starved, spare] = await Promise.all([
      slot(null, { ...queue(dir), ...host(dir, 'h1').env, JJ_TEST_HOST: 'busy' }, '1', plan),
      slot(null, { ...queue(dir), ...host(dir, 'h2').env, JJ_TEST_HOST: 'idle' }, '2', plan),
    ]);
    assert.equal(starved.status, 0, starved.out);
    assert.equal(spare.status, 0, spare.out);
    assert.match(starved.out, /slot-host: 0\.0 of 8 hardware threads idle/);
    assert.match(starved.out, /slot-timing: [\d.]+s STARVED .*slow\.test\.mjs/);
    assert.match(starved.out, /slot-starved: slot 1 gives target 0 back/);
    assert.match(starved.out, /slow\.test\.mjs passed on another slot after this host starved it/);
    assert.match(starved.out, /slot-verdict: slot 1: 0 failed, 0 left unjudged/);
    assert.match(spare.out, /takes slot 1's target 0 \(try 2: a starved host gave it back\)/);
    assert.match(spare.out, /slot-timing: [\d.]+s pass .*slow\.test\.mjs/);
    assert.doesNotMatch(starved.out + spare.out, /slot-timing: [\d.]+s FAIL/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a starved host cannot hide a real failure: run again on a host with spare CPU, it fails there and that slot is red', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-starved-'));
  try {
    const plan = { 1: [failing(dir, 'bad')], 2: [target(dir, 'b')] };
    const [starved, spare] = await Promise.all([
      slot(null, { ...queue(dir), ...host(dir, 'h1').env, JJ_TEST_HOST: 'busy' }, '1', plan),
      slot(null, { ...queue(dir), ...host(dir, 'h2').env, JJ_TEST_HOST: 'idle' }, '2', plan),
    ]);
    assert.equal(spare.status, 1, spare.out);
    assert.match(spare.out, /slot-host: 8\.0 of 8 hardware threads idle/);
    assert.match(spare.out, /slot-timing: [\d.]+s FAIL .*bad\.test\.mjs/);
    assert.match(spare.out, /slot-verdict: slot 2: 1 failed, 0 left unjudged/);
    assert.doesNotMatch(spare.out, /RUNNER STARVED/);
    assert.equal(starved.status, 0, starved.out);
    assert.match(starved.out, /bad\.test\.mjs was run again on another slot and ended there/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a starved failure no slot can run again ends the slot as RUNNER STARVED, not as a failed test', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-starved-'));
  try {
    const r = await slot(null, { ...queue(dir), ...host(dir, 'h1').env, JJ_TEST_HOST: 'busy', JJ_SLOT_STAY_MS: '600' }, '1', { 1: [failing(dir, 'bad')] });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /::error::RUNNER STARVED, not a test failure: .*bad\.test\.mjs failed while this host had no spare CPU .* no slot with spare CPU ran it again/);
    assert.match(r.out, /slot-verdict: slot 1: 0 failed, 1 left unjudged by a starved runner/);
    assert.doesNotMatch(r.out, /slot-timing: [\d.]+s FAIL/);
    // Without a queue there is nobody to give it back to: the same words at once.
    const alone = await slot(failing(dir, 'bad2'), { JJ_SLOT_TURNS: '0', ...host(dir, 'h3').env, JJ_TEST_HOST: 'busy' });
    assert.equal(alone.status, 1, alone.out);
    assert.match(alone.out, /::error::RUNNER STARVED, not a test failure/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a slot whose host has no idle hardware threads takes nothing, whatever one new process would get', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-idle-'));
  const busyHost = host(dir, 'h2');
  // Another project holds every thread of this host: its counters move on, never idle.
  const solver = setInterval(() => {
    const rows = readFileSync(join(busyHost.proc, 'stat'), 'utf8').split('\n');
    const v = rows[0].split(' ');
    v[1] = String(Number(v[1]) + 80);
    writeFileSync(join(busyHost.proc, 'next'), [v.join(' '), ...rows.slice(1)].join('\n'));
    renameSync(join(busyHost.proc, 'next'), join(busyHost.proc, 'stat')); // a reader never sees half a file
  }, 100);
  try {
    const plan = { 1: [target(dir, 'a')], 2: [target(dir, 'b')] };
    const [free, busy] = await Promise.all([slot(null, queue(dir), '1', plan), slot(null, { ...queue(dir), ...busyHost.env, JJ_SLOT_MIN_IDLE: '4' }, '2', plan)]);
    assert.equal(free.status, 0, free.out);
    assert.equal(busy.status, 0, busy.out);
    assert.match(busy.out, /slot-fit: slot 2 waits: 0\.0 hardware threads idle here \(4 needed\)/);
    assert.doesNotMatch(busy.out, /slot-timing/);
    assert.equal(free.out.match(/slot-timing: [\d.]+s pass/g)?.length, 2, free.out);
  } finally {
    clearInterval(solver);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a slot that fails a target it took fails, and the target is not offered again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'slot-queue-'));
  try {
    const bad = join(dir, 'bad.test.mjs');
    writeFileSync(bad, `import { test } from 'node:test';\ntest('bad', () => { throw new Error('no'); });\n`);
    const plan = { 1: [bad], 2: [target(dir, 'b')] };
    const env = { JJ_CLAIM_DIR: join(dir, 'claims'), JJ_SLOT_TURNS: '0', JJ_SLOT_MIN_SHARE: '0' };
    const one = await slot(null, env, '1', plan);
    const two = await slot(null, env, '2', plan);
    assert.equal(one.status, 1, one.out);
    assert.match(one.out, /slot-timing: [\d.]+s FAIL/);
    assert.equal(two.status, 0, two.out);
    assert.doesNotMatch(two.out, /bad\.test\.mjs/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
