#!/usr/bin/env node
// Steering where the player meets it (br-654o.3.2.1): a real host page (`B/host?room&test=live`) and a real phone
// controller joined through the Join page, with two scripted thumbs that touch the controller's sticks as fingers do
// (CDP touch events on the page: the stick's own pointer handlers, curve, wire and WebRTC are all in the path). The host's
// test surface says what the sim applied each tick, so the record is "what the thumb did" against "what the car got".
//
//   node web/tests/journeys/steer-thumb-capture.mjs
//   JJ_BASE_URL=https://jammers-preview.dilger.dev/p/<id>/ node web/tests/journeys/steer-thumb-capture.mjs   # a preview
//
// JJ_CAPTURE_DIR=<dir>        where the records (JSON), stills (JPEG) and summary.json go (default ./steer-thumb)
// JJ_STEER_MODES=sizes,pad,track  sizes: the stick's travel in pixels on each phone size, pixel by pixel through the curve;
//                             pad: the manoeuvres on the flat skidpad `jj feel` uses (top speed, held thumbs, a slow roll,
//                             small corrections, the first-time thumb's 60 m bend, a thrown slide and its catch);
//                             track: generated tracks (JJ_STEER_SEEDS): the bots' lap, for the yaw and speed each bend is
//                             taken at, and the first-time thumb at one fast bend from top speed (JJ_STEER_BEND_AT).
// JJ_STEER_PAD_PARTS=held,roll,corrections,bend,slide   which of the pad's manoeuvres to run (default all)
// JJ_STEER_VEHICLES="Cruz Missile,Postie Bike"   the picker's names
// JJ_STEER_PRESET=0.08,1.2    the dead zone and exponent the build under test is expected to carry (default: the repo's
//                             web/shared/src/stick.json `gentle`); the record says how far the real page is from it
// JJ_STEER_SEEDS=2,11          session seeds for `track` (a room's first track is the seed plus 1)
// JJ_STEER_BEND_AT=2:824        on that session seed the first-time thumb drives JJ_STEER_THUMB_LAPS laps from the grid,
//                             filmed round the bend starting nearest that many metres along the route
// JJ_STEER_BEND_SEEDS=3       unfilmed runs of each bend (a filmed one follows)
//
// A touch dispatched by CDP in desktop Chromium is not a phone: no digitiser, no phone browser, no Wi-Fi. Both pages run
// in one browser on one machine, so their clocks are one clock and the WebRTC path is loopback.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { chromiumArgs, webglRenderer } from './lib/chromium.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OUT = process.env.JJ_CAPTURE_DIR ?? 'steer-thumb';
const MODES = (process.env.JJ_STEER_MODES ?? 'sizes,pad').split(',');
const VEHICLES = (process.env.JJ_STEER_VEHICLES ?? 'Cruz Missile,Postie Bike').split(',');
const STICK = JSON.parse(readFileSync(join(repo, 'web/shared/src/stick.json'), 'utf8'));
const T = JSON.parse(readFileSync(join(repo, 'assets/profiles/feel.json'), 'utf8')).thumb;
const HOST_STEER = JSON.parse(readFileSync(join(repo, 'assets/profiles/input.json'), 'utf8')).steer;
const [DZ, GAMMA] = (process.env.JJ_STEER_PRESET ?? `${STICK.presets.gentle.deadzone},${STICK.presets.gentle.gamma}`).split(',').map(Number);
const STEER = JSON.parse(readFileSync(join(repo, 'assets/profiles/steer.json'), 'utf8'));
const ROSTER = JSON.parse(readFileSync(join(repo, 'web/shared/src/roster.json'), 'utf8'));
// JJ_STEER_THUMB=comfortable: the track's thumb is `jj feel --road`'s comfortable thumb (br-654o.3.6) instead of the
// first-time thumb. JJ_STEER_PLAIN=1: the build under test is from before br-654o.3.6, where the stick is a plain share
// of the turn at every speed (the comfortable thumb knows what its stick does, so it has to be told which stick).
const THUMB = process.env.JJ_STEER_THUMB ?? 'first';
const PLAIN = !!process.env.JJ_STEER_PLAIN;
const SEEDS = (process.env.JJ_STEER_SEEDS ?? '2').split(',').map(Number);
const BEND_SEEDS = Number(process.env.JJ_STEER_BEND_SEEDS ?? 3);
const THUMB_LAPS = Number(process.env.JJ_STEER_THUMB_LAPS ?? 2);
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const deg = (r) => (r * 180) / Math.PI;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const log = (...a) => console.log(...a);

/** What the sim should get for a thumb `raw` of the way across the stick: the phone's curve, then the host's radial dead zone. */
function predicted(raw, dz = DZ, gamma = GAMMA) {
  const a = Math.min(1, Math.abs(raw));
  if (a <= dz) return 0;
  const c = ((a - dz) / (1 - dz)) ** Math.max(1, gamma);
  return c < HOST_STEER.radialDeadzone ? 0 : Math.sign(raw) * c ** HOST_STEER.gamma;
}

// ---- the build under test --------------------------------------------------------------------------------------------
let server = null;
let base = process.env.JJ_BASE_URL;
if (!base) {
  const { build, serve } = await import('../../landing/tests/lib/site.mjs');
  server = await serve(build('./', 'steer'), '/p/steer/', { JJ_STUN_URLS: '' });
  base = `${server.origin}/p/steer/`;
}
const browser = await chromium.launch({ args: chromiumArgs });
const renderer = await webglRenderer(browser);
const summary = { base, renderer, browser: `Playwright Chromium ${browser.version()}`, preset: { deadzone: DZ, gamma: GAMMA }, throwShare: STICK.throwShare, hostSteer: HOST_STEER, thumb: T, runs: {} };
log(`# base ${base}; renderer ${renderer.name} (${renderer.hardware ? 'hardware' : 'software'})`);
const save = () => writeFileSync(join(OUT, 'summary.json'), `${JSON.stringify(summary, null, 1)}\n`);

const until = (page, fn, arg, ms = 60_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 100 });

/** Two thumbs on one touchscreen. CDP starts a touch sequence with every finger at once and ends it with none, so both
 *  thumbs land together and "letting go" of a stick is the thumb sliding back to where it landed (the stick reads centre). */
class Thumbs {
  constructor(cdp) {
    this.cdp = cdp;
    this.pts = [];
  }
  send(type) {
    return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: this.pts.map((p, id) => ({ x: p.x, y: p.y, id })) });
  }
  async land(left, right) {
    this.pts = [{ ...left }, { ...right }];
    this.home = [{ ...left }, { ...right }];
    await this.send('touchStart');
  }
  /** Left thumb's y offset (up is positive) and right thumb's x offset, in CSS px from where each landed. */
  async set(leftUpPx, rightXPx) {
    const l = { x: this.home[0].x, y: this.home[0].y - leftUpPx };
    const r = { x: this.home[1].x + rightXPx, y: this.home[1].y };
    if (l.y === this.pts[0].y && r.x === this.pts[1].x) return;
    this.pts = [l, r];
    await this.send('touchMove');
  }
  async lift() {
    if (!this.pts.length) return;
    this.pts = [];
    await this.send('touchEnd');
  }
}

