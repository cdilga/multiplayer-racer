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
const slot = (file, env) => new Promise((done) => {
  let out = '';
  // PATH without nvidia-smi's GPU answer is not ours to arrange: JJ_CHROMIUM_GPU=0 makes the slot a software one.
  // NODE_TEST_CONTEXT is this runner's own: a slot's `node --test` under it never runs the file's tests.
  const { NODE_TEST_CONTEXT: _, ...clean } = process.env;
  const child = spawn(process.execPath, [runSlot, '1', JSON.stringify({ 1: [file] })], { env: { ...clean, JJ_CHROMIUM_GPU: '0', ...env } });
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
