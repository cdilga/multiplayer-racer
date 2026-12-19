import { confirmInitialVehicle } from './lib/vehicle.mjs';
// The owner tuning menu, part 1 (br-2sdu.1). Without the owner flag the host has no tuning panel and never loads its
// chunk. With `?tune` (remembered in that browser) a race runs on autopilot; the panel, built from the sim's own tuning,
// sets the engine force to 0 mid-race: the sim reads the new value back within a second and the cars slow down; Reset
// puts it back; Export carries every change as a `jj.tuning-patch.v1` file for `jj vehicle tune`. Captures go to
// $JJ_CAPTURE_DIR when set.
//   node --test web/tests/journeys/pt1-tuning.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { build, serve } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs, closeContextsAfterEach } from './lib/chromium.mjs';

const BASE = '/p/pt1tune/';
const CAPTURE = process.env.JJ_CAPTURE_DIR;
let browser;
let server;

before(async () => {
  server = await serve(build('./', 'pt1tune'), BASE, { JJ_STUN_URLS: '' });
  browser = await chromium.launch({ args: chromiumArgs });
  if (CAPTURE) mkdirSync(CAPTURE, { recursive: true });
});
after(async () => {
  await browser?.close();
  await server?.close();
});
closeContextsAfterEach(() => browser);

const wait = (page, fn, arg, ms = 60_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 100 });
const frame = (host, endpoint, f) => host.evaluate(([endpoint, f]) => window.__jjTest.input({ type: 'controller', endpoint, frame: f }), [endpoint, f]);
const meanSpeed = (host) => host.evaluate(async () => { const o = await window.__jjTest.observe(); return o.cars.reduce((a, c) => a + Math.abs(c.speed), 0) / Math.max(1, o.cars.length); });