/** A phone through the real Join page: name, vehicle, the tutorial put away. Returns the page, its context and CDP session. */
async function joinPhone(joinUrl, w, h, name, vehicle) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const phone = await ctx.newPage();
  await phone.goto(joinUrl);
  await until(phone, () => window.__jjController?.inspect().phase === 'ready-to-join');
  await phone.locator('#name').fill(name);
  await phone.getByRole('button', { name: 'Join the race' }).click();
  await until(phone, () => window.__jjController.inspect().phase === 'playing');
  const done = phone.locator('[data-overlay=cars] [data-act=car-done]');
  await done.waitFor({ timeout: 30_000 });
  if (vehicle) await phone.locator(`[data-overlay=cars] .thumb[aria-label="${vehicle}"]`).click();
  const picked = await phone.locator('[data-overlay=cars] [data-car-name]').textContent();
  await done.click();
  for (const sel of ['[data-act=upright]', '[data-act=tut-skip]', '[data-act=skip]']) {
    const el = phone.locator(sel).first();
    if ((await el.count()) && (await el.isVisible())) await el.click().catch(() => {});
  }
  // JJ_STEER_ASSIST=off|some|lots sets the phone's Driving help as Settings would (br-654o.3.2.1.1); unset, the phone
  // keeps what a new phone starts on. Either way the log says which level drove.
  const want = process.env.JJ_STEER_ASSIST;
  if (want) await phone.evaluate((a) => window.__jjController.setAssist(a), want);
  log(`# phone ${name}: driving help ${await phone.evaluate(() => window.__jjController.inspect().assist)}${want ? ' (set)' : ' (a new phone\'s default)'}`);
  // Every touch on a stick zone, as the page's own handlers see it, on the shared clock.
  await phone.evaluate(() => {
    window.__thumbRec = [];
    for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
      document.addEventListener(t, (e) => {
        const z = e.target?.closest?.('.zone');
        if (z) window.__thumbRec.push([performance.timeOrigin + e.timeStamp, z.classList.contains('drive') ? 0 : 1, t.slice(7), e.clientX, e.clientY]);
      }, true);
    }
  });
  return { ctx, phone, cdp: await ctx.newCDPSession(phone), picked };
}

const stickBoxes = (phone) => phone.evaluate(() => {
  const box = (sel) => {
    const z = document.querySelector(sel);
    if (!z) return null;
    const r = z.getBoundingClientRect();
    const b = z.querySelector('.base');
    return { x: r.x, y: r.y, w: r.width, h: r.height, base: b.offsetWidth, knob: z.querySelector('.knob').offsetWidth };
  };
  return { drive: box('.zone.drive'), action: box('.zone.action'), view: [innerWidth, innerHeight] };
});

async function newHost(query) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const host = await ctx.newPage();
  host.on('pageerror', (e) => log(`# host page error: ${e.message}`));
  await host.goto(`${base}host?room&test=live${query}`);
  await until(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby', undefined, 90_000);
  return { ctx, host, joinUrl: await host.evaluate(() => window.__jjNet.joinUrl()) };
}

// ---- sizes: the stick's travel, pixel by pixel ------------------------------------------------------------------------
async function sizes() {
  const { ctx: hostCtx, joinUrl } = await newHost('&map=skidpad&laps=9');
  const out = {};
  for (const [w, h] of [[375, 667], [412, 915], [915, 412], [667, 375]]) {
    const { ctx, phone, cdp } = await joinPhone(joinUrl, w, h, `P${w}`, null);
    const b = await stickBoxes(phone);
    if (!b.action) { out[`${w}x${h}`] = { error: 'no steer stick on screen' }; await ctx.close(); continue; }
    const throwPx = b.action.base * STICK.throwShare;
    const thumbs = new Thumbs(cdp);
    const mid = (z) => ({ x: Math.round(z.x + z.w / 2), y: Math.round(z.y + z.h * 0.58) });
    await thumbs.land(mid(b.drive), mid(b.action));
    const curve = [];
    const reach = Math.ceil(throwPx * 1.15);
    for (let px = 0; px <= reach; px++) {
      await thumbs.set(0, px);
      await sleep(12);
      curve.push([px, await phone.evaluate(() => window.__jjController.inspect().sticks.action.x)]);
    }
    await thumbs.set(0, Math.round(throwPx));
    await sleep(80);
    await phone.screenshot({ path: join(OUT, `phone-${w}x${h}-thumb-at-rim.jpg`), type: 'jpeg', quality: 70 });
    await thumbs.lift();
    const firstMove = curve.find(([, v]) => v > 0)?.[0] ?? null;
    const full = curve.find(([, v]) => v >= 0.999)?.[0] ?? null;
    const at = (share) => curve.find(([px]) => px >= throwPx * share)?.[1];
    const worst = Math.max(...curve.map(([px, v]) => Math.abs(v - (() => { const a = Math.min(1, px / throwPx); return a <= DZ ? 0 : ((a - DZ) / (1 - DZ)) ** GAMMA; })())));
    // How far the thumb can travel from a touch in the middle of the zone before it leaves the zone or the glass.
    const room = Math.min(b.action.w / 2, b.view[0] - (b.action.x + b.action.w / 2));
    out[`${w}x${h}`] = {
      zone: [r2(b.action.w), r2(b.action.h)], basePx: b.action.base, knobPx: b.action.knob, throwPx: r2(throwPx),
      firstSteerPx: firstMove, fullSteerPx: full, deadZoneShare: r2((firstMove - 1) / throwPx),
      topHalfPx: r2(throwPx / 2), pxPerPercentOfSteerTopHalf: r2(throwPx / 2 / 50),
      shapedAtQuarterHalfThreeQuarter: [r2(at(0.25)), r2(at(0.5)), r2(at(0.75))],
      expectedAtQuarterHalfThreeQuarter: [0.25, 0.5, 0.75].map((a) => r2(((a - DZ) / (1 - DZ)) ** GAMMA)),
      worstGapFromSharedCurve: r2(worst), roomFromZoneCentrePx: r2(room), rimInsideZoneFromCentre: room >= throwPx,
      curve,
    };
    const o = out[`${w}x${h}`];
    log(`# sizes ${w}x${h}: base ${o.basePx}px throw ${o.throwPx}px, first steer at ${o.firstSteerPx}px, full at ${o.fullSteerPx}px, shaped at 25/50/75 % ${o.shapedAtQuarterHalfThreeQuarter} (shared data ${o.expectedAtQuarterHalfThreeQuarter}), worst gap ${o.worstGapFromSharedCurve}`);
    await ctx.close();
  }
  await hostCtx.close();
  summary.runs.sizes = out;
  save();
}

