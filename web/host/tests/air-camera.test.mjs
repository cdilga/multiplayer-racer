// br-8h3u.1 (owner 2026-10-24, amending R125's air framing): "car disappears sort of out the bottom of the screen when it
// gets airborne. Should just remain in the normal screen position!" The real camera rig follows a car through a jump
// flight at three speeds, over three landings (flat, a drop, and ground rising towards the landing) and in wide, square
// and tall tiles; every airborne frame the car's projected centre stays within a small band of where it sat on the
// ground just before the lip, and the car stays in frame.
//
// br-8h3u.1 again (owner 2026-12-05, after the fix above shipped: "change the camera follow of the cars so the car remains
// more in the screen when jumping"): those synthetic flights passed while real ones still lost the car. Real Cruz flights
// recorded from the live default build (web/host/tests/fixtures/real-flights.json: a 13 m pit gap and a 25 m gap, both
// over-rotating under a held throttle, and a road-wide tabletop) replay through the rig at 60 Hz in every chase preset
// and tile shape: the body's middle stays within BAND of its grounded screen height while the body is within 30 degrees
// of level (or rises above it only while camera.json keepIn holds the car's lowest corner at its edge: a body tipped
// 25 degrees reaches past the bottom of the near preset's tile), the whole car (keepIn's box) stays above the tile's bottom edge, the middle stays in the tile
// while it tumbles, the chase never reads a flight as reversing, and neither the aim nor the car's screen place jumps
// between frames. A cliff drop and a fall into a pit with the chase over the higher ground behind (its line-of-sight
// lift) hold the band too.
//   node --test web/host/tests/air-camera.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { rolldown } from 'rolldown';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';

const ROOT = resolve(import.meta.dirname, '../../..');
const bundle = await rolldown({ input: join(ROOT, 'web/host/src/camera/rig.ts'), external: ['three'], logLevel: 'silent' });
const file = join(ROOT, 'web/host/tests/.air-rig-bundle.mjs');
writeFileSync(file, (await bundle.generate({ format: 'esm' })).output[0].code);
await bundle.close();
const { CameraRig, PROFILE } = await import(file);
const flightsBundle = await rolldown({ input: join(ROOT, 'web/host/src/camera/flights.ts'), logLevel: 'silent' });
const flightsCode = (await flightsBundle.generate({ format: 'esm' })).output[0].code; // no imports: loads as a data URL
await flightsBundle.close();
const { flightZones } = await import(`data:text/javascript,${encodeURIComponent(flightsCode)}`);

/** How far the projected centre may drift from its grounded place (NDC units, the tile is -1..1: 0.1 is 5 % of its height;
 *  ground rising towards the landing lifts the chase a little to keep its line of sight). */
const BAND = 0.1;
const LIP_Z = 60;
// The ground the car leaves from (flat to the lip at z 60, ride height 0.4 m), then each landing's own ground.
const landings = {
  flat: (z) => 0,
  drop: (z) => (z < LIP_Z ? 0 : -6),
  rising: (z) => (z < LIP_Z ? 0 : Math.min(5, (z - LIP_Z - 10) * 0.25)),
};

function fly(ground, speed, aspect) {
  const rig = new CameraRig();
  rig.groundAt = (x, z) => ground(z);
  // The jump's flight and landing (the map leaves them out of its recovery spans): from the lip to 45 m past it.
  rig.inFlight = (x, z) => z >= LIP_Z - 2 && z <= LIP_Z + 45;
  const cam = new PerspectiveCamera(58, aspect, 0.1, 1000);
  const car = { pos: new Vector3(0, 0.4, 0), rot: new Quaternion(), life: 1 };
  const dt = 1 / 60;
  let vy = 0, grounded = null, airborne = false, worst = 0, lost = 0, frames = 0;
  for (let f = 0; f < 60 * 8; f++) {
    car.pos.z += speed * dt;
    const g = ground(car.pos.z) + 0.4;
    if (car.pos.z < LIP_Z) {
      car.pos.y = g;
    } else {
      if (!airborne) { airborne = true; vy = 6; }
      vy -= 9.81 * dt;
      car.pos.y = Math.max(g, car.pos.y + vy * dt);
      if (car.pos.y === g && vy < 0) airborne = false;
    }
    rig.update(1, cam, car, dt);
    cam.updateMatrixWorld();
    const p = car.pos.clone().project(cam);
    if (car.pos.z < LIP_Z && car.pos.z > LIP_Z - 3) grounded = p.y;
    if (airborne && car.pos.y - g > 0.9) {
      frames++;
      worst = Math.max(worst, Math.abs(p.y - grounded));
      if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1) lost++;
    }
    if (car.pos.z > LIP_Z && !airborne) break;
  }
  return { frames, worst: +worst.toFixed(3), lost, grounded: +grounded.toFixed(3) };
}