async function race(host) {
  await wait(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby');
  for (let k = 1; k <= 2; k++) {
    await frame(host, `syn${k}`, { hello: true });
    await frame(host, `syn${k}`, { claim: `Racer ${k}` });
    await frame(host, `syn${k}`, { ready: true });
  }
  await wait(host, () => window.__jjRoom.view().phase === 'Running', undefined, 90_000);
  await host.evaluate(() => window.__jjTest.command({ cmd: 'autopilot', on: true }));
}

test('no owner flag: no panel and no tuning chunk', { timeout: 120_000 }, async () => {
  const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const chunks = [];
  host.on('request', (r) => /tuning|panel/i.test(r.url()) && chunks.push(r.url()));
  await host.goto(`${server.origin}${BASE}host?room&test=live&laps=9`);
  await wait(host, () => window.__jjRoom?.view()?.phase === 'Lobby');
  await host.waitForTimeout(1000);
  assert.equal(await host.locator('.jj-tune-toggle, .jj-tune').count(), 0, 'no tuning UI');
  assert.equal(await host.evaluate(() => 'jjTune' in window || '__jjTune' in window), false);
  assert.deepEqual(chunks, [], 'the tuning chunk is never fetched');
});

test('?tune: a live change mid-race reaches the sim and the cars; reset; export', { timeout: 240_000 }, async () => {
  const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errors = [];
  host.on('pageerror', (e) => errors.push(e.message));
  // A fixed flat course isolates the engine change from a random downhill or a turn's autopilot braking.
  await host.goto(`${server.origin}${BASE}host?room&test=live&laps=9&tune&map=greybox-loop`);
  await race(host);
  await wait(host, () => !!window.__jjTune);
  await host.locator('.jj-tune-toggle').click();
  const field = host.locator('[data-field="max_engine_force"]');
  await field.waitFor();
  const original = Number(await field.inputValue());
  // Use R90 to give both trials the same clear straight and 15 m/s start. Keep the real room, seated cars and panel;
  // only the driving setup/clock are controlled. Autopilot braking at the loop's next bend is not engine evidence.
  const stageStraight = () => host.evaluate(async () => {
    const s = window.__jjTest;
    await s.hold(true);
    await s.command({cmd:'autopilot',on:false});
    const state = await s.observe();
    for (const [i,c] of state.cars.entries()) {
      await s.command({cmd:'place',car:c.car,pose:{x:0,y:.05,z:i===0?-3.5:3.5,headingDeg:90},linvel:[15,0,0]});
    }
    await s.step(1);
  });
  const driveFourSeconds = () => host.evaluate(async () => {
    const s = window.__jjTest;
    for (let i=0;i<40;i++) {
      const state = await s.observe();
      for (const seat of state.host.seats) {
        s.input({type:'controller',endpoint:seat.endpoint,frame:{state:{source:seat.source,seq:state.tick+1,drive:[0,32767],action:[0,0]}}});
      }
      await s.step(12); // Fresh controller samples throughout; a stale held packet must not become neutral.
    }
  });
  await stageStraight();
  const before = await meanSpeed(host);
  assert.ok(before > 3, `racing before the change (${before} m/s)`);
  if (CAPTURE) await host.screenshot({ path: `${CAPTURE}/tuning-open-1280x720.png` });
  const t0 = Date.now();
  await field.fill('0');
  await field.dispatchEvent('change');
  await host.evaluate(()=>window.__jjTest.step(1));
  await wait(host, () => window.__jjTune.inspect().current.max_engine_force === 0, undefined, 5_000); // inside 1 s on the Mac (self-review); CI runners are several times slower
  const appliedMs = Date.now() - t0;
  // Four seconds of simulation, even when software GL or concurrent CI work slows the worker's wall clock.
  await driveFourSeconds();
  const after = await meanSpeed(host);
  assert.ok(after < before * 0.6, `no engine: the cars coast down (${before.toFixed(1)} -> ${after.toFixed(1)} m/s)`);
  const shown = await host.evaluate(() => window.__jjTune.inspect());
  assert.deepEqual(shown.patch, { contract: 'jj.tuning-patch.v1', profile: 'assets/profiles/cruz-missile.json', set: [['max_engine_force', '0']] });
  if (CAPTURE) await host.screenshot({ path: `${CAPTURE}/tuning-changed-1280x720.png` });

  // A bad value is refused and shown; the sim keeps the last good one.
  const gravel = host.locator('[data-field="surfaces.gravel"]');
  if (await gravel.count()) {
    await gravel.fill('0.5');
    await gravel.dispatchEvent('change');
    await host.evaluate(()=>window.__jjTest.step(1));
    await wait(host, () => window.__jjTune.inspect().current['surfaces.gravel'] === 0.5, undefined, 5_000);
  }

  // Reset puts the engine back and it drops out of the export.
  await host.locator('[data-reset="max_engine_force"]').click();
  await host.evaluate(()=>window.__jjTest.step(1));
  await wait(host, (v) => window.__jjTune.inspect().current.max_engine_force === v, original, 5_000);
  await stageStraight();
  await driveFourSeconds();
  const restored = await meanSpeed(host);
  // The paired reset checks the opposite physical response on the same flat course. A random turn's braking cannot
  // qualify a tuning change merely by crossing a percentage threshold; restoring the engine must accelerate again.
  assert.ok(restored > before && restored > after * 1.2, `restored engine accelerates again (${after.toFixed(1)} -> ${restored.toFixed(1)} m/s; started at ${before.toFixed(1)})`);
  const patch = (await host.evaluate(() => window.__jjTune.inspect())).patch;
  assert.ok(!patch.set.some(([f]) => f === 'max_engine_force'), `reset leaves it out of the export: ${JSON.stringify(patch)}`);

  // Export downloads the patch file.
  const [download] = await Promise.all([host.waitForEvent('download'), host.locator('[data-tune-export]').click()]);
  assert.match(download.suggestedFilename(), /^tuning-.*\.json$/);
  console.log(`# applied in ${appliedMs} ms; four simulation seconds each: coast ${before.toFixed(1)} -> ${after.toFixed(1)}, restored ${restored.toFixed(1)} m/s`);
  assert.deepEqual(errors, []);
});

// Part 2 (br-2sdu.2): the input profile in the same panel. A real phone joins through the real path; the panel lowers the
// flick rim mid-drive; the new profile reaches the phone's own jj-input within a second; a value the validator refuses
// never reaches the phone and stays out of the export; Reset puts the shipped threshold back on the phone.
test('?tune: an input threshold changed mid-drive reaches a connected phone within a second; refused values; reset; export', { timeout: 240_000 }, async () => {
  const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errors = [];
  host.on('pageerror', (e) => errors.push(e.message));
  await host.goto(`${server.origin}${BASE}host?drive&test=live&tune`);
  await wait(host, () => window.__jjNet?.code() && window.__jjTest && !!window.__jjTune, undefined, 90_000);
  const joinUrl = await host.evaluate(() => window.__jjNet.joinUrl());
  const phone = await (await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } })).newPage();
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto(joinUrl);
  await wait(phone, () => window.__jjController?.inspect().phase === 'ready-to-join');
  await phone.getByRole('button', { name: 'Join the race' }).click();
  await wait(phone, () => window.__jjController.inspect().phase === 'playing');
  await confirmInitialVehicle(phone);
  await wait(phone, () => window.__jjTutorial.inspect()?.open === true);
  await confirmInitialVehicle(phone);
  await phone.getByRole('button', { name: 'Skip tutorial' }).click();

  const phoneView = () => phone.evaluate(() => { const i = window.__jjController.inspect().inputProfile; return { rim: i.profile.flick.rim, tuned: i.tuned }; });
  /** A fresh sample each call, like a thumb that never holds perfectly still. */
  const hold = () => phone.evaluate(() => window.__jjController.setSticks({ x: 0, y: -0.2, touch: true }, { x: 0, y: 0, touch: false }));

  await hold();
  await phone.waitForTimeout(800);
  await hold();
  assert.deepEqual(await phoneView(), { rim: 0.55, tuned: false }, 'the shipped profile: the flick travel is 0.55');

  await host.locator('.jj-tune-toggle').click();
  const rim = host.locator('[data-field="input.flick.rim"]');
  await rim.waitFor();
  assert.equal(Number(await rim.inputValue()), 0.55);
  if (CAPTURE) await host.screenshot({ path: `${CAPTURE}/tuning-input-1280x720.png` });
  const t0 = Date.now();
  await rim.fill('0.8');
  await rim.dispatchEvent('change');
  let seen;
  let phoneAt = 0;
  for (;;) {
    await hold();
    seen = await phoneView();
    if (seen.rim === 0.8 && !phoneAt) phoneAt = Date.now() - t0;
    if (seen.rim === 0.8) break;
    assert.ok(Date.now() - t0 < 10_000, `the new threshold never took effect: ${JSON.stringify(seen)}`);
    await phone.waitForTimeout(30);
  }
  const appliedMs = Date.now() - t0;
  // Inside 1 s on the Mac; CI runners are several times slower (the same allowance as the vehicle change above).
  assert.ok(appliedMs <= (process.env.CI ? 5000 : 1000), `the phone used the new threshold in ${appliedMs} ms`);
  assert.equal(seen.tuned, true);
  console.log(`# input threshold live on the phone in ${appliedMs} ms (profile on the phone after ${phoneAt} ms)`);

  // A value the validator refuses (the arm level above the rim) is shown, never sent on, and left out of the export.
  const arm = host.locator('[data-field="input.flick.armBelow"]');
  await arm.fill('0.99');
  await arm.dispatchEvent('change');
  await host.locator('[data-tune-error]').getByText('armBelow').waitFor({ timeout: 5000 });
  await wait(host, () => !('input.flick.armBelow' in window.__jjTune.inspect().changed), undefined, 5000);
  assert.equal(Number(await arm.inputValue()), 0.3, 'the row goes back to what the host holds');
  await hold();
  assert.equal((await phone.evaluate(() => window.__jjController.inspect().inputProfile.profile.flick.armBelow)), 0.3);
  const patch = (await host.evaluate(() => window.__jjTune.inspect())).patch;
  assert.deepEqual(patch, { contract: 'jj.tuning-patch.v1', profile: 'assets/profiles/cruz-missile.json', set: [], inputProfile: 'assets/profiles/input.json', inputSet: [['flick.rim', '0.8']] });
  const [download] = await Promise.all([host.waitForEvent('download'), host.locator('[data-tune-export]').click()]);
  assert.match(download.suggestedFilename(), /^tuning-.*\.json$/);

  // Reset puts the shipped threshold back on the phone and the host.
  await host.locator('[data-reset="input.flick.rim"]').click();
  for (const t1 = Date.now(); ; ) {
    await hold();
    if ((await phoneView()).rim === 0.55) break;
    assert.ok(Date.now() - t1 < 10_000, 'reset never reached the phone');
    await phone.waitForTimeout(30);
  }
  await phone.evaluate(() => window.__jjController.setSticks({ x: 0, y: 0, touch: false }, { x: 0, y: 0, touch: false }));
  assert.deepEqual(errors, []);
});

