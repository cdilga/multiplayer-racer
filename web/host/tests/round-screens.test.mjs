// Artifacts default to OS scratch; set JJ_EVIDENCE_DIR / JJ_EVIDENCE / JJ_CAPTURE_DIR explicitly to recapture a committed receipt.
import { evidencePath } from '../../tests/lib/evidence.mjs';
// P1-R07 browser tests: the host's round screens and per-tile HUD, drawn from fixture room views (`host/?roundfixture=<kind>-<n>`,
// web/host/src/round/fixture-testing.ts) on the real web build in headless Chromium: no server, worker or players.
// Needs: scripts/build-host-wasm.sh && (cd web && npx vite build).
//   node --test web/host/tests/round-screens.test.mjs
// Writes the capture matrix (jpg) to docs/evidence/P1-R07/ (set JJ_EVIDENCE_DIR explicitly; default OS scratch); `JJ_NO_CAPTURES=1` skips it.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import jsQR from 'jsqr';
import { chromium } from 'playwright';
import { slotArgs } from '../../tests/journeys/lib/chromium.mjs';
import { openHost, serve } from './lib/surface.mjs';

const repo = resolve(import.meta.dirname, '../../..');
const evidenceDir = evidencePath('P1-R07');
const fixture = async (name) => JSON.parse(await readFile(join(import.meta.dirname, 'fixtures', `${name}.json`), 'utf8'));
const VP = { '1080p': [1920, 1080], '4k': [3840, 2160], '21x9': [3440, 1440], phone: [412, 915] };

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

async function open(spec, [width, height] = VP['1080p'], holdHud = false) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (holdHud) await page.addInitScript((n) => {
    // These assertions inspect layout, not frame rate. Stop after the real renderer places every HUD box, before
    // another 99-view software frame blocks the observation. The test explicitly draws the settled layout below.
    const placed = new MutationObserver(() => {
      if (document.querySelectorAll('.hud-tile[data-seat]').length !== n) return;
      window.__jjRender.hold();
      placed.disconnect();
    });
    placed.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-seat'] });
  }, Number(spec.split('-')[1]));
  const mode = await openHost(page, `${server.url}/host/?roundfixture=${spec}`);
  assert.equal(mode, 'fixture');
  page.errors = errors;
  return page;
}

/** Waits until the HUD has a box per tile (the grid has laid out and reported its rects). The tiles report after a drawn
 *  frame, and on a software rasteriser (CI's SwiftShader) a 99-tile frame takes seconds, more on a loaded runner: the wait
 *  scales with the tile count (these tests judge layout, not speed; frame cost is P1-Q01's). */
async function untilHud(page, n) {
  await page.waitForFunction((k) => document.querySelectorAll('.hud-tile[data-seat]').length === k, n, { timeout: Math.max(30_000, n * 900) });
}

/** Rects (CSS px) of every element matching `selector`, plus the viewport. */
const rects = (page, selector) =>
  page.evaluate((sel) => {
    const r = (e) => {
      const b = e.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height, text: e.textContent };
    };
    return { vw: innerWidth, vh: innerHeight, list: [...document.querySelectorAll(sel)].map(r) };
  }, selector);

const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

function assertLaidOut({ vw, vh, list }, n, label) {
  assert.equal(list.length, n, `${label}: every one of ${n} is drawn (no cap)`);
  for (const [i, r] of list.entries()) {
    assert.ok(r.w > 4 && r.h > 4, `${label}: card ${i} has a size`);
    assert.ok(r.x >= -0.5 && r.y >= -0.5 && r.x + r.w <= vw + 0.5 && r.y + r.h <= vh + 0.5, `${label}: card ${i} on screen (${JSON.stringify(r)} in ${vw}x${vh})`);
  }
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) assert.ok(!overlap(list[i], list[j]), `${label}: cards ${i} and ${j} overlap`);
}

const noGame = (text, label) => assert.ok(!/\bgame(s)?\b/i.test(text), `${label}: copy never says "game" (R112): ${text.match(/.{0,30}\bgames?\b.{0,30}/i)?.[0]}`);

for (const [vpName, vp] of [['1080p', VP['1080p']], ['21x9', VP['21x9']], ['phone', VP.phone]]) {
  test(`${vpName}: the lobby lists every player at N = 1, 2, 8, 32 and 99, nothing overlapping or off screen`, async () => {
    const page = await open('lobby-1', vp);
    try {
      for (const n of [1, 2, 8, 32, 99]) {
        await page.evaluate((c) => window.__jjRoundFixture.set(window.__jjRoundFixture.make('lobby', c)), n);
        assertLaidOut(await rects(page, '.lcard'), n, `lobby N=${n} ${vpName}`);
        // Everything else on the screen is on screen too: the QR card and Start race.
        for (const sel of ['.qr-card', '[data-act=start]']) {
          const r = await rects(page, sel);
          assertLaidOut(r, 1, `lobby N=${n} ${vpName} ${sel}`);
        }
        // The cards never run into the QR column or the button.
        const cards = (await rects(page, '.lcard')).list;
        for (const sel of ['.qr-card', '[data-act=start]']) for (const c of cards) assert.ok(!overlap(c, (await rects(page, sel)).list[0]), `${sel} clear of cards`);
        noGame(await page.locator('body').innerText(), `lobby N=${n}`);
      }
      assert.deepEqual(page.errors, []);
    } finally {
      await page.close();
    }
  });

  test(`${vpName}: results list every row in place order at N = 1, 2, 8, 32 and 99, nothing overlapping or off screen`, async () => {
    const page = await open('results-1', vp);
    try {
      for (const n of [1, 2, 8, 32, 99]) {
        await page.evaluate((c) => window.__jjRoundFixture.set(window.__jjRoundFixture.make('results', c)), n);
        const r = await rects(page, '[data-results] [data-row]');
        assertLaidOut(r, n, `results N=${n} ${vpName}`);
        const places = await page.$$eval('[data-results] [data-row]', (els) => els.map((e) => Number(e.dataset.place)));
        assert.deepEqual(places, Array.from({ length: n }, (_, i) => i + 1), `N=${n}: DOM order is place order`);
        for (const sel of ['.jj-foot .foot-qr', '[data-act=start]', '[data-act=lobby]']) assertLaidOut(await rects(page, sel), 1, `results N=${n} ${vpName} ${sel}`);
        noGame(await page.locator('body').innerText(), `results N=${n}`);
      }
    } finally {
      await page.close();
    }
  });
}