for (const [name, ground] of Object.entries(landings)) {
  for (const speed of [20, 28, 36]) {
    test(`air camera: a ${speed} m/s flight onto ${name} ground keeps the car at its grounded screen height in every tile`, () => {
      for (const [tile, aspect] of [['wide', 16 / 9], ['square', 1], ['tall', 9 / 16]]) {
        const r = fly(ground, speed, aspect);
        assert.ok(r.frames > 20, `${tile}: the car really flew (${r.frames} airborne frames)`);
        assert.equal(r.lost, 0, `${tile}: the car stays in frame`);
        assert.ok(r.worst <= BAND, `${tile}: the car's projected centre drifts ${r.worst} from its grounded ${r.grounded} (band ${BAND})`);
      }
    });
  }
}

// ---- br-8h3u.1 (2026-12-05): real flights, every preset and tile shape ----

/** The body's middle may drift this far (NDC) from its grounded screen height while the body is within 30 degrees of level. */
const HOLD_BAND = 0.08;
/** Level enough to hold the band: the body's up within 30 degrees of world up. */
const LEVEL_UP = Math.cos(Math.PI / 6);
/** The keep-in box's lowest corner may sit this far below the tile's centre (NDC; 1 is the bottom edge). */
const BOTTOM = PROFILE.keepIn.ndc + 0.005;
/** Per 60 Hz frame: the most the camera's aim may turn (degrees) and the body's middle may move on screen (NDC). Measured
 *  on these flights: the worst aim step 1.54 degrees (the tabletop car spinning on its wheels after landing: the ground
 *  chase's own, 1.54 before this change too; in the air at most 0.97) and screen step 0.025; the old rig's swing round an
 *  over-rotating car turned the aim 160 degrees in a frame. */
const MAX_AIM_STEP_DEG = 2;
const MAX_SCREEN_STEP = 0.05;
const TILES = [['16:9 one player', 16 / 9], ['8:9 two side by side', 8 / 9], ['32:9 two stacked', 32 / 9], ['1:1 many', 1], ['9:16 upright host', 9 / 16]];
const BODY = new Vector3(0, PROFILE.rig.bodyUpM, 0);

function groundOf(T) {
  return (x, z) => {
    const c = Math.min(Math.max((x * 1000 - T.originX) / T.spacing, 0), T.cols - 1);
    const r = Math.min(Math.max((z * 1000 - T.originZ) / T.spacing, 0), T.rows - 1);
    const [c0, r0] = [Math.floor(c), Math.floor(r)];
    const [c1, r1] = [Math.min(c0 + 1, T.cols - 1), Math.min(r0 + 1, T.rows - 1)];
    const h = (cc, rr) => T.heights[rr * T.cols + cc] / 100;
    const top = h(c0, r0) + (h(c1, r0) - h(c0, r0)) * (c - c0);
    const bot = h(c0, r1) + (h(c1, r1) - h(c0, r1)) * (c - c0);
    return top + (bot - top) * (r - r0);
  };
}

