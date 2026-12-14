// br-654o.1.2.1: stills of a real room playing in real time, taken when things happen instead of on a timer. A TV
// (1920x1080), bots added from the Host menu (they use items on their own), and three phones through the real Join page
// (915x412, 412x915, 375x667). The clock is never held: a held clock makes phone input stale and the host takes the cars.
// A watcher on the host page reads the room's own surfaces (__jjRoom.view(), __jjRoom.events(), __jjTest.observe(),
// __jjPrepare.mapInfo()) and reports each fact: a phase change, an item drawn, used (`used:<item>`), landing
// (`hit:<item>`), a hit refused by the 3 s shield (`refused`), a place won or lost, a lap, the final lap, a missed gate
// and the way back, a finish, the results, and a phone's car nearing a fork, bridge, jump or loop. Each kind is stilled a
// few times (JJ_LIVE_PER) and then left alone: the TV, the tile of each of our phones' seats it involves at the TV's own
// pixels, and those phones. `captures.jsonl` says what each still shows (the tile's and the phone's own words),
// `events.jsonl` every fact with its time, `summary.json` the counts (which items were used, which landed).
//
// The phones' cars are driven by the sim's autopilot (the test surface's command, at full pace) and fire what they hold
// through the test surface's `utility` command 1.4 s after it arrives, so the phone's own toasts and chip are real while
// nobody has to steer. The phones nudge their throttle every few seconds so the host never calls them idle.
//
//   JJ_CAPTURE_DIR=<dir> node web/tests/journeys/live-room-capture.mjs
//   JJ_BASE_URL=https://jammers-preview.dilger.dev/p/<id>/   a published preview instead of a local build
//   JJ_LIVE_ROUNDS=race:5,race:20,race:17,derby:3            mode:session seed (a track's seed is that plus its preparation id)
//   JJ_LIVE_BOTS=9 JJ_LIVE_LAPS=2 JJ_LIVE_PER=2 JJ_LIVE_MAX_S=300 JJ_LIVE_DERBY_MS=75000
//   JJ_CHROMIUM_GPU=1                                        eris's GPU instead of SwiftShader (web/tests/journeys/lib/chromium.mjs)
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build, serve } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs } from './lib/chromium.mjs';

const out = process.env.JJ_CAPTURE_DIR;
if (!out) throw new Error('set JJ_CAPTURE_DIR to where the stills go');
mkdirSync(out, { recursive: true });
const BASE = '/p/live-room/';
const remote = process.env.JJ_BASE_URL ? `${process.env.JJ_BASE_URL.replace(/\/$/, '')}/` : null;
const server = remote ? null : await serve(process.env.JJ_DIST ?? build('./', 'live-room'), BASE, { JJ_STUN_URLS: '' });
const base = remote ?? `${server.origin}${BASE}`;
const ROUNDS = (process.env.JJ_LIVE_ROUNDS ?? 'race:5,race:20,race:17,derby:3').split(',').map((r) => r.split(':'));
const BOTS = Number(process.env.JJ_LIVE_BOTS ?? 9);
const LAPS = Number(process.env.JJ_LIVE_LAPS ?? 2);
const PER = Number(process.env.JJ_LIVE_PER ?? 2);
const MAX_S = Number(process.env.JJ_LIVE_MAX_S ?? 300);
const DERBY_MS = Number(process.env.JJ_LIVE_DERBY_MS ?? 75_000);
const PHONES = [['Davo', 915, 412], ['Shazza', 412, 915], ['Kev', 375, 667]];
/** Which way each item is fired (web/shared/src/items.ts `aim`): these two drop behind, the rest go forward. */
const DROPPED = new Set(['esky', 'pie']);
/** Track features a first-timer has to read: stilled as one of our cars comes up to each. */
const FEATURES = ['fork', 'bridge', 'jump', 'loop', 'creek-dip', 'whoops'];