// Council review 2026-11-15 (fable #12, sonnet #9): at 32 seats the 1080p TV lobby fell to number-only cards while 1366x768
// kept names, and a few cards sat in one column beside a wide empty middle. Per profile, a bigger screen never picks a
// poorer card tier than a smaller one for the same room; 32 seats keep their names on a 1080p TV, also with 30 host pads'
// controls cards under the roster; a few cards spread across the roster column; the hints still clear the footer.
const LOBBY_TIERS = ['full', 'name', 'seat', 'num', 'tiny'];
test('lobby: a bigger screen never shows poorer cards; 32 seats keep their names at 1080p; few cards use the width', { timeout: 300_000 }, async () => {
  const sizes = [[915, 412], [1366, 768], [1920, 1080], [3840, 2160]];
  const tiers = {};
  for (const profile of ['tv', 'auto']) {
    for (const vp of sizes) {
      const page = await open(`lobby-2&profile=${profile}`, vp);
      try {
        await page.evaluate(() => document.fonts.ready);
        for (const n of [2, 4, 8, 16, 32, 64]) {
          await page.evaluate((c) => window.__jjRoundFixture.set(window.__jjRoundFixture.make('lobby', c)), n);
          const tier = await page.locator('.lb-roster').getAttribute('data-tier');
          tiers[`${profile} ${vp} ${n}`] = LOBBY_TIERS.indexOf(tier);
          assertLaidOut(await rects(page, '.lcard'), n, `lobby N=${n} ${vp} ${profile}`);
          const foot = (await rects(page, '.jj-foot')).list[0];
          const hints = await page.$$eval('.lobby .lb-hint', (els) => els.filter((e) => e.checkVisibility() && e.textContent).map((e) => ({ b: e.getBoundingClientRect().bottom, t: e.textContent })));
          // Under 500 px tall the side column scrolls by design (round.css); the 915x412 hints are checked in the phone-size test.
          if (vp[1] > 500) for (const h of hints) assert.ok(h.b <= foot.y + 0.5, `${vp} ${profile} lobby N=${n}: "${h.t}" ends at ${h.b}, footer starts at ${foot.y}`);
          if (vp[0] === 1920 && profile === 'auto') {
            if (n === 32) {
              assert.ok(['full', 'name'].includes(tier), `1080p, 32 seats: names show (tier ${tier})`);
              const names = await page.$$eval('.lcard .nm', (els) => els.filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect().width));
              assert.equal(names.length, 32, 'every card names its player');
              for (const w of names) assert.ok(w >= 40, `a name has room to read (${w} px)`);
            }
            if (n <= 8) {
              const cols = new Set((await rects(page, '.lcard')).list.map((r) => Math.round(r.x)));
              assert.ok(cols.size >= 2, `N=${n}: the cards spread over the roster column, not one stack (${cols.size} column)`);
            }
            const roster = (await rects(page, '.lb-rwrap')).list[0];
            const side = (await rects(page, '.lb-side')).list[0];
            assert.ok(side.w <= 560 && roster.w >= 2 * side.w, `the roster takes the middle (roster ${roster.w}, side ${side.w})`);
          }
        }
        if (vp[0] === 1920 && profile === 'auto') {
          // 30 host pads' controls cards under the roster: they take what the roster's best tier leaves, so 32 keep names.
          await page.evaluate(() => {
            const el = document.querySelector('[data-controls]');
            el.innerHTML = Array.from({ length: 30 }, (_, i) => `<div class="lb-cc" style="height:150px;width:420px">pad ${i}</div>`).join('');
            el.hidden = false;
            window.__jjRoundFixture.set(window.__jjRoundFixture.make('lobby', 32));
          });
          const tier = await page.locator('.lb-roster').getAttribute('data-tier');
          assert.ok(['full', 'name'].includes(tier), `1080p, 32 seats and 30 pads' cards: names show (tier ${tier})`);
          assertLaidOut(await rects(page, '.lcard'), 32, 'lobby 32 with controls cards');
          const ctl = (await rects(page, '[data-controls]')).list[0];
          assert.ok(ctl.h >= 149, `the controls cards keep at least their first row (${ctl.h} px)`);
          for (const c of (await rects(page, '.lcard')).list) assert.ok(!overlap(c, ctl), 'cards clear of the controls cards');
        }
        assert.deepEqual(page.errors, []);
      } finally {
        await page.close();
      }
    }
  }
  // Within a profile, a screen at least as big both ways never picks a poorer tier.
  for (const profile of ['tv', 'auto']) for (const a of sizes) for (const b of sizes) {
    if (!(b[0] >= a[0] && b[1] >= a[1]) || a === b) continue;
    if (profile === 'auto' && a[0] < 1366) continue; // 915x412 auto is the handheld profile; compared under tv above
    for (const n of [2, 4, 8, 16, 32, 64]) {
      const small = tiers[`${profile} ${a} ${n}`];
      const big = tiers[`${profile} ${b} ${n}`];
      assert.ok(big <= small, `${profile} N=${n}: ${b} picks ${LOBBY_TIERS[big]}, poorer than ${a}'s ${LOBBY_TIERS[small]}`);
    }
  }
});

test('results: countdown labels keep the Start button stationary; captions leave every placing and action visible', async () => {
  for (const vp of [[1280,720],[375,667],[412,915],[915,412]]) {
    const joinUrl='https://jammers-preview.dilger.dev/p/v02-cc9b2c81/j/ROO7';
    const page=await open(`results-2&joinfixture=${encodeURIComponent(joinUrl)}`,vp);
    try {
      await page.evaluate(() => document.fonts.ready);
      const bounds=await page.evaluate(async () => {
        const out=[];
        for(const seconds of [60,59,58,57,56,55,54,53,52,51,50,10,9,1]) {
          const room=window.__jjRoundFixture.make('results',2); room.remainingMs=seconds*1000;
          window.__jjRoundFixture.set(room);
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          out.push(document.querySelector('[data-act=start]').getBoundingClientRect().toJSON());
        }
        return out;
      });
      for(const b of bounds) for(const key of ['x','y','width','height'])
        assert.ok(Math.abs(b[key]-bounds[0][key])<.05,`${vp}: timer moved Start ${key}: ${JSON.stringify(bounds)}`);
      await page.evaluate(() => document.documentElement.style.setProperty('--jj-caption-space','64px'));
      await page.waitForTimeout(100);
      const rows=await rects(page,'[data-results] [data-row]');
      assertLaidOut(rows,2,`${vp}: caption placings`);
      const typeSize=await page.locator('[data-row]').first().evaluate(e=>parseFloat(getComputedStyle(e).fontSize));
      assert.ok(typeSize>=12,`${vp}: two placings retain readable text beside a caption (${typeSize}px)`);
      const actions=await rects(page,'.jj-foot .foot-qr, [data-act=start], [data-act=lobby]');
      assertLaidOut(actions,3,`${vp}: caption controls`);
      for(const row of rows.list) for(const action of actions.list) assert.ok(!overlap(row,action),'caption never collapses placings under the controls');
      assert.deepEqual(page.errors,[]);
    } finally {await page.close();}
  }
});

