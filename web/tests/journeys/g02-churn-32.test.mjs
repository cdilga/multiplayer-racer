// P1-G02 AC "one churn run at 32 synthetic controllers shows there is no cap": 32 controllers (the test surface's
// synthetic frames: the same hello / claim / ready / leave a phone sends) fill the Lobby, churn there (eight leave, eight new
// ones join), start a race with all 32 on the grid, churn mid-race (ten leave, ten drop in, each with a car), and shrink to
// two. Two things keep it feasible on a software-GL runner: `map=greybox-loop` skips track generation (which there outlasts any
// wait), and res=0.25 with a small viewport (this run judges seats and cars, not pixels). At every step the room's seats are exactly the
// controllers in it (no phantom seat, no refused claim) and a car stands for every seat. Nothing is sized to 24 or 32: a 33rd joins as well.
//   node --test web/tests/journeys/g02-churn-32.test.mjs
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { build, serve } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs } from './lib/chromium.mjs';

const BASE = '/p/g02c32/';
let browser;
let server;

before(async () => {
  server = await serve(build('./', 'g02c32'), BASE, { JJ_STUN_URLS: '' });
  browser = await chromium.launch({ args: chromiumArgs });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

// Every call into the page has a deadline, and a call that misses it says where the room was. CI 30892, 30894 and 30912
// ran this file for 900 s and said nothing: with 32 cars on a software-drawn TV the page went from one frame straight
// into the next and never reached what was queued for it (world.ts `start`), so a plain `evaluate` waited for good, and
// so did the state a timed-out wait went to read.
const PAGE_MS = 60_000;
const within = (promise, ms) => {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer from the page in ${ms} ms`)), ms);
  });
  promise.catch(() => {}); // a call given up on still rejects when the browser closes
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};
// Where the room is, as the page holds it (no trip to the sim worker), then the sim's own count if it answers in 5 s.
const stateOf = (page) =>
  within(
    page.evaluate(async () => {
      const view = window.__jjRoom?.view();
      const sim = await Promise.race([window.__jjTest.observe().then((o) => ({ tick: o.tick, cars: o.cars.length })), new Promise((r) => setTimeout(() => r('no answer from the sim worker in 5 s'), 5000))]);
      const r = window.__jjRender?.stats();
      return {
        phase: view?.phase,
        seats: view?.seats.length,
        seatsWithCars: view?.seats.filter((s) => s.car !== null).length,
        preparation: view?.preparation ?? window.__jjPrepare?.room?.(),
        prepare: window.__jjPrepare?.stats?.(),
        sim,
        frames: r?.frames,
        frameMs: Math.round(r?.frameMs ?? 0),
        queueWaits: window.__jjRender?.queueWaits(),
      };
    }),
    20_000,
  ).catch((x) => ({ unreadable: String(x.message ?? x).split('\n')[0], lastHeard: heard && { ...heard, at: undefined, secondsAgo: Math.round((Date.now() - heard.at) / 1000) } }));
// What the page last said of the room when it answered (`answers`): a page that has stopped answering cannot say more.
let heard = null;
const failAt = async (page, e, what) => new Error(`${what}: ${String(e.message).split('\n')[0]}; state ${JSON.stringify(await stateOf(page))}`);
/** `page.evaluate` with a deadline and the room's state when it is missed. */
const ask = (page, what, fn, arg, ms = PAGE_MS) =>
  within(page.evaluate(fn, arg), ms).catch(async (e) => {
    throw await failAt(page, e, what);
  });
// A timed-out wait says where the room was (phase, seats, preparation, cars), so a slow runner's stall names its step.
const wait = (page, fn, arg, ms = 120_000) =>
  page.waitForFunction(fn, arg, { timeout: ms, polling: 100 }).catch(async (e) => {
    throw await failAt(page, e, `waiting for ${fn.toString().slice(0, 90)}`);
  });
/** `until` (an async page predicate, polled from here) with each poll held to the time that is left. */
const eventually = async (page, what, fn, arg, ms) => {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await ask(page, what, fn, arg, Math.max(1000, deadline - Date.now()));
    if (v) return v;
    if (Date.now() > deadline) throw await failAt(page, new Error(`not true after ${ms} ms`), what);
    await new Promise((r) => setTimeout(r, 100));
  }
};
// Every frame of a step goes in one page round trip: on a software-GL host each separate `evaluate` waits behind a host frame.
const frames = (host, what, list) => ask(host, what, async (list) => { for (const [endpoint, f] of list) await window.__jjTest.input({ type: 'controller', endpoint, frame: f }); }, list);
const seatsOf = (host) => ask(host, 'the seats', () => window.__jjRoom.view().seats.map((s) => s.name).sort());
const sorted = (xs) => [...xs].sort();
// How long the page takes to answer the simplest call. With a room full of cars it is a frame or two on any host; a
// page that draws ahead of what is queued for it takes longer every time it is asked (119 s, then never, on CI's slot).
const ANSWER_MS = 30_000;
const answers = async (host, when) => {
  const said = await ask(host, `the page's answer ${when}`, () => {
    const view = window.__jjRoom.view();
    return { phase: view.phase, seats: view.seats.length, seatsWithCars: view.seats.filter((s) => s.car !== null).length, frames: window.__jjRender.stats().frames };
  }, undefined, ANSWER_MS);
  heard = { when, at: Date.now(), ...said };
};

