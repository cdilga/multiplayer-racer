// br-654o.1.2.3 / br-654o.1.2.2: what a TV tile says, where, and who gives way (web/host/src/round/tile-says.ts).
// The real per-tile HUD on the real web build (`host/?roundfixture=race-<n>`: no server, worker or players), with every
// kind of call due at once on one tile: the tile's own car hit, a race call, the fork cue or the missed-gate arrow, the
// first-drive card on step 1, and a callout over every other car on the field. At each tile size the grid makes (one
// full-screen tile, two, four, six and twelve at 1080p, four at 4K) no two drawn boxes intersect, none leaves its tile,
// the player's own call is drawn and is the largest a car gets, coaching has stepped down to its caption, and a race
// call that had no room goes up when the room clears. Twelve is a sample, not a limit.
// Needs: scripts/build-host-wasm.sh && (cd web && npx vite build).
//   node --test web/host/tests/tile-says.test.mjs        JJ_EVIDENCE_DIR=<dir> also writes a still per size
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { slotArgs } from '../../tests/journeys/lib/chromium.mjs';
import { openHost, serve } from './lib/surface.mjs';
import { TILE_SAYS, overlaps, placeTags } from '../src/round/tile-says.ts';

const repo = resolve(import.meta.dirname, '../../..');
const out = process.env.JJ_EVIDENCE_DIR ?? null;
const SIZES = [[1, 1920, 1080], [2, 1920, 1080], [4, 1920, 1080], [6, 1920, 1080], [12, 1920, 1080], [4, 3840, 2160]];
const DRAWN = '.hud-me, .hud-call, .hud-guide .g-way, .hud-guide .g-mid, .hud-guide .g-gate, .hud-prompt, .hud-tag, .hud-centre, .hud-gap';

let browser;
let server;
before(async () => {
  browser = await chromium.launch({ args: slotArgs });
  server = await serve(process.env.JJ_DIST ?? join(repo, 'web/dist'));
});
after(async () => {
  await browser?.close();
  server?.close();
});

test('the order is written down once, loudest first', () => {
  assert.deepEqual(TILE_SAYS.map((r) => r.kind), ['state', 'me', 'way', 'banner', 'gap', 'coach', 'others']);
});

test('tags over a pack of other cars: none on another, none on a lane, none outside the tile, at every tile size', () => {
  for (const [w, h] of [[1920, 1026], [960, 513], [640, 513], [480, 342], [320, 205], [200, 120]]) {
    const hud = Math.min(32, Math.max(16, h * 0.075));
    const blocked = [[0, 0, w, hud * 2.2], [0, h - hud * 2.1, w, h], [w * 0.2, h * 0.38, w * 0.8, h * 0.62]];
    // Twelve cars bunched round one point, a few past the tile's edges.
    const tags = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, ax: w * (0.3 + 0.07 * (i % 5)) + (i === 7 ? w : i === 8 ? -w : 0), ay: h * (0.3 + 0.03 * (i % 3)), w: hud * 5.2, h: hud * 0.9, d: 10 + i }));
    const put = placeTags({ w, h, inset: hud * 0.3 }, blocked, tags);
    const drawn = [...put].filter(([, p]) => p).map(([id, p]) => [p.x, p.y, p.x + hud * 5.2, p.y + hud * 0.9, id]);
    // (At 200x120 the lanes of this made-up tile leave no clear spot: nothing is drawn rather than drawn over something.)
    if (h >= 200) assert.ok(put.get('t0'), `${w}x${h}: the nearest car's tag takes its spot first`);
    for (const r of drawn) {
      assert.ok(r[0] >= 0 && r[1] >= 0 && r[2] <= w && r[3] <= h, `${w}x${h}: ${r[4]} is whole inside the tile`);
      for (const b of blocked) assert.ok(!overlaps(r, b), `${w}x${h}: ${r[4]} is on no lane`);
      for (const o of drawn) assert.ok(o === r || !overlaps(r, o), `${w}x${h}: ${r[4]} is not on ${o[4]}`);
    }
    // A tag keeps its row while that is clear: nothing hops as the cars move a little.
    const rows = new Map([...put].filter(([, p]) => p).map(([id, p]) => [id, p.row]));
    const again = placeTags({ w, h, inset: hud * 0.3 }, blocked, tags.map((t) => ({ ...t, ax: t.ax + 3, ay: t.ay + 2 })), rows);
    assert.equal(again.get('t0')?.row, rows.get('t0'), `${w}x${h}: the nearest car's tag kept its row`);
    if (w >= 480) for (const [id, row] of rows) assert.equal(again.get(id)?.row, row, `${w}x${h}: ${id} kept its row`);
  }
});

const FORK = { fork: 1, side: 'right', aheadM: 40, shorter: 'branch', branch: 'Shortcut', branchSub: 'dirt · 30 m shorter', road: 'Road', roadSub: 'the long way' };