// ---- a driven room ----------------------------------------------------------------------------------------------------
/** A room with one phone racing: the host on `query`, `vehicle` picked, the race running, both thumbs on the glass. */
async function room(query, vehicle) {
  const { ctx: hostCtx, host, joinUrl } = await newHost(query);
  const { ctx, phone, cdp, picked } = await joinPhone(joinUrl, 915, 412, 'Thumbs', vehicle);
  await phone.getByRole('button', { name: /^Ready/ }).click();
  const t0 = Date.now();
  while (Date.now() - t0 < 150_000) {
    if (await host.evaluate(() => window.__jjRoom.view().phase === 'Running')) break;
    const skip = phone.locator('[data-act=skip-flyover]').first();
    if ((await skip.count()) && (await skip.isVisible())) await skip.click().catch(() => {});
    await sleep(300);
  }
  await host.evaluate(async () => {
    const deadline = performance.now() + 60_000;
    let first = null;
    while (performance.now() < deadline) {
      const s = await window.__jjTest.status();
      first ??= s.tick;
      if (s.pauseMask === 0 && s.countdownMs === 0 && s.tick > first && window.__jjRoom.view().phase === 'Running') return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`the race never ran: ${JSON.stringify(await window.__jjTest.status())}, ${window.__jjRoom.view().phase}`);
  });
  // What the sim applied, each few ms, on the shared clock.
  await host.evaluate(() => {
    const rec = (window.__steerRec = { rows: [], on: true, car: null });
    void (async () => {
      while (rec.on) {
        const o = await window.__jjTest.observe();
        const seat = o.host.seats.find((s) => s.car !== null && s.connected);
        const c = seat && o.cars.find((x) => x.car === seat.car);
        if (c) {
          rec.car = c.car;
          rec.rows.push((rec.last = [performance.timeOrigin + performance.now(), o.tick, c.input.steer, c.input.throttle, c.input.brake, c.headingDeg, c.angvel[1], c.speed, c.action.slide,
            c.position[0], c.position[2], c.linvel[0], c.linvel[2], c.upY, c.progress.lateralM, c.progress.distanceM, c.autopilot ? 1 : 0, c.progress.fraction]));
        }
        await new Promise((r) => setTimeout(r, 3));
      }
    })();
  });
  await until(host, () => window.__steerRec.rows.length > 5 && window.__steerRec.last);
  const b = await stickBoxes(phone);
  const R = b.action.base * STICK.throwShare;
  const thumbs = new Thumbs(cdp);
  const mid = (z) => ({ x: Math.round(z.x + z.w / 2), y: Math.round(z.y + z.h * 0.58) });
  await thumbs.land(mid(b.drive), mid(b.action));
  const FULL = Math.ceil(R) + 6; // past the rim: the stick clamps
  const car = await host.evaluate(() => window.__steerRec.car);
  let stills = 0;
  const api = {
    host, phone, thumbs, R, FULL, car, picked, boxes: b,
    latest: () => host.evaluate(() => window.__steerRec.last),
    /** Rows and touches since the last take. */
    take: async () => ({
      rows: await host.evaluate(() => window.__steerRec.rows.splice(0)),
      touches: await phone.evaluate(() => window.__thumbRec.splice(0)),
    }),
    place: (x, z, headingDeg, v) => host.evaluate(([car, x, z, headingDeg, v]) => {
      const h = (headingDeg * Math.PI) / 180;
      return window.__jjTest.command({ cmd: 'place', car, pose: { x, y: 0.1, z, headingDeg }, linvel: [Math.sin(h) * v, 0, Math.cos(h) * v] });
    }, [car, x, z, headingDeg, v]),
    /** A still of the TV, not waited for (a screenshot must not hold the thumb up). */
    still: (tag) => {
      const n = String(stills++).padStart(3, '0');
      void host.screenshot({ path: join(OUT, `${tag}-${n}.jpg`), type: 'jpeg', quality: 60 }).catch(() => {});
    },
    close: async () => {
      await thumbs.lift().catch(() => {});
      await ctx.close();
      await hostCtx.close();
    },
  };
  return api;
}

const COL = { t: 0, tick: 1, steer: 2, throttle: 3, brake: 4, heading: 5, yaw: 6, speed: 7, slide: 8, x: 9, z: 10, vx: 11, vz: 12, up: 13, lat: 14, dist: 15, auto: 16, frac: 17 };

/** The right thumb's travel over time as the page saw it: [t, share of the throw] (clamped as the stick clamps it). */
function thumbLine(touches, R) {
  let origin = null;
  const line = [];
  for (const [t, zone, type, x] of touches) {
    if (zone !== 1) continue;
    if (type === 'down' || origin === null) origin = x;
    if (type === 'up' || type === 'cancel') { line.push([t, 0]); origin = null; continue; }
    line.push([t, clamp((x - origin) / R, -1, 1)]);
  }
  return line;
}

/** The lag (ms) at which the sim's applied steer best matches the curve's prediction for the thumb, and the gap left. */
function matchSteer(rows, line, sign) {
  if (line.length < 4 || rows.length < 20) return null;
  const at = (t) => {
    let lo = 0, hi = line.length - 1;
    if (t < line[0][0]) return null;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (line[m][0] <= t) lo = m; else hi = m - 1; }
    return line[lo][1];
  };
  let best = null;
  for (let lag = 0; lag <= 300; lag += 2) {
    let sq = 0, n = 0, worst = 0;
    for (const r of rows) {
      const raw = at(r[COL.t] - lag);
      if (raw === null) continue;
      const e = r[COL.steer] - sign * predicted(raw);
      sq += e * e; n++; worst = Math.max(worst, Math.abs(e));
    }
    const rms = Math.sqrt(sq / Math.max(1, n));
    if (n > 10 && (!best || rms < best.rms)) best = { lagMs: lag, rms: r2(rms * 1000) / 1000, worst: r2(worst), rows: n };
  }
  return best;
}

/** A path as points 1 m apart: [x, z]. */
function bendPath() {
  const pts = [];
  const [z0, lead, rad] = [-450, 150, T.bendRadiusM];
  for (let s = 0; s < lead; s++) pts.push([0, z0 + s]);
  const arc = (rad * Math.PI) / 2;
  for (let s = 0; s < arc; s++) pts.push([rad * (1 - Math.cos(s / rad)), z0 + lead + rad * Math.sin(s / rad)]);
  for (let s = 0; s < 260; s++) pts.push([rad + s, z0 + lead + rad]);
  return { pts, exitS: lead + arc, closed: false };
}