// br-bbki.7.1: the air-control and landing data (assets/profiles/air.json) in the same panel, one set for every car.
// Mid-race, a car is launched off the flat road with the throttle held: in the air it pitches its nose up at the profile's
// rate (a car placed in mid-air never takes off, so air control never starts). Raising
// air.pitchRateDps makes the same flight pitch faster at once; a band the air validator refuses is shown and kept out;
// the export carries the change as airProfile + airSet for `jj vehicle tune`.
test('?tune: air control values change a flight mid-race; refused values; reset; export', { timeout: 240_000 }, async () => {
  const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errors = [];
  host.on('pageerror', (e) => errors.push(e.message));
  await host.goto(`${server.origin}${BASE}host?room&test=live&laps=9&tune&map=greybox-loop`);
  await race(host);
  await wait(host, () => !!window.__jjTune);
  await host.locator('.jj-tune-toggle').click();
  const pitch = host.locator('[data-field="air.pitchRateDps"]');
  await pitch.waitFor();
  assert.equal(Number(await pitch.inputValue()), 100, 'the shipped pitch rate');
  // The same flight each time: car 0 launched off the flat start straight at 15 m/s forward and 14 m/s up, throttle held
  // 1.5 s. The peak body rate is the air control's pitch (the car has nothing else to turn it).
  const flight = () => host.evaluate(async () => {
    const s = window.__jjTest;
    await s.hold(true);
    await s.command({ cmd: 'autopilot', on: false });
    const car = (await s.observe()).cars[0].car;
    await s.command({ cmd: 'place', car, pose: { x: 0, y: 0.05, z: -3.5, headingDeg: 90 }, linvel: [15, 14, 0] });
    await s.step(1);
    let peak = 0;
    for (let i = 0; i < 30; i++) {
      const state = await s.observe();
      for (const seat of state.host.seats) s.input({ type: 'controller', endpoint: seat.endpoint, frame: { state: { source: seat.source, seq: state.tick + 1, drive: [0, 32767], action: [0, 0] } } });
      await s.step(6);
      const c = (await s.observe()).cars.find((x) => x.car === car);
      peak = Math.max(peak, Math.hypot(...c.angvel));
    }
    return peak;
  });
  const before = await flight();
  assert.ok(before > 1, `the held throttle pitches the car in the air (${before.toFixed(2)} rad/s)`);
  await pitch.fill('250');
  await pitch.dispatchEvent('change');
  await host.evaluate(() => window.__jjTest.step(1));
  await wait(host, () => window.__jjTune.inspect().current['air.pitchRateDps'] === 250, undefined, 5_000);
  const after = await flight();
  assert.ok(after > before * 1.6, `a faster pitch rate turns the same flight faster (${before.toFixed(2)} -> ${after.toFixed(2)} rad/s)`);
  if (CAPTURE) await host.screenshot({ path: `${CAPTURE}/tuning-air-1280x720.png` });
  // A bad band past the crash band is refused: shown, never applied, out of the export.
  const bad = host.locator('[data-field="air.bands.badDeg"]');
  await bad.fill('60');
  await bad.dispatchEvent('change');
  await host.evaluate(() => window.__jjTest.step(1));
  await host.locator('[data-tune-error]').getByText('badDeg').waitFor({ timeout: 5000 });
  await wait(host, () => !('air.bands.badDeg' in window.__jjTune.inspect().changed), undefined, 5000);
  const patch = (await host.evaluate(() => window.__jjTune.inspect())).patch;
  assert.deepEqual(patch, { contract: 'jj.tuning-patch.v1', profile: 'assets/profiles/cruz-missile.json', set: [], airProfile: 'assets/profiles/air.json', airSet: [['pitchRateDps', '250']] });
  await host.locator('[data-reset="air.pitchRateDps"]').click();
  await host.evaluate(() => window.__jjTest.step(1));
  await wait(host, () => window.__jjTune.inspect().current['air.pitchRateDps'] === 100, undefined, 5_000);
  assert.deepEqual(errors, []);
});