const browser = await chromium.launch({ args: chromiumArgs, channel: process.env.JJ_CHROMIUM_CHANNEL || undefined });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = (page, fn, arg, ms = 120_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 100 });
const record = (file, row) => appendFileSync(join(out, file), `${JSON.stringify(row)}\n`);
const errors = [];
/** How many stills each item fact has had, over the whole run (a round's other facts are counted per round). */
const itemQuota = new Map();
const summary = { base, load: { start: loadavg() }, rounds: [] };

/** Runs on the host page: reports each fact once through `window.__jjLive(json)`. */
function watchRoom({ features: kinds }) {
  const fire = (kind, d = {}) => window.__jjLive(JSON.stringify({ kind, ...d }));
  const seen = new WeakSet();
  const seats = new Map();
  const near = new Set();
  let phase = null;
  let results = false;
  let refused = 0;
  let busy = false;
  let described = false;
  const NAMES = { MissedGate: 'missed-gate', BackOnCourse: 'back-on-course', Takedown: 'takedown', Wrecked: 'wrecked', IdleCue: 'idle-cue' };
  setInterval(() => {
    const v = window.__jjRoom?.view();
    if (!v) return;
    if (v.phase !== phase) {
      phase = v.phase;
      fire(`phase:${phase}`, { round: v.round, mode: v.mode, laps: v.laps });
    }
    for (const e of window.__jjRoom.events()) {
      if (seen.has(e)) continue;
      seen.add(e);
      const [name] = Object.keys(e.event);
      const d = e.event[name];
      if (name === 'ItemUsed') fire(`used:${d.item}`, { car: d.car, forward: d.forward });
      else if (name === 'ItemHit') fire(`hit:${d.item}`, { by: d.by, victim: d.victim });
      else if (name === 'Landed') fire(`landed:${d.tier}`, { car: d.car });
      else if (name === 'StartLaunch') fire(`launch:${d.outcome}`, { seat: d.seat });
      else if (NAMES[name]) fire(NAMES[name], { car: d.car ?? d.attacker ?? null, seat: d.seat ?? null });
    }
    for (const s of v.seats) {
      if (s.car === null) continue;
      const now = { position: s.position, laps: s.laps, finished: s.finished, items: s.inventory ? JSON.stringify(s.inventory) : '', autopilot: !!s.autopilot };
      const was = seats.get(s.seat);
      seats.set(s.seat, now);
      if (!was) continue;
      const who = { seat: s.seat, car: s.car, name: s.name };
      if (now.position !== null && was.position !== null && now.position !== was.position) fire(now.position < was.position ? 'overtake' : 'passed', { ...who, from: was.position, to: now.position });
      if (now.finished && !was.finished) fire('finished', { ...who, place: now.position });
      else if (now.laps !== null && was.laps !== null && now.laps > was.laps) fire(now.laps + 1 >= v.laps ? 'final-lap' : 'lap', { ...who, laps: now.laps, of: v.laps });
      if (now.items !== was.items && s.inventory) fire('inventory', { ...who, inventory: s.inventory });
      if (now.autopilot !== was.autopilot) fire('autopilot', { ...who, on: now.autopilot });
    }
    if (v.results && !results) fire('results', { rows: v.results.length });
    results = !!v.results;
  }, 100);
  setInterval(async () => {
    if (busy || phase !== 'Running') return;
    busy = true;
    try {
      const o = await window.__jjTest.observe();
      if (!described) {
        described = true;
        fire('observe', { car: Object.keys(o.cars[0] ?? {}), items: Object.keys(o.items ?? {}), cars: o.cars.length });
      }
      // A hit the 3 s shield refused, where the sim records one (`items.refused`).
      const list = o.items?.refused ?? [];
      for (const r of list.slice(refused)) fire('refused', { by: r.by, victim: r.victim, item: r.item });
      refused = list.length;
      const info = window.__jjPrepare?.mapInfo?.();
      for (const car of window.__jjLiveCars ?? []) {
        const at = o.cars.find((c) => c.car === car)?.position;
        if (!at || !info?.features) continue;
        info.features.forEach((f, k) => {
          if (!kinds.includes(f.kind) || near.has(`${car}:${k}`)) return;
          const far = Math.hypot(f.pose.x - at[0], f.pose.z - at[2]);
          if (far > 32) return;
          near.add(`${car}:${k}`);
          fire(`near:${f.kind}`, { car, feature: k, metres: Math.round(far) });
        });
      }
    } catch {
      // A round that ends mid-call: the next tick asks again.
    }
    busy = false;
  }, 400);
}

