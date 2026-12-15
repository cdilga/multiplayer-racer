// br-654o.2.1, .2.4, .2.5 (owner 2026-12-14: "a clear way to have fun in races"): a race tells a player what is going on.
// A real room (a TV, a phone through the Join page, a synthetic second seat) runs a two-lap race on the greybox loop:
//   - the countdown says the race in one line on every TV tile and on the phone, and the phone says what to do at the
//     lights (the line in the middle of the TV is only for a view with no tiles);
//   - a place lost and the lead taken are each called on the seat's tile and its phone (with who passed whom), after
//     the host's hold-off;
//   - the gap to the next car shows on both tiles and the phone;
//   - starting its last lap, the car's tile pops FINAL LAP, its lap pill reads "Final lap", and the phone toasts and
//     buzzes.
// The cars are moved by the test surface's autopilot command, one at a time, so who passes whom is decided here.
// `JJ_CAPTURE_DIR=<dir>` saves stills (TV 1920x1080, phone 915x412).
//   node --test web/tests/journeys/race-calls.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { build, serve } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs, closeContextsAfterEach } from './lib/chromium.mjs';
import { confirmInitialVehicle } from './lib/vehicle.mjs';

const BASE = '/p/race-calls/';
const CAPTURE = process.env.JJ_CAPTURE_DIR;
let browser;
let server;

before(async () => {
  server = await serve(build('./', 'race-calls'), BASE, { JJ_STUN_URLS: '' });
  browser = await chromium.launch({ args: chromiumArgs });
  if (CAPTURE) mkdirSync(CAPTURE, { recursive: true });
});
after(async () => {
  await browser?.close();
  await server?.close();
});
closeContextsAfterEach(() => browser);

const wait = (page, fn, arg, ms = 60_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 50 });
const shot = async (page, name) => CAPTURE && page.screenshot({ path: `${CAPTURE}/${name}.jpg`, type: 'jpeg', quality: 70, timeout: 120_000 });
const frame = (host, endpoint, f) => host.evaluate(([endpoint, f]) => window.__jjTest.input({ type: 'controller', endpoint, frame: f }), [endpoint, f]);
const PLAN = '2 laps · first over the line wins · +5 pts for finishing';

