// The slot gate of scripts/ci/run-slot.mjs (CI 30112, docs/learnings/ci.md): on a host with one turn, two slots started
// together run one after the other; a host with no gate directory runs its slot at once.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  const child = spawn(process.execPath, [runSlot, id, JSON.stringify(plan)], { env: { ...clean, JJ_CHROMIUM_GPU: '0', ...env } });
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