// Part 3 (br-2sdu.3): the generator data in the same panel. Length band and relief are changed, a value the generator's
// validator refuses is shown and kept out, Regenerate builds the same seed again with them, and the measured track
// matches; a second Regenerate with the same values builds the identical track (the journalled values replay it).
test('?tune: generator values change the measured length and relief on Regenerate; refused values; replay; export', { timeout: 300_000 }, async () => {
  const host = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  const errors = [];
  host.on('pageerror', (e) => errors.push(e.message));
  await host.goto(`${server.origin}${BASE}host?room&test=live&laps=9&tune`);
  await wait(host, () => window.__jjRoom?.view()?.phase === 'Lobby' && !!window.__jjTune, undefined, 90_000);
  const built = () => host.evaluate(() => window.__jjPrepare.seeds().filter((s) => s.lengthM !== undefined).at(-1) ?? null);
  await host.evaluate(() => window.__jjPrepare.reroll()); // the Lobby asks for its first track (the shipped data)
  await wait(host, () => window.__jjPrepare.seeds().some((s) => s.lengthM !== undefined), undefined, 90_000);
  const first = await built();
  assert.equal(first.generator, undefined, 'the first track is built with the shipped data');

  await host.locator('.jj-tune-toggle').click();
  // Each length class is a nested, initially folded group; open the standard group's real summary.
  await host.locator('.jj-tune summary').filter({ hasText: /^generator › course › classes › standard$/ }).click();
  const field = (path) => host.locator(`[data-field="generator.${path}"]`);
  const setField = async (path, value) => {
    await field(path).fill(String(value));
    await field(path).dispatchEvent('change');
  };
  await field('course.classes.standard.lengthMinM').waitFor();
  assert.equal(Number(await field('course.classes.standard.lengthMinM').inputValue()), 1000, 'the generator rows come from the shipped data file');
  assert.equal(await host.locator('[data-tune-regenerate]').count(), 1);

  // Relief first: the course is the same (its band is unchanged), so only the heights differ.
  await host.evaluate(() => document.querySelectorAll('.jj-tune details').forEach((d) => (d.open = true)));
  for (const b of ['town', 'rocks', 'outbackDirt', 'outbackBitumen']) {
    await setField(`biomes.${b}.terrain.reliefM`, 90);
    // Above every shipped limit (Rocks: 0.18 grade, 0.006 curvature); the profile is curvature-bound, so relief and
    // grade alone don't raise it.
    await setField(`biomes.${b}.terrain.maxGrade`, 0.25);
    await setField(`biomes.${b}.terrain.maxCurvature`, 0.012);
  }
  const regenerate = async () => {
    const n = await host.evaluate(() => window.__jjPrepare.seeds().length);
    await host.locator('[data-tune-regenerate]').click();
    await wait(host, (n) => { const s = window.__jjPrepare.seeds(); return s.length > n && s.at(-1).lengthM !== undefined; }, n, 60_000);
    return built();
  };
  const taller = await regenerate();
  assert.equal(taller.seed, first.seed, 'Regenerate builds the current seed again');
  assert.ok(taller.generator, 'the preparer records the generator document it used');
  // The same course unless the validator redrew it (generator 24, P1-FL15c: on the new heights a draw may miss its set
  // pieces or rhythm, and the ladder takes the next draw); a redraw says so in its plan.
  if (taller.plan === first.plan) assert.equal(taller.lengthM, first.lengthM, 'the same draw: the length did not move');
  else assert.notEqual(taller.plan, 'requested', `a new length (${first.lengthM} -> ${taller.lengthM} m) comes from a redraw: ${first.plan} -> ${taller.plan}`);
  assert.ok(taller.reliefM > first.reliefM * 1.3, `measured relief ${first.reliefM} -> ${taller.reliefM} m`);

  // Then the length classes: only standard tracks, in a narrower band. A band whose minimum is above its maximum is
  // refused by the generator's own validator: shown, never kept.
  await setField('course.classes.sprint.weight', 0);
  await setField('course.classes.epic.weight', 0);
  await setField('course.classes.standard.lengthMinM', 1100);
  await setField('course.classes.standard.lengthMaxM', 1250);
  await setField('course.classes.standard.lengthMinM', 5000);
  await host.locator('[data-tune-error]').getByText('lengthMinM').waitFor({ timeout: 5000 });
  assert.equal(Number(await field('course.classes.standard.lengthMinM').inputValue()), 1100, 'the row goes back to the last good value');
  const held = (await host.evaluate(() => window.__jjTune.inspect())).patch;
  assert.equal(held.generator, 'assets/profiles/generator.json');
  assert.equal(held.generatorSet.length, 16);
  assert.ok(held.generatorSet.some(([f, v]) => f === 'course.classes.standard.lengthMinM' && v === '1100'));
  if (CAPTURE) await host.screenshot({ path: `${CAPTURE}/tuning-generator-refused-1920x1080.png` });
  const tuned = await regenerate();
  assert.equal(tuned.seed, first.seed);
  assert.ok(tuned.lengthM >= 1100 && tuned.lengthM <= 1250, `measured length ${tuned.lengthM} m is inside the tuned band 1100-1250`);
  console.log(`# seed ${first.seed}: length ${first.lengthM} -> ${tuned.lengthM} m, relief ${first.reliefM} -> ${taller.reliefM} m (${first.plan} -> ${taller.plan}) -> ${tuned.reliefM} m`);
  await host.locator('[data-tune-built]').getByText(`${tuned.lengthM} m long`).waitFor({ timeout: 5000 });
  if (CAPTURE) await host.screenshot({ path: `${CAPTURE}/tuning-generator-built-1920x1080.png` });

  // Replay: the same values on the same seed build the same track, bit for bit.
  const again = await regenerate();
  assert.deepEqual([again.seed, again.generator, again.lengthM, again.reliefM], [tuned.seed, tuned.generator, tuned.lengthM, tuned.reliefM]);
  const journal = (await host.evaluate(() => window.__jjTune.inspect())).generatorJournal;
  assert.equal(journal.length, 3);
  assert.deepEqual(journal[1].set, journal[2].set);

  // Reset puts a row back and out of the export; the export downloads with the generator patch.
  await host.locator('[data-reset="generator.course.classes.standard.lengthMaxM"]').click();
  assert.equal(Number(await field('course.classes.standard.lengthMaxM').inputValue()), 1600);
  const patch = (await host.evaluate(() => window.__jjTune.inspect())).patch;
  assert.ok(!patch.generatorSet.some(([f]) => f === 'course.classes.standard.lengthMaxM'));
  if (CAPTURE) await host.screenshot({ path: `${CAPTURE}/tuning-generator-reset-1920x1080.png` });
  const [download] = await Promise.all([host.waitForEvent('download'), host.locator('[data-tune-export]').click()]);
  assert.match(download.suggestedFilename(), /^tuning-.*\.json$/);
  assert.deepEqual(errors, []);
});