test('a race says what it is at the lights, calls each place held and the final lap, and shows the gap', { timeout: 420_000 }, async () => {
  const host = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  const errors = [];
  host.on('pageerror', (e) => errors.push(e.message));
  await host.goto(`${server.origin}${BASE}host?room&test=live&laps=2&map=greybox-loop`);
  await wait(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby', undefined, 120_000);

  const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 915, height: 412 } });
  const phone = await ctx.newPage();
  phone.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
  // Every buzz the page asks for (a desktop Chromium has no motor; the call is what the phone would feel).
  await phone.addInitScript(() => {
    window.__buzz = [];
    navigator.vibrate = (p) => (window.__buzz.push([].concat(p)), true);
  });
  await phone.goto(await host.evaluate(() => window.__jjNet.joinUrl()));
  await wait(phone, () => window.__jjController?.inspect().phase === 'ready-to-join');
  await phone.locator('#name').fill('Davo');
  await phone.getByRole('button', { name: 'Join the race' }).click();
  await wait(phone, () => window.__jjController.inspect().phase === 'playing');
  await confirmInitialVehicle(phone);
  await phone.getByRole('button', { name: 'Skip tutorial' }).click();
  await frame(host, 'syn1', { hello: true });
  await frame(host, 'syn1', { claim: 'Shazza' });
  await frame(host, 'syn1', { ready: true });

  // The start (br-654o.2.1). Both waits are armed before Ready, so a short countdown can't slip past them.
  const tvPlan = wait(host, () => {
    const tiles = [...document.querySelectorAll('.hud-tile:not([hidden]) [data-race-plan]')].filter((e) => !e.hidden && e.getClientRects().length).map((e) => e.textContent);
    const mid = document.querySelector('.cd-tips[data-race-plan]');
    const middle = mid ? { text: mid.textContent, shown: mid.getClientRects().length > 0 } : null;
    const size = Math.min(...[...document.querySelectorAll('.hud-tile:not([hidden]) [data-race-plan]')].map((e) => parseFloat(getComputedStyle(e).fontSize)));
    return window.__jjRoom.view().phase === 'Countdown' && tiles.length === 2 && middle ? { tiles, middle, size } : null;
  }, undefined, 180_000).then((h) => h.jsonValue());
  const phonePlan = wait(phone, () => {
    const b = document.querySelector('[data-round-banner]');
    const plan = b?.querySelector('[data-race-plan]');
    return b && !b.hidden && plan?.textContent ? { count: b.querySelector('.cd-count').textContent, plan: plan.textContent, how: b.querySelector('[data-launch-how]').textContent, lap: document.querySelector('[data-hud=lap]').textContent } : null;
  }, undefined, 180_000).then((h) => h.jsonValue());
  await phone.getByRole('button', { name: /^Ready/ }).click();
  const [tv, ph] = await Promise.all([tvPlan, phonePlan]);
  await Promise.all([shot(host, 'countdown-tv'), shot(phone, 'countdown-phone-915x412')]);
  assert.deepEqual(tv.tiles.map((t) => t.toLowerCase()), [PLAN, PLAN], 'each tile says the race in one line');
  assert.deepEqual(tv.middle, { text: PLAN, shown: false }, 'the middle of the TV keeps the line for a view with no tiles');
  assert.ok(tv.size >= 20, `the tile's line is ${tv.size} px at 1080p`);
  assert.match(ph.count, /^Get ready: \d$/);
  assert.equal(ph.plan, PLAN, 'the phone says the race in one line');
  assert.equal(ph.how, 'Hold the left stick back · snap it forward on GO!', 'and what to do at the lights');
  assert.equal(ph.lap, '2 laps');

  await wait(host, () => window.__jjRoom.view().phase === 'Running', undefined, 120_000);
  const seats = await host.evaluate(() => Object.fromEntries(window.__jjRoom.view().seats.map((s) => [s.name, { seat: s.seat, car: s.car, number: s.number }])));
  const { Davo: davo, Shazza: shazza } = seats;
  const step = (ticks) => host.evaluate((n) => window.__jjTest.step(n), ticks);
  const drive = (car, on) => host.evaluate(([car, on]) => window.__jjTest.command({ cmd: 'autopilot', car, on }), [car, on]);
  const place = (name) => host.evaluate((n) => window.__jjRoom.view().seats.find((s) => s.name === n).position, name);
  const calls = () => host.evaluate(() => window.__jjRender.raceCallsShown());
  const phoneCalls = () => phone.evaluate(() => window.__jjController.inspect().raceCalls.map((c) => `${c.text}|${c.sub}`));
  // Held and stepped. Nobody moves for five seconds: the host's opening four are over and the places are noted.
  await host.evaluate(async () => {
    await window.__jjTest.hold(true);
    await window.__jjTest.command({ cmd: 'autopilot', on: false });
  });
  await step(600);
  assert.deepEqual(await calls(), [], 'nothing is called while the grid sits still');
  // Whoever is second drives off and takes the lead; then they stop and the other comes past. Each seat loses a place
  // once and takes the lead once.
  const first = (await place('Davo')) === 1 ? davo : shazza;
  const second = first === davo ? shazza : davo;
  // A second of the race with `mover` on the autopilot and `stopper` off it. Asked for again every second: a seat
  // nobody steers is handed to the idle autopilot after about 20 s, which would set the stopped car going again.
  const second1 = async (mover, stopper) => {
    await drive(stopper.car, false);
    await drive(mover.car, true);
    await step(120);
  };
  const swap = async (mover, stopper, name) => {
    for (let k = 0; k < 90 && (await place(name)) !== 1; k++) await second1(mover, stopper);
    assert.equal(await place(name), 1, `${name} gets past`);
    // The hold-off: a second for the place to stand; a seat's next call waits four seconds (a place won) or eight (a
    // place lost) after its last, and the lead doesn't wait.
    for (let k = 0; k < 10; k++) await second1(mover, stopper);
  };
  await swap(second, first, second === davo ? 'Davo' : 'Shazza');
  await Promise.all([shot(host, 'place-1-tv'), shot(phone, 'place-1-phone-915x412')]);
  await swap(first, second, first === davo ? 'Davo' : 'Shazza');
  await Promise.all([shot(host, 'place-2-tv'), shot(phone, 'place-2-phone-915x412')]);
  const shown = await calls();
  const of = (seat) => shown.filter((c) => c.seat === seat.seat && c.tone !== 'final').map((c) => `${c.text}|${c.sub}`);
  for (const [me, other] of [[davo, shazza], [shazza, davo]]) {
    assert.ok(of(me).includes(`INTO THE LEAD!|PASSED #${other.number}`), `seat ${me.number}'s tile calls the lead: ${JSON.stringify(shown)}`);
    assert.ok(of(me).includes(`DOWN TO 2ND|#${other.number} GOT PAST`), `seat ${me.number}'s tile calls the place lost: ${JSON.stringify(shown)}`);
    assert.equal(of(me).length, 2, `one call for each place held: ${JSON.stringify(shown)}`);
  }
  await wait(phone, (n) => window.__jjController.inspect().raceCalls.length >= n, 2, 20_000);
  const told = await phoneCalls();
  assert.ok(told.includes(`YOU’RE IN THE LEAD!|PASSED #${shazza.number}`), `the phone hears the lead: ${told}`);
  assert.ok(told.includes(`DOWN TO 2ND|#${shazza.number} GOT PAST`), `the phone hears the place lost: ${told}`);

  // The gap (br-654o.2.5): the leader's tile says how far ahead it is, the other's how far behind, and the phone its own.
  const lead = first;
  const chase = second;
  const gaps = await wait(host, ([a, b]) => {
    const text = (seat) => {
      const e = document.querySelector(`.hud-tile[data-seat="${seat}"] [data-gap]`);
      return e && !e.hidden ? e.textContent : null;
    };
    return text(a) && text(b) ? [text(a), text(b)] : null;
  }, [lead.number, chase.number], 20_000).then((h) => h.jsonValue());
  assert.match(gaps[0], new RegExp(`^\\d+ m ahead of #${chase.number}$`), JSON.stringify(gaps));
  assert.match(gaps[1], new RegExp(`^\\d+ m behind #${lead.number}$`), JSON.stringify(gaps));
  const mine = lead === davo ? `ahead of #${shazza.number}` : `behind #${shazza.number}`;
  await wait(phone, (words) => new RegExp(`^\\d+ m ${words}$`).test(document.querySelector('[data-hud=gap]:not([hidden])')?.textContent ?? ''), mine, 20_000).catch(async () => {
    throw new Error(`the phone shows no gap (${mine}): ${await phone.evaluate(() => JSON.stringify({ gap: document.querySelector('[data-hud=gap]')?.textContent, hud: window.__jjController.inspect().hud }))}`);
  });

  // The final lap (br-654o.2.4): Davo's car goes round until its second lap starts.
  const lapOf = () => host.evaluate(() => window.__jjRoom.view().seats.find((s) => s.name === 'Davo').laps);
  for (let k = 0; k < 150 && (await lapOf()) < 1; k++) await second1(davo, shazza);
  assert.equal(await lapOf(), 1, 'Davo starts the second lap of two');
  await step(24);
  // A tile's lane shows one call at a time, timed on the wall clock (hud.ts `raceCall`): FINAL LAP goes up at once
  // unless the louder lead call is still showing, and then when that one runs out (2.6 s). This race is stepped, so a
  // fast box covers the lap from "INTO THE LEAD!" to the line in less than that (eris slots, CI 30459 and 30479: the
  // call was waiting its turn when this looked). It is waited for, then counted.
  await wait(host, (seat) => window.__jjRender.raceCallsShown().some((c) => c.tone === 'final' && c.seat === seat), davo.seat, 10_000).catch(async () => {
    throw new Error(`FINAL LAP never went up on Davo's tile (seat ${davo.seat}): ${await host.evaluate(() => JSON.stringify({ shown: window.__jjRender.raceCallsShown(), finalLapEvents: window.__jjRoom.events().filter((e) => 'FinalLap' in e.event), now: performance.now() }))}`);
  });
  const final = (await calls()).filter((c) => c.tone === 'final' && c.seat === davo.seat);
  assert.deepEqual(final, [{ seat: davo.seat, tone: 'final', text: 'FINAL LAP!', sub: '' }], 'FINAL LAP pops on the tile of the car that starts it, once');
  const pill = await wait(host, (n) => {
    const t = document.querySelector(`.hud-tile[data-seat="${n}"]`);
    const tr = t?.querySelector('.hud-tr');
    const call = t?.querySelector('[data-race-call]');
    return tr?.hasAttribute('data-final') ? { lap: t.querySelector('.hud-lap').textContent, call: call && !call.hidden ? call.textContent : null } : null;
  }, davo.number, 20_000).then((h) => h.jsonValue());
  assert.equal(pill.lap, 'Final lap', 'the lap pill reads as final');
  await wait(phone, () => window.__jjController.inspect().raceCalls.some((c) => c.text === 'FINAL LAP!') && document.querySelector('[data-hud=lap]')?.textContent === 'Final lap' && document.querySelector('[data-hud=lap]').hasAttribute('data-final'), undefined, 20_000).catch(async () => {
    throw new Error(`the phone never said FINAL LAP: ${await phone.evaluate(() => JSON.stringify({ calls: window.__jjController.inspect().raceCalls, lap: document.querySelector('[data-hud=lap]')?.textContent }))}`);
  });
  await Promise.all([shot(host, 'final-lap-tv'), shot(phone, 'final-lap-phone-915x412')]);
  // The buzzes: the lead, the place lost and the final lap each asked for theirs.
  const buzz = (await phone.evaluate(() => window.__buzz)).map((p) => p.join(','));
  for (const want of ['30,30,30,30,160', '120', '60,40,60,40,120']) assert.ok(buzz.includes(want), `a buzz of ${want}: ${JSON.stringify(buzz)}`);
  console.log(`# race calls: ${JSON.stringify({ tv, ph, shown, told, gaps, pill })}`);
  assert.deepEqual(errors, []);
});
