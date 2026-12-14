// br-654o.2.3 / br-654o.2.6: where to go, as data. No browser: the guide (render/map/wayfinding.ts), the chase camera's
// way on (camera/rig.ts) and the missed gate's words are bundled and run in node.
//   node --test web/host/tests/wayfinding.test.mjs
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { rolldown } from 'rolldown';

const repo = resolve(import.meta.dirname, '../../..');
const made = [];
after(() => Promise.all(made.map((f) => rm(f, { force: true }))));

async function load(src, name) {
  const bundle = await rolldown({ input: join(repo, src), external: ['three'], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm' });
  const file = join(repo, 'web/host/tests', name);
  await writeFile(file, output[0].code);
  made.push(file);
  await bundle.close();
  return import(`${file}?${Date.now()}`);
}

/** A stadium lap, 2 m between points: 600 m up the +z straight at x = 100, round a 100 m bend, 600 m back down and round
 *  again. One fork leaves the first straight at point `from` and rejoins it at `to`, on the map's `side`. */
function lap({ from = 50, to = 200, side = 1 } = {}) {
  const xz = [];
  for (let k = 0; k < 300; k++) xz.push([100, -300 + k * 2]);
  for (let k = 0; k < 157; k++) xz.push([100 * Math.cos((k / 157) * Math.PI), 300 + 100 * Math.sin((k / 157) * Math.PI)]);
  for (let k = 0; k < 300; k++) xz.push([-100, 300 - k * 2]);
  for (let k = 0; k < 157; k++) xz.push([-100 * Math.cos((k / 157) * Math.PI), -300 - 100 * Math.sin((k / 157) * Math.PI)]);
  const points = xz.map(([x, z]) => ({ x: Math.round(x * 1000), y: 0, z: Math.round(z * 1000), width: 12000, surface: 'tarmac' }));
  const params = { fromAt: from, toAt: to, side, splitCdeg: 2500, mergeCdeg: 2000, inMm: 150000, outMm: 150000, widthMm: 9000, surface: 1 };
  return { route: { closed: true, start: { at: 0 }, points }, features: [{ kind: 'fork', pose: { x: 0, y: 0, z: 0, yaw: 0 }, params }], dressing: [], props: [] };
}
const LAP_POINTS = 914;

test('every fork of the map gets a guide: its side as a driver sees it, and which way is shorter', async () => {
  const { Wayfinder, forkWords } = await load('web/host/src/render/map/wayfinding.ts', '.way-bundle.mjs');
  const { PerspectiveCamera, Vector3 } = await import('three');
  for (const side of [1, -1]) {
    const way = new Wayfinder(lap({ side }));
    assert.equal(way.forks.length, 1);
    const f = way.forks[0];
    // The side, checked with a camera: stand on the road at the split looking along it and see where the branch goes.
    const [x, z] = way.point(f.from);
    const yaw = way.yawAt(f.from);
    const cam = new PerspectiveCamera(60, 16 / 9, 0.1, 2000);
    cam.position.set(x, 3, z);
    cam.lookAt(x + Math.sin(yaw) * 50, 3, z + Math.cos(yaw) * 50);
    cam.updateMatrixWorld();
    const b = f.branch[Math.min(f.branch.length - 1, 20)];
    const seen = new Vector3(b[0], 0, b[1]).project(cam);
    assert.equal(f.onRight, seen.x > 0, `side ${side}: the branch is drawn at x ${seen.x.toFixed(2)} of the view`);
    // The two map sides are the two screen sides.
    assert.equal(f.onRight, side === 1 ? new Wayfinder(lap({ side: 1 })).forks[0].onRight : !new Wayfinder(lap({ side: 1 })).forks[0].onRight);
    // Shorter by a tenth or more is the shortcut, and the words say which.
    assert.equal(f.shorter, f.branchM < f.roadM * 0.9 ? 'branch' : f.roadM < f.branchM * 0.9 ? 'road' : null);
    const words = forkWords(f);
    if (f.shorter === 'branch') assert.equal(words.branch, 'Shortcut');
    else assert.match(words.branch, /track$/);
    assert.equal(words.road, 'Road');
    assert.ok(f.goreM > 0 && f.goreM < 80, `the two ways have parted ${f.goreM.toFixed(0)} m past the split`);
  }
});

test('the fork cue goes up at least 3 s before the split at any speed, and stays up through the mouth', async () => {
  const { Wayfinder, FORK_LEAD_S, FORK_MIN_AHEAD_M } = await load('web/host/src/render/map/wayfinding.ts', '.way-bundle.mjs');
  for (const mps of [8, 22, 38, 50]) {
    const way = new Wayfinder(lap());
    const f = way.forks[0];
    // Drive the road from 400 m before the split to 120 m past it, a tick at a time.
    const start = way.back(f.from, 400);
    let [i, carry, tick, shown, gone] = [start, 0, 0, null, null];
    for (let m = 0; m < 520; tick++) {
      carry += mps / 60;
      m += mps / 60;
      while (carry >= 2) {
        i = (i + 1) % LAP_POINTS;
        carry -= 2;
      }
      const [x, z] = way.point(i);
      const cue = way.cue(0, x, z, mps, tick);
      if (cue && shown === null) shown = { tick, aheadM: cue.aheadM };
      if (!cue && shown !== null && gone === null) gone = tick;
      if (cue) assert.equal(cue.side, f.onRight ? 'right' : 'left');
    }
    assert.ok(shown, `${mps} m/s: the cue went up`);
    assert.equal(way.approaches.length, 1, `${mps} m/s: one approach logged`);
    const a = way.approaches[0];
    const lead = (a.splitTick - a.shownTick) / 60;
    assert.ok(lead >= 3, `${mps} m/s: ${lead.toFixed(1)} s of warning (from ${a.aheadM} m)`);
    assert.ok(lead >= Math.max(FORK_LEAD_S, FORK_MIN_AHEAD_M / mps) - 0.3, `${mps} m/s: ${lead.toFixed(1)} s`);
    assert.ok(gone !== null && gone > a.splitTick, `${mps} m/s: it stays up until the car is through the mouth`);
  }
});

test('the way on follows the road, a fork branch, and heads back to the road from off it', async () => {
  const { Wayfinder } = await load('web/host/src/render/map/wayfinding.ts', '.way-bundle.mjs');
  const way = new Wayfinder(lap());
  const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const [x, z] = way.point(60);
  assert.ok(off(way.wayOn(x, z), way.yawAt(60)) < 0.05);
  const b = way.forks[0].branch;
  const k = Math.floor(b.length / 2);
  const along = Math.atan2(b[k + 1][0] - b[k - 1][0], b[k + 1][1] - b[k - 1][1]);
  assert.ok(off(way.wayOn(b[k][0], b[k][1]), along) < 0.05, 'on the branch the way on is along the branch');
  // 60 m off the back straight at point 557, far from the fork: the way on closes on the road and goes on along it.
  const [px, pz] = way.point(557);
  const [ox, oz] = [px - 60, pz];
  const yaw = way.wayOn(ox, oz);
  assert.ok(Math.sin(yaw) * (px - ox) + Math.cos(yaw) * (pz - oz) > 0, 'towards the road');
  assert.ok(off(yaw, way.yawAt(557)) < Math.PI / 2, 'and onwards, not back');
  assert.equal(new Wayfinder({ route: { closed: false, start: { at: 0 }, points: [] }, features: [], dressing: [], props: [] }).wayOn(0, 0), null, 'an arena has no way on');
});

test("a spun car's chase faces the way on within 1 s, and a car driven off the other way keeps its own chase", async () => {
  const { CameraRig } = await load('web/host/src/camera/rig.ts', '.rig-bundle.mjs');
  const { PerspectiveCamera, Quaternion, Vector3 } = await import('three');
  const prof = JSON.parse(await readFile(join(repo, 'assets/profiles/camera.json'), 'utf8'));
  const facing = (yaw) => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
  const camYaw = (cam) => {
    const d = cam.getWorldDirection(new Vector3());
    return Math.atan2(d.x, d.z);
  };
  const off = (a, b) => (Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180) / Math.PI;
  for (const spunTo of [Math.PI, Math.PI / 2, -2.2]) {
    // Driving the way on (+z) at 25 m/s; hit and spun to `spunTo` in a quarter of a second, sliding on at 6 m/s.
    const rig = new CameraRig();
    const cam = new PerspectiveCamera();
    const pos = new Vector3();
    let life = 1;
    const step = (yaw, mps) => {
      pos.z += mps / 60;
      rig.update(1, cam, { pos: pos.clone(), rot: facing(yaw), life, wayOn: 0 }, 1 / 60);
    };
    for (let k = 0; k < 120; k++) step(0, 25);
    assert.ok(off(camYaw(cam), 0) < 2);
    let shownAt = null;
    for (let k = 0; k < 120; k++) {
      step(spunTo * Math.min(1, k / 15), 6);
      if (shownAt === null && k >= 15 && off(camYaw(cam), 0) <= prof.wayOn.shownDeg) shownAt = k / 60;
      // Once the chase is turning to the way on the car stays in the tile while it swings round it. (Before that, in
      // the spin itself, the aim leads the nose as it always has.)
      cam.updateMatrixWorld();
      const seen = pos.clone().setY(0.6).project(cam);
      if (rig.inspect()[1].wayOn > 0.6) assert.ok(Math.abs(seen.x) < 0.9 && Math.abs(seen.y) < 0.98 && seen.z < 1, `spun to ${spunTo.toFixed(1)} rad, frame ${k}: the car is at ${seen.x.toFixed(2)}, ${seen.y.toFixed(2)} of the tile`);
    }
    assert.ok(shownAt !== null && shownAt <= 1, `spun to ${spunTo.toFixed(1)} rad: the chase faced the way on ${shownAt} s after the spin began`);
    assert.ok(off(camYaw(cam), 0) < 10, 'and holds it while the car sits spun');
    assert.equal(rig.wayOnShown.length, 1);
    assert.ok(rig.wayOnShown[0].s <= 1, `the rig's own log: ${rig.wayOnShown[0].s} s`);
    assert.ok(rig.inspect()[1].wayOn > 0.9);
    // It drives off along its nose (the wrong way, on purpose): the chase goes back behind the car.
    for (let k = 0; k < 180; k++) {
      pos.x += (Math.sin(spunTo) * 16) / 60;
      pos.z += (Math.cos(spunTo) * 16) / 60;
      rig.update(1, cam, { pos: pos.clone(), rot: facing(spunTo), life, wayOn: 0 }, 1 / 60);
    }
    assert.ok(off(camYaw(cam), spunTo) < 10, `driving off at 16 m/s the chase is behind the car again (${off(camYaw(cam), spunTo).toFixed(0)}° off)`);
    life += 1;
  }
  // A car cornering 40° off the road's line is not spun: nothing turns.
  const rig = new CameraRig();
  const cam = new PerspectiveCamera();
  const pos = new Vector3();
  for (let k = 0; k < 120; k++) {
    pos.z += 20 / 60;
    rig.update(1, cam, { pos: pos.clone(), rot: facing(0.7), life: 1, wayOn: 0 }, 1 / 60);
  }
  assert.equal(rig.wayOnShown.length, 0);
  assert.equal(rig.inspect()[1].wayOn, 0);
  // No way on (an arena, a practice course): the chase is the car's own, spun or not.
  for (let k = 0; k < 60; k++) rig.update(1, cam, { pos: pos.clone(), rot: facing(Math.PI), life: 1, wayOn: null }, 1 / 60);
  assert.equal(rig.inspect()[1].wayOn, 0);
});

test('the missed gate guide says which way the gate is from what the tile shows', async () => {
  const { missedGateWay, MISSED_GATE_TV } = await load('web/shared/src/missed-gate.ts', '.way-bundle.mjs');
  const { bearingFrom } = await load('web/host/src/render/map/wayfinding.ts', '.way-bundle.mjs');
  assert.equal(MISSED_GATE_TV, 'Missed gate!');
  assert.equal(missedGateWay(0.1, 83), 'Gate ahead · 85 m');
  assert.equal(missedGateWay(Math.PI, 42), 'Turn round · gate 40 m behind you');
  assert.equal(missedGateWay(-1.4, 20), 'Gate to your left · 20 m');
  assert.equal(missedGateWay(1.4, 2), 'Gate to your right · 5 m');
  // The bearing against a view: looking along +z, a gate at -x is to the right (three.js: +x is left of +z).
  const { PerspectiveCamera, Vector3 } = await import('three');
  const cam = new PerspectiveCamera();
  cam.position.set(0, 2, 0);
  cam.lookAt(0, 2, 10);
  cam.updateMatrixWorld();
  for (const [tx, tz] of [[-30, 20], [30, 20], [5, 40]]) {
    const b = bearingFrom(0, 0, 0, tx, tz);
    assert.equal(b > 0, new Vector3(tx, 2, tz).project(cam).x > 0, `gate at ${tx}, ${tz}`);
  }
  assert.ok(Math.abs(Math.abs(bearingFrom(0, 0, 0, 0, -50)) - Math.PI) < 1e-6, 'behind is half a turn');
});