class Rng {
  constructor(seed) { this.s = (0x9e3779b9 ^ Math.imul(seed + 1, 0x85ebca6b)) >>> 0 || 1; }
  unit() { let s = this.s; s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; this.s = s; return (s / 0xffffffff) * 2 - 1; }
  normal() { return this.unit() + this.unit() + this.unit(); }
}

/** The stick's response to speed (assets/profiles/steer.json, crates/jj-sim/src/steer.rs): straight lines through its
 *  points at `v` m/s, read from column `a` to column `b` (0 to 1: the share of the turn a stick asks for; 1 to 0: the
 *  stick that asks for a share). */
function stickSpeed(x, v, a, b) {
  const w = PLAIN ? 0 : clamp((Math.abs(v) - STEER.fromMps) / (STEER.fullMps - STEER.fromMps), 0, 1);
  const pts = [[0, 0], ...STEER.fast.map(([s, y]) => [s, s + w * (y - s)]), [1, 1]];
  const m = Math.min(1, Math.abs(x));
  for (let i = 1; i < pts.length; i++) {
    if (m <= pts[i][a]) return Math.sign(x) * (pts[i - 1][b] + ((m - pts[i - 1][a]) * (pts[i][b] - pts[i - 1][b])) / (pts[i][a] - pts[i - 1][a]));
  }
  return Math.sign(x);
}
const handShare = (stick, v) => stickSpeed(stick, v, 0, 1);
const handStick = (share, v) => stickSpeed(share, v, 1, 0);

/** The thumb travel (−1..1) that sends `stick`: `predicted` read backwards. */
function travelFor(stick) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 16; i++) { const mid = (lo + hi) / 2; if (predicted(mid) < Math.abs(stick)) lo = mid; else hi = mid; }
  return hi * Math.sign(stick);
}

/** What a practised hand knows of the car named `name` in the picker: the wheel angle full stick uses at a speed
 *  (`Arcade::usable_lock`), the turn that gives (deg/s) and its push on the power (`Arcade::shift_gain`). */
function carModel(name) {
  const id = ROSTER.cars.find((c) => c.name === name)?.id;
  const p = JSON.parse(readFileSync(join(repo, `assets/profiles/${id}.json`), 'utf8'));
  const zs = p.geometry.wheels.map((w) => w[2]);
  const wb = Math.max(0.5, Math.max(...zs) - Math.min(...zs));
  const t = p.tuning, a = t.arcade;
  const lock = (v) => {
    const f = Math.abs(v), eased = t.max_steer_rad / (1 + f / Math.max(1, t.steer_falloff_mps));
    const aero = a.downforce_mps > 0 ? 1 + (f / a.downforce_mps) ** 2 : 1;
    const limit = Math.min((a.turn_g * 9.81 * aero) / Math.max(1, f), (a.yaw_max_deg_s * Math.PI) / 180);
    return (f * Math.tan(eased)) / wb <= limit ? eased : Math.atan((limit * wb) / f);
  };
  return { id, wb, lock, turnOf: (v) => deg((Math.abs(v) * Math.tan(lock(v))) / wb), gain: (lifted) => (lifted ? 1 : 1 - a.power_push) };
}

/**
 * `jj feel`'s first-time thumb (crates/jj-tools/src/feel.rs `thumb_run`), in real time on the real stick: it points the
 * stick in proportion to how far off its aim the nose is, a reaction time late, through a hand that takes time to move,
 * with tremor and a thumb that rests off centre; it lifts when the bend looks like too much. The phone, the link and the
 * host do the rest. `opts`: {seed, cap (the thumb never goes past this share), film (stills tag), stopS, maxS, start}.
 */