/** Projects the body's middle and the keep-in box's lowest corner; `fwd` is the camera's aim. */
function measure(cam, pos, rot) {
  cam.updateMatrixWorld();
  const mid = BODY.clone().applyQuaternion(rot).add(pos).project(cam);
  const K = PROFILE.keepIn;
  let low = Infinity;
  for (let k = 0; k < 8; k++) {
    const p = new Vector3(k & 1 ? K.halfWidthM : -K.halfWidthM, k & 2 ? K.highM : K.lowM, k & 4 ? K.halfLengthM : -K.halfLengthM).applyQuaternion(rot).add(pos).project(cam);
    low = Math.min(low, p.z < 1 ? p.y : -Infinity);
  }
  return { x: mid.x, y: mid.y, inFront: mid.z < 1, low, fwd: new Vector3(0, 0, -1).applyQuaternion(cam.quaternion) };
}

/** Replays a recorded run at 60 Hz through a fresh rig. */
function replay(run, preset, aspect) {
  const rig = new CameraRig();
  rig.hostDistance = preset;
  rig.groundAt = groundOf(run.terrain);
  rig.inFlight = flightZones({ route: run.route });
  const cam = new PerspectiveCamera(58, aspect, 0.3, 2000);
  const rows = [];
  for (const [k, f] of run.frames.entries()) {
    const pos = new Vector3(f[0], f[1], f[2]);
    const rot = new Quaternion(f[3], f[4], f[5], f[6]);
    rig.update(1, cam, { pos, rot, life: 1 }, k ? 1 / 60 : 0);
    rows.push({ ...measure(cam, pos, rot), wheels: f[7], upY: new Vector3(0, 1, 0).applyQuaternion(rot).y, reversing: rig.inspect()[1].reverse.reversing });
  }
  // Grounded: a second before the last frame on four wheels ahead of the first frame with none.
  const first = rows.findIndex((r, k) => k > 30 && r.wheels === 0);
  let lip = first;
  while (lip > 0 && rows[lip].wheels !== 4) lip--;
  const from = Math.max(1, lip - 60);
  const grounded = rows[from].y;
  let worst = 0, lifted = 0, lowest = Infinity, lost = 0, aimStep = 0, screenStep = 0, reversed = 0, level = 0, tumbling = 0;
  for (let k = from; k < rows.length; k++) {
    const r = rows[k];
    // Rising above the grounded place is the keep-in at work only while it holds the lowest corner at its edge.
    const keeping = r.low <= -PROFILE.keepIn.ndc + 0.002;
    if (r.upY >= LEVEL_UP) {
      level++;
      const dy = r.y - grounded;
      if (dy > 0 && keeping) lifted = Math.max(lifted, dy);
      else worst = Math.max(worst, Math.abs(dy));
    } else tumbling++;
    lowest = Math.min(lowest, r.low);
    if (!r.inFront || Math.abs(r.x) > 1 || Math.abs(r.y) > 1) lost++;
    if (r.reversing) reversed++;
    aimStep = Math.max(aimStep, (rows[k - 1].fwd.angleTo(r.fwd) * 180) / Math.PI);
    screenStep = Math.max(screenStep, Math.abs(r.y - rows[k - 1].y));
  }
  return { grounded: +grounded.toFixed(3), worst: +worst.toFixed(3), lifted: +lifted.toFixed(3), lowest: +lowest.toFixed(3), lost, reversed, aimStep: +aimStep.toFixed(2), screenStep: +screenStep.toFixed(3), level, tumbling, airborne: rows.filter((r) => r.wheels === 0).length };
}