test('lobby: roster churn preserves Start and mode buttons through a real press, while labels and cards update', async () => {
  const page = await open('lobby-2', [1280, 720]);
  try {
    const button = page.locator('[data-act=start]');
    const box = await button.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    const same = await page.evaluate(() => {
      const start = document.querySelector('[data-act=start]');
      const modes = [...document.querySelectorAll('[data-act=mode]')];
      const room = window.__jjRoundFixture.make('lobby', 2);
      room.seats[0].ready = true;
      room.seats[1].ready = false;
      room.seats[1].unpluggedMs = 5000;
      window.__jjRoundFixture.set(room);
      return { start: start === document.querySelector('[data-act=start]'), modes: modes.every(b => b.isConnected) };
    });
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(() => window.__jjRoundFixture.inputs()), [{ type: 'ui', ui: 'start' }], 'a roster update between down and up does not lose Start');
    assert.deepEqual(same, { start: true, modes: true });
    assert.match(await page.locator('.lb-head .tag').innerText(), /2 in the room · 1 ready/i);
    assert.match(await page.locator('.lcard[data-seat="2"]').innerText(), /Unplugged 5s/i);
    await page.evaluate(() => {
      const room = window.__jjRoundFixture.make('lobby', 0);
      room.nextMode = 'derby'; room.derbyMs = 180_000;
      window.__jjRoundFixture.set(room);
    });
    assert.equal(await button.isDisabled(), true, 'an emptied lobby cannot start');
    assert.equal(await button.textContent(), 'Start derby');
    assert.equal(await page.locator('[data-mode=derby]').getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('[data-start-hint]').innerText(), /Scan to join/);
    await page.evaluate(() => {
      const room = window.__jjRoundFixture.make('lobby', 3);
      room.nextMode = 'derby'; room.derbyMs = 180_000;
      window.__jjRoundFixture.set(room);
    });
    assert.equal(await button.isDisabled(), false);
    assert.match(await page.locator('[data-start-hint]').innerText(), /3 min in the bowl/);
    assert.equal(await button.locator('svg.bb').count(), 1, 'changing the label preserves the brush');
    assert.equal(await page.locator('.lcard').count(), 3, 'new arrivals still get cards');
    await page.locator('[data-mode=race]').click();
    assert.deepEqual(await page.evaluate(() => window.__jjRoundFixture.inputs()), [{ type: 'ui', ui: 'start' }, { type: 'ui', ui: 'mode:race' }], 'updates do not duplicate action handlers');
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

// Council review 2026-11-15: the armed lobby never said who it was waiting for, away seats counted as in the room, and a host
// pad's car choice was only in the controls strip (scrolled away past two host seats). The hint names the first seat holding
// the start; the header counts away seats; a seat still choosing shows the car it is on in its own card, at full and name tiers.
test('lobby: says who the start waits for, counts away seats, and shows the car a seat is browsing', async () => {
  const page = await open('lobby-3', [1366, 768]);
  try {
    const set = (patch) => page.evaluate((patch) => {
      const room = window.__jjRoundFixture.make('lobby', patch.n ?? 3);
      room.armed = true;
      room.seats.forEach((s, i) => Object.assign(s, { ready: true, presence: 'Active', unpluggedMs: null, vehicle: null, choosing: false }, patch.seats?.[i] ?? {}));
      window.__jjRoundFixture.set(room);
    }, patch);
    await set({ seats: [{}, { ready: false, name: 'Bruce', unpluggedMs: 4000 }, { ready: false }] });
    assert.match(await page.locator('[data-waiting]').innerText(), /^Waiting for #2 Bruce \(unplugged\) \+ 1 more$/);
    assert.match(await page.locator('.lb-head .tag').innerText(), /3 in the room · 1 ready · 1 away/i);
    await set({ seats: [{}, {}, { ready: false, name: 'Sheila', vehicle: 'cruz-missile', choosing: true }] });
    assert.match(await page.locator('[data-waiting]').innerText(), /^Waiting for #3 Sheila$/);
    assert.doesNotMatch(await page.locator('.lb-head .tag').innerText(), /away/i);
    assert.match(await page.locator('.lcard[data-seat="3"]').innerText(), /‹ Cruz Missile ›/, 'full tier: the browsed car');
    await set({ seats: [] });
    assert.equal(await page.locator('[data-waiting]').isHidden(), true, 'everyone ready: nobody is waited for');
    // A smaller card tier (name) still names the browsed car in place of its tick.
    await set({ n: 24, seats: [{ ready: false, vehicle: 'cruz-missile', choosing: true }] });
    const tier = await page.locator('.lb-roster').getAttribute('data-tier');
    if (tier === 'name' || tier === 'full') assert.match(await page.locator('.lcard[data-seat="1"]').innerText(), /‹ Cruz Missile ›/, `${tier} tier`);
    else assert.fail(`24 seats at 1366x768 drew the ${tier} tier; pick a count that draws the name tier`);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('Ready states: every card says whether the player is ready; a ready player is told so in words', async () => {
  const room = await fixture('lobby-8');
  const page = await open('lobby-8');
  try {
    await page.evaluate((r) => window.__jjRoundFixture.set(r), room);
    const cards = await page.$$eval('.lcard', (els) => els.map((e) => ({ seat: Number(e.dataset.seat), ready: e.dataset.ready, text: e.innerText })));
    assert.equal(cards.length, 8);
    for (const c of cards) {
      const seat = room.seats.find((s) => s.seat === c.seat);
      assert.equal(c.ready, String(seat.ready), `seat ${c.seat}`);
      assert.match(c.text, seat.ready ? /ready/i : /choosing/i);
    }
    assert.ok(cards.some((c) => c.ready === 'false') && cards.some((c) => c.ready === 'true'), 'the fixture has both');
    // At N = 99 the words become ticks, but every card still carries its state.
    const big = await open('lobby-99');
    try {
      const n = await big.$$eval('.lcard[data-ready]', (els) => els.length);
      assert.equal(n, 99);
      assert.ok((await big.$$eval('.lcard[data-ready=true]', (e) => e.length)) > 0 && (await big.$$eval('.lcard[data-ready=false]', (e) => e.length)) > 0);
    } finally {
      await big.close();
    }
  } finally {
    await page.close();
  }
});

// Council review 2026-11-15 (#9, #12): back in the lobby the room's points vanished, and a bots-only lobby greyed Start
// with "Scan to join" as its only word. The head names the leader and every card its place and points once a round has
// counted (a seat that joined since starts on 0); with bots alone the hint says why Start is off.
const BOTS = [{ id: 0, skill: 1, assist: 0, position: null }, { id: 1, skill: 0, assist: 1, position: null }, { id: 2, skill: 2, assist: 0, position: null }];
test('lobby: the room\'s running points after a round, and why bots alone cannot start', async () => {
  const page = await open('lobby-4', [1366, 768]);
  try {
    assert.equal(await page.locator('[data-standings]').isHidden(), true, 'no round played: no standings');
    assert.equal(await page.locator('.lb-pts').count(), 0);
    await page.evaluate((bots) => {
      const room = window.__jjRoundFixture.make('lobby', 5);
      room.round = 2; room.seats[1].name = 'Davo'; room.botList = bots;
      // Seat 5 joined after the last round: no row yet. A seat that left keeps its row but has no card.
      room.standings = [{ seat: 9, place: 1, points: 60, wins: 2 }, { seat: 2, place: 2, points: 53, wins: 1 }, { seat: 4, place: 3, points: 41, wins: 0 }, { seat: 1, place: 4, points: 30, wins: 0 }, { seat: 3, place: 5, points: 22, wins: 0 }];
      window.__jjRoundFixture.set(room);
    }, BOTS);
    assert.equal(await page.locator('[data-standings]').innerText(), 'After round 2: #2 Davo leads on 53 pts', 'the leader here, not the one who left');
    const pts = await page.$$eval('.lcard[data-seat]', (els) => els.map((e) => [Number(e.dataset.seat), e.querySelector('.lb-pts')?.getAttribute('aria-label')]));
    assert.deepEqual(pts, [[1, '4th, 30 points'], [2, '2nd, 53 points'], [3, '5th, 22 points'], [4, '3rd, 41 points'], [5, '0 points']]);
    assert.equal(await page.locator('.lcard.bot .lb-pts').count(), 0, 'bots score no points');
    await page.evaluate((bots) => {
      const room = window.__jjRoundFixture.make('lobby', 0);
      room.botList = bots;
      window.__jjRoundFixture.set(room);
    }, BOTS);
    assert.equal(await page.locator('[data-act=start]').isDisabled(), true);
    assert.match(await page.locator('[data-start-hint]').innerText(), /^Needs at least one player: bots don't count\s+Scan to join/);
    await page.evaluate(() => window.__jjRoundFixture.set(window.__jjRoundFixture.make('lobby', 0)));
    assert.match(await page.locator('[data-start-hint]').innerText(), /^Scan to join/, 'an empty room just says how to join');
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

// Council review 2026-11-15 (#4, #11): at 915x412 (a phone held sideways) seven placings under the vote were slivers and
// the lobby's hints ran under the footer; at 1080p the footer and hint lines were ~22-24 px. Placings stay legible rows
// clear of the vote and buttons, every shown hint is above the footer, and 1080p text is >= 28 px in the same 5 % band.
test('phone-size host: seven placings beside the vote stay legible rows, lobby hints clear the footer; couch-size text at 1080p', async () => {
  const sevenWithVote = (bots) => {
    const room = window.__jjRoundFixture.make('results', 4);
    room.results = room.results.map((r, i) => ({ ...r, place: [1, 3, 4, 6][i] }));
    room.botList = bots;
    room.botResults = [{ index: 0, place: 2, timeMs: 93_000 }, { index: 1, place: 5, timeMs: 97_000 }, { index: 2, place: 7, timeMs: 99_000 }];
    room.between = { active: true, resultsLeftMs: 0, voteOpen: true, voteLeftMs: 12_000, votes: { rematch: 1, new: 2, surprise: 0 }, bySeat: {}, leading: 'new', hostChoice: null, decided: null, flyoverLeftMs: null, flyoverMs: 6000, resultsMs: 8000, voteMs: 15_000 };
    return room;
  };
  for (const vp of [[915, 412], [1366, 768], [1920, 1080]]) {
    const page = await open('lobby-4', vp);
    try {
      await page.evaluate(() => document.fonts.ready);
      for (const n of [0, 4]) {
        await page.evaluate((n) => window.__jjRoundFixture.set(window.__jjRoundFixture.make('lobby', n)), n);
        const foot = (await rects(page, '.jj-foot')).list[0];
        const hints = await page.$$eval('.lobby .lb-hint', (els) => els.filter((e) => e.checkVisibility() && e.textContent).map((e) => ({ b: e.getBoundingClientRect().bottom, t: e.textContent })));
        assert.ok(hints.length >= 1);
        for (const h of hints) assert.ok(h.b <= foot.y + 0.5, `${vp} lobby N=${n}: "${h.t}" ends at ${h.b}, footer starts at ${foot.y}`);
        if (vp[1] === 1080) {
          assert.ok(Math.abs(foot.h - 54) < 1, `the footer band stays 5 % of 1080 (${foot.h})`);
          const sizes = await page.evaluate(() => [...document.querySelectorAll('.foot-count, .foot-code, .lobby .lb-hint')].map((e) => parseFloat(getComputedStyle(e).fontSize)));
          for (const px of sizes) assert.ok(px >= 28, `1080p status and hint text >= 28 px (${sizes})`);
        }
      }
      await page.evaluate(`window.__jjRoundFixture.set((${sevenWithVote})(${JSON.stringify(BOTS)}))`);
      await page.waitForTimeout(100);
      const rows = await rects(page, '[data-results] [data-row]');
      assertLaidOut(rows, 7, `${vp} results 7 + vote`);
      const fontPx = await page.locator('[data-results] [data-row]').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
      for (const r of rows.list) assert.ok(r.h >= 30 && r.w >= 200, `${vp}: a placing is a readable row, not a sliver (${JSON.stringify(r)})`);
      assert.ok(fontPx >= 12, `${vp}: placing text ${fontPx}px`);
      const actions = await rects(page, '.jj-foot .foot-qr, [data-vote], [data-act=start], [data-act=lobby]');
      assertLaidOut(actions, 4, `${vp} results actions`);
      for (const row of rows.list) for (const a of actions.list) assert.ok(!overlap(row, a), `${vp}: placings clear of the vote and buttons`);
      assert.deepEqual(page.errors, []);
    } finally { await page.close(); }
  }
});

// Council review round 3 (#7): the lobby promised the last map's 5 laps and the race ran the new track's 3. It says the next
// race's number, "(auto)" when the track chose it, and no number while that track is still being made.
test('lobby: the laps hint is the next race\'s, marked auto, and waits for the track', async () => {
  const page = await open('lobby-2', [1366, 768]);
  try {
    const hint = async (patch) => {
      await page.evaluate((p) => window.__jjRoundFixture.set({ ...window.__jjRoundFixture.make('lobby', 2), ...p }), patch);
      return page.locator('[data-start-hint]').innerText();
    };
    assert.match(await hint({ laps: 5, lapsAuto: true, nextLaps: 3 }), /· 3 laps \(auto\)$/);
    assert.match(await hint({ laps: 5, lapsAuto: true, nextLaps: null }), /· laps to suit the track$/);
    assert.match(await hint({ laps: 2, lapsAuto: false, nextLaps: 2 }), /· 2 laps$/);
    assert.match(await hint({ laps: 1, lapsAuto: false, nextLaps: 1 }), /· 1 lap$/);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

// Council review round 3 (#4, #6): "+30 · 60 total" cut "Shazza" to "S" (the tier's width budget left the total out), the QR
// took a third of the screen though everyone had joined, and a bot removed mid-round finished as "#0 Bot". Every name keeps
// its whole short name beside its time and total at 720p, 1080p and 1024x576, with the vote open; the QR is docked; the
// removed bot's row keeps the number it raced under.
test('results: a name with its total and time stays whole, the QR docks, a removed bot keeps its number', async () => {
  const NAMES = ['Shazza', 'Big Kev', 'Roo Boy', 'Captain Snag', 'Dusty Ute', 'Tiggy', 'Hamish', 'Matilda'];
  const room = (names) => {
    const n = names.length;
    const r = window.__jjRoundFixture.make('results', n);
    // Bots took 2nd, 6th and 7th: the players fill the other places.
    const places = Array.from({ length: n + 3 }, (_, i) => i + 1).filter((p) => ![2, 6, 7].includes(p));
    r.results = r.results.map((row, i) => ({ ...row, name: names[row.number - 1], place: places[i], points: 30 - i * 3 }));
    r.seats = r.seats.map((s, i) => ({ ...s, name: names[i] }));
    r.standings = r.seats.map((s, i) => ({ seat: s.seat, place: i + 1, points: 160 - i * 7, wins: 1 }));
    // Bot 1 was removed mid-round: the list holds 0 and 2, this round's cars 0, 1 and 2.
    r.botList = [{ id: 0, skill: 1, assist: 0, position: null, slot: 0 }, { id: 2, skill: 2, assist: 0, position: null, slot: 2 }];
    r.botCars = [{ id: 0, position: null }, { id: 1, position: null }, { id: 2, position: null }];
    r.botResults = [{ index: 0, place: 6, timeMs: 75_120 }, { index: 1, place: 2, timeMs: 70_740 }, { index: 2, place: 7, timeMs: 76_000 }];
    r.between = { active: true, resultsLeftMs: 0, voteOpen: true, voteLeftMs: 12_000, votes: { rematch: 1, new: 2, surprise: 0 }, bySeat: {}, leading: 'new', hostChoice: null, decided: null, flyoverLeftMs: null, flyoverMs: 6000, resultsMs: 8000, voteMs: 15_000 };
    return r;
  };
  const out = evidencePath('results-total');
  await mkdir(out, { recursive: true });
  for (const [vp, n] of [[1280, 720], [1920, 1080], [1024, 576]].flatMap((vp) => [[vp, 4], [vp, 8]])) {
    const page = await open(`results-${n}`, vp);
    try {
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(`window.__jjRoundFixture.set((${room})(${JSON.stringify(NAMES.slice(0, n))}))`);
      await page.waitForTimeout(150);
      const rows = await page.$$eval('[data-results] [data-row]', (els) => els.map((e) => ({
        number: Number(e.dataset.number), bot: e.hasAttribute('data-bot'), text: e.textContent,
        nm: e.querySelector('.nm')?.textContent, cut: (() => { const n = e.querySelector('.nm'); return !!n && n.scrollWidth > n.clientWidth + 1; })(),
        over: e.scrollWidth > e.clientWidth + 1, tot: !!e.querySelector('.tot'), fs: parseFloat(getComputedStyle(e).fontSize),
      })));
      await page.screenshot({ path: join(out, `results-total-${n}-${vp.join('x')}.png`) });
      assert.equal(rows.length, n + 3, `${vp}: ${n} players and three bot cars`);
      for (const r of rows.filter((r) => !r.bot)) {
        assert.ok(r.tot, `${vp}: ${r.nm} shows the running total: ${r.text}`);
        assert.ok(!r.cut, `${vp}: "${r.nm}" is whole beside its time and total: ${r.text}`);
      }
      for (const r of rows) assert.ok(!r.over, `${vp}: row ${r.text} fits its card`);
      assert.deepEqual(rows.filter((r) => r.bot).map((r) => r.number).sort((a, b) => a - b), [n + 1, n + 2, n + 3], `${vp}: bots numbered after the seats by their car: ${rows.map((r) => r.text)}`);
      assert.equal(rows.find((r) => r.bot && r.text.includes('1:10.74'))?.number, n + 2, `${vp}: the removed bot (slot 1) finishes under its own number`);
      assert.ok(!rows.some((r) => r.number === 0), 'no "#0 Bot"');
      // Couch-size where the screen allows it; eleven rows on a 1024x576 laptop are bound by its height (two columns).
      assert.ok(rows[0].fs >= (n > 4 && vp[1] < 700 ? 10 : 14), `${vp} N=${n}: placings are readable (${rows[0].fs}px)`);
      assert.equal(await page.locator('.rs-join .qr-card').count(), 0, `${vp}: the QR is docked`);
      assert.ok(await page.locator('.jj-foot .foot-qr').isVisible(), `${vp}: the footer carries the QR`);
      // br-654o.2.7: the players' board: a line for every player (no bot), in the order their points follow, each with
      // its points and its award from the round, whole inside its card and inside the panel.
      const board = await page.evaluate(() => {
        const panel = document.querySelector('.rs-reel').getBoundingClientRect();
        return {
          head: document.querySelector('.ra-head').textContent,
          tier: document.querySelector('[data-award-rows]').dataset.tier,
          rows: [...document.querySelectorAll('[data-award-rows] [data-award-row]')].map((e) => {
            const r = e.getBoundingClientRect();
            const award = e.querySelector('.ar-award b');
            return { number: Number(e.dataset.number), rank: Number(e.dataset.rank), pts: e.querySelector('.pts')?.textContent ?? '', award: award?.textContent ?? '', fs: parseFloat(getComputedStyle(e).fontSize),
              inside: r.width > 0 && r.left >= panel.left - 1 && r.right <= panel.right + 1 && r.top >= panel.top - 1 && r.bottom <= panel.bottom + 1,
              cut: !!award && award.scrollWidth > award.clientWidth + 1 };
          }),
        };
      });
      assert.equal(board.rows.length, n, `${vp}: a line for each of the ${n} players, none for a bot: ${JSON.stringify(board)}`);
      assert.deepEqual(board.rows.map((r) => r.rank), Array.from({ length: n }, (_, i) => i + 1), `${vp}: in the order the points follow`);
      assert.match(board.head, /bots score nothing/, `${vp}: the board says whose points these are: ${board.head}`);
      for (const r of board.rows) {
        assert.ok(r.inside, `${vp} N=${n}: #${r.number}'s line is inside the panel (${board.tier})`);
        assert.match(r.pts, /^\+\d+/, `${vp}: #${r.number}'s points: ${r.pts}`);
        assert.ok(r.award.length > 0 && !r.cut, `${vp} N=${n}: #${r.number}'s award is whole: "${r.award}" (${board.tier})`);
        assert.ok(r.fs >= (vp[1] < 700 ? 11 : 16), `${vp} N=${n}: the board is readable (${r.fs}px, ${board.tier})`);
      }
      // br-cjko.1: a refit keeps the rows it has (they were replaced on every refit, so a row read in two steps could be
      // a detached one, whose font size reads as NaN).
      await page.evaluate(() => { window.__row0 = document.querySelector('[data-results] [data-row]'); window.__award0 = document.querySelector('[data-award-row]'); window.dispatchEvent(new Event('resize')); });
      await page.waitForTimeout(60);
      assert.deepEqual(await page.evaluate(() => [window.__row0.isConnected, window.__award0.isConnected, Number.isFinite(parseFloat(getComputedStyle(window.__row0).fontSize))]), [true, true, true], `${vp}: a refit keeps the row elements`);
      assert.deepEqual(page.errors, []);
    } finally { await page.close(); }
  }
  console.log(`# results-total screenshots: ${out}`);
});

// br-654o.5: over a replay the players' board is a strip along the bottom of the panel, and a few players' two-line
// cards sit at their tier's floor. Their type was sized for one line, so the award and "7th over the line" were cut
// through the middle on the first results screen of a real evening (four phones, 1920x1080). A fixture room plays no
// replay, so the panel is given the class the replay's player gives it (reel/player.ts) and the board is fitted again.
test('results: over a replay, every line of a player\'s card is whole inside the card', { timeout: 120_000 }, async () => {
  for (const vp of [[1920, 1080], [1366, 768]]) {
    for (const n of [2, 4, 6]) {
      const page = await open(`results-${n}`, vp);
      try {
        await page.evaluate(() => { document.querySelector('.rs-reel').classList.add('has-replay'); window.dispatchEvent(new Event('resize')); });
        await page.waitForTimeout(80);
        const cards = await page.evaluate(() => [...document.querySelectorAll('[data-award-rows] [data-award-row]')].map((e) => {
          const c = e.getBoundingClientRect();
          const parts = [...e.querySelectorAll('.ar-rank, .badge, .nm, .pts, .ar-award b, .ar-award i, .ar-how')].filter((x) => x.getClientRects().length);
          return { number: e.dataset.number, tier: e.parentElement.dataset.tier, h: Math.round(c.height), fs: parseFloat(getComputedStyle(e).fontSize),
            cut: parts.filter((x) => { const r = x.getBoundingClientRect(); return r.top < c.top - 1 || r.bottom > c.bottom + 1; }).map((x) => `${x.className}: ${x.textContent}`) };
        }));
        assert.equal(cards.length, n, `${vp}: a card for each of the ${n} players`);
        for (const c of cards) {
          assert.deepEqual(c.cut, [], `${vp} N=${n}: #${c.number}'s card (${c.tier}, ${c.h} px high, ${c.fs} px type) cuts none of its lines`);
          assert.ok(c.fs >= (vp[1] < 900 ? 12 : 16), `${vp} N=${n}: the card is still readable (${c.fs} px, ${c.tier})`);
        }
        assert.deepEqual(page.errors, []);
      } finally { await page.close(); }
    }
  }
});

test('the lobby QR decodes to the join URL after downscaling to what a phone sees from 3 m (module >= 4 px at 1080p)', async () => {
  for (const [vpName, vp, expectModulePx] of [['1080p', VP['1080p'], 4], ['4k', VP['4k'], 4], ['phone', VP.phone, 3]]) {
    // Results with nobody in the room keep the big QR (with a room joined it docks in the footer, council review round 3).
    for (const spec of ['lobby-8', 'results-0']) {
      const page = await open(spec, vp);
      try {
        const box = await page.locator('.qr-card .qr').boundingBox();
        const modules = await page.evaluate(() => {
          const img = document.querySelector('.qr-card .qr');
          return Number(/viewBox="0 0 (\d+)/.exec(decodeURIComponent(img.src))?.[1]);
        });
        const modulePx = box.width / modules;
        assert.ok(modulePx >= expectModulePx, `${spec} ${vpName}: ${modulePx.toFixed(2)} px per module`);
        // Screenshot the QR card, then scale to exactly 4 px per module (what a phone resolves at 3 m) and decode.
        const png = await page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: box.height } });
        const px = await page.evaluate(
          async ([b64, side]) => {
            const img = new Image();
            img.src = `data:image/png;base64,${b64}`;
            await img.decode();
            const c = document.createElement('canvas');
            c.width = c.height = side;
            const g = c.getContext('2d');
            g.imageSmoothingQuality = 'high';
            g.fillStyle = '#fff';
            g.fillRect(0, 0, side, side);
            // A phone also sees the paper around the code: pad it with the quiet zone's colour.
            g.drawImage(img, 0, 0, side, side);
            return [...g.getImageData(0, 0, side, side).data];
          },
          [png.toString('base64'), Math.round(modules * Math.min(4, modulePx))],
        );
        const side = Math.round(modules * Math.min(4, modulePx));
        const got = jsQR(Uint8ClampedArray.from(px), side, side);
        assert.equal(got?.data, `${new URL(server.url).origin}/j/ROO7`, `${spec} ${vpName}: decoded`);
      } finally {
        await page.close();
      }
    }
  }
});

test('countdown shows 3, 2, 1, then GO when the race starts', async () => {
  const page = await open('countdown-8-3');
  try {
    const seen = [];
    for (const name of ['countdown-8-3', 'countdown-8-2', 'countdown-8-1']) {
      await page.evaluate((r) => window.__jjRoundFixture.set(r), await fixture(name));
      seen.push(await page.locator('[data-screen=countdown]').getAttribute('data-count'));
      assert.match(await page.locator('[data-screen=countdown] .cd-num').innerText(), /^\d$/);
    }
    assert.deepEqual(seen, ['3', '2', '1']);
    await page.evaluate((r) => window.__jjRoundFixture.set(r), await fixture('race-8'));
    assert.equal(await page.locator('[data-screen=countdown]').getAttribute('data-count'), 'GO');
    assert.match(await page.locator('[data-screen=countdown] .cd-num').innerText(), /GO/);
    await page.waitForFunction(() => !document.querySelector('[data-screen=countdown]'), null, { timeout: 5000 });
    noGame(await page.locator('body').innerText(), 'countdown');
  } finally {
    await page.close();
  }
});

test('results: 32 rows in place order, the buttons send the host commands, the timer ticks without redrawing', async () => {
  const room = await fixture('results-32');
  const page = await open('results-32');
  try {
    await page.evaluate((r) => window.__jjRoundFixture.set(r), room);
    const rows = await page.$$eval('[data-results] [data-row]', (els) => els.map((e) => [Number(e.dataset.place), Number(e.dataset.number)]));
    assert.equal(rows.length, 32);
    assert.deepEqual(rows.map((r) => r[0]), room.results.map((r) => r.place));
    assert.deepEqual(rows.map((r) => r[1]), room.results.map((r) => r.number));
    const first = await page.$('[data-results] [data-row]');
    await page.evaluate((r) => window.__jjRoundFixture.set({ ...r, remainingMs: 41_000 }), room);
    assert.match(await page.locator('[data-next]').innerText(), /41/);
    assert.ok(await first.evaluate((e) => e.isConnected), 'the list was not rebuilt by a timer tick');
    await page.getByRole('button', { name: 'Start next round now' }).click();
    await page.getByRole('button', { name: 'Return to lobby' }).click();
    const inputs = await page.evaluate(() => window.__jjRoundFixture.inputs());
    assert.deepEqual(inputs, [{ type: 'ui', ui: 'start' }, { type: 'ui', ui: 'end' }]);
  } finally {
    await page.close();
  }
});

for (const n of [1, 2, 8, 32, 99]) {
  test(`per-tile HUD at N = ${n} sits inside each tile and shows that seat's number, position and lap`, async () => {
    const page = await open(`race-${n}`, VP['1080p'], true);
    try {
      await untilHud(page, n);
      await page.waitForTimeout(400);
      await page.evaluate(() => window.__jjRender.frame());
      const res = await page.evaluate(() => {
        const render = window.__jjRender;
        const scale = render.stats().dpr * (render.stats().scale ?? 1);
        const room = window.__jjRoundFixture.make('race', document.querySelectorAll('.hud-tile[data-seat]').length);
        const tiles = render.tileRects();
        return {
          scale,
          tiles,
          room,
          // The page's text, read in this same round trip: at N = 99 on a software rasteriser (CI's SwiftShader) the main
          // thread is backed up behind multi-second frames, and locator.innerText's own extra round trips ran past 30 s on a
          // loaded runner (CI run 1954). Same text, one wait.
          text: document.body.innerText,
          boxes: [...document.querySelectorAll('.hud-tile[data-seat]')].map((e) => {
            const r = e.getBoundingClientRect();
            const inner = (sel) => {
              const x = e.querySelector(sel);
              if (!x || x.hidden || getComputedStyle(x).display === 'none') return null;
              const b = x.getBoundingClientRect();
              return { x: b.x, y: b.y, w: b.width, h: b.height, text: x.textContent.trim() };
            };
            return { tile: Number(e.dataset.tile), seat: Number(e.dataset.seat), x: r.x, y: r.y, w: r.width, h: r.height, badge: inner('.hud-badge'), pos: inner('.hud-pos'), lap: inner('.hud-lap'), name: inner('.hud-name'), tr: inner('.hud-tr') };
          }),
        };
      });
      assert.equal(res.boxes.length, n);
      const dpr = res.tiles.length ? res.scale : 1;
      for (const b of res.boxes) {
        const t = res.tiles.find((x) => x.seat === b.tile);
        assert.ok(t, `tile ${b.tile} exists`);
        const tr = { x: t.x / dpr, y: t.y / dpr, w: t.w / dpr, h: t.h / dpr };
        const inside = (r) => r.x >= tr.x - 1.5 && r.y >= tr.y - 1.5 && r.x + r.w <= tr.x + tr.w + 1.5 && r.y + r.h <= tr.y + tr.h + 1.5;
        assert.ok(inside(b), `HUD box ${b.tile} within its tile`);
        const seat = res.room.seats.find((s) => s.car + 1 === b.tile);
        assert.equal(b.seat, seat.number, `tile ${b.tile} shows seat ${seat.number}`);
        assert.equal(b.badge.text, `#${seat.number}`);
        assert.ok(inside(b.badge), `badge ${b.tile} inside the tile`);
        assert.ok(b.tr && inside(b.tr), `position and lap ${b.tile} inside the tile`);
        assert.match(b.pos.text, new RegExp(`^${seat.position}(st|nd|rd|th)$`), `tile ${b.tile} position`);
        // br-654o.2.4: the last lap of more than one reads "Final lap" (web/shared/src/race.ts lapWords).
        const lapNow = seat.laps + 1;
        assert.equal(b.lap.text, res.room.laps > 1 && lapNow === res.room.laps ? 'Final lap' : `Lap ${lapNow}/${res.room.laps}`, `tile ${b.tile} lap`);
        if (b.name) assert.ok(inside(b.name), `name ${b.tile} inside the tile`);
        // Badge top-left, position top-right of the same tile.
        assert.ok(b.badge.x < b.tr.x, 'number left of the place');
      }
      // The HUD boxes never overlap each other.
      for (let i = 0; i < res.boxes.length; i++) for (let j = i + 1; j < res.boxes.length; j++) assert.ok(!overlap(res.boxes[i], res.boxes[j]), `HUD ${i}/${j} overlap`);
      noGame(res.text, `race N=${n}`);
      assert.deepEqual(page.errors, []);
    } finally {
      await page.close();
    }
  });
}

// br-654o.2.7: the cases that break a results layout: twelve players, thirty (a sample, not a limit), long names, one
// player among nine bots, and a player who ran out of time. No replay plays in a fixture room, so these are also the
// panel with no replay (a host too slow to record one): the board fills it. JJ_BOARD_CAPTURES=<dir> keeps the stills.
test('results: the players\' board holds twelve and thirty players, long names, and one player among bots', { timeout: 300_000 }, async () => {
  const LONG = ['Captain Snaggletooth', 'Wolfeschlegelsteinhausen', 'Davo', 'The Honourable Shazza of Wagga', 'Kev', 'Bartholomew-Fitzgerald', 'Tiggy', 'Maximilian Featherstonehaugh', 'Roo', 'Big Kev From Accounts', 'Dusty', 'Matilda Waltzing'];
  const make = (n, bots, long, dnf) => {
    const r = window.__jjRoundFixture.make('results', n);
    // The players take every second place from 1st while there are bots to put between them, so a player's place over
    // the line differs from its rank.
    const all = Array.from({ length: n + bots }, (_, i) => i + 1);
    const free = [...all.filter((p) => p % 2 === 1), ...all.filter((p) => p % 2 === 0)].slice(0, n).sort((a, b) => a - b);
    const taken = all.filter((p) => !free.includes(p));
    r.results = r.results.map((row, i) => ({ ...row, name: long[(row.number - 1) % long.length] ?? row.name, place: free[i], time_ms: dnf && i === n - 1 ? null : row.time_ms }));
    r.seats = r.seats.map((s) => ({ ...s, name: long[(s.number - 1) % long.length] ?? s.name }));
    r.botList = taken.map((_, i) => ({ id: i, skill: 1, assist: 0, position: null, slot: i }));
    r.botCars = taken.map((_, i) => ({ id: i, position: null }));
    r.botResults = taken.map((p, i) => ({ index: i, place: p, timeMs: 90_000 + p * 1_500 }));
    return r;
  };
  const out = process.env.JJ_BOARD_CAPTURES;
  if (out) await mkdir(out, { recursive: true });
  for (const [name, n, bots, long, dnf, vp] of [['3-players-9-bots', 3, 9, true, true, [1920, 1080]], ['1-player-9-bots', 1, 9, false, false, [1920, 1080]], ['12-players-long-names', 12, 0, true, true, [1920, 1080]], ['30-players', 30, 0, true, false, [1920, 1080]], ['12-players-laptop', 12, 3, true, true, [1366, 768]]]) {
    const page = await open(`results-${n}`, vp);
    try {
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(`window.__jjRoundFixture.set((${make})(${n}, ${bots}, ${long ? JSON.stringify(LONG) : '[]'}, ${dnf}))`);
      await page.waitForTimeout(250);
      if (out) await page.screenshot({ path: join(out, `tv-board-${name}-${vp.join('x')}.jpg`), type: 'jpeg', quality: 70 });
      const board = await page.evaluate(() => {
        const panel = document.querySelector('.rs-reel').getBoundingClientRect();
        const head = document.querySelector('.rs-head .bn').getBoundingClientRect();
        const rows = [...document.querySelectorAll('[data-award-row]')].map((e) => {
          const r = e.getBoundingClientRect();
          return { number: e.dataset.number, text: e.textContent, x: r.x, y: r.y, r: r.right, b: r.bottom, over: e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1,
            inside: r.left >= panel.left - 1 && r.right <= panel.right + 1 && r.top >= head.bottom - 1 && r.bottom <= panel.bottom + 1, award: e.querySelector('.ar-award b')?.textContent ?? '' };
        });
        return { tier: document.querySelector('[data-award-rows]').dataset.tier, fs: parseFloat(getComputedStyle(document.querySelector('[data-award-rows]')).fontSize), rows,
          placings: document.querySelectorAll('[data-results] [data-row]').length, marked: document.querySelectorAll('[data-results] [data-row].player').length };
      });
      assert.equal(board.rows.length, n, `${name}: a line for every player (${board.tier})`);
      assert.equal(board.placings, n + bots, `${name}: every car in the placings`);
      assert.equal(board.marked, n, `${name}: the players' rows are marked in the placings`);
      for (const r of board.rows) {
        assert.ok(r.inside && !r.over, `${name}: #${r.number}'s line is whole, inside the panel and clear of the heading (${board.tier}): ${r.text}`);
        if (board.tier !== 'num') assert.ok(r.award.length > 0, `${name}: #${r.number} has its award (${board.tier})`);
      }
      for (let i = 0; i < board.rows.length; i++) for (let j = i + 1; j < board.rows.length; j++) {
        const [a, b] = [board.rows[i], board.rows[j]];
        assert.ok(a.r <= b.x + 1 || b.r <= a.x + 1 || a.b <= b.y + 1 || b.b <= a.y + 1, `${name}: lines ${a.number} and ${b.number} do not overlap`);
      }
      // Couch-size: three players get the two-line card; twelve still get a line each with the award in words.
      if (n <= 3) assert.equal(board.tier, 'two', `${name}: a few players get the full card`);
      if (n === 12 && vp[1] >= 1080) assert.ok(['two', 'one'].includes(board.tier) && board.fs >= 16, `${name}: twelve players keep their names and awards (${board.tier}, ${board.fs}px)`);
      assert.deepEqual(page.errors, []);
    } finally { await page.close(); }
  }
});

test('captures: lobby, countdown, race and results across sizes and counts (docs/evidence/P1-R07)', { skip: process.env.JJ_NO_CAPTURES === '1', timeout: 600_000 }, async () => {
  await mkdir(evidenceDir, { recursive: true });
  const matrix = [
    ...[1, 2, 8, 32, 99].flatMap((n) => ['lobby', 'race', 'results'].map((k) => [`${k}-${n}`, '1080p'])),
    ['countdown-8-3', '1080p'],
    ['countdown-8-1', '1080p'],
    ...['lobby-32', 'race-8', 'results-32', 'results-8', 'countdown-8-3'].map((s) => [s, '4k']),
    ...['lobby-32', 'lobby-99', 'race-8', 'results-32', 'results-99'].map((s) => [s, '21x9']),
    ...['lobby-8', 'lobby-32', 'lobby-99', 'race-8', 'race-32', 'results-8', 'results-32', 'countdown-8-3'].map((s) => [s, 'phone']),
  ];
  for (const [spec, vpName] of matrix) {
    const page = await open(spec, VP[vpName]);
    try {
      if (spec.startsWith('race') || spec.startsWith('countdown')) await untilHud(page, Number(spec.split('-')[1]));
      await page.waitForTimeout(spec.startsWith('countdown') ? 200 : 700);
      await page.screenshot({ path: join(evidenceDir, `${spec}@${vpName}.jpg`), type: 'jpeg', quality: 82 });
    } finally {
      await page.close();
    }
  }
});

// Council review round 3 (#8): after a derby the vote asked "Rematch · Same track / New track · Same style", and nothing on
// Round complete went back to racing. With a derby next the cards speak of arenas; Round complete has a Race/Derby switch
// (it sends the same rule as the Lobby's) and the cards follow it.
test('Round complete after a derby: arena words on the vote, a Race/Derby switch that changes the next round', async () => {
  const room = (next) => {
    const r = window.__jjRoundFixture.make('results', 6);
    r.mode = 'derby';
    r.nextMode = next;
    r.between = { active: true, resultsLeftMs: 0, voteOpen: true, voteLeftMs: 12_000, votes: { rematch: 1, new: 2, surprise: 0 }, bySeat: {}, leading: 'new', hostChoice: null, decided: null, flyoverLeftMs: null, flyoverMs: 6000, resultsMs: 8000, voteMs: 15_000 };
    return r;
  };
  const out = evidencePath('results-mode');
  await mkdir(out, { recursive: true });
  for (const vp of [[1920, 1080], [1280, 720], [1024, 576], [915, 412]]) {
    const page = await open('results-6', vp);
    try {
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(`window.__jjRoundFixture.set((${room})('derby'))`);
      await page.waitForTimeout(150);
      const cards = () => page.$$eval('[data-vote] .vcard', (els) => els.map((e) => `${e.querySelector('b').textContent} · ${e.querySelector('small').textContent}`));
      assert.deepEqual(await cards(), ['Rematch · Same arena', 'New arena · A fresh bowl', 'Surprise me · Any arena'], `${vp}: arena words`);
      assert.equal(await page.locator('.rs-mode [data-mode=derby]').getAttribute('aria-pressed'), 'true', `${vp}: Derby is next`);
      await page.screenshot({ path: join(out, `results-mode-derby-${vp.join('x')}.png`) });
      // The switch, the vote, the placings and the buttons don't overlap, and the switch is on screen.
      const sw = await page.locator('.rs-mode').boundingBox();
      assert.ok(sw && sw.width > 0 && sw.y + sw.height <= vp[1] && sw.x + sw.width <= vp[0], `${vp}: the switch is on screen: ${JSON.stringify(sw)}`);
      const rects = await page.$$eval('[data-results] [data-row], [data-vote], [data-act=start], [data-act=lobby]', (els) => els.map((e) => e.getBoundingClientRect().toJSON()));
      const hit = (a, b) => a.left < b.x + b.width && a.right > b.x && a.top < b.y + b.height && a.bottom > b.y;
      for (const r of rects) assert.ok(!hit(r, sw), `${vp}: the switch overlaps nothing: ${JSON.stringify(r)}`);
      await page.locator('.rs-mode [data-mode=race]').click();
      assert.deepEqual((await page.evaluate(() => window.__jjRoundFixture.inputs())).filter((i) => i.ui?.startsWith('mode:')), [{ type: 'ui', ui: 'mode:race' }], `${vp}: Race sends the rule`);
      // The sim's room view comes back with Race next: the cards and the switch follow (the screen isn't rebuilt).
      await page.evaluate(`window.__jjRoundFixture.set((${room})('race'))`);
      await page.waitForTimeout(150);
      assert.deepEqual(await cards(), ['Rematch · Same track', 'New track · Same style', 'Surprise me · Any style'], `${vp}: track words`);
      assert.equal(await page.locator('.rs-mode [data-mode=race]').getAttribute('aria-pressed'), 'true', `${vp}: Race is next`);
      await page.screenshot({ path: join(out, `results-mode-race-${vp.join('x')}.png`) });
      assert.deepEqual(page.errors, []);
    } finally {
      await page.close();
    }
  }
});

// br-654o.2.13 (the evening of 16 Dec 2026: an untouched phone's car came 8th on the host's autopilot, took 23 points and
// MOST HITS, ahead of a player who drove): a seat the autopilot drove is on the board where its car came, marked
// Autopilot, with no place among the players, no points and no award, and the board's head says the rule.
test('results: a seat the autopilot drove is placed and marked, with no points and no award, and the head says why', { timeout: 180_000 }, async () => {
  const make = (n, bots) => {
    const r = window.__jjRoundFixture.make('results', n);
    // The untouched phone's car is first of the seats over the line; the driven seats rank among themselves behind it.
    const [idle, ...driven] = [...r.results].sort((a, b) => a.place - b.place);
    r.results = [
      { ...idle, points: 0, rank: 0, award: null, autopilot: true },
      ...driven.map((row, i) => ({ ...row, rank: i + 1, points: [30, 23, 20, 17, 15][i] ?? 6, autopilot: false })),
    ];
    if (bots) {
      // Three bots home first, as in a first race against Normal bots.
      r.results = r.results.map((row) => ({ ...row, place: row.place + bots }));
      r.botList = Array.from({ length: bots }, (_, i) => ({ id: i, skill: 1, assist: 0, position: null, slot: i }));
      r.botCars = r.botList.map((b) => ({ id: b.id, position: null }));
      r.botResults = r.botList.map((b, i) => ({ index: i, place: i + 1, timeMs: 160_000 + i * 4_000 }));
    }
    return { room: r, idle: idle.number };
  };
  const out = process.env.JJ_BOARD_CAPTURES;
  if (out) await mkdir(out, { recursive: true });
  for (const [name, n, bots, vp] of [['4-players-3-bots', 4, 3, [1920, 1080]], ['3-players', 3, 0, [1920, 1080]], ['6-players-3-bots-laptop', 6, 3, [1366, 768]]]) {
    const page = await open(`results-${n}`, vp);
    try {
      await page.evaluate(() => document.fonts.ready);
      const idle = await page.evaluate(`(() => { const m = (${make})(${n}, ${bots}); window.__jjRoundFixture.set(m.room); return m.idle; })()`);
      await page.waitForTimeout(250);
      if (out) await page.screenshot({ path: join(out, `tv-board-autopilot-${name}-${vp.join('x')}.jpg`), type: 'jpeg', quality: 70 });
      const board = await page.evaluate((idle) => {
        const panel = document.querySelector('.rs-reel').getBoundingClientRect();
        const card = document.querySelector(`[data-award-row][data-number="${idle}"]`);
        const row = document.querySelector(`[data-results] [data-row][data-number="${idle}"]`);
        const whole = (e) => { const r = e.getBoundingClientRect(); return e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1 && r.left >= panel.left - 1 && r.right <= panel.right + 1 && r.bottom <= panel.bottom + 1; };
        const cards = [...document.querySelectorAll('[data-award-row]')];
        return {
          tier: document.querySelector('[data-award-rows]').dataset.tier,
          rule: document.querySelector('[data-rule]').textContent,
          card: { rank: card.querySelector('.ar-rank')?.textContent ?? null, pts: card.querySelector('.pts')?.textContent ?? null, award: card.querySelector('.ar-award b')?.textContent ?? '', detail: card.querySelector('.ar-award i')?.textContent ?? '', marked: card.querySelector('.ar-award')?.hasAttribute('data-autopilot') ?? false, how: card.querySelector('.ar-how')?.textContent ?? '', whole: whole(card), last: cards[cards.length - 1] === card },
          row: { tag: row.querySelector('.bot-tag[data-autopilot]')?.textContent ?? '', pts: row.querySelector('.pts')?.textContent ?? '', place: row.dataset.place, player: row.classList.contains('player') },
          others: cards.filter((c) => c !== card).map((c) => ({ rank: c.dataset.rank, award: c.querySelector('.ar-award')?.hasAttribute('data-autopilot'), whole: whole(c) })),
          firsts: cards.filter((c) => c.classList.contains('first')).map((c) => c.dataset.number),
        };
      }, idle);
      assert.match(board.rule, /autopilot/i, `${name}: the head says the rule: ${board.rule}`);
      assert.equal(/bots/.test(board.rule), bots > 0, `${name}: and names bots when there are any: ${board.rule}`);
      assert.equal(board.row.tag, 'Autopilot', `${name}: its row in the placings is marked`);
      assert.equal(board.row.place, String(1 + bots), `${name}: it is placed where its car came`);
      assert.ok(board.card.last, `${name}: on the players' board it follows the players who drove`);
      if (board.tier !== 'num') assert.deepEqual([board.card.award, board.card.marked], ['Autopilot', true], `${name}: its card says Autopilot where an award would be (${board.tier})`);
      if (board.tier === 'two' || board.tier === 'one') {
        assert.equal(board.card.rank, '–', `${name}: no place among the players`);
        assert.match(board.card.pts, /^\+0/, `${name}: no points: ${board.card.pts}`);
        assert.match(board.card.detail, /no points/, `${name}: and says why: ${board.card.detail}`);
      }
      assert.ok(board.card.whole, `${name}: its card is whole (${board.tier}): ${JSON.stringify(board.card)}`);
      assert.deepEqual(board.others.map((o) => o.rank), board.others.map((_, i) => String(i + 1)), `${name}: the driven seats are ranked 1.. among themselves`);
      assert.ok(board.others.every((o) => !o.award && o.whole), `${name}: their cards are whole and carry no autopilot mark`);
      assert.equal(board.firsts.length, 1, `${name}: one first player`);
      assert.notEqual(board.firsts[0], String(idle), `${name}: and it is not the untouched phone`);
      assert.deepEqual(page.errors, []);
    } finally { await page.close(); }
  }
});

// br-654o.2.14: with bots home and no player, the tiles of the cars still racing say that no clock is running; once a
// player is home they count the round down as before; a finished car's tile says neither.
test('race tiles: no clock yet while only bots are home, then the countdown', { timeout: 180_000 }, async () => {
  const page = await open('race-4', VP['1080p'], true);
  try {
    await untilHud(page, 4);
    const tiles = (waits, endsIn) => page.evaluate(async ([waits, endsIn]) => {
      const r = window.__jjRoundFixture.make('race', 4);
      r.raceWaitsForPlayer = waits;
      r.raceEndsInMs = endsIn;
      r.seats = r.seats.map((s, i) => (i === 0 ? { ...s, finished: true, finishMs: 171_300, position: 1 } : s));
      window.__jjRoundFixture.set(r);
      await new Promise((done) => setTimeout(done, 300));
      return [...document.querySelectorAll('.hud-tile[data-seat]')].filter((b) => !b.hidden).map((b) => {
        const chip = b.querySelector('[data-race-waits], [data-race-ends]');
        const t = b.getBoundingClientRect();
        // Its words, not its box: the first wording was cut at both ends by the chip's own shape with its box in place.
        let inside = true;
        if (chip) {
          const range = document.createRange();
          range.selectNodeContents(chip);
          const w = range.getBoundingClientRect();
          const c = chip.getBoundingClientRect();
          const pad = parseFloat(getComputedStyle(chip).fontSize) * 0.3;
          inside = w.left >= c.left + pad && w.right <= c.right - pad && c.left >= t.left - 1 && c.right <= t.right + 1 && c.top >= t.top - 1 && c.bottom <= t.bottom + 1 && chip.scrollWidth <= chip.clientWidth + 1;
        }
        return { waits: b.querySelector('[data-race-waits]')?.textContent ?? null, ends: b.querySelector('[data-race-ends]')?.textContent ?? null, finished: !!b.querySelector('[data-finished]:not([hidden])'), inside };
      });
    }, [waits, endsIn]);
    const waiting = await tiles(true, null);
    assert.equal(waiting.length, 4);
    for (const t of waiting) {
      assert.equal(t.waits, t.finished ? null : 'No clock yet', JSON.stringify(t));
      assert.equal(t.ends, null, 'no countdown while the clock waits');
      assert.ok(t.inside, `the chip is whole inside its tile: ${JSON.stringify(t)}`);
    }
    assert.equal(waiting.filter((t) => t.finished).length, 1);
    if (process.env.JJ_BOARD_CAPTURES) await page.screenshot({ path: join(process.env.JJ_BOARD_CAPTURES, 'tv-tiles-no-clock-yet-1920x1080.jpg'), type: 'jpeg', quality: 70 });
    const counting = await tiles(false, 62_000);
    for (const t of counting) {
      assert.equal(t.waits, null);
      assert.equal(t.ends, t.finished ? null : 'Race ends in 62 s', JSON.stringify(t));
    }
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});
