// br-654o.1.2.1: stills of a real room playing in real time, taken when things happen instead of on a timer. A TV
// (1920x1080), bots added from the Host menu (they use items on their own), and three phones through the real Join page
// (915x412, 412x915, 375x667). The room runs live: nothing is staged or stepped. A watcher on the host page reads the
// room's own surfaces (__jjRoom.view(), __jjRoom.events(), __jjTest.observe(), __jjPrepare.mapInfo()) and reports each
// fact: a phase change, an item drawn, used (`used:<item>`), landing (`hit:<item>`), a hit refused by the 3 s shield
// (`refused`), a place won or lost, a lap, the final lap, a missed gate and the way back, a finish, the results, a derby
// hit, and a phone's car nearing a fork, bridge, jump or loop. Each kind is stilled a few times (JJ_LIVE_PER) and then
// left alone: the phones of ours it involves, their seats' TV tiles at the TV's own pixels, or the whole TV.
// br-654o.2: the race's own calls are facts too, as the host makes them (after its hold-off): `call:final-lap`,
// `call:up` (a place won), `call:down` (a place lost) and `call:lead`, from the room's FinalLap and PlaceChanged events.
// br-654o.2.9: `later:race-ending`, 4 s after one of our cars finishes, stills the round's clock ("Race ends in N s" on
// the unfinished tiles and phones, "Results in N s" on a finished phone).
// The raw place swaps the room view shows (`overtake`, `passed`) are counted and no longer stilled: most are undone
// inside the hold-off's second and are never called. The countdown's stills show the race's plan line.
// br-654o.2.3/.2.6: where to go is a fact too. `fork-cue` is the moment one of our tiles puts up its fork cue (the two
// ways, at least 3 s before the split), `gate-guide` the moment a tile turns its arrow to a missed gate, and `way-on`
// the moment a spun car's camera has turned to face the way on. Each round's summary carries `guide`: the map's forks
// as the host reads them, the signs standing for them, every approach (the tick a cue went up, the tick its car
// reached the split) and how long each camera took to show the way on.
//
// The watcher pauses the sim's clock the moment a fact it will still arrives, the script freezes the host page's own
// clock (Playwright's page clock, so callouts and effects timed by the page don't run out), and both go on once the
// stills are taken: a software-WebGL screenshot of a 1080p frame of twelve cars takes seconds, so an unpaused still
// shows the room long after the fact. Between facts the room runs in real time; follow-up stills ("the flight 0.7 s
// later", "the shield 1.3 s after the hit") are counted in sim ticks. `captures.jsonl` says what each still shows (the tile's and the
// phone's own words), `events.jsonl` every fact with its time, `summary.json` the counts (which items were used, which
// landed) and the machine's load.
//
// The phones' cars are driven by the sim's autopilot (the test surface's command, at full pace) and fire what they hold
// through the test surface's `utility` command about 1.4 s after it arrives, so the phones' own toasts and chips are
// real while nobody has to steer. The phones hold their throttle so the host never calls them idle.
//
//   JJ_CAPTURE_DIR=<dir> node web/tests/journeys/live-room-capture.mjs
//   JJ_BASE_URL=https://jammers-preview.dilger.dev/p/<id>/   a published preview instead of a local build
//   JJ_LIVE_ROUNDS=race:3,race:28,race:27,derby:3            mode:session seed (a track's seed is that plus its
//                                                            preparation id; `jj procgen --seed N --mix` names its features)
//   JJ_LIVE_BOT_SKILL=1                                      the bots' level: 0 Easy (what the Host menu adds), 1 Normal, 2 Hard
//   JJ_LIVE_BOTS=9 JJ_LIVE_LAPS=2 JJ_LIVE_PER=2 JJ_LIVE_MAX_S=420 JJ_LIVE_DERBY_MS=75000
//   JJ_LIVE_SLOW=Kev:60                                      that phone's car drives itself only after the first 60 s: it runs out of time
//   JJ_LIVE_SKIP='^(used|hit|refused|inventory)'             facts not to still this run (a regular expression on the kind)
//   JJ_LIVE_HOST_QUERY='&look=on'                            more for the host page's URL. A software rasteriser (SwiftShader,
//                                                            eris outside CI) draws the plain look with no particle effects
//                                                            (render/backend.ts): `&look=on` shows what a GPU host shows.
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
const ROUNDS = (process.env.JJ_LIVE_ROUNDS ?? 'race:3,race:28,race:27,derby:3').split(',').map((r) => r.split(':'));
const BOTS = Number(process.env.JJ_LIVE_BOTS ?? 9);
const BOT_SKILL = Number(process.env.JJ_LIVE_BOT_SKILL ?? 0);
const LAPS = Number(process.env.JJ_LIVE_LAPS ?? 2);
const PER = Number(process.env.JJ_LIVE_PER ?? 2);
const MAX_S = Number(process.env.JJ_LIVE_MAX_S ?? 420);
const DERBY_MS = Number(process.env.JJ_LIVE_DERBY_MS ?? 75_000);
const PHONES = [['Davo', 915, 412], ['Shazza', 412, 915], ['Kev', 375, 667]];
/** Which way each item is fired (web/shared/src/items.ts `aim`): these two drop behind, the rest go forward. */
const DROPPED = new Set(['esky', 'pie']);
/** Track features a first-timer has to read: stilled as one of our cars comes up to each. */
const FEATURES = ['fork', 'bridge', 'jump', 'loop', 'creek-dip', 'whoops'];
/** Facts the watcher pauses the clock for (the script lets it go after its stills, or at once if it takes none). */
const PAUSE_FOR = '^(used:|hit:|refused|inventory|call:|lap$|finished|missed-gate|back-on-course|takedown|wrecked|landed:Crash|derby-hit|near:|fork-cue|gate-guide|way-on|results|later:|phase:(Countdown|Running|Intermission))';
const TICKS_PER_S = 60;
/** The sim's tick rate (jj_sim::TICK_HZ). br-654o.2.9: the round's length was counted with TICKS_PER_S, so JJ_LIVE_MAX_S=420
 *  stopped a round after 210 s of game time and its summary said 423: the two rooms that "did not end" on 2026-12-14 were
 *  stopped before anyone could finish two laps of a 2.3 km track. `later` still counts in TICKS_PER_S (its follow-ups land
 *  at half the time asked for; the stills taken so far are timed that way). */