test('churn at 32 synthetic controllers: no cap, no phantom seats', { timeout: 900_000 }, async () => {
  const host = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
  const errors = [];
  host.on('pageerror', (e) => errors.push(e.message));
  await host.goto(`${server.origin}${BASE}host?room&test=live&laps=99&res=0.25&map=greybox-loop`);
  await wait(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby');

  const inRoom = new Map(); // endpoint -> name
  let next = 1;
  const join = async (n) => {
    const added = [];
    const batch = [];
    for (let i = 0; i < n; i++) {
      const ep = `syn${next}`;
      const name = `Racer ${next++}`;
      batch.push([ep, { hello: true }], [ep, { claim: name }]);
      inRoom.set(ep, name);
      added.push(name);
    }
    await frames(host, `${n} join`, batch);
    return added;
  };
  const drop = async (eps) => {
    await frames(host, `${eps.length} leave`, eps.map((ep) => [ep, { leave: true }]));
    for (const ep of eps) inRoom.delete(ep);
  };
  const settle = async (what) => {
    const want = sorted(inRoom.values());
    await wait(host, (w) => JSON.stringify(window.__jjRoom.view().seats.map((s) => s.name).sort()) === JSON.stringify(w), want).catch(async (e) => {
      throw new Error(`${what}: seats ${JSON.stringify(await seatsOf(host).catch(() => 'unreadable'))}, expected ${JSON.stringify(want)}: ${e.message}`);
    });
  };
  const cars = async () => (await ask(host, 'the cars in the world', () => window.__jjTest.observe())).cars.length;

  // Lobby: grow to 32, churn.
  await join(32);
  await settle('32 in the Lobby');
  assert.equal(await cars(), 0, 'the Lobby has no driving cars');
  await drop([...inRoom.keys()].slice(0, 8));
  await join(8);
  await settle('Lobby churn');
  assert.equal((await seatsOf(host)).length, 32);

  // The race: all 32 Ready, all 32 on the grid.
  await frames(host, '32 Ready', [...inRoom.keys()].map((ep) => [ep, { ready: true }]));
  await wait(host, () => ['Countdown', 'Running'].includes(window.__jjRoom.view().phase), undefined, 180_000);
  await eventually(host, '32 cars on the grid', async () => (await window.__jjTest.observe()).cars.length === 32, undefined, 180_000);
  await wait(host, () => window.__jjRoom.view().phase === 'Running', undefined, 180_000);
  // The page keeps answering with 32 cars racing, and through the churn: each of these is one trivial call.
  await answers(host, 'with 32 racing');

  // Mid-race churn: ten leave, ten drop in and each gets a car; a 33rd as well.
  await drop([...inRoom.keys()].slice(0, 10));
  await answers(host, 'after ten left mid-race');
  await join(11);
  await settle('race churn');
  await answers(host, 'after eleven dropped in');
  assert.equal((await seatsOf(host)).length, 33, 'no cap at 32: a 33rd seat');
  // Every controller in the room has a seat with a car (the host's list also keeps the seats that left mid-race).
  const eps = await eventually(host, 'every controller has a seat with a car', async (eps) => {
    const o = await window.__jjTest.observe();
    const mine = eps.map((ep) => o.host.seats.find((s) => s.endpoint === ep));
    return mine.every((s) => s && s.car !== undefined && s.car !== null) ? { ok: true, seats: o.host.seats.length } : false;
  }, [...inRoom.keys()], 60_000);
  assert.ok(eps.ok);
  const o = await ask(host, 'the world with 33 seats', () => window.__jjTest.observe());
  const mine = [...inRoom.keys()].map((ep) => o.host.seats.find((x) => x.endpoint === ep));
  assert.ok(mine.every(Boolean), 'every controller in the room has a seat');
  const seatCars = new Set(mine.map((x) => x.car));
  assert.equal(seatCars.size, 33, `every seat has its own car (${o.host.seats.length} seats known to the host)`);
  assert.ok([...seatCars].every((c) => o.cars.some((x) => x.car === c)), 'every seat’s car exists in the world');
  await answers(host, 'with 33 racing and ten wrecks');

  // Shrink to two.
  await drop([...inRoom.keys()].slice(2));
  await settle('shrunk to 2');
  assert.equal((await seatsOf(host)).length, 2);
  assert.deepEqual(errors, []);
});