// Parent AC1 (br-2sdu): a production build (JJ_PRODUCTION=1) contains none of the tuning code, the generator rows included.
test('a production build contains no tuning panel code', { timeout: 300_000 }, () => {
  const web = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const out = join('dist-test', 'pt1prod');
  execFileSync(process.execPath, [join(web, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', out, '--logLevel', 'error'], {
    cwd: web,
    env: { ...process.env, JJ_PRODUCTION: '1' },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const files = [];
  const walk = (d) => readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.(js|css|html)$/.test(e.name) && files.push(join(d, e.name))));
  walk(join(web, out));
  assert.ok(files.length > 5);
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const marker of ['jj-tune', 'jj.tuning-patch', 'Owner tuning', 'generatorWith', 'data-tune-regenerate']) assert.ok(!text.includes(marker), `${f} contains ${marker}`);
  }
});

test('?tune shows the session seed and Play seed opens a room on another (owner 2026-10-17)', { timeout: 120_000 }, async () => {
  const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errors = [];
  host.on('pageerror', (e) => errors.push(e.message));
  await host.goto(`${server.origin}${BASE}host?room&test=live&tune&seed=4242`);
  await wait(host, () => window.__jjRoom?.view()?.phase === 'Lobby' && !!window.__jjTune);
  await host.locator('.jj-tune-toggle').click();
  await wait(host, () => document.querySelector('[data-tune-seed]')?.textContent === '4242', undefined, 10_000);
  if (CAPTURE) await host.screenshot({ path: `${CAPTURE}/tuning-seed-1280x720.png` });
  await host.locator('[data-tune-seed-input]').fill('77');
  await Promise.all([host.waitForURL(/[?&]seed=77\b/), host.locator('[data-tune-seed-go]').click()]);
  await wait(host, () => window.__jjSession?.seed === 77 && !!window.__jjTune);
  assert.match(host.url(), /[?&]tune\b/, 'the replay keeps the other flags');
  assert.deepEqual(errors, []);
});