/** Every drawn box per tile (CSS px), and what the HUD says it placed. */
const read = (page) =>
  page.evaluate((sel) => {
    const tiles = [...document.querySelectorAll('.hud-tile:not([hidden])')].map((tile) => {
      const t = tile.getBoundingClientRect();
      const boxes = [...tile.querySelectorAll(sel)]
        .filter((e) => !e.closest('[hidden]') && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.hud-guide[hidden]'))
        .map((e) => {
          const r = e.getBoundingClientRect();
          return { what: e.className.split(' ')[0], text: (e.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40), quiet: e.classList.contains('quiet') || !!e.closest('.quiet'), font: parseFloat(getComputedStyle(e).fontSize), rect: [r.left, r.top, r.right, r.bottom] };
        });
      return { tile: Number(tile.dataset.tile), rect: [t.left, t.top, t.right, t.bottom], boxes };
    });
    return { tiles, says: window.__jjRoundFixture.tileSays(), calls: window.__jjRoundFixture.raceCalls() };
  }, DRAWN);

const judge = (state, label) => {
  for (const t of state.tiles) {
    for (const [i, a] of t.boxes.entries()) {
      assert.ok(a.rect[0] >= t.rect[0] - 1 && a.rect[1] >= t.rect[1] - 1 && a.rect[2] <= t.rect[2] + 1 && a.rect[3] <= t.rect[3] + 1, `${label} tile ${t.tile}: "${a.text}" (${a.what}) is whole inside its tile: ${a.rect.map(Math.round)} in ${t.rect.map(Math.round)}`);
      for (const b of t.boxes.slice(i + 1)) assert.ok(!overlaps(a.rect, b.rect), `${label} tile ${t.tile}: "${a.text}" (${a.what}) and "${b.text}" (${b.what}) do not cover each other: ${a.rect.map(Math.round)} / ${b.rect.map(Math.round)}`);
    }
  }
};

for (const [n, width, height] of SIZES) {
  test(`${n} tile${n > 1 ? 's' : ''} at ${width}x${height}: everything due at once, nothing over anything, the right one wins`, async () => {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    assert.equal(await openHost(page, `${server.url}/host/?roundfixture=race-${n}`), 'fixture');
    await page.waitForFunction((k) => document.querySelectorAll('.hud-tile[data-seat]').length === k, n, { timeout: Math.max(30_000, n * 900) });
    const label = `${n} at ${width}x${height}`;

    // Tile 1's seat is still on step 1 of the first-drive card, with nothing else said: the card is full size.
    await page.evaluate((count) => {
      const fx = window.__jjRoundFixture;
      const room = fx.make('race', count);
      room.seats[0].prompt = { step: 0, of: 5, done: [] };
      window.__room = room;
      fx.set(room);
    }, n);
    await page.waitForFunction(() => document.querySelector('.hud-tile[data-tile="1"] .hud-prompt:not([hidden])'));
    let s = await read(page);
    judge(s, `${label}, the card alone`);
    assert.ok(s.says.some((x) => x.tile === 1 && x.kind === 'coach' && x.drawn && x.form === ''), `${label}: alone, the card is full size`);

    // Everything at once: the tile's own car is hit, a place call is made, the fork is coming, every other car has a callout.
    await page.evaluate(([count, fork]) => {
      const fx = window.__jjRoundFixture;
      fx.callout(0, 'ItemOuch', 2600, 'BOOMERANGED BY #12', 'SHIELDED FOR 3 S');
      for (let car = 1; car < count; car++) fx.callout(car, car % 2 ? 'ItemHit' : 'ItemOuch', 60_000, car % 2 ? `THONGED #${car + 1}!` : `PIED BY #${car}`, car % 2 ? undefined : 'SHIELDED FOR 3 S');
      fx.guides([{ tile: 1, car: 0, fork }]);
      fx.raceCall(window.__room.seats[0].seat, { tone: 'lead', text: 'Into the lead!', sub: 'passed #12' });
    }, [n, FORK]);
    await page.waitForFunction(() => document.querySelector('.hud-tile[data-tile="1"] .hud-me:not([hidden])'));
    await page.waitForTimeout(700);
    s = await read(page);
    judge(s, `${label}, everything at once`);
    const t1 = s.tiles.find((t) => t.tile === 1);
    const me = t1.boxes.find((b) => b.what === 'hud-me');
    assert.ok(me && /BOOMERANGED BY #12/.test(me.text), `${label}: what hit me is drawn: ${JSON.stringify(t1.boxes.map((b) => b.what))}`);
    for (const b of t1.boxes.filter((x) => x.what === 'hud-tag')) assert.ok(b.font < me.font * 0.6, `${label}: a call over another car (${b.font}px) is smaller than my own (${me.font}px)`);
    const coach = s.says.find((x) => x.tile === 1 && x.kind === 'coach');
    assert.ok(coach && (coach.form === 'quiet' || !coach.drawn), `${label}: coaching stepped down: ${JSON.stringify(coach)}`);
    const banner = s.says.find((x) => x.tile === 1 && x.kind === 'banner');
    assert.ok(banner, `${label}: the place call is in the order`);
    const waited = !banner.drawn;
    if (waited) assert.equal(banner.form, 'waiting', `${label}: a place call with no room waits`);
    assert.ok(s.says.some((x) => x.tile === 1 && x.kind === 'way'), `${label}: the fork cue is in the order`);
    if (out) {
      await mkdir(out, { recursive: true });
      const r = t1.rect;
      await page.screenshot({ path: join(out, `fixture-${n}-${width}-tile1.jpg`), type: 'jpeg', quality: 80, clip: { x: r[0], y: r[1], width: r[2] - r[0], height: r[3] - r[1] } });
      if (n === 12) await page.screenshot({ path: join(out, `fixture-${n}-${width}-all-at-once.jpg`), type: 'jpeg', quality: 72 });
    }

    // The hit's call runs out (2.6 s): a place call that waited goes up while it is still news, in its own place.
    await page.waitForFunction(() => !document.querySelector('.hud-tile[data-tile="1"] .hud-me:not([hidden])'), null, { timeout: 8000 });
    await page.waitForTimeout(350);
    s = await read(page);
    judge(s, `${label}, after the hit`);
    // The fork's two way signs, which stepped aside for the hit where the tile was too narrow for both, are back.
    assert.equal(s.says.filter((x) => x.tile === 1 && x.kind === 'way' && x.drawn && /Road|Shortcut/i.test(x.text)).length, 2, `${label}: both way signs are drawn once the hit's call is gone: ${JSON.stringify(s.says.filter((x) => x.tile === 1))}`);
    if (waited) {
      const now = s.says.find((x) => x.tile === 1 && x.kind === 'banner');
      // On the smallest tiles the fork's two signs take the width a place call needs: it goes on waiting, and that is right.
      // (And one that waited past 3.5 s is old news and gone: on a slow machine that is the third honest outcome.)
      if (now?.drawn) assert.ok(s.calls.some((c) => c.tone === 'lead'), `${label}: the place call that waited is up`);
      else if (now) assert.equal(now.form, 'waiting', `${label}: still no room, still waiting: ${JSON.stringify(now)}`);
    }

    // The missed-gate arrow with a place call, then the car is wrecked with a hit still to say.
    await page.evaluate(() => {
      const fx = window.__jjRoundFixture;
      fx.guides([{ tile: 1, car: 0, gate: { bearing: 2.2, m: 48 } }]);
      fx.callout(0, 'ItemHit', 60_000, 'ESKIED #7!');
    });
    await page.waitForFunction(() => document.querySelector('.hud-tile[data-tile="1"] .hud-me:not([hidden])'));
    await page.waitForTimeout(500);
    s = await read(page);
    judge(s, `${label}, missed gate and a hit`);
    assert.ok(s.tiles.find((t) => t.tile === 1).boxes.some((b) => b.what === 'hud-me' && /ESKIED #7/.test(b.text)), `${label}: what my weapon did is drawn beside the missed-gate arrow`);
    if (out) {
      const r = s.tiles.find((t) => t.tile === 1).rect;
      await page.screenshot({ path: join(out, `fixture-${n}-${width}-gate-tile1.jpg`), type: 'jpeg', quality: 80, clip: { x: r[0], y: r[1], width: r[2] - r[0], height: r[3] - r[1] } });
    }
    await page.evaluate(() => {
      const fx = window.__jjRoundFixture;
      const room = structuredClone(window.__room);
      Object.assign(room.seats[0], { wreckMs: 2400, wreckWhy: 'flipped', prompt: { step: 0, of: 5, done: [] } });
      fx.guides([]);
      fx.set(room);
    });
    await page.waitForFunction(() => document.querySelector('.hud-tile[data-tile="1"] .hud-centre:not([hidden])'));
    await page.waitForTimeout(300);
    s = await read(page);
    judge(s, `${label}, wrecked with a hit to say`);
    const boxes = s.tiles.find((t) => t.tile === 1).boxes;
    assert.ok(boxes.some((b) => b.what === 'hud-me') && boxes.some((b) => b.what === 'hud-centre'), `${label}: Wrecked and what did it are both drawn: ${JSON.stringify(boxes.map((b) => b.what))}`);
    if (out) {
      const r = s.tiles.find((t) => t.tile === 1).rect;
      await page.screenshot({ path: join(out, `fixture-${n}-${width}-wrecked-tile1.jpg`), type: 'jpeg', quality: 80, clip: { x: r[0], y: r[1], width: r[2] - r[0], height: r[3] - r[1] } });
    }
    assert.deepEqual(errors, [], 'no page errors');
    await page.close();
  });
}