async function joinPhones(url) {
  const phones = [];
  for (const [name, width, height] of PHONES) {
    const page = await (await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true })).newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await page.goto(url);
    await wait(page, () => window.__jjController?.inspect().phase === 'ready-to-join', undefined, 60_000);
    await page.locator('#name').fill(name);
    await page.getByRole('button', { name: 'Join the race' }).click();
    await wait(page, () => window.__jjController.inspect().phase === 'playing', undefined, 60_000);
    await wait(page, () => document.querySelector('[data-overlay=cars]') || document.querySelector('[data-act=ready]')?.disabled === false, undefined, 30_000);
    const use = page.locator('[data-overlay=cars] [data-act=car-done]');
    if (await use.isVisible()) await use.click();
    const skip = page.getByRole('button', { name: 'Skip tutorial' });
    if (await skip.isVisible().catch(() => false)) await skip.click();
    phones.push({ name, page, size: `${width}x${height}`, car: null, seat: null, heldSince: 0, held: '' });
  }
  return phones;
}

async function round(mode, seed) {
  const tag = `${mode}${seed}`;
  const say = (line) => console.log(`[${tag}] ${line}`);
  const host = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  host.on('pageerror', (e) => errors.push(`host: ${e.message}`));
  const tally = {};
  const quota = new Map();
  const take = (key, n, counts = quota) => {
    const c = counts.get(key) ?? 0;
    if (c >= n) return false;
    counts.set(key, c + 1);
    return true;
  };
  let phones = [];
  let seq = 0;
  let startedAt = 0;
  let queued = 0;
  let chain = Promise.resolve();
  let over = false;
  const shot = (page, name, clip) => page.screenshot({ path: join(out, `${name}.jpg`), type: 'jpeg', quality: 62, ...(clip ? { clip } : {}) });
  const tileOf = (p) => host.evaluate((n) => {
    const t = [...document.querySelectorAll('.hud-tile')].find((x) => x.textContent.includes(n));
    const r = t?.getBoundingClientRect();
    return r && r.width > 0 ? { clip: { x: r.x, y: r.y, width: r.width, height: r.height }, words: t.innerText.replace(/\s+/g, ' ').trim().slice(0, 240) } : null;
  }, p.name);
  const phoneWords = (p) => p.page.evaluate(() => {
    const text = (sel) => {
      const e = document.querySelector(sel);
      return e && !e.hidden && e.getClientRects().length ? e.innerText.replace(/\s+/g, ' ').trim() : null;
    };
    return { toast: text('[data-hud=item-toast]'), chip: text('[data-hud=item]'), pos: text('[data-hud=pos]'), buff: text('[data-hud=buff]'), screen: (document.querySelector('.screen.play') ?? document.body).innerText.replace(/\s+/g, ' ').trim().slice(0, 200) };
  });
  /** One still job: the tiles and phones of `who` (our phones it involves), then the whole TV when `tv`. */
  const still = (kind, fact, who, tv) => {
    if (over) return;
    if (queued > 3 && !/^(phase|results)/.test(kind)) return void record('events.jsonl', { tag, dropped: kind });
    queued++;
    const id = `${tag}-${String(++seq).padStart(3, '0')}-${kind.replace(/[^a-z0-9-]+/gi, '_')}`;
    const at = startedAt ? +((Date.now() - startedAt) / 1000).toFixed(1) : null;
    chain = chain.then(async () => {
      const row = { id, kind, at, fact, tiles: {}, phones: {} };
      for (const p of who) {
        const t = await tileOf(p);
        if (!t) continue;
        await shot(host, `${id}-tile-${p.name}`, t.clip);
        row.tiles[p.name] = t.words;
      }
      await Promise.all(who.map(async (p) => {
        row.phones[p.name] = await phoneWords(p);
        await shot(p.page, `${id}-phone-${p.name}-${p.size}`);
      }));
      if (tv) await shot(host, `${id}-tv`);
      record('captures.jsonl', row);
    }).catch((e) => record('events.jsonl', { tag, failed: id, why: String(e.message).slice(0, 160) })).finally(() => { queued--; });
  };
  const later = (ms, fn) => setTimeout(() => { if (!over) fn(); }, ms);
  const ours = (...cars) => phones.filter((p) => p.car !== null && cars.includes(p.car));

  const onFact = (f) => {
    const { kind } = f;
    tally[kind] = (tally[kind] ?? 0) + 1;
    record('events.jsonl', { tag, at: startedAt ? +((Date.now() - startedAt) / 1000).toFixed(1) : null, ...f });
    if (kind === 'phase:Running' && !startedAt) startedAt = Date.now();
    if (kind.startsWith('phase:')) {
      if (take(kind, 1)) still(kind, f, phones, true);
      if (kind === 'phase:Countdown') later(1600, () => still('countdown-later', f, phones.slice(0, 1), true));
      if (kind === 'phase:Running') later(2500, () => still('just-started', f, phones, true));
      if (kind === 'phase:Intermission') for (const ms of [5000, 12_000]) later(ms, () => still(`after-results-${ms / 1000}s`, f, phones.slice(0, 2), true));
      return;
    }
    if (kind.startsWith('used:') || kind.startsWith('hit:') || kind === 'refused') {
      const who = ours(f.car, f.by, f.victim);
      const mine = who.length > 0;
      if (!take(`${kind}:${mine}`, mine ? PER : 1, itemQuota)) return;
      still(kind, f, who, true);
      // The flight or the buff a moment later, and for a hit the shield while it is up.
      if (kind.startsWith('used:')) later(700, () => still(`${kind}-later`, f, who, !mine));
      if (kind.startsWith('hit:')) later(1300, () => still(`shield-after-${kind}`, f, who, !mine));
      return;
    }
    if (kind === 'inventory') {
      const p = phones.find((x) => x.seat === f.seat);
      if (p && take(kind, PER + 1)) still('drawn', f, [p], false);
      return;
    }
    const limits = { overtake: PER + 1, passed: PER + 1, lap: PER, 'final-lap': PER, finished: PER + 1, 'missed-gate': PER + 1, 'back-on-course': PER, takedown: PER, wrecked: PER, 'landed:Crash': PER, 'landed:Bad': 1, 'idle-cue': 1, autopilot: 1, results: 1 };
    if (kind.startsWith('near:')) limits[kind] = PER;
    if (!(kind in limits) || !take(kind, limits[kind])) return;
    const who = kind === 'results' ? phones : f.seat !== undefined && f.seat !== null ? phones.filter((p) => p.seat === f.seat) : ours(f.car);
    // A bot's own fall or wreck is only worth the whole TV; ours get the tile and the phone too.
    still(kind, f, who, who.length === 0 || /^(results|finished|final-lap|near:)/.test(kind));
    if (kind === 'missed-gate' || kind === 'landed:Crash' || kind === 'wrecked') later(1500, () => still(`${kind}-later`, f, who, who.length === 0));
  };

  await host.exposeFunction('__jjLive', (json) => onFact(JSON.parse(json)));
  const query = mode === 'derby' ? `&mode=derby&derbyMs=${DERBY_MS}` : `&laps=${LAPS}`;
  await host.goto(`${base}host?room&test=live&seed=${seed}${query}`);
  await wait(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby');
  await host.evaluate(watchRoom, { features: FEATURES });
  if (BOTS > 0) {
    await host.getByRole('button', { name: 'Host menu', exact: true }).click();
    await host.getByRole('button', { name: 'Bots', exact: true }).click();
    for (let n = 1; n <= BOTS; n++) {
      await host.getByRole('button', { name: 'Add a bot', exact: true }).click();
      await wait(host, (n) => window.__jjRoom.view().botList?.length === n, n);
    }
    await host.getByRole('button', { name: 'Back', exact: true }).click();
    await host.getByRole('button', { name: 'Close', exact: true }).click();
  }
  phones = await joinPhones(await host.evaluate(() => window.__jjNet.joinUrl()));
  still('lobby', {}, phones.slice(0, 1), true);
  for (const p of phones) await p.page.getByRole('button', { name: /^Ready/ }).click();
  await wait(host, () => window.__jjRoom.view().phase === 'Running', undefined, 240_000);
  await host.evaluate(() => window.__jjTest.command({ cmd: 'autopilot', on: true }));
  const seated = await host.evaluate(() => window.__jjRoom.view().seats.map((s) => ({ name: s.name, seat: s.seat, car: s.car })));
  for (const p of phones) Object.assign(p, seated.find((s) => s.name === p.name));
  await host.evaluate((cars) => { window.__jjLiveCars = cars; }, phones.map((p) => p.car));
  const track = await host.evaluate(() => ({ made: window.__jjPrepare?.current?.() ?? null, features: (window.__jjPrepare?.mapInfo?.()?.features ?? []).map((f) => f.kind) }));
  say(`running: ${phones.map((p) => `${p.name} seat ${p.seat} car ${p.car}`).join(', ')}; track ${JSON.stringify(track)}`);

  // Our phones' cars use what they hold 1.4 s after it arrives (long enough for the draw to be stilled), and the phones
  // touch their throttle now and then so the host never cues them as idle.
  let beat = 0;
  const driver = setInterval(async () => {
    if (over) return;
    try {
      const view = await host.evaluate(() => window.__jjRoom.view().seats.map((s) => ({ seat: s.seat, inventory: s.inventory ?? null })));
      for (const p of phones) {
        const held = JSON.stringify(view.find((s) => s.seat === p.seat)?.inventory ?? null);
        if (held !== p.held) Object.assign(p, { held, heldSince: Date.now() });
        const item = /"(tinnie|sanga|esky|roo-bar|bunger|magpie|thong|pie|boomerang)"/.exec(held)?.[1];
        if (item && Date.now() - p.heldSince > 1400) {
          p.heldSince = Date.now() + 1100;
          await host.evaluate(([car, forward]) => window.__jjTest.command({ cmd: 'utility', car, forward }), [p.car, !DROPPED.has(item)]);
        }
      }
      if (++beat % 8 === 0) {
        for (const p of phones) await p.page.evaluate(() => window.__jjController.setSticks({ x: 0, y: 1, touch: true }, { x: 0, y: 0, touch: false }));
        await sleep(160);
        for (const p of phones) await p.page.evaluate(() => window.__jjController.setSticks({ x: 0, y: 0, touch: false }, { x: 0, y: 0, touch: false }));
      }
    } catch {
      // The round closing under a tick.
    }
  }, 500);

  const ended = await wait(host, () => ['Intermission', 'Lobby', 'Disbanded'].includes(window.__jjRoom.view().phase), undefined, MAX_S * 1000).then(() => true, () => false);
  if (!ended) {
    say(`not over after ${MAX_S} s: ending the round from the host`);
    await host.evaluate(() => window.__jjRoom.end());
    await wait(host, () => window.__jjRoom.view().phase === 'Intermission', undefined, 60_000).catch(() => {});
  }
  await sleep(14_000);
  clearInterval(driver);
  await chain;
  over = true;
  const final = await host.evaluate(() => ({ results: window.__jjRoom.view().results, bots: window.__jjRoom.view().botResults ?? null }));
  summary.rounds.push({ tag, mode, seed, track, ended, seconds: startedAt ? Math.round((Date.now() - startedAt) / 1000) : null, stills: seq, tally, final });
  say(`done: ${seq} still jobs; ${Object.entries(tally).filter(([k]) => /^(used|hit|refused)/.test(k)).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  for (const ctx of browser.contexts()) await ctx.close().catch(() => {});
}

try {
  for (const [mode, seed] of ROUNDS) await round(mode, Number(seed));
} finally {
  summary.load.end = loadavg();
  summary.errors = errors;
  writeFileSync(join(out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  await browser.close();
  await server?.close?.();
  console.log(`live-room-capture: ${summary.rounds.length} rounds, ${errors.length} page errors, stills in ${out}`);
}