async function follow(rm, path, cal, opts) {
  const { pts, closed } = path;
  const n = pts.length;
  const rng = new Rng(opts.seed ?? 0);
  const cap = opts.cap ?? 1;
  let hand = 0, tremor = 0, rest = T.restOffset * rng.unit(), lifted = false, lane0 = null;
  let idx = opts.startIdx ?? 0, travelled = 0;
  const seeing = [];
  const lines = [];
  let last = performance.now(), lastStill = 0;
  const t0 = last;
  await rm.take();
  let through = false, upright = true, rawPeak = 0;
  for (;;) {
    const row = await rm.latest();
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const [x, z, v] = [row[COL.x], row[COL.z], row[COL.speed]];
    const heading = cal.hs * (row[COL.heading] * Math.PI) / 180;
    // The nearest path point, searched a little either side of the last one.
    let bestD = Infinity, bi = idx;
    for (let k = -8; k <= 90; k++) {
      const i = closed ? (idx + k + n) % n : clamp(idx + k, 0, n - 1);
      const d = (pts[i][0] - x) ** 2 + (pts[i][1] - z) ** 2;
      if (d < bestD) { bestD = d; bi = i; }
    }
    if (bestD > 900) for (let i = 0; i < n; i++) { const d = (pts[i][0] - x) ** 2 + (pts[i][1] - z) ** 2; if (d < bestD) { bestD = d; bi = i; } }
    travelled += closed ? ((bi - idx + n + n / 2) % n) - n / 2 : bi - idx;
    idx = bi;
    const nx = closed ? (bi + 1) % n : Math.min(n - 1, bi + 1);
    const lineH = Math.atan2(pts[nx][0] - pts[bi][0], pts[nx][1] - pts[bi][1]);
    const off = (x - pts[bi][0]) * Math.cos(lineH) - (z - pts[bi][1]) * Math.sin(lineH);
    const look = Math.round(Math.max(T.lookS * v, T.lookMinM));
    const ai = closed ? (bi + look) % n : Math.min(n - 1, bi + look);
    // On a track it keeps the lane it starts in and drifts to the middle over the first few hundred metres (`opts.lane`,
    // as `jj feel --road`'s thumb does): aimed at the centre line from a grid slot well off it, this thumb sees more
    // than its lift angle at rest and never sets off.
    if (opts.lane && lane0 === null) lane0 = off;
    const lane = opts.lane ? lane0 * Math.exp(-Math.max(0, travelled) / 150) : 0;
    const an = closed ? (ai + 1) % n : Math.min(n - 1, ai + 1);
    const aimH = Math.atan2(pts[an][0] - pts[ai][0], pts[an][1] - pts[ai][1]);
    const aim = wrap(Math.atan2(pts[ai][0] + lane * Math.cos(aimH) - x, pts[ai][1] - lane * Math.sin(aimH) - z) - heading);
    // The comfortable thumb (`opts.comfortable`: the car it knows; crates/jj-tools/src/feel/road.rs `Comfortable`):
    // the travel that asks for the turn the road needs a little ahead plus the way back to its lane, never past
    // `maxTravel`; it lifts, on time, when the tightest road in sight needs more turn than that travel gives.
    let travel = 0, liftNow = false, need = 0, have = 0;
    if (opts.comfortable) {
      const C = T.comfortable, car = opts.comfortable;
      const hdAt = (i) => { const p = closed ? ((i % n) + n) % n : clamp(i, 0, n - 2); const q = closed ? (p + 1) % n : p + 1; return Math.atan2(pts[q][0] - pts[p][0], pts[q][1] - pts[p][1]); };
      const bendAt = (i) => wrap(hdAt(i + 10) - hdAt(i - 10)) / 20;
      const early = bendAt(bi + Math.round(C.leadS * v)), late = bendAt(bi + Math.round(C.holdS * v));
      const ahead = Math.abs(early) >= Math.abs(late) ? early : late;
      const d = Math.max(C.lookS * v, C.lookMinM);
      const turn = ahead - (2 * wrap(heading - lineH)) / d - (2 * (off - lane)) / (d * d);
      const share = clamp(Math.atan(turn * car.wb) / Math.max(1e-3, car.lock(v)) / car.gain(lifted), -1, 1);
      travel = clamp(travelFor(handStick(share, v)), -C.maxTravel, C.maxTravel);
      let tight = 0;
      for (let k = 0; k <= C.seeM; k += 2) tight = Math.max(tight, Math.abs(bendAt(bi + k)));
      need = deg(v * tight);
      have = handShare(predicted(C.maxTravel), v) * car.turnOf(v) * car.gain(false);
      liftNow = need > have * (lifted ? C.backOnBelow : C.liftAbove);
    }
    seeing.push([now, opts.comfortable ? travel : aim]);
    let seen = 0;
    while (seeing.length > 1 && seeing[1][0] <= now - T.reactionMs) seeing.shift();
    if (seeing[0][0] <= now - T.reactionMs) seen = seeing[0][1];
    const want = opts.comfortable ? seen : clamp(deg(seen) / T.fullStickDeg, -1, 1);
    hand += clamp((want - hand) * Math.min(dt / (T.handMs / 1000), 1), -T.handPerS * dt, T.handPerS * dt);
    tremor += (-tremor * dt) / 0.08 + T.tremor * Math.sqrt((2 * dt) / 0.08) * rng.normal();
    rest += (-rest * dt) / 2 + T.restOffset * Math.sqrt((2 * dt) / 2) * rng.normal() * 0.5;
    const raw = clamp(hand + tremor + rest, -cap, cap);
    rawPeak = Math.max(rawPeak, Math.abs(raw));
    if (opts.comfortable) lifted = liftNow;
    else lifted = lifted ? Math.abs(deg(seen)) > T.backOnDeg : Math.abs(deg(seen)) > T.liftDeg;
    // Letting go: the left thumb slides back to where it landed, which is the stick's centre for as long as the touch
    // lasts (br-654o.3.6.2, held by c02-held-thumb.test.mjs). On builds before that fix (every preview up to
    // v02-7cfbfc9c) the stick measured from its zone, and the zone moved 47 px down a 915x412 phone when the first item
    // chip joined the strip: a thumb back where it landed then sent 0.86 of the throttle and this lift did not lift.
    await rm.thumbs.set(lifted ? 0 : rm.FULL, cal.ts * Math.round(raw * rm.R));
    const slip = v > 3 ? deg(wrap(heading - Math.atan2(row[COL.vx], row[COL.vz]))) : 0;
    lines.push([now - t0, travelled, off, deg(wrap(heading - lineH)), raw, lifted ? 1 : 0, v, slip, row[COL.slide], row[COL.steer], row[COL.auto], deg(seen), row[COL.x], row[COL.z], row[COL.throttle], need, have]);
    // `filmS`: one [from, to] window of metres travelled, or several.
    const windows = opts.filmS && (Array.isArray(opts.filmS[0]) ? opts.filmS : [opts.filmS]);
    if (opts.film && now - lastStill > (opts.filmEveryMs ?? 200) && (!windows || windows.some(([a, b]) => travelled >= a && travelled <= b))) { lastStill = now; rm.still(opts.film); }
    if (row[COL.up] < 0.5) { upright = false; break; }
    if (travelled >= opts.stopS) { through = true; break; }
    if (now - t0 > opts.maxS * 1000) break;
    await sleep(Math.max(0, 8 - (performance.now() - now)));
  }
  const { rows, touches } = await rm.take();
  return { lines, rows, touches, through, upright, rawPeak, seconds: (last - t0) / 1000 };
}

/** `jj feel`'s bend measures over a followed path, from `exitS` on for the swings after it. */
function bendStats(run, exitS) {
  const L = run.lines;
  let side = 0, far = 0, swings = 0, exitSwings = 0;
  for (const l of L) {
    const e = l[3];
    far = Math.max(far, Math.abs(e));
    if (e * side < 0) { if (far >= T.swingDeg) { swings++; if (l[1] > exitS) exitSwings++; } far = 0; }
    if (e !== 0) side = e;
  }
  const abs = (i) => L.map((l) => Math.abs(l[i]));
  const share = (f) => r2(L.filter(f).length / Math.max(1, L.length));
  return {
    through: run.through, upright: run.upright, seconds: r2(run.seconds), offMaxM: r2(Math.max(...abs(2))), swings, exitSwings,
    slipMaxDeg: r2(Math.max(...abs(7))), slideMax: r2(Math.max(...L.map((l) => l[8]))), lowestMps: r2(Math.min(...L.map((l) => l[6]))),
    thumbPeak: r2(run.rawPeak), thumbOver50: share((l) => Math.abs(l[4]) > 0.5), thumbOver75: share((l) => Math.abs(l[4]) > 0.75), thumbAtRim: share((l) => Math.abs(l[4]) >= 0.95),
    lifted: share((l) => l[5] === 1), autopilotRows: L.filter((l) => l[10]).length, loopHz: r2(L.length / Math.max(0.1, run.seconds)),
  };
}

const keep = (name, data) => writeFileSync(join(OUT, `${name}.json`), JSON.stringify(data));