const real = JSON.parse(readFileSync(join(ROOT, 'web/host/tests/fixtures/real-flights.json'), 'utf8'));
for (const run of real.runs) {
  test(`air camera: the real ${run.name} flight keeps the car in its grounded screen place and wholly in the tile (every preset, every tile shape)`, () => {
    const out = {};
    for (const preset of ['near', 'mid', 'far']) {
      for (const [tile, aspect] of TILES) {
        const r = replay(run, preset, aspect);
        out[`${preset} ${tile}`] = r;
        const at = `${run.name}, ${preset}, ${tile}`;
        assert.ok(r.airborne > 60, `${at}: the car really flew (${r.airborne} frames with no wheel down)`);
        assert.equal(r.lost, 0, `${at}: the body's middle stays in the tile`);
        assert.ok(r.worst <= HOLD_BAND, `${at}: level, the body's middle drifts ${r.worst} from its grounded ${r.grounded} (band ${HOLD_BAND})`);
        assert.ok(r.lowest >= -BOTTOM, `${at}: the car's lowest corner reaches ${r.lowest} (the tile's bottom edge is -1; keep-in ${-PROFILE.keepIn.ndc})`);
        assert.equal(r.reversed, 0, `${at}: the chase never reads the flight as reversing`);
        assert.ok(r.aimStep <= MAX_AIM_STEP_DEG, `${at}: the aim turns ${r.aimStep} degrees in one frame (max ${MAX_AIM_STEP_DEG})`);
        assert.ok(r.screenStep <= MAX_SCREEN_STEP, `${at}: the car jumps ${r.screenStep} on screen in one frame (max ${MAX_SCREEN_STEP})`);
      }
    }
    const mid = out['mid 16:9 one player'];
    const near = out['near 16:9 one player'];
    console.log(`# ${run.name} (near, 16:9): grounded ${near.grounded}, level drift ${near.worst} (raised ${near.lifted} by the keep-in), lowest corner ${near.lowest}`);
    console.log(`# ${run.name} (mid, 16:9): grounded ${mid.grounded}, level drift ${mid.worst} (raised ${mid.lifted} by the keep-in), lowest corner ${mid.lowest}, ${mid.level} level + ${mid.tumbling} tumbling frames, aim step ${mid.aimStep} deg, screen step ${mid.screenStep}`);
  });
}

// Synthetic falls with the chase behind over higher ground: off a 20 m cliff at 25 m/s, and off a lip into a 6 m pit with
// a far bank at the lip's height (the line of sight from behind the lip lifts the chase).
const falls = {
  cliff: { ground: (z) => (z < 60 ? 0 : -20), vy: 0 },
  pit: { ground: (z) => (z < 60 || z > 75 ? 0 : -6), vy: 3 },
};
for (const [name, { ground, vy: v0 }] of Object.entries(falls)) {
  test(`air camera: a fall into a ${name} with the chase behind over the higher ground holds the car's screen place`, () => {
    for (const preset of ['near', 'mid', 'far']) {
      for (const [tile, aspect] of TILES) {
        const rig = new CameraRig();
        rig.hostDistance = preset;
        rig.groundAt = (x, z) => ground(z);
        rig.inFlight = (x, z) => z >= 58 && z <= 110;
        const cam = new PerspectiveCamera(58, aspect, 0.3, 2000);
        const pos = new Vector3(0, 0, 0), rot = new Quaternion();
        let vy = 0, flying = false, grounded = null, worst = 0, lost = 0, frames = 0;
        for (let f = 0; f < 60 * 6; f++) {
          pos.z += 25 / 60;
          const g = ground(pos.z);
          if (pos.z < 60) pos.y = g;
          else {
            if (!flying && vy === 0) { flying = true; vy = v0; }
            vy -= 9.81 / 60;
            pos.y = Math.max(g, pos.y + vy / 60);
            if (pos.y === g) flying = false;
          }
          rig.update(1, cam, { pos, rot, life: 1 }, f ? 1 / 60 : 0);
          const m = measure(cam, pos, rot);
          if (pos.z > 55 && pos.z < 58) grounded = m.y;
          if (pos.z >= 60) {
            frames++;
            worst = Math.max(worst, Math.abs(m.y - grounded));
            if (!m.inFront || Math.abs(m.x) > 1 || Math.abs(m.y) > 1) lost++;
          }
        }
        assert.ok(frames > 60, `${preset} ${tile}: the car fell`);
        assert.equal(lost, 0, `${preset} ${tile}: the car stays in frame`);
        assert.ok(worst <= HOLD_BAND, `${preset} ${tile}: the body's middle drifts ${worst.toFixed(3)} from its grounded ${grounded.toFixed(3)} (band ${HOLD_BAND})`);
      }
    }
  });
}
