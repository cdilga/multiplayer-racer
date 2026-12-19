// The per-tile HUD (P1-R07; accepted POC `poc/tv` "Per-tile HUD"): one DOM layer over the canvas, one box per tile, placed
// from the tile rects the renderer reports (device px / scale = CSS px). Top-left the number badge and name, top-right
// the position and lap on one line, bottom-left the boost meter, status chips (autopilot, reconnecting) beside it, the
// wreck countdown mid-tile. Text is 7.5 % of the tile height, 16 to 32 px at 1080p (x the screen scale); a tile too small
// for the name drops it, keeping number, place and lap. Tiles are the seated cars in seat-number order.
import { ordinal, shortName } from './format';
import type { RoomView } from '../worker/client';
import { applySeatPattern, controlsCard, tokenData } from '../../../shared/ui';
import { controlsData, localView, sourceOf } from '../input/controls-data';
import { promptHtml } from '../ui/prompts/steps';
import { ITEM_INFO, type ItemId } from '../../../shared/src/items';
import { DERBY_HIT_SHOWN_MS, carDiagram, derbyHitText, derbyPoints } from '../../../shared/src/derby';
import { MISSED_GATE_TV, missedGateWay } from '../../../shared/src/missed-gate';
import type { TileGuide } from '../render/world';
import type { CalloutView } from '../render/launch-callout';
import { numberOfCar as carNumber } from './chrome';
import { TILE_SAYS, overlaps, placeTags, type Rect, type SaysKind } from './tile-says';
import { CLOCK_WAITS_SHORT, RACE_CALL_CHECK_MS, RACE_CALL_RANK, RACE_CALL_SHOWN_MS, endsInWords, gapWords, isFinalLap, lapWords, placeCallNow, racePlan, type RaceCallWords } from '../../../shared/src/race';

/** How long one first-drive step shows full size before it shrinks to a quiet caption (ms). */
const QUIET_AFTER_MS = 10_000;
/** Per seat number: which prompt step it shows and since when (performance.now()). Keyed by seat, not tile, so a step
 *  already shown in an earlier round stays quiet when the next round's tiles are built (council review 2026-11-15,
 *  round 2: it came back full size every round). */
const promptSeen = new Map<number, { key: string | null; at: number }>();
/** br-bhkz.2: each seat's latest derby hit as last seen (its key and when it changed), for the callout's time on screen. */
const hitSeen = new Map<number, { key: string; at: number }>();
/** br-654o.2: a race call that waits no longer than this behind another is still news; older ones are dropped. */
const RACE_CALL_STALE_MS = 3500;

type SeatView = RoomView['seats'][number] & {
  /** From `room_json`: the boost meter as a byte (0..255, `Host::room_json`). */
  boost?: number | null;
  /** From `room_json` (br-ennm): the respawn hold's time left in ms, and what started it. */
  wreckMs?: number | null;
  wreckWhy?: 'outOfBounds' | 'flipped' | 'wheelLoss' | 'recover' | null;
  /** br-bhkz.2: the car whose hit wrecked this seat's car (a seat's `car` or a bot's), if anyone's. */
  wreckBy?: number | null;
  /** From `room_json`: the seat's finishing time (ms from the start) once its car has finished. */
  finishMs?: number | null;
  /** From `room_json` (council review round 3): crawling while racing for `race.json` `recover.stuckAfterS`. */
  stuck?: boolean;
  /** From `room_json` (br-654o.2.5): how far the next car is along the course, m: the car ahead, or for the leader the
   *  car behind (`ahead` false). */
  gap?: { m: number; car: number; ahead: boolean } | null;
  /** From `room_json` (br-654o.2.6): a car that missed a gate is put back on the road in this long (ms) if it keeps
   *  driving and doesn't take the gate; null unless it has missed one. */
  missedBackMs?: number | null;
};