const SIM_HZ = 120;
const SKIP = process.env.JJ_LIVE_SKIP ? new RegExp(process.env.JJ_LIVE_SKIP) : null;
/** `Kev:60`: that phone's car is not on the autopilot for the round's first 60 s (it holds its stick and goes nowhere much). */
const SLOW = process.env.JJ_LIVE_SLOW ? process.env.JJ_LIVE_SLOW.split(':') : null;

const browser = await chromium.launch({ args: chromiumArgs, channel: process.env.JJ_CHROMIUM_CHANNEL || undefined });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = (page, fn, arg, ms = 120_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 100 });
const record = (file, row) => appendFileSync(join(out, file), `${JSON.stringify(row)}\n`);
const errors = [];
/** How many stills each item fact has had, over the whole run (a round's other facts are counted per round). */
const itemQuota = new Map();
const summary = { base, load: { start: loadavg() }, rounds: [] };

/** Runs on the host page: reports each fact once through `window.__jjLive(json)`, pausing the clock for the ones to still. */
function watchRoom({ features: kinds, pauseFor }) {
  const pause = new RegExp(pauseFor);
  const fire = (kind, d = {}) => {
    if (pause.test(kind)) void window.__jjTest.hold(true);
    window.__jjLive(JSON.stringify({ kind, ...d }));
  };
  const seen = new WeakSet();
  const seats = new Map();
  const near = new Set();
  const due = [];
  let phase = null;
  let results = false;
  let busy = false;
  let described = false;
  /** A follow-up fact `ticks` of sim time from now (the clock may pause in between). */
  window.__jjLiveAfter = async (ticks, kind, detail) => {
    const { tick } = await window.__jjTest.observe();
    due.push({ tick: tick + ticks, kind, detail });
  };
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
      else if (name === 'ItemShielded') fire('refused', { by: d.by, victim: d.victim, item: d.item });
      else if (name === 'Landed') fire(`landed:${d.tier}`, { car: d.car });
      else if (name === 'StartLaunch') fire(`launch:${d.outcome}`, { seat: d.seat });
      else if (name === 'FinalLap') fire('call:final-lap', { seat: d.seat, car: d.car });
      else if (name === 'PlaceChanged') fire(`call:${d.place === 1 ? 'lead' : d.place < d.was ? 'up' : 'down'}`, { seat: d.seat, car: d.car, place: d.place, was: d.was, other: d.other });
      else if (NAMES[name]) fire(NAMES[name], { car: d.car ?? d.attacker ?? null, seat: d.seat ?? null });
    }
    for (const s of v.seats) {
      if (s.car === null) continue;
      const now = { position: s.position, laps: s.laps, finished: s.finished, items: s.inventory ? JSON.stringify(s.inventory) : '', autopilot: !!s.autopilot, derbyHit: s.derby?.hit?.seq ?? null };
      const was = seats.get(s.seat);
      seats.set(s.seat, now);
      if (!was) continue;
      const who = { seat: s.seat, car: s.car, name: s.name };
      if (now.position !== null && was.position !== null && now.position !== was.position) fire(now.position < was.position ? 'overtake' : 'passed', { ...who, from: was.position, to: now.position });
      if (now.finished && !was.finished) fire('finished', { ...who, place: now.position });
      else if (now.laps !== null && was.laps !== null && now.laps > was.laps) fire(now.laps + 1 >= v.laps ? 'final-lap' : 'lap', { ...who, laps: now.laps, of: v.laps });
      if (now.items !== was.items && s.inventory) fire('inventory', { ...who, inventory: s.inventory });
      if (now.autopilot !== was.autopilot) fire('autopilot', { ...who, on: now.autopilot });
      if (now.derbyHit !== null && now.derbyHit !== was.derbyHit) fire('derby-hit', { ...who, hit: s.derby.hit, rank: s.derby.rank });
    }
    if (v.results && !results) fire('results', { rows: v.results.length });
    results = !!v.results;
  }, 100);
  const guideUp = new Set();
  let wayOnSeen = 0;
  setInterval(async () => {
    if (busy || (phase !== 'Running' && due.length === 0)) return;
    busy = true;
    try {
      const o = await window.__jjTest.observe();
      if (!described) {
        described = true;
        fire('observe', { car: Object.keys(o.cars[0] ?? {}), items: Object.keys(o.items ?? {}), cars: o.cars.length });
      }
      for (let k = due.length - 1; k >= 0; k--) {
        if (o.tick < due[k].tick) continue;
        const [d] = due.splice(k, 1);
        fire(d.kind, d.detail);
      }
      // Our tiles' guides as they come up (tile k follows car follow[k - 1]), and each camera turn to the way on.
      const follow = window.__jjRender?.follow?.() ?? [];
      const live = new Set();
      for (const g of window.__jjRender?.guides?.() ?? []) {
        const car = follow[g.tile - 1];
        const key = `${car}:${g.kind}`;
        live.add(key);
        if (guideUp.has(key) || !(window.__jjLiveCars ?? []).includes(car)) continue;
        guideUp.add(key);
        fire(g.kind === 'fork' ? 'fork-cue' : 'gate-guide', { car, tile: g.tile, says: g.text });
      }
      for (const key of [...guideUp]) if (!live.has(key)) guideUp.delete(key);
      const turns = window.__jjRender?.wayOnShown?.() ?? [];
      for (; wayOnSeen < turns.length; wayOnSeen++) {
        const car = follow[turns[wayOnSeen].seat - 1];
        if ((window.__jjLiveCars ?? []).includes(car)) fire('way-on', { car, tile: turns[wayOnSeen].seat, seconds: turns[wayOnSeen].s });
      }
      const info = window.__jjPrepare?.mapInfo?.();
      for (const car of window.__jjLiveCars ?? []) {
        const at = o.cars.find((c) => c.car === car)?.position;
        if (!at || !info?.features) continue;
        info.features.forEach((f, k) => {
          if (!kinds.includes(f.kind) || near.has(`${car}:${k}`)) return;
          const far = Math.hypot(f.x - at[0], f.z - at[2]);
          if (far > 32) return;
          near.add(`${car}:${k}`);
          fire(`near:${f.kind}`, { car, feature: k, metres: Math.round(far) });
        });
      }
    } catch {
      // A round that ends mid-call: the next tick asks again.
    }
    busy = false;
  }, 150);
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
  host.on('console', (m) => { if (m.type() === 'error') errors.push(`host console: ${m.text().slice(0, 300)}`); });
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
  const hold = (on) => host.evaluate((on) => window.__jjTest?.hold(on), on).catch(() => {});
  // Freezing: the sim's clock held and the page's clock paused where it is. Thawing lets both go.
  let frozen = null;
  const freeze = () => (frozen ??= (async () => {
    await hold(true);
    await host.clock.pauseAt((await host.evaluate(() => Date.now())) + 20).catch(() => {});
    // A few frames more of the page's own time, so what the fact just popped (a callout, a burst) is drawn.
    await host.clock.runFor(150).catch(() => {});
  })());
  const thaw = async () => {
    if (!frozen) return;
    await frozen;
    frozen = null;
    await host.clock.resume().catch(() => {});
    await hold(false);
  };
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
    return { toast: text('[data-hud=item-toast]'), chip: text('[data-hud=item]'), pos: text('[data-hud=pos]'), buff: text('[data-hud=buff]'), lap: text('[data-hud=lap]'), gap: text('[data-hud=gap]'), banner: text('[data-round-banner]'), card: text('[data-end-card]'), vote: text('[data-vote-panel]') };
  });
  /** One still job: the phones of `who` at once, then (queued, with the clock paused) their TV tiles and the whole
   *  TV when `tv`. The clock runs again once no job is left. */
  const still = (kind, fact, who, tv) => {
    if (over) return;
    queued++;
    const id = `${tag}-${String(++seq).padStart(3, '0')}-${kind.replace(/[^a-z0-9-]+/gi, '_')}`;
    const at = startedAt ? +((Date.now() - startedAt) / 1000).toFixed(1) : null;
    const row = { id, kind, at, fact, tiles: {}, phones: {} };
    // The phones are stilled at once, not in the queue: a toast reaches a phone a moment after the fact and lasts 1.6 s.
    const phoneShots = sleep(250).then(() => Promise.all(who.map(async (p) => {
      row.phones[p.name] = await phoneWords(p);
      await shot(p.page, `${id}-phone-${p.name}-${p.size}`);
    }))).catch(() => {});
    void freeze();
    chain = chain.then(async () => {
      await freeze();
      await phoneShots;
      for (const p of who) {
        const t = await tileOf(p);
        if (!t) continue;
        await shot(host, `${id}-tile-${p.name}`, t.clip);
        row.tiles[p.name] = t.words;
      }
      if (tv) await shot(host, `${id}-tv`);
      record('captures.jsonl', row);
    }).catch((e) => record('events.jsonl', { tag, failed: id, why: String(e.message).slice(0, 160) })).finally(() => {
      queued--;
      if (queued === 0) return thaw();
    });
  };
  /** `fact` again as `later:<name>`, `ms` of sim time from now. */
  const later = (ms, name, fact) => host.evaluate(([ticks, kind, detail]) => window.__jjLiveAfter(ticks, kind, detail), [Math.round((ms / 1000) * TICKS_PER_S), `later:${name}`, fact]).catch(() => {});
  const ours = (...cars) => phones.filter((p) => p.car !== null && cars.includes(p.car));
  const involved = (f) => (f.seat !== undefined && f.seat !== null ? phones.filter((p) => p.seat === f.seat) : ours(f.car, f.by, f.victim));
  const bare = ({ kind: _kind, ...rest }) => rest;

  const onFact = (f) => {
    const { kind } = f;
    tally[kind] = (tally[kind] ?? 0) + 1;
    record('events.jsonl', { tag, at: startedAt ? +((Date.now() - startedAt) / 1000).toFixed(1) : null, ...f });
    if (kind === 'phase:Running' && !startedAt) startedAt = Date.now();
    const before = queued;
    if (SKIP?.test(kind.replace(/^later:/, ''))) {
      // Not this run.
    } else if (kind.startsWith('later:')) {
      const name = kind.slice(6);
      const who = /^(countdown|just-started|after-results|race-ending)/.test(name) ? phones : involved(f);
      still(name, f, who, who.length === 0 || who.length === phones.length);
    } else if (kind.startsWith('phase:')) {
      if (take(kind, 1)) still(kind, f, phones, true);
      if (kind === 'phase:Countdown') later(1600, 'countdown', bare(f));
      if (kind === 'phase:Running') later(2500, 'just-started', bare(f));
      // br-654o.2.2: the third is the vote, open on the phones (`later` counts at half the sim's rate: about 13 s in).
      if (kind === 'phase:Intermission') for (const ms of [5000, 12_000, 26_000]) later(ms, `after-results-${ms / 1000}s`, bare(f));
    } else if (kind.startsWith('used:') || kind.startsWith('hit:') || kind === 'refused') {
      const who = ours(f.car, f.by, f.victim);
      const mine = who.length > 0;
      if (take(`${kind}:${mine}`, mine ? PER : 1, itemQuota)) {
        still(kind, f, who, !mine);
        // The flight or the buff a moment later, and for a hit the shield while it is up (ours only).
        if (mine && kind.startsWith('used:')) later(700, `${kind}-flight`, bare(f));
        if (mine && kind.startsWith('hit:')) later(1300, `shield-after-${kind}`, bare(f));
      }
    } else if (kind === 'inventory') {
      const p = phones.find((x) => x.seat === f.seat);
      if (p && (f.inventory.front || f.inventory.back) && take(kind, PER)) still('drawn', f, [p], false);
    } else {
      const limits = { 'call:final-lap': PER, 'call:up': PER, 'call:down': PER, 'call:lead': PER, lap: 1, finished: PER, 'missed-gate': PER, 'back-on-course': PER, takedown: 1, wrecked: PER, 'landed:Crash': PER, 'derby-hit': PER + 1, 'idle-cue': 1, results: 1 };
      if (kind.startsWith('near:')) limits[kind] = PER;
      Object.assign(limits, { 'fork-cue': PER + 1, 'gate-guide': PER, 'way-on': PER + 1 });
      if (kind in limits && take(kind, limits[kind])) {
        const who = kind === 'results' ? phones : involved(f);
        // A bot's own fall or wreck is only worth the whole TV; ours get the tile and the phone too.
        still(kind, f, who, who.length === 0 || /^(results|finished|call:final-lap|call:lead)/.test(kind));
        if (kind === 'missed-gate' || kind === 'landed:Crash' || kind === 'wrecked') later(1500, `${kind}-after`, bare(f));
        // br-654o.2.3: the same approach 2 s on (the signs nearer), and a missed gate's countdown 4 s in.
        if (kind === 'fork-cue') later(2000, 'fork-cue-2s', bare(f));
        if (kind === 'gate-guide') later(4000, 'gate-guide-4s', bare(f));
        // br-654o.2.9: the round's clock 2 s of game time after a finish, on the whole TV and every phone (finished or not).
        if (kind === 'finished') later(4000, 'race-ending', bare(f));
      }
    }
    // The watcher paused the sim for this fact; if it gets no still and none is running, the room goes on.
    if (queued === 0 && before === 0 && !frozen) void hold(false);
  };

  await host.clock.install();
  await host.exposeFunction('__jjLive', (json) => onFact(JSON.parse(json)));
  const query = mode === 'derby' ? `&mode=derby&derbyMs=${DERBY_MS}` : `&laps=${LAPS}`;
  await host.goto(`${base}host?room&test=live&seed=${seed}${query}${process.env.JJ_LIVE_HOST_QUERY ?? ''}`);
  await wait(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby').catch(async (e) => {
    await host.screenshot({ path: join(out, `${tag}-no-lobby.jpg`), type: 'jpeg', quality: 60 }).catch(() => {});
    throw new Error(`[${tag}] the host never reached the Lobby (${e.message.split('\n')[0]}); page said: ${errors.join(' | ') || 'nothing'}`);
  });
  await host.evaluate(watchRoom, { features: FEATURES, pauseFor: PAUSE_FOR });
  if (BOTS > 0) {
    await host.getByRole('button', { name: 'Host menu', exact: true }).click();
    await host.getByRole('button', { name: 'Bots', exact: true }).click();
    for (let n = 1; n <= BOTS; n++) {
      await host.getByRole('button', { name: 'Add a bot', exact: true }).click();
      await wait(host, (n) => window.__jjRoom.view().botList?.length === n, n);
    }
    // br-654o.2.14.1: the Host menu adds a bot on Easy. JJ_LIVE_BOT_SKILL=1 (Normal) or 2 (Hard) presses each bot's
    // level button until it says that level, as a host would.
    for (let i = 0; i < BOTS && BOT_SKILL > 0; i++) {
      for (let guard = 0; guard < 3; guard++) {
        const bot = await host.evaluate((i) => window.__jjRoom.view().botList[i], i);
        if (bot.skill === BOT_SKILL) break;
        await host.locator(`[data-bots] [data-act=bot-skill][data-id="${bot.id}"]`).click();
        await wait(host, ([i, was]) => window.__jjRoom.view().botList[i].skill !== was, [i, bot.skill]);
      }
    }
    await host.screenshot({ path: join(out, `${tag}-bots-page.jpg`), type: 'jpeg', quality: 80 }).catch(() => {});
    await host.getByRole('button', { name: 'Back', exact: true }).click();
    await host.getByRole('button', { name: 'Close', exact: true }).click();
  }
  phones = await joinPhones(await host.evaluate(() => window.__jjNet.joinUrl()));
  still('lobby', {}, phones, true);
  await chain;
  for (const p of phones) await p.page.getByRole('button', { name: /^Ready/ }).click();
  await wait(host, () => window.__jjRoom.view().phase === 'Running', undefined, 300_000);
  await host.evaluate(() => window.__jjTest.command({ cmd: 'autopilot', on: true }));
  const seated = await host.evaluate(() => window.__jjRoom.view().seats.map((s) => ({ name: s.name, seat: s.seat, car: s.car })));
  for (const p of phones) Object.assign(p, seated.find((s) => s.name === p.name));
  await host.evaluate((cars) => { window.__jjLiveCars = cars; }, phones.map((p) => p.car));
  const track = await host.evaluate(() => ({ made: window.__jjPrepare?.current?.() ?? null, features: (window.__jjPrepare?.mapInfo?.()?.features ?? []).map((f) => f.kind) }));
  say(`running: ${phones.map((p) => `${p.name} seat ${p.seat} car ${p.car}`).join(', ')}; track ${JSON.stringify(track)}`);

  // Our phones' cars use what they hold about 1.4 s after it arrives (so the draw is stilled first), and the phones
  // hold their throttle so the host never cues them as idle.
  let beat = 0;
  const driver = setInterval(async () => {
    if (over) return;
    try {
      const view = await host.evaluate(() => window.__jjRoom.view().seats.map((s) => ({ seat: s.seat, inventory: s.inventory ?? null })));
      for (const p of phones) {
        const held = JSON.stringify(view.find((s) => s.seat === p.seat)?.inventory ?? null);
        if (held !== p.held) Object.assign(p, { held, heldSince: Date.now() });
        const item = /"front":"([a-z-]+)"/.exec(held)?.[1];
        if (item && Date.now() - p.heldSince > 1400) {
          p.heldSince = Date.now() + 1100;
          await host.evaluate(([car, forward]) => window.__jjTest.command({ cmd: 'utility', car, forward }), [p.car, !DROPPED.has(item)]);
        }
      }
      if (beat++ % 6 === 0) for (const p of phones) await p.page.evaluate(() => window.__jjController.setSticks({ x: 0, y: 1, touch: true }, { x: 0, y: 0, touch: false }));
      // The host hands a car back to its phone when fresh input follows a dropout (seen once: three cars at full
      // throttle with nobody steering never finished a lap), so the autopilot is asked for again on every tick.
      await host.evaluate(() => window.__jjTest.command({ cmd: 'autopilot', on: true }));
      // br-654o.2.2: one of ours left to its phone's held stick for the round's first seconds, so it runs out of time
      // (the results of a player who did not finish).
      const slow = SLOW && phones.find((p) => p.name === SLOW[0]);
      if (slow && startedAt && Date.now() - startedAt < Number(SLOW[1]) * 1000) await host.evaluate((car) => window.__jjTest.command({ cmd: 'autopilot', car, on: false }), slow.car);
    } catch {
      // The round closing under a tick.
    }
  }, 500);

  // The round is over when the results have been up long enough for their follow-up stills. Pauses stretch the wall
  // clock, so the cap counts the sim's own seconds.
  const tickNow = () => host.evaluate(async () => (await window.__jjTest.observe()).tick).catch(() => null);
  const tick0 = await tickNow();
  let live = 0;
  let resultsFor = 0;
  let ended = true;
  while (resultsFor < 16) {
    await sleep(1000);
    if (queued > 0) continue;
    const phase = await host.evaluate(() => window.__jjRoom.view().phase).catch(() => 'Disbanded');
    if (phase === 'Intermission' || phase === 'Lobby' || phase === 'Disbanded') {
      resultsFor++;
      continue;
    }
    live = Math.round(((await tickNow()) - tick0) / SIM_HZ);
    if (live > MAX_S + 60) break;
    if (ended && live >= MAX_S) {
      ended = false;
      say(`not over after ${MAX_S} s of the sim's time: ending the round from the host`);
      await host.evaluate(() => window.__jjRoom.end());
    }
  }
  clearInterval(driver);
  await chain;
  over = true;
  const final = await host.evaluate(() => ({ results: window.__jjRoom.view().results, bots: window.__jjRoom.view().botResults ?? null }));
  // br-654o.2.3: the forks as the host read them and what it measured (approaches in sim ticks, camera turns in s).
  const guide = await host.evaluate(() => {
    const t = window.__jjRender;
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return { forks: t.forkGuides?.() ?? null, signs: t.forkSigns?.() ?? null, approaches: t.forkApproaches?.() ?? null, wayOnShown: t.wayOnShown?.() ?? null, renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null };
  }).catch(() => null);
  summary.rounds.push({ tag, mode, seed, track, guide, ended, liveSeconds: live, wallSeconds: startedAt ? Math.round((Date.now() - startedAt) / 1000) : null, stills: seq, tally, final });
  say(`done: ${seq} still jobs in ${live} live s; ${Object.entries(tally).filter(([k]) => /^(used|hit|refused)/.test(k)).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  for (const ctx of browser.contexts()) await ctx.close().catch(() => {});
}

try {
  for (const [mode, seed] of ROUNDS) await round(mode, Number(seed));
} finally {
  summary.load.end = loadavg();
  summary.errors = errors;
  writeFileSync(join(out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  await browser.close();
  await server?.close();
  console.log(`live-room-capture: ${summary.rounds.length} rounds, ${errors.length} page errors, stills in ${out}`);
}