// ---- pad: the manoeuvres `jj feel` measures, through the real stick -------------------------------------------------------
async function pad(vehicle) {
  const tag = slug(vehicle);
  const rm = await room('&map=skidpad&laps=9', vehicle);
  const out = (summary.runs[`pad:${tag}`] = { vehicle: rm.picked, throwPx: r2(rm.R), boxes: rm.boxes });
  const south = (v, x = 0) => rm.place(x, -450, 0, v);
  const settle = async (ms) => { await sleep(ms); return rm.take(); };
  const mean = (rows, i, from = 0.5) => { const s = rows.slice(Math.floor(rows.length * from)); return s.reduce((a, r) => a + r[i], 0) / Math.max(1, s.length); };

  // Top speed: flat out, straight, 5 s.
  await rm.thumbs.set(rm.FULL, 0);
  await south(45);
  let d = await settle(5000);
  const top = mean(d.rows, COL.speed, 0.9);
  out.topMps = r2(top);
  out.throttleSeen = r2(mean(d.rows, COL.throttle, 0.5));

  // Which way is which: a half thumb to the right at 25 m/s.
  await south(25);
  await sleep(300);
  await rm.take();
  await rm.thumbs.set(rm.FULL, Math.round(rm.R * 0.6));
  d = await settle(700);
  await rm.thumbs.set(rm.FULL, 0);
  const a = d.rows[0], b = d.rows.at(-1);
  const dVel = wrap(Math.atan2(b[COL.vx], b[COL.vz]) - Math.atan2(a[COL.vx], a[COL.vz]));
  const dHead = wrap(((b[COL.heading] - a[COL.heading]) * Math.PI) / 180);
  const cal = { ts: Math.sign(dVel) || 1, hs: Math.sign(dHead) * Math.sign(dVel) || 1, steerSign: Math.sign(mean(d.rows, COL.steer)) || 1, yawSign: Math.sign(mean(d.rows, COL.yaw)) || 1 };
  out.calibration = { ...cal, note: 'ts: thumb right turns the velocity toward +x (+1) or away (-1); hs: headingDeg grows the same way (+1)' };
  log(`# pad ${tag}: top ${out.topMps} m/s, calibration ${JSON.stringify(cal)}`);

  const PARTS = new Set((process.env.JJ_STEER_PAD_PARTS ?? 'held,roll,corrections,bend,slide').split(','));
  // Held thumbs, flat out, from 20 m/s (the car gathers speed: each row says what it was doing) and from top speed: a
  // quarter, half, three quarters, the rim. Yaw over the second half of 1.4 s.
  out.held = {};
  for (const [name, v0] of PARTS.has('held') ? [['from20', 20], ['top', top]] : []) {
    for (const share of [0.15, 0.25, 0.35, 0.5, 0.65, 0.75, 0.85, 1]) {
      await rm.thumbs.set(rm.FULL, 0);
      await south(v0);
      await sleep(name === 'top' ? 500 : 350);
      await rm.take();
      await rm.thumbs.set(rm.FULL, share === 1 ? rm.FULL : Math.round(rm.R * share));
      d = await settle(1400);
      const k = d.rows.filter((r) => r[COL.t] > d.rows[0][COL.t] + 700);
      out.held[`${name}:${share}`] = { steer: r2(Math.abs(mean(k, COL.steer, 0))), expectedSteer: r2(predicted(share)), yawDegS: r2(Math.abs(deg(mean(k, COL.yaw, 0)))), speedMps: r2(mean(k, COL.speed, 0)), slide: r2(Math.max(...k.map((r) => r[COL.slide]))) };
    }
  }
  log(`# pad ${tag}: held ${JSON.stringify(out.held)}`);

  // The slow roll: centre to rim over 4 s, flat out, filmed.
  await rm.thumbs.set(rm.FULL, 0);
  await south(top);
  await sleep(500);
  await rm.take();
  if (PARTS.has('roll')) {
    const t0 = performance.now();
    let lastStill = 0;
    for (;;) {
      const t = performance.now() - t0;
      if (t > 4600) break;
      await rm.thumbs.set(rm.FULL, Math.round(rm.R * Math.min(1, t / 4000)));
      if (t - lastStill > 400) { lastStill = t; rm.still(`${tag}-roll`); }
      await sleep(8);
    }
    d = await rm.take();
    const line = thumbLine(d.touches, rm.R);
    const bins = [];
    for (let k = 0; k < 10; k++) {
      const [lo, hi] = [k / 10, (k + 1) / 10];
      const ts = line.filter(([, s]) => Math.abs(s) >= lo && Math.abs(s) < hi + (k === 9 ? 0.01 : 0)).map(([t]) => t);
      if (!ts.length) continue;
      const rows = d.rows.filter((r) => r[COL.t] >= ts[0] + 50 && r[COL.t] <= ts.at(-1) + 50);
      if (rows.length) bins.push({ thumb: `${lo}-${hi}`, steer: r2(Math.abs(mean(rows, COL.steer, 0))), yawDegS: r2(Math.abs(deg(mean(rows, COL.yaw, 0)))), speedMps: r2(mean(rows, COL.speed, 0)) });
    }
    out.roll = { bins, match: matchSteer(d.rows, line, cal.steerSign) };
    keep(`${tag}-roll`, { rows: d.rows, touches: d.touches });
    log(`# pad ${tag}: roll ${JSON.stringify(out.roll.match)} ${bins.map((x) => `${x.thumb}:${x.yawDegS}`).join(' ')}`);
  }

  // Small corrections round the centre at top speed: 1.5 Hz, a sixth then a third of the thumb's travel.
  out.corrections = {};
  for (const amp of PARTS.has('corrections') ? [0.16, 0.32] : []) {
    await rm.thumbs.set(rm.FULL, 0);
    await south(top);
    await sleep(500);
    await rm.take();
    const t0 = performance.now();
    for (;;) {
      const t = (performance.now() - t0) / 1000;
      if (t > 3) break;
      await rm.thumbs.set(rm.FULL, Math.round(rm.R * amp * Math.sin(2 * Math.PI * 1.5 * t)));
      await sleep(8);
    }
    d = await rm.take();
    const line = thumbLine(d.touches, rm.R);
    out.corrections[amp] = {
      thumbPx: r2(rm.R * amp), steerPeak: r2(Math.max(...d.rows.map((r) => Math.abs(r[COL.steer])))), expectedSteerPeak: r2(predicted(amp)),
      yawPeakDegS: r2(Math.max(...d.rows.map((r) => Math.abs(deg(r[COL.yaw]))))), sideToSideM: r2(Math.max(...d.rows.map((r) => r[COL.x])) - Math.min(...d.rows.map((r) => r[COL.x]))),
      match: matchSteer(d.rows, line, cal.steerSign),
    };
  }
  log(`# pad ${tag}: corrections ${JSON.stringify(out.corrections)}`);

  // The first-time thumb on the 60 m bend from top speed.
  const path = bendPath();
  out.bend = [];
  for (let seed = 0; PARTS.has('bend') && seed <= BEND_SEEDS; seed++) {
    const film = seed === BEND_SEEDS ? `${tag}-bend` : null;
    await rm.thumbs.set(rm.FULL, 0);
    await south(top);
    await sleep(120);
    const run = await follow(rm, path, cal, { seed: film ? 0 : seed, film, stopS: path.exitS + 120, maxS: 14 });
    const st = { seed: film ? 0 : seed, filmed: !!film, ...bendStats(run, path.exitS) };
    out.bend.push(st);
    keep(`${tag}-bend-${film ? 'filmed' : seed}`, { lines: run.lines });
    log(`# pad ${tag}: bend ${JSON.stringify(st)}`);
  }

  // A thrown slide and its catch: lift and throw the stick to the rim together, hold, then steer against it for a second
  // (longer than the catch needs), then centre.
  out.slide = [];
  for (const [how, film] of !PARTS.has('slide') ? [] : [['caught', null], ['caught', `${tag}-slide`], ['held-on', null], ['held-on', `${tag}-slide-held-on`]]) {
    await rm.thumbs.set(rm.FULL, 0);
    await south(top);
    await sleep(600);
    await rm.take();
    const t0 = performance.now();
    let lastStill = 0, phase = '';
    for (;;) {
      const t = performance.now() - t0;
      if (t > 4200) break;
      // caught: back on the throttle with most of the stick against the slide. held-on: still off the throttle, the stick
      // thrown to the other rim and left there (a first-timer's catch).
      const against = how === 'caught' ? [rm.FULL, -Math.round(rm.R * 0.7)] : [0, -rm.FULL];
      const [up, x, p] = t < 900 ? [0, rm.FULL, 'throw'] : t < 1900 ? [...against, 'catch'] : [rm.FULL, 0, 'centre'];
      if (p !== phase) { phase = p; await rm.thumbs.set(up, x); }
      if (film && t - lastStill > 200) { lastStill = t; rm.still(film); }
      await sleep(8);
    }
    d = await rm.take();
    const t1 = d.rows[0][COL.t];
    const slipOf = (r) => (r[COL.speed] > 3 ? cal.ts * deg(wrap(cal.hs * (r[COL.heading] * Math.PI) / 180 - Math.atan2(r[COL.vx], r[COL.vz]))) : 0);
    const span = (lo, hi) => d.rows.filter((r) => r[COL.t] - t1 >= lo && r[COL.t] - t1 < hi);
    const thrown = span(0, 900), caught = span(900, 1900), after = span(1900, 4200);
    const all = [...caught, ...after];
    let swings = 0, sgn = 0;
    for (const r of all) { const s = slipOf(r); if (Math.abs(s) > 3) { if (sgn && Math.sign(s) !== sgn) swings++; sgn = Math.sign(s); } }
    const st = {
      how, filmed: !!film, entryMps: r2(thrown[0]?.[COL.speed]), slideMax: r2(Math.max(...thrown.map((r) => r[COL.slide]))), slipIntoDeg: r2(Math.max(...thrown.map(slipOf))),
      slipAtCatchDeg: r2(slipOf(caught[0] ?? thrown.at(-1))), otherWayDeg: r2(Math.min(0, ...all.map(slipOf))), yawPeakAfterCatchDegS: r2(Math.max(...all.map((r) => Math.abs(deg(r[COL.yaw]))))),
      slideHeldByReversedStick: r2(Math.max(...caught.slice(Math.floor(caught.length / 2)).map((r) => r[COL.slide]))), swingsAfterCatch: swings, endSlipDeg: r2(slipOf(after.at(-1))), endMps: r2(after.at(-1)?.[COL.speed]), upright: Math.min(...d.rows.map((r) => r[COL.up])) > 0.5,
    };
    out.slide.push(st);
    keep(`${tag}-slide-${how}-${film ? 'filmed' : 'plain'}`, { rows: d.rows.filter((_, i) => i % 2 === 0), touches: d.touches });
    log(`# pad ${tag}: slide ${JSON.stringify(st)}`);
  }
  await rm.close();
  save();
}