/** An arrow pointing up the screen (the guide turns it to a bearing). */
const UP_ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5 22.5 13.5h-6.2v9h-8.6v-9H1.5z"/></svg>';
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** m:ss.t */
const raceTime = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`;

export interface TileRect {
  seat: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Hud {
  /** Places the boxes: tile rects in device px, `scale` = device px per CSS px. */
  place(rects: TileRect[] | null, scale: number): void;
  /** The room changed: refresh text. */
  update(room: RoomView): void;
  /** Show or hide the whole layer (only races show it). */
  show(on: boolean): void;
  /** Identify (P1-R06): that seat's tile pulses in its colour with "Cooee #N"; returns false if it has no tile now. */
  identify(seat: number): boolean;
  /** br-654o.2: a race call for seat `seat` (the final lap, a place won or lost, the lead): its tile pops it in the
   *  tile's own lane under the name row. One shows at a time: a louder one cuts in, the rest wait their turn. */
  raceCall(seat: number, words: RaceCallWords): void;
  /** Every race call put up (seat, tone, words), oldest first, and the ones showing now: introspection (R90). */
  raceCallsShown(): Array<{ seat: number; tone: string; text: string; sub: string }>;
  raceCalls(): Array<{ seat: number; tone: string; text: string; sub: string }>;
  /** br-654o.2.3/.2.6: what each tile tells its player about where to go (the fork ahead with both ways marked, or the
   *  way back to a missed gate), from the renderer (`World.onGuides`). */
  guides(list: TileGuide[]): void;
  /** The guides showing now, as the tiles word them (R90). */
  guidesNow(): Array<{ tile: number; kind: 'fork' | 'gate'; text: string }>;
  /** br-654o.1.2.3: the callouts each tile's camera can see this frame (`World.onCallouts`): the tile's own car's goes in
   *  its own lane, the others become small tags over their cars, all placed by round/tile-says.ts. */
  says(views: CalloutView[]): void;
  /** What every tile says now, as placed (R90): each kind's box in tile px, whether it is drawn, its form and words. */
  saysNow(): Said[];
}

/** One thing a tile says, as placed (introspection, R90). */
export interface Said {
  tile: number;
  kind: SaysKind;
  rect: Rect;
  drawn: boolean;
  /** 'quiet' for a guide or card in its small form, 'waiting' for a race call held back, else ''. */
  form: string;
  text: string;
}

/** A round clock, m:ss. */
const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function mountHud(parent: HTMLElement, kOf: () => number): Hud {
  const layer = document.createElement('div');
  layer.className = 'jj-hud';
  layer.hidden = true;
  parent.append(layer);
  const boxes = new Map<number, HTMLElement>();
  let rects: TileRect[] = [];
  let scale = 1;
  let room: RoomView | null = null;
  const cache = new WeakMap<HTMLElement, string>();
  // br-654o.2: each seat's race call showing now and the ones waiting behind it (keyed by seat id).
  type Waiting = { words: RaceCallWords; at: number; /** One that was up and lost its place: the time it has left. */ left?: number };
  const calls = new Map<number, { now: { words: RaceCallWords; until: number; at: number; made: number } | null; waiting: Waiting[] }>();
  // br-654o.1.2.3: what each tile's camera sees of the live callouts (by tile), the boxes each tile's lanes take (what a
  // tag must stay clear of), what each tile says as last placed, and the tags drawn.
  let viewsOf = new Map<number, CalloutView[]>();
  const blockedOf = new Map<number, Rect[]>();
  const saidOf = new Map<number, Said[]>();
  const tagEls = new Map<string, { el: HTMLElement; tile: number; w: number; h: number; x: number; y: number; drawn: boolean }>();
  const tagRow = new Map<string, number>();
  const callsShown: Array<{ seat: number; tone: string; text: string; sub: string }> = [];
  let callTimer = 0;
  // br-654o.2.3: each tile's guide (keyed by tile number, as the renderer numbers them).
  let guideOf = new Map<number, TileGuide>();
  /** The call a seat's tile would show now: the one up, or once it has run out the loudest still-fresh one waiting
   *  (`next`: not up yet; `settle` puts it up when its place under the name row is clear). A place call is held to the
   *  place the seat has now (`position`): reworded if the car has moved on the same way, dropped if the place no longer
   *  holds. */
  const callCand = (seat: number, position: number | null): { words: RaceCallWords; next: Waiting | null } | null => {
    const c = calls.get(seat);
    if (!c) return null;
    const t = performance.now();
    if (c.now && t >= c.now.until) c.now = null;
    if (c.now && t - c.now.at > RACE_CALL_CHECK_MS) {
      const live = placeCallNow(c.now.words, position);
      if (live) c.now.words = live;
      else c.now = null;
    }
    if (c.now) return { words: c.now.words, next: null };
    c.waiting = c.waiting.filter((w) => t - w.at < RACE_CALL_STALE_MS);
    c.waiting.sort((a, b) => RACE_CALL_RANK[b.words.tone] - RACE_CALL_RANK[a.words.tone] || a.at - b.at);
    while (c.waiting.length) {
      const next = c.waiting[0]!;
      // One that waited is checked before it goes up.
      const live = t - next.at > RACE_CALL_CHECK_MS ? placeCallNow(next.words, position) : next.words;
      if (live) {
        next.words = live;
        return { words: live, next };
      }
      c.waiting.shift();
    }
    return null;
  };
  const putUp = (seat: number, c: NonNullable<ReturnType<typeof calls.get>>, words: RaceCallWords, was: Waiting) => {
    const at = performance.now();
    c.waiting = c.waiting.filter((w) => w !== was);
    c.now = { words, until: at + (was.left ?? RACE_CALL_SHOWN_MS[words.tone]), at, made: was.at };
    // One coming back after losing its place for a moment was logged when it first went up.
    if (was.left !== undefined) return;
    callsShown.push({ seat, tone: words.tone, text: words.text, sub: words.sub });
    if (callsShown.length > 500) callsShown.shift();
  };
  /** Repaints when the soonest call runs out (the room view may not change then). */
  const armCallTimer = () => {
    clearTimeout(callTimer);
    const t = performance.now();
    const soonest = Math.min(...[...calls.values()].map((c) => (c.now ? (t - c.now.at <= RACE_CALL_CHECK_MS ? c.now.at + RACE_CALL_CHECK_MS : c.now.until) : Infinity)));
    if (soonest !== Infinity) callTimer = window.setTimeout(paint, Math.max(0, soonest - t) + 20);
  };
  /** The number a car wears: its seat's, or the one the host fixed for a bot's when the grid was built (br-654o.4.2). */
  const numberOfCar = (car: number): number | null => carNumber(room, car);
  /** A lane's box in its tile (px), with room for its tilt. Lanes centre with auto margins, never a transform, so this
   *  is the box as drawn once its pop-in has finished. */
  const boxOf = (el: HTMLElement): Rect => {
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    const [sx, sy] = [h * 0.02 + 1, w * 0.02 + 1];
    return [el.offsetLeft - sx, el.offsetTop - sy, el.offsetLeft + w + sx, el.offsetTop + h + sy];
  };
  /** The same for something placed by a transform that never animates its size (the Wrecked words, the gap, a pill). */
  const drawnBox = (el: HTMLElement, box: HTMLElement): Rect => {
    const [a, b] = [el.getBoundingClientRect(), box.getBoundingClientRect()];
    return [a.left - b.left, a.top - b.top, a.right - b.left, a.bottom - b.top];
  };
  const hudPx = (h: number) => Math.min(32 * kOf(), Math.max(16 * kOf(), h * 0.075));
  /** The small calls over other cars: every frame one is in view, each tile's are placed clear of that tile's lanes and
   *  of each other, whole inside the tile (tile-says.ts `placeTags`). */
  const layTags = () => {
    const seen = new Set<string>();
    for (const r of rects) {
      const box = boxes.get(r.seat);
      const views = box && !box.hidden ? (viewsOf.get(r.seat) ?? []).filter((v) => !v.own) : [];
      if (!box || !views.length) continue;
      const [w, h] = [r.w / scale, r.h / scale];
      const host = box.querySelector<HTMLElement>('[data-tags]')!;
      const tags = views.map((v) => {
        const id = `${r.seat}:${v.car}:${v.at}`;
        seen.add(id);
        let t = tagEls.get(id);
        if (!t || !t.el.isConnected) {
          const el = document.createElement('span');
          el.className = 'hud-tag display';
          el.dataset.car = String(v.car);
          el.dataset.outcome = v.outcome;
          el.textContent = v.text;
          el.style.background = v.fill;
          el.style.color = v.ink;
          host.append(el);
          t = { el, tile: r.seat, w: el.offsetWidth, h: el.offsetHeight, x: 0, y: 0, drawn: false };
          tagEls.set(id, t);
        }
        return { id, ax: v.x * w, ay: v.y * h, w: t.w, h: t.h, d: v.d };
      });
      const put = placeTags({ w, h, inset: hudPx(h) * 0.3 }, blockedOf.get(r.seat) ?? [], tags, tagRow);
      for (const [id, at] of put) {
        const t = tagEls.get(id)!;
        t.drawn = !!at;
        t.el.style.visibility = at ? '' : 'hidden';
        if (!at) continue;
        tagRow.set(id, at.row);
        [t.x, t.y] = [at.x, at.y];
        t.el.style.transform = `translate(${at.x.toFixed(1)}px,${at.y.toFixed(1)}px)`;
      }
    }
    for (const [id, t] of tagEls) {
      if (seen.has(id)) continue;
      t.el.remove();
      tagEls.delete(id);
      tagRow.delete(id);
    }
  };

  // The grid follows the seated cars in seat-number order (main.ts sets the tiles' `follow` the same way).
  const seatOf = (tile: number): SeatView | undefined =>
    room?.seats.filter((s) => s.car !== null).sort((a, b) => a.number - b.number)[tile - 1] as SeatView | undefined;

  const build = (tile: number): HTMLElement => {
    const b = document.createElement('div');
    b.className = 'hud-tile';
    b.dataset.tile = String(tile);
    b.innerHTML = `<div class="hud-top"><div class="hud-tl"><span class="badge hud-badge"></span><span class="hud-name"></span><span class="hud-lplate" data-lplate hidden aria-label="L-plater mode on" role="img">L</span></div>
      <div class="hud-tr"><span class="display hud-pos"></span><span class="hud-lap"></span></div></div>
      <div class="hud-bottom"><b class="hud-boost-tag display" aria-hidden="true">Boost</b><div class="hud-boost" hidden role="meter" aria-label="Boost"><i></i></div><span class="hud-item chip" data-hud-item hidden></span><div class="hud-status"></div></div>
      <div class="hud-derby" data-derby hidden><div class="hud-derby-car" data-derby-car></div><span class="display hud-hit" data-derby-hit hidden></span></div>
      <div class="hud-gap" data-gap hidden></div>
      <div class="hud-plan display" data-race-plan hidden></div>
      <div class="hud-call" data-race-call hidden><b class="display"></b><small></small></div>
      <div class="hud-me" data-me hidden><b class="display"></b><small></small></div>
      <div class="hud-tags" data-tags aria-hidden="true"></div>
      <div class="hud-guide" data-guide hidden></div>
      <div class="hud-prompt" data-prompt hidden></div>
      <div class="hud-centre" hidden><div class="display wreck-word">Wrecked!</div><div class="wreck-back">Back in <b class="cd"></b> s</div></div>
      <div class="hud-centre hud-finished" data-finished hidden><div class="display wreck-word">Finished!</div><div class="wreck-back" data-finish-line></div></div>`;
    layer.append(b);
    return b;
  };

  const paint = () => {
    if (layer.hidden) return;
    const k = kOf();
    const live = new Set(rects.map((r) => r.seat));
    for (const [t, b] of boxes) if (!live.has(t)) (b.remove(), boxes.delete(t));
    for (const r of rects) {
      const box = boxes.get(r.seat) ?? (boxes.set(r.seat, build(r.seat)), boxes.get(r.seat)!);
      const w = r.w / scale;
      const h = r.h / scale;
      box.style.cssText = `left:${r.x / scale}px;top:${r.y / scale}px;width:${w}px;height:${h}px;--hud:${Math.min(32 * k, Math.max(16 * k, h * 0.075))}px`;
      box.classList.toggle('compact', w < 230 * k || h < 140 * k);
      const s = seatOf(r.seat);
      const total = room?.laps ?? 0;
      const lap = s?.laps === null || s?.laps === undefined ? null : Math.min(s.laps + 1, Math.max(1, total));
      // P1-G06: in a derby round the pill is the seat's rank and raw points, and the status shows the round's time left.
      const derby = room?.mode === 'derby' ? s?.derby ?? null : null;
      const derbyLeft = room?.mode === 'derby' ? room?.derbyLeftMs ?? null : null;
      const pos = derby ? derby.rank : s?.position ?? null;
      const unplugged = s?.unpluggedMs ?? null;
      // Owner playtest 2026-10-17 (finishing gave no feedback): once the first car finishes, the rest see the window close.
      const endsIn = room?.raceEndsInMs ?? null;
      // br-654o.2.14: bots (or an untouched phone's car) are home and no player is: no clock runs until one finishes.
      // The chip is the short form: the tile's bottom row also holds the boost bar, the item and the Autopilot chip, and
      // "No clock until a player finishes" was cut at both ends there. The player's own phone has the sentence.
      const waits = endsIn === null && !!room?.raceWaitsForPlayer;
      // The Autopilot chip also shows while the autopilot holds a racing seat's car (idle, menu, dropout; council review
      // 2026-11-15: a put-down phone won races unmarked).
      const autopiloted = !!s?.autopilot && (room?.phase === 'Running' || room?.phase === 'Finalising');
      const state = s ? (unplugged !== null ? 'unplugged' : s.presence === 'Left' ? 'reconnecting' : s.presence === 'SittingOut' || autopiloted ? 'autopilot' : '') : '';
      // Placing rewrote the inline style, so the seat colour (border, Identify pulse) goes back on every paint.
      if (s) {
        box.style.setProperty('--seat', `var(--id-${s.colourIndex % tokenData.seatColors.length})`);
        box.style.setProperty('--seat-on', `var(--id-${s.colourIndex % tokenData.seatColors.length}-on)`);
      }
      // Before the lights go out there is no place or lap to show (Countdown/Preparing/Lobby): the pill waits for the race.
      const started = room?.phase === 'Running' || room?.phase === 'Finalising';
      // P1-C14: a pad, wheel or key cluster seat is coached in its own glyphs, and holding its Identify shows its controls card.
      const src = sourceOf(s?.localSource);
      const held = started && !!src && localView(s?.localSource)?.identifyHeld === true;
      const practising = !!s?.practice;
      // Council review 2026-11-15 (Sonnet #6): the first-drive prompt covered the top of every tile for a whole race when a
      // player never touched the sticks, and printed under FINISHED!. It hides behind a finish, a wreck callout or the
      // race-ending countdown, and after QUIET_AFTER_MS on one step it shrinks to a quiet caption at the tile's foot.
      const promptKey = started && s?.prompt ? JSON.stringify(s.prompt) : null;
      const seatNo = s?.number ?? -1;
      const since = promptSeen.get(seatNo);
      // A step change restarts the clock; a seat without a prompt (between rounds) keeps its last step's clock.
      if (promptKey !== null && promptKey !== (since?.key ?? null)) promptSeen.set(seatNo, { key: promptKey, at: performance.now() });
      const quiet = promptKey !== null && performance.now() - (promptSeen.get(seatNo)?.at ?? 0) > QUIET_AFTER_MS;
      const inv = started && s?.inventory?.front ? [s.inventory.front, s.inventory.back ?? null] : null;
      // br-bhkz.2: in a derby the tile shows the car's health from above and what its latest hit earned. A new hit (or
      // one that grew: a part off, the wreck) restarts the callout's clock.
      const health = started && derby?.health ? derby.health : null;
      const hit = started && derby?.hit && derby.hit.seq > 0 ? derby.hit : null;
      const hitKey = hit ? `${hit.seq}:${hit.points}:${hit.what}` : '';
      const hitWas = hitSeen.get(seatNo);
      if (hitKey !== (hitWas?.key ?? '')) hitSeen.set(seatNo, { key: hitKey, at: performance.now() });
      const hitShown = !!hit && performance.now() - (hitSeen.get(seatNo)?.at ?? 0) < DERBY_HIT_SHOWN_MS;
      // br-654o.2.1: before the lights of a race, the race in one line (a derby's countdown has its own tips).
      const plan = room?.phase === 'Countdown' && room.mode !== 'derby' && total > 0 ? racePlan(total) : '';
      // br-654o.2.4/.2.5: the seat's race call (final lap, a place, the lead) and the gap to the next car.
      const cand = started && s && !derby ? callCand(s.seat, s.position ?? null) : null;
      const call = cand?.words ?? null;
      // br-654o.1.2.3: what just happened to this tile's own car, or what it just did (the sim's callout over it).
      const me = s ? (viewsOf.get(r.seat) ?? []).find((v) => v.own) ?? null : null;
      const meKey = me ? `${me.car}:${me.at}` : '';
      const gapTo = started && s?.gap && !s.finished ? numberOfCar(s.gap.car) : null;
      const gap = gapTo !== null && s?.gap ? gapWords(s.gap.m, gapTo, s.gap.ahead) : '';
      // br-654o.2.3/.2.6: where to go. Not under a wreck's countdown or a finish, and a derby has no road.
      const wrecked = s?.wreckMs !== undefined && s?.wreckMs !== null && s.wreckMs > 0;
      const guide = started && s && !derby && !practising && !s.finished && !wrecked ? guideOf.get(r.seat) ?? null : null;
      const backS = guide?.gate && s?.missedBackMs != null ? Math.ceil(s.missedBackMs / 1000) : null;
      const guideKey = guide ? (guide.fork ? `f${guide.fork.fork}:${guide.fork.side}:${Math.ceil(guide.fork.aheadM / 10)}` : `g${Math.round((guide.gate!.bearing * 18) / Math.PI)}:${Math.round(guide.gate!.m / 5)}:${backS}`) : '';
      const key = JSON.stringify([meKey, Math.round(w), Math.round(h), !!cand?.next, guideKey, plan, call, gap, s?.wreckBy ?? null, health, hitShown ? hitKey : '', inv, quiet, practising, held, src, controlsData(), started, s?.number, s?.name, s?.colourIndex, pos, lap, total, s?.finished, s?.finishMs ?? null, endsIn === null ? null : Math.ceil(endsIn / 1000), waits, state, unplugged === null ? null : Math.floor(unplugged / 1000), s?.boost, s?.wreckMs ? Math.ceil(s.wreckMs / 1000) : null, s?.wreckWhy, started ? s?.prompt : null, s?.assist ?? 0, derby, derbyLeft === null ? null : Math.ceil(derbyLeft / 1000), !!s?.stuck]);
      // Visibility is applied every paint, not only when the contents changed: a box's hidden flag must always match whether
      // its tile has a seat now, whatever the cache last saw.
      box.hidden = !s;
      if (cache.get(box) === key) continue;
      cache.set(box, key);
      if (!s) continue;
      box.dataset.seat = String(s.number);
      const badge = box.querySelector<HTMLElement>('.hud-badge')!;
      badge.textContent = `#${s.number}`;
      applySeatPattern(badge, s.number);
      badge.style.setProperty('--b', `var(--id-${s.colourIndex % tokenData.seatColors.length})`);
      badge.style.setProperty('--on', `var(--id-${s.colourIndex % tokenData.seatColors.length}-on)`);
      box.querySelector('.hud-name')!.textContent = shortName(s.name || (s.local ? 'Host keys' : 'Player'));
      // R125: the L-plate shows while the seat's driving help is on (Some or Lots).
      const lp = box.querySelector<HTMLElement>('[data-lplate]')!;
      lp.hidden = !s.assist;
      lp.dataset.assist = String(s.assist ?? 0);
      lp.title = s.assist === 2 ? 'L-plater mode: Full L-plates' : s.assist === 1 ? 'L-plater mode: L-plates' : '';
      const posEl = box.querySelector<HTMLElement>('.hud-pos')!;
      if (pos === null) posEl.textContent = '–';
      else {
        const [n, suf] = ordinal(pos);
        posEl.innerHTML = `${n}<sup>${suf}</sup>`;
      }
      posEl.dataset.pos = pos === null ? '' : String(pos);
      // P1-C10: a practising seat's tile shows its own course: the pill says so instead of a place and lap.
      posEl.hidden = practising;
      const lapEl = box.querySelector<HTMLElement>('.hud-lap')!;
      lapEl.textContent = practising ? 'Practice · own course' : derby ? `${derbyPoints(derby.points)} pts` : s.finished ? 'Finished' : lap === null ? '' : lapWords(lap, total);
      lapEl.toggleAttribute('data-practice', practising);
      // br-654o.2.4: the pill itself reads as the last lap.
      box.querySelector<HTMLElement>('.hud-tr')!.toggleAttribute('data-final', !practising && !derby && !s.finished && isFinalLap(lap, total));
      lapEl.dataset.lap = derby || lap === null ? '' : String(lap);
      lapEl.dataset.points = derby ? String(derby.points) : '';
      // Before the race there is no place or lap yet: no empty pill.
      box.querySelector<HTMLElement>('.hud-tr')!.hidden = !practising && (!started || (pos === null && lap === null && !s.finished && !derby));
      const boost = box.querySelector<HTMLElement>('.hud-boost')!;
      boost.hidden = s.boost === undefined || s.boost === null;
      boost.dataset.boost = boost.hidden ? '' : String(s.boost);
      if (!boost.hidden) boost.firstElementChild!.setAttribute('style', `width:${Math.round(Math.max(0, Math.min(1, s.boost! / 255)) * 100)}%`);
      box.classList.toggle('practice', practising);
      // Council review 2026-11-15 (round 2): a held item showed only on the phone, so the room never saw who had what. The
      // tile shows the item a flick will use, and +1 when another waits behind it.
      const itemEl = box.querySelector<HTMLElement>('[data-hud-item]')!;
      itemEl.hidden = !inv;
      if (inv) {
        itemEl.dataset.item = inv[0]!;
        // br-654o.1: and what it does, in a first-timer's words (a race's box is a mystery until it is taken).
        const info = ITEM_INFO[inv[0] as ItemId];
        itemEl.innerHTML = `<span>${info.name}${inv[1] ? ' <b>+1</b>' : ''}</span><small data-hud-item-does>${info.does}</small>`;
      }
      box.querySelector<HTMLElement>('.hud-status')!.innerHTML =
        (state === 'unplugged' ? `<span class="chip chip-warn" data-unplugged>Unplugged ${Math.floor(unplugged! / 1000)}s</span>` : state === 'autopilot' ? '<span class="chip chip-auto">Autopilot</span>' : state === 'reconnecting' ? '<span class="chip chip-warn">Reconnecting…</span>' : '') +
        // Council review round 3: a wedged car sat still with nothing to say so; the sim recovers it itself a few seconds on.
        (started && s.stuck && !s.finished && !practising ? '<span class="chip chip-warn" data-stuck>Stuck? Tap ↺</span>' : '') +
        (started && endsIn !== null && !s.finished && !practising ? `<span class="chip chip-warn" data-race-ends>${endsInWords(endsIn / 1000, false)}</span>` : '') +
        (started && waits && !s.finished && !practising ? `<span class="chip" data-race-waits>${CLOCK_WAITS_SHORT}</span>` : '') +
        (started && derbyLeft !== null ? `<span class="chip" data-derby-left>${clock(derbyLeft)} left</span>` : '');
      const derbyEl = box.querySelector<HTMLElement>('[data-derby]')!;
      derbyEl.hidden = !health;
      if (health) {
        const fig = derbyEl.querySelector<HTMLElement>('[data-derby-car]')!;
        const hk = health.join(',');
        if (fig.dataset.key !== hk) {
          fig.innerHTML = carDiagram(health, fig.dataset.key ? fig.dataset.key.split(',').map(Number) : null);
          fig.dataset.key = hk;
        }
        const hitEl = derbyEl.querySelector<HTMLElement>('[data-derby-hit]')!;
        hitEl.hidden = !hitShown;
        if (hit && hitShown && hitEl.dataset.key !== hitKey) {
          hitEl.dataset.key = hitKey;
          hitEl.dataset.what = String(hit.what);
          hitEl.textContent = derbyHitText(hit.points, hit.what);
          hitEl.classList.remove('pop');
          void hitEl.offsetWidth;
          hitEl.classList.add('pop');
        }
      }
      const gapEl = box.querySelector<HTMLElement>('[data-gap]')!;
      gapEl.hidden = !gap || practising;
      gapEl.textContent = gap;
      gapEl.dataset.m = s.gap ? String(s.gap.m) : '';
      gapEl.dataset.ahead = s.gap ? String(s.gap.ahead) : '';
      const planEl = box.querySelector<HTMLElement>('[data-race-plan]')!;
      planEl.hidden = !plan;
      planEl.textContent = plan;
      // The race call is written here and put up by `settle` below, once its place is clear.
      const callEl = box.querySelector<HTMLElement>('[data-race-call]')!;
      const callKey = call ? `${call.tone}:${call.text}:${call.sub}` : '';
      const callWas = callEl.dataset.key ?? '';
      callEl.hidden = !call;
      callEl.style.visibility = 'hidden';
      if (call && callWas !== callKey) {
        callEl.dataset.tone = call.tone;
        callEl.firstElementChild!.textContent = call.text;
        callEl.lastElementChild!.textContent = call.sub;
      }
      callEl.dataset.key = callKey;
      const meEl = box.querySelector<HTMLElement>('[data-me]')!;
      meEl.hidden = !me;
      if (me && meEl.dataset.key !== meKey) {
        meEl.dataset.outcome = me.outcome;
        meEl.dataset.car = String(me.car);
        meEl.style.background = me.fill;
        meEl.style.color = me.ink;
        meEl.style.setProperty('--chars', String(Math.max(6, me.text.length, Math.ceil(me.sub.length * 0.5))));
        meEl.firstElementChild!.textContent = me.text;
        meEl.lastElementChild!.textContent = me.sub;
        meEl.classList.remove('pop');
        void meEl.offsetWidth;
        meEl.classList.add('pop');
      }
      meEl.dataset.key = meKey;
      const guideEl = box.querySelector<HTMLElement>('[data-guide]')!;
      guideEl.hidden = !guide;
      if (guide?.fork) {
        const f = guide.fork;
        const way = (which: 'branch' | 'road', at: 'left' | 'right') =>
          `<div class="g-way g-${at}" data-way="${which}"${f.shorter === which ? ' data-shorter' : ''}>${UP_ARROW}<span><b class="display">${esc(which === 'branch' ? f.branch : f.road)}</b><small>${esc(which === 'branch' ? f.branchSub : f.roadSub)}</small></span></div>`;
        const fresh = guideEl.dataset.guide !== `fork:${f.fork}`;
        guideEl.dataset.guide = `fork:${f.fork}`;
        guideEl.dataset.side = f.side;
        guideEl.dataset.ahead = String(Math.round(f.aheadM));
        guideEl.innerHTML = `${way(f.side === 'left' ? 'branch' : 'road', 'left')}<div class="g-mid"><b class="display">Fork</b><small>${f.aheadM > 0 ? `${Math.ceil(f.aheadM / 10) * 10} m` : 'now'}</small></div>${way(f.side === 'right' ? 'branch' : 'road', 'right')}`;
        if (fresh) {
          guideEl.classList.remove('pop');
          void guideEl.offsetWidth;
          guideEl.classList.add('pop');
          // The signs are rebuilt on every repaint: the class comes off once they have popped, or each rebuild pops
          // them again from nothing (seen as a tile with no signs in a still taken just after a repaint).
          window.setTimeout(() => guideEl.classList.remove('pop'), 400);
        }
      } else if (guide?.gate) {
        const g = guide.gate;
        const deg = Math.round((g.bearing * 180) / Math.PI);
        guideEl.dataset.guide = 'gate';
        guideEl.dataset.bearing = String(deg);
        guideEl.dataset.back = backS === null ? '' : String(backS);
        guideEl.innerHTML = `<div class="g-gate"><i class="g-arrow" style="transform:rotate(${deg}deg)">${UP_ARROW}</i><span><b class="display">${MISSED_GATE_TV}</b><small>${esc(missedGateWay(g.bearing, g.m))}</small>${backS === null ? '' : `<small class="g-back">${backS > 0 ? `Or keep driving: back on the road in <b class="cd">${backS}</b> s` : 'Press go: back on the road'}</small>`}</span></div>`;
      } else guideEl.dataset.guide = '';
      // The first-drive prompt (C06): the next control in the sky below the HUD, above the cars and road.
      const pr = box.querySelector<HTMLElement>('[data-prompt]')!;
      const covered = !!s.finished || (s.wreckMs !== undefined && s.wreckMs !== null && s.wreckMs > 0) || endsIn !== null;
      const prompt = started && !covered ? s.prompt : null;
      pr.hidden = !prompt && !held;
      pr.classList.toggle('card', held);
      pr.classList.toggle('quiet', quiet && !held);
      pr.dataset.card = held ? 'identify' : '';
      pr.innerHTML = held ? controlsCard(src!, controlsData(), { compact: true }) : prompt ? promptHtml(prompt, src, controlsData()) : '';
      const centre = box.querySelector<HTMLElement>('.hud-centre')!;
      centre.hidden = !(s.wreckMs !== undefined && s.wreckMs !== null && s.wreckMs > 0);
      if (!centre.hidden) {
        // br-ennm (docs/copy/australianisms.md): a car off the course is out past whoop whoop, with the plain words beside it.
        const oob = s.wreckWhy === 'outOfBounds';
        box.querySelector('.wreck-word')!.textContent = oob ? 'Out past whoop whoop!' : s.wreckWhy === 'recover' ? 'Back on the road' : 'Wrecked!';
        // br-bhkz.2: whose hit it was (owner 2026-11-17: "I seemed to die more somehow"): a seat by number and name, a bot
        // by the number the world gives it (after every seat's).
        const by = s.wreckBy ?? null;
        const bySeat = by === null ? undefined : room?.seats.find((x) => x.car === by);
        const byBot = by === null || bySeat ? null : numberOfCar(by);
        const who = bySeat ? `#${bySeat.number} ${shortName(bySeat.name || 'Player')}` : byBot !== null ? `Bot #${byBot}` : null;
        const back = box.querySelector<HTMLElement>('.wreck-back')!;
        back.dataset.by = who ?? '';
        back.replaceChildren();
        if (who) back.append(Object.assign(document.createElement('span'), { className: 'wreck-by', textContent: `by ${who} · ` }));
        back.append(oob ? 'Back onto the track in ' : 'Back in ', Object.assign(document.createElement('b'), { className: 'cd', textContent: String(Math.ceil(s.wreckMs! / 1000)) }), ' s');
      }
      // The seat's finish: a banner with its place and time, held to the end of the race.
      const fin = box.querySelector<HTMLElement>('[data-finished]')!;
      fin.hidden = !(started && s.finished);
      if (!fin.hidden) {
        const [n, suf] = pos === null ? ['', ''] : ordinal(pos);
        box.querySelector<HTMLElement>('[data-finish-line]')!.innerHTML = `${pos === null ? '' : `<b>${n}<sup>${suf}</sup></b>`}${s.finishMs == null ? '' : `<span>${raceTime(s.finishMs)}</span>`}`;
      }

      // br-654o.1.2.3: everything the tile says is now written; `settle` gives each kind its place. It walks TILE_SAYS,
      // loudest first: a kind keeps its box if that is clear of every louder one kept so far, else it does what the
      // table says it does when it loses (shrink, wait, step down to the caption, not be drawn).
      const kept: Rect[] = [];
      const said: Said[] = [];
      const clear = (b: Rect) => !kept.some((o) => overlaps(b, o, 2));
      const note = (kind: SaysKind, el: HTMLElement, b: Rect, drawn: boolean, form = '') =>
        said.push({ tile: r.seat, kind, rect: b.map((n) => Math.round(n)) as Rect, drawn, form, text: (el.textContent ?? '').replace(/\s+/g, ' ').trim() });
      // The tile's own furniture is never spoken over: the derby's car and points, and (for the fork's distance, which
      // sits in the name row between them) the name and the place pill.
      for (const el of box.querySelectorAll<HTMLElement>('[data-derby]')) if (el.offsetWidth && !el.hidden) kept.push(drawnBox(el, box));
      const row = [...box.querySelectorAll<HTMLElement>('.hud-tl, .hud-tr')].filter((el) => el.offsetWidth && !el.hidden).map((el) => drawnBox(el, box));
      const px = hudPx(h);
      // Anything louder than coaching speaking now (a derby hit's points are what the player just did, too).
      let loud = hitShown;
      for (const { kind } of TILE_SAYS) {
        if (kind === 'state') {
          for (const el of [centre, fin]) {
            if (el.hidden) continue;
            const b = drawnBox(el, box);
            kept.push(b);
            note(kind, el, b, true);
          }
        } else if (kind === 'me') {
          meEl.style.top = meEl.style.bottom = '';
          meEl.classList.remove('tight');
          if (meEl.hidden) continue;
          loud = true;
          let b = boxOf(meEl);
          const inWay = kept.filter((o) => overlaps(b, o, 2));
          if (inWay.length) {
            // With the Wrecked or Finished words up it is one line, a little smaller, above them; below them where
            // that would run into the name row.
            meEl.classList.add('tight');
            b = boxOf(meEl);
            meEl.style.bottom = 'auto';
            meEl.style.top = `${Math.min(...inWay.map((o) => o[1])) - (b[3] - b[1]) - px * 0.15}px`;
            b = boxOf(meEl);
            if (!clear(b) || row.some((o) => overlaps(b, o))) {
              meEl.style.top = `${Math.max(...inWay.map((o) => o[3])) + px * 0.25}px`;
              b = boxOf(meEl);
            }
          }
          kept.push(b);
          note(kind, meEl, b, true);
        } else if (kind === 'way') {
          guideEl.classList.remove('quiet');
          const parts = [...guideEl.querySelectorAll<HTMLElement>('.g-way, .g-mid, .g-gate')];
          for (const p of parts) p.style.visibility = '';
          if (guideEl.hidden || !parts.length) continue;
          loud = true;
          const form = parts.some((p) => p.offsetWidth > 0 && !clear(boxOf(p))) ? 'quiet' : '';
          guideEl.classList.toggle('quiet', form === 'quiet');
          for (const p of parts) {
            if (!p.offsetWidth) continue;
            const b = boxOf(p);
            const ok = clear(b) && !(p.classList.contains('g-mid') && row.some((o) => overlaps(b, o)));
            if (ok) kept.push(b);
            else p.style.visibility = 'hidden';
            note(kind, p, b, ok, form);
          }
        } else if (kind === 'banner') {
          if (!cand || !call) continue;
          const c = calls.get(s.seat)!;
          const b = boxOf(callEl);
          if (clear(b)) {
            if (cand.next) putUp(s.seat, c, cand.words, cand.next);
            if (cand.next || callEl.dataset.up !== callKey) {
              callEl.classList.remove('pop');
              void callEl.offsetWidth;
              callEl.classList.add('pop');
            }
            callEl.dataset.up = callKey;
            callEl.style.visibility = '';
            loud = true;
            kept.push(b);
            note(kind, callEl, b, true);
          } else {
            // It waits for its place. One that was up steps down and comes back for the rest of its time if it is
            // still news then.
            if (!cand.next && c.now) {
              c.waiting.push({ words: c.now.words, at: c.now.made, left: Math.max(0, c.now.until - performance.now()) });
              c.now = null;
            }
            callEl.hidden = true;
            callEl.dataset.up = '';
            note(kind, callEl, b, false, 'waiting');
          }
        } else if (kind === 'gap') {
          gapEl.style.visibility = '';
          if (gapEl.hidden) continue;
          const b = drawnBox(gapEl, box);
          const ok = clear(b);
          if (ok) kept.push(b);
          else gapEl.style.visibility = 'hidden';
          note(kind, gapEl, b, ok);
        } else if (kind === 'coach') {
          pr.style.visibility = '';
          if (pr.hidden) continue;
          // Coaching is for a quiet moment: the caption at the foot whenever anything louder speaks.
          if (!held) pr.classList.toggle('quiet', quiet || loud);
          let b = boxOf(pr);
          if (!held && !clear(b) && !pr.classList.contains('quiet')) {
            pr.classList.add('quiet');
            b = boxOf(pr);
          }
          const ok = clear(b);
          if (ok) kept.push(b);
          else pr.style.visibility = 'hidden';
          note(kind, pr, b, ok, held ? 'card' : pr.classList.contains('quiet') ? 'quiet' : '');
        } else {
          // `others`: the tags are placed every frame (`layTags`), clear of what the tile's lanes took and of its rows.
          const [top, bottom] = [box.querySelector<HTMLElement>('.hud-top')!, box.querySelector<HTMLElement>('.hud-bottom')!];
          blockedOf.set(r.seat, [...kept, [0, 0, w, top.offsetTop + top.offsetHeight], [0, bottom.offsetTop, w, h]]);
        }
      }
      saidOf.set(r.seat, said);
    }
    for (const t of [...blockedOf.keys()]) if (!live.has(t)) (blockedOf.delete(t), saidOf.delete(t));
    layTags();
    armCallTimer();
  };

  // Holding Identify is a local input edge, independent of a room or renderer-layout update.
  window.addEventListener('jj-local-controls', paint);
  return {
    place(r, sc) {
      rects = r ?? [];
      scale = sc || 1;
      paint();
    },
    update(r) {
      room = r;
      paint();
    },
    show(on) {
      layer.hidden = !on;
      if (on) paint();
    },
    raceCall(seat, words) {
      const c = calls.get(seat) ?? (calls.set(seat, { now: null, waiting: [] }), calls.get(seat)!);
      const t = performance.now();
      // A louder call cuts in on the one showing; anything else waits its turn (and is dropped if it goes stale). It
      // goes up in this paint if its place is clear (`settle`).
      if (c.now && (t >= c.now.until || RACE_CALL_RANK[words.tone] > RACE_CALL_RANK[c.now.words.tone])) c.now = null;
      c.waiting.push({ words, at: t });
      paint();
    },
    guides(list) {
      guideOf = new Map(list.map((g) => [g.tile, g]));
      paint();
    },
    says(list) {
      const mine = (m: Map<number, CalloutView[]>) => [...m].map(([t, vs]) => `${t}:${vs.filter((v) => v.own).map((v) => `${v.car}:${v.at}`).join()}`).filter((k) => !k.endsWith(':')).join('|');
      const next = new Map<number, CalloutView[]>();
      for (const v of list) (next.get(v.tile) ?? (next.set(v.tile, []), next.get(v.tile)!)).push(v);
      const changed = mine(next) !== mine(viewsOf);
      viewsOf = next;
      // A tile's own call coming or going moves its lanes (a full paint); otherwise only the tags follow their cars.
      if (changed) paint();
      else if (!layer.hidden) layTags();
    },
    saysNow: () => [
      ...[...saidOf].flatMap(([t, list]) => (boxes.get(t)?.hidden === false ? list : [])),
      ...[...tagEls.values()].map((t): Said => ({ tile: t.tile, kind: 'others', rect: [t.x, t.y, t.x + t.w, t.y + t.h].map((n) => Math.round(n)) as Rect, drawn: t.drawn, form: '', text: t.el.textContent ?? '' })),
    ],
    guidesNow: () => [...layer.querySelectorAll<HTMLElement>('[data-guide]:not([hidden])')].filter((e) => !e.closest<HTMLElement>('.hud-tile')!.hidden && e.dataset.guide).map((e) => ({ tile: Number(e.closest<HTMLElement>('.hud-tile')!.dataset.tile), kind: e.dataset.guide === 'gate' ? ('gate' as const) : ('fork' as const), text: (e.textContent ?? '').replace(/\s+/g, ' ').trim() })),
    raceCallsShown: () => callsShown.slice(),
    raceCalls: () => [...calls].flatMap(([seat, c]) => (c.now && performance.now() < c.now.until ? [{ seat, tone: c.now.words.tone, text: c.now.words.text, sub: c.now.words.sub }] : [])),
    identify(seat) {
      if (layer.hidden) return false;
      const tile = [...boxes.keys()].find((t) => seatOf(t)?.seat === seat);
      const box = tile === undefined ? undefined : boxes.get(tile);
      const s = tile === undefined ? undefined : seatOf(tile);
      if (!box || !s) return false;
      box.querySelector('.hud-cooee')?.remove();
      // The accepted Cooee (R99, P1-R06.style; poc/tv .cooee): a high-exposure wash in the seat colour with a hot centre,
      // and "Cooee #N" on a tilted seat-colour slab; fast attack, 1.4 s decay; Reduced holds the label, no flash.
      const c = document.createElement('div');
      c.className = 'hud-cooee';
      const flash = document.createElement('i');
      flash.className = 'flash';
      const label = document.createElement('b');
      label.className = 'display';
      label.textContent = `Cooee #${s.number}`;
      c.append(flash, label);
      box.append(c);
      box.classList.remove('identify');
      void box.offsetWidth; // restart the pulse when it fires again
      box.classList.add('identify');
      setTimeout(() => {
        c.remove();
        box.classList.remove('identify');
      }, 1600);
      return true;
    },
  };
}