// ---- track: generated tracks, as a race gives them ----------------------------------------------------------------------
/** The route as points 1 m apart ([x, z, y]) and its bends (heading change over a rolling 20 m, radius under 150 m). */
function course(route) {
  const src = [...route, route[0]];
  const pts = [];
  for (let i = 0; i + 1 < src.length; i++) {
    const [ax, az, ay] = src[i], [bx, bz, by] = src[i + 1];
    const k = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az)));
    for (let j = 0; j < k; j++) pts.push([ax + ((bx - ax) * j) / k, az + ((bz - az) * j) / k, ay + ((by - ay) * j) / k]);
  }
  const n = pts.length;
  const hd = (i) => Math.atan2(pts[(i + 1 + n) % n][0] - pts[(i + n) % n][0], pts[(i + 1 + n) % n][1] - pts[(i + n) % n][1]);
  const bends = [];
  let cur = null;
  for (let i = 0; i < n; i++) {
    const k = wrap(hd(i + 10) - hd(i - 10)) / 20;
    if (Math.abs(k) <= 1 / 150) continue;
    if (cur && Math.sign(k) === Math.sign(cur.turn) && i - cur.to <= 12) { cur.to = i; cur.turn += k; cur.tight = Math.max(cur.tight, Math.abs(k)); } else { cur = { from: i, to: i, turn: k, tight: Math.abs(k) }; bends.push(cur); }
  }
  return { pts, n, hd, bends: bends.filter((b) => Math.abs(deg(b.turn)) >= 25).map((b) => ({ fromM: b.from, toM: b.to, turnDeg: r2(deg(b.turn)), radiusM: r2(1 / b.tight) })) };
}

/** One room on session seed `seed` (its first track is the seed plus 1): the thumb's laps if this is the seed
 *  JJ_STEER_BEND_AT names, then the bots' lap. A car is never placed here: one put down past its next gate is sent back. */
async function track(vehicle, seed) {
  const tag = `${slug(vehicle)}-seed${seed}`;
  const rm = await room(`&seed=${seed}&laps=9`, vehicle);
  const out = (summary.runs[`track:${tag}`] = { vehicle: rm.picked, sessionSeed: seed });
  const info = await rm.host.evaluate(() => ({ map: window.__jjPrepare.mapInfo(), cur: window.__jjPrepare.current() }));
  const { pts, n, hd, bends } = course(info.map.route);
  out.track = { ...info.cur, lengthM: n, features: [...new Set(info.map.features.map((f) => f.kind))], bends };
  log(`# track ${tag}: ${n} m, ${JSON.stringify(info.cur)}, bends ${bends.map((b) => `${b.fromM}m:${b.turnDeg}deg/r${b.radiusM}`).join(' ')}`);
  const cal = { ts: Number(process.env.JJ_STEER_TS ?? -1), hs: Number(process.env.JJ_STEER_HS ?? 1) };

  // The scripted first-time thumb from the grid, a lap and a bit, flat out unless a bend looks like too much. A long
  // straight brings it to each fast bend at the speed a first-timer would have. Filmed round one bend.
  // JJ_STEER_BEND_AT=<seed>:<m>[+<m>…]: the bends filmed (each the one starting nearest that many metres along).
  const [bendSeed, bendAts] = (process.env.JJ_STEER_BEND_AT ?? '').split(':');
  if (Number(bendSeed) === seed && bends.length) {
    const filmed = (bendAts ?? '').split('+').map(Number).map((m) => bends.reduce((a, b) => (Math.abs(b.fromM - m) < Math.abs(a.fromM - m) ? b : a)));
    const row = await rm.latest();
    let from = 0, fd = Infinity;
    pts.forEach((p, i) => { const d = (p[0] - row[COL.x]) ** 2 + (p[1] - row[COL.z]) ** 2; if (d < fd) { fd = d; from = i; } });
    const filmS = filmed.map((bend) => { const toBend = (bend.fromM - from + n) % n; return [toBend - 110, toBend + (bend.toM - bend.fromM) + 90]; });
    const comfortable = THUMB === 'comfortable' ? carModel(vehicle) : null;
    out.thumb = comfortable ? { hand: 'comfortable', plainStick: PLAIN, ...T.comfortable, what: undefined } : { hand: 'first-time' };
    out.thumbLaps = [];
    for (let k = 0; k < THUMB_LAPS; k++) {
      const film = k === 0 ? `${tag}-bend` : null;
      const at = await rm.latest().then((r) => { let b = 0, bd = Infinity; pts.forEach((p, i) => { const d = (p[0] - r[COL.x]) ** 2 + (p[1] - r[COL.z]) ** 2; if (d < bd) { bd = d; b = i; } }); return b; });
      const run = await follow(rm, { pts, closed: true }, cal, { lane: true, seed: k, film, filmEveryMs: 150, filmS, comfortable, startIdx: at, stopS: n, maxS: 150 });
      const jumps = run.lines.filter((l, i) => i && Math.hypot(l[12] - run.lines[i - 1][12], l[13] - run.lines[i - 1][13]) > 12).length;
      const per = bends.map((b) => {
        const L = run.lines.filter((l) => { const sM = (at + l[1]) % n; return sM >= b.fromM - 10 && sM <= b.toM + 30; });
        if (L.length < 5) return null;
        const hopped = L.some((l, i) => i && Math.hypot(l[12] - L[i - 1][12], l[13] - L[i - 1][13]) > 12);
        return { fromM: b.fromM, turnDeg: b.turnDeg, radiusM: b.radiusM, entryMps: r2(L[0][6]), lowestMps: r2(Math.min(...L.map((l) => l[6]))), thumbPeak: r2(Math.max(...L.map((l) => Math.abs(l[4])))), thumbMean: r2(L.reduce((a, l) => a + Math.abs(l[4]), 0) / L.length), atRim: r2(L.filter((l) => Math.abs(l[4]) >= 0.95).length / L.length), lifted: r2(L.filter((l) => l[5]).length / L.length), offMaxM: r2(Math.max(...L.map((l) => Math.abs(l[2])))), slipMaxDeg: r2(Math.max(...L.map((l) => Math.abs(l[7])))), slideMax: r2(Math.max(...L.map((l) => l[8]))), putBack: hopped };
      }).filter(Boolean);
      const st = { seed: k, filmed: !!film, ...bendStats(run, 0), metres: r2(run.lines.at(-1)?.[1]), putBackOnTrack: jumps, bends: per };
      out.thumbLaps.push(st);
      keep(`${tag}-thumblap-${k}`, { lines: run.lines.filter((_, i) => i % 2 === 0).map((l) => l.map(r2)) });
      log(`# track ${tag}: thumb lap ${JSON.stringify({ ...st, bends: undefined })}`);
      for (const b of per) log(`#   thumb bend ${JSON.stringify(b)}`);
    }
  }

  // The bots' lap: the autopilot drives this seat's car a lap and a quarter (the throttle thumb stays down, or the host
  // calls the seat idle). The yaw and speed its car had round each bend is what a hand has to ask the stick for to keep up.
  if (!process.env.JJ_STEER_NO_LAP) {
    await rm.thumbs.set(rm.FULL, 0);
    await rm.host.evaluate((car) => window.__jjTest.command({ cmd: 'autopilot', car, on: true }), rm.car);
    await rm.take();
    const t0 = performance.now();
    let gone = 0, lastD = null;
    while (performance.now() - t0 < 300_000 && gone < n * 1.3) {
      await sleep(250);
      const d = (await rm.latest())[COL.dist];
      if (lastD !== null) { const step = d - lastD; gone += step < -n / 2 ? step + n : Math.max(0, Math.min(step, 60)); }
      lastD = d;
    }
    const { rows } = await rm.take();
    await rm.host.evaluate((car) => window.__jjTest.command({ cmd: 'autopilot', car, on: false }), rm.car);
    // The last lap's worth of rows: a flying lap.
    let acc = 0, start = rows.length - 1;
    for (let i = rows.length - 1; i > 0 && acc < n; i--) { const step = rows[i][COL.dist] - rows[i - 1][COL.dist]; acc += step < -n / 2 ? step + n : Math.max(0, Math.min(step, 60)); start = i - 1; }
    const lap = rows.slice(start).filter((_, i) => i % 3 === 0).map((r) => [r2(r[COL.dist]), r2(r[COL.speed]), r2(Math.abs(deg(r[COL.yaw]))), r2(r[COL.slide]), r2(r[COL.steer]), r[COL.auto]]);
    out.botLap = { lapped: gone >= n * 1.3, seconds: r2((rows.at(-1)[COL.t] - rows[start][COL.t]) / 1000), rows: lap.length, autopilotShare: r2(lap.filter((l) => l[5]).length / Math.max(1, lap.length)) };
    out.botLap.bends = bends.map((b) => {
      const L = lap.filter((l) => l[0] >= b.fromM - 10 && l[0] <= b.toM + 10);
      if (!L.length) return null;
      const peak = L.reduce((a, l) => (l[2] > a[2] ? l : a));
      return { fromM: b.fromM, turnDeg: b.turnDeg, radiusM: b.radiusM, entryMps: L[0][1], lowestMps: Math.min(...L.map((l) => l[1])), yawPeakDegS: peak[2], atMps: peak[1], slideMax: Math.max(...L.map((l) => l[3])) };
    }).filter(Boolean);
    keep(`${tag}-botlap`, { lap });
    log(`# track ${tag}: bots' lap ${JSON.stringify({ ...out.botLap, bends: undefined })}`);
    for (const b of out.botLap.bends) log(`#   bots bend ${JSON.stringify(b)}`);
  }
  await rm.close();
  save();
}

let failed = null;
try {
  if (MODES.includes('sizes')) await sizes();
  for (const v of VEHICLES) {
    if (MODES.includes('pad')) await pad(v);
    if (MODES.includes('track')) for (const seed of SEEDS) await track(v, seed);
  }
} catch (e) {
  failed = e;
  summary.error = String(e?.stack ?? e);
}
save();
await sleep(1500); // stills not waited for
await browser.close();
await server?.close();
log(failed ? `steer-thumb-capture: FAIL ${String(failed?.message ?? failed).split('\n')[0]}` : 'steer-thumb-capture: PASS');
process.exit(failed ? 1 : 0);
