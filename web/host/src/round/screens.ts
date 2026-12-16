// The host's round screens over the world (P1-G01 wiring, P1-R07 look): Lobby (no cars, R110: the join QR with the room
// code, every player's card with their Ready state, Start race), the 3-2-1-GO countdown, the per-tile HUD while racing
// and Round complete (the reel's slot, every placing, the join QR, the next round's timer). Built to the accepted POC
// (art/ui/accepted/2026-10-07/poc/tv: Lobby br-dim.6, Round complete br-dim.7, Per-tile HUD, Countdown R99). Driven by the
// worker's room view (`SimClient.onRoom`). Any N, any aspect: the roster and the placings pick the richest card tier that
// stays legible and never cap, scroll or page (fit.ts). Copy says room and round, never game (R112).
import { set as setRule } from './rules';
import { DERBY_TIPS } from '../../../shared/src/derby';
import { racePlan } from '../../../shared/src/race';
import { AUTOPILOT_BOTS_RULE, AUTOPILOT_RULE, AUTOPILOT_WORDS, BOTS_RULE, awardWords, finishTime, placeOrDash, type ResultRow } from '../../../shared/src/results';
import roster from '../../../shared/src/roster.json' with { type: 'json' };
import { controlsCard, installBrushSkins, paintKit, paperQrCard, paperQrSvg, tokenData } from '../../../shared/ui';
import { controlsData, localView, sourceOf } from '../input/controls-data';
import type { RoomView } from '../worker/client';
import type { SimInput } from '../worker/messages';
import { onProfileChange, screenScale } from '../layout/profile';
import { esc, raceTime, secs, shortName } from './format';
import { bestLaps, currentKey, keepCurrent, kept, keyOf, noteLaps } from './favourites';
import type { PathStats } from '../../../shared/transport/stats';
import { type Chrome, type HostStats, HELP, SKILLS, botNumber, botRows, mountChrome } from './chrome';
import { fitGrid, type Fit, type Tier } from './fit';
import { mountHud, type Hud } from './hud';
import { mountArrivals } from './arrivals';
import './round.css';

export interface RoundClient {
  onRoom: (room: RoomView) => void;
  room: RoomView | null;
  input(input: SimInput): void;
}

export interface RoundScreens {
  hud: Hud;
  /** The footer, host menu and diagnostics (R96/R97). */
  chrome: Chrome;
  /** Feed the renderer's layout callback: tile rects in device px and device px per CSS px. */
  place(rects: { seat: number; x: number; y: number; w: number; h: number }[] | null, scale: number): void;
  /** Test/dev: render a room view directly. */
  show(room: RoomView): void;
  /** The round-complete presentation slot, plus a refit after Hide replay changes the available standings area. */
  replaySlot(): HTMLElement | null;
  refit(): void;
}

// Card tiers, richest first (CSS px at 1080p; scaled by k). The last has no floor: below the legible size it is still drawn.
// The full tier's floor sets its text where the name tier's floor does (~22.5 px: 384/17 against 270/12; it was 400, which
// cost 32 seats on a 1080p TV their state words by 16 px of roster width, council review 2026-11-15).
const LOBBY: Tier[] = [
  { id: 'full', minW: 384, minH: 56, maxW: 560, maxH: 100, em: 17 },
  { id: 'name', minW: 270, minH: 44, maxW: 460, maxH: 84, em: 12 },
  { id: 'seat', minW: 120, minH: 40, maxW: 220, maxH: 72, em: 5.6 },
  { id: 'num', minW: 70, minH: 34, maxW: 140, maxH: 64, em: 3.8 },
  { id: 'tiny', minW: 0, minH: 0, maxW: 140, maxH: 64, em: 3.8 },
];
// br-654o.2.7: the players' board on Round complete, richest first: two lines (the place among players, the name and the
// points over the award and how the car finished), one line, the badge with its award, the badge alone.
const AWARDS: Tier[] = [
  { id: 'two', minW: 560, minH: 72, maxW: 1400, maxH: 112, em: 27 },
  { id: 'one', minW: 430, minH: 34, maxW: 1400, maxH: 64, em: 25 },
  { id: 'seat', minW: 190, minH: 34, maxW: 1400, maxH: 56, em: 12 },
  { id: 'num', minW: 0, minH: 0, maxW: 1400, maxH: 56, em: 4.2 },
];
const PLACINGS: Tier[] = [
  { id: 'row', minW: 320, minH: 52, maxW: 1400, maxH: 84, em: 15 },
  { id: 'name', minW: 230, minH: 40, maxW: 1400, maxH: 72, em: 11.5 },
  { id: 'seat', minW: 130, minH: 36, maxW: 1400, maxH: 64, em: 6.5 },
  { id: 'num', minW: 80, minH: 32, maxW: 1400, maxH: 64, em: 4.2 },
  { id: 'tiny', minW: 0, minH: 0, maxW: 1400, maxH: 64, em: 4.2 },
];

/** One screen scale for every px in the design (TV px at 1080p): the display's profile decides (layout/profile.ts, P1-R08). */
export const screenK = (w = window.innerWidth, h = window.innerHeight): number => screenScale(w, h);

const colourVars = (i: number) => `--b:var(--id-${i % tokenData.seatColors.length});--on:var(--id-${i % tokenData.seatColors.length}-on)`;
const nameOf = (s: RoomView['seats'][number]) => s.name || (s.local ? 'Host keys' : 'Player');
/** "12s", "3m 05s": how long a pad has been unplugged (R119). */
const unpluggedFor = (ms: number): string => (ms < 60_000 ? `${Math.floor(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m ${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}s`);
type LobbyState = 'ready' | 'choosing' | 'picked' | 'away';
/** Ready; a car picked and the picker closed; away; else still choosing (no pick yet, or the picker is open). */
const stateOf = (s: RoomView['seats'][number]): LobbyState => (s.presence === 'Left' || (s.unpluggedMs ?? null) !== null ? 'away' : s.ready ? 'ready' : s.vehicle && !s.choosing ? 'picked' : 'choosing');
const LABEL = { ready: 'Ready', choosing: 'Choosing car…', picked: 'Picked', away: 'Away' } as const;
const CAR_NAMES = new Map((roster.cars as Array<{ id: string; name: string }>).map((c) => [c.id, c.name]));
const carName = (id: string) => CAR_NAMES.get(id) ?? id.replace(/-/g, ' ').replace(/^./, (ch) => ch.toUpperCase());
/** What the card says: the car's name once it is picked (a roster id the host doesn't know shows tidied up), and the car
 *  under the picker while the seat is still choosing (council review 2026-11-15: a host pad's picker sits in the controls
 *  strip, which scrolls out of reach past two host seats and no pad can scroll it, so the seat's own card says it). */
const labelOf = (st: LobbyState, s: RoomView['seats'][number]): string => {
  if (st === 'away' && (s.unpluggedMs ?? null) !== null) return `Unplugged ${unpluggedFor(s.unpluggedMs!)}`;
  if (st === 'choosing' && s.vehicle) return `‹ ${carName(s.vehicle)} ›`;
  if (st !== 'picked' || !s.vehicle) return LABEL[st];
  return carName(s.vehicle);
};
/** The state in words for a title or an aria-label ("Choosing Hawk Dash" rather than the picker's arrows). */
const sayOf = (st: LobbyState, s: RoomView['seats'][number]): string => (st === 'choosing' && s.vehicle ? `Choosing ${carName(s.vehicle)}` : labelOf(st, s));
/** Council review 2026-11-15: "Everyone ready starts on its own" never said who it was waiting for, so an unplugged pad or a
 *  phone that stopped readying stalled the lobby with no clue. The first seat holding the start (a seat that left holds
 *  nothing) and how many more; every card still shows its own state. */
const waitingFor = (seats: RoomView['seats']): string => {
  const held = seats.filter((s) => s.presence !== 'Left' && !s.ready).sort((a, b) => a.number - b.number);
  const first = held[0];
  if (!first) return '';
  const why = (first.unpluggedMs ?? null) !== null ? ' (unplugged)' : '';
  return `Waiting for #${first.number} ${shortName(nameOf(first))}${why}${held.length > 1 ? ` + ${held.length - 1} more` : ''}`;
};
const ORD = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
/** Council review 2026-11-15: back in the lobby the room's running points vanished, so nothing said who was ahead or why to
 *  play another round. Once a round has counted, each card carries its seat's points and place, and the head names the
 *  leader (a leader who left keeps their row in the standings but has no card, so the line names who is here). */
const standingsOf = (room: RoomView) => new Map((room.standings ?? []).map((r) => [r.seat, r]));
const leaderLine = (room: RoomView): string => {
  const table = standingsOf(room);
  if (!table.size) return '';
  const here = room.seats.filter((s) => s.presence !== 'Left' && table.has(s.seat));
  const top = Math.min(...here.map((s) => table.get(s.seat)!.place));
  const leaders = here.filter((s) => table.get(s.seat)!.place === top).sort((a, b) => a.number - b.number);
  if (!leaders.length) return '';
  const who = leaders.map((s) => `#${s.number} ${shortName(nameOf(s))}`).join(' & ');
  const pts = table.get(leaders[0]!.seat)!.points;
  return `${room.round ? `After round ${room.round}: ` : ''}${who} ${leaders.length > 1 ? 'lead' : 'leads'} on ${pts} pts`;
};

export interface JoinInfo {
  code: string;
  joinUrl: string;
  /** Selected path per endpoint for the diagnostics overlay (`HostHub.paths()`). */
  paths?: () => Promise<Record<string, PathStats | null>>;
  /** Ends the room on the network side (`HostHub.end()`) when the host disbands it. */
  onDisband?: () => void;
  /** The host's frame time and host pads' input age for diagnostics. */
  hostStats?: () => Promise<HostStats>;
  controllers?: HTMLElement;
  localChoose?: (source: number, vehicle: string, open: boolean) => void;
  localReady?: (source: number) => void;
}

/** The lobby's laps (council review round 3: it promised the last map's 5 and the race ran 3): the next race's number, "(auto)"
 *  when the track's length chose it, and no number until that track is ready. */
const lapsHint = (room: RoomView): string => {
  const n = room.nextLaps ?? (room.lapsAuto ? null : room.laps);
  if (n == null) return 'laps to suit the track';
  return `${n} lap${n === 1 ? '' : 's'}${room.lapsAuto ? ' (auto)' : ''}`;
};

/** A derby round's length for the lobby hint: whole minutes, or seconds under one. */
const derbyLength = (ms: number) => (ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 1000)} s`);

export function mountRoundScreens(client: RoundClient, join: JoinInfo): RoundScreens {
  const root = document.createElement('div');
  root.className = 'jj-round';
  // On the body, not in #app: #app is fixed (its own stacking context), and the round screens sit above the host's
  // input drawer and the grid's join chip. The HUD layer sits under the screens.
  document.body.append(root);
  // HUD badges inherit the same rebuilt brush masks as lobby and results after profile/resize changes.
  const hud = mountHud(root, screenK);
  const screen = document.createElement('div');
  screen.className = 'jj-screen';
  root.append(screen);

  let shown = '';
  let lastRoom: RoomView | null = null;
  let relayout: (() => void) | null = null;
  let resultsObserver: ResizeObserver | null = null;
  let lastPhase: RoomView['phase'] | null = null;
  let goTimer = 0;

  const applyK = () => {
    const k = screenK();
    root.style.setProperty('--rk', String(k));
    document.documentElement.style.setProperty('--rk', String(k));
    installBrushSkins(root, { stroke: Math.max(1.5, 3 * k) });
  };
  applyK();

  const domain = join.joinUrl ? new URL(join.joinUrl).host : '';
  const chrome = mountChrome(root, { code: join.code, domain, joinUrl: join.joinUrl, input: (i) => client.input(i), paths: join.paths, onDisband: join.onDisband, hostStats: join.hostStats, controllers: join.controllers }, paintKit);
  /** The join QR card sized to whole device pixels per module (never under `minPx` CSS px per module: the bead's 4 px at 1080p). */
  const qrCard = (maxPx: number) => {
    const modules = paperQrSvg(join.joinUrl).modules;
    const dpr = window.devicePixelRatio || 1;
    const k = screenK();
    const minPx = Math.max(4, Math.round(5 * k));
    const d = Math.max(minPx * dpr, Math.floor((maxPx / modules) * dpr)) / dpr;
    return paperQrCard({ url: join.joinUrl, code: join.code, domain, size: Math.round(d * modules * dpr) / dpr });
  };

  const applyFit = (box: HTMLElement, f: Fit, gap: number, fluid = false) => {
    box.dataset.tier = f.tier.id;
    box.dataset.cols = String(f.cols);
    box.dataset.rows = String(f.rows);
    box.style.cssText = `grid-template-columns:repeat(${f.cols},${fluid ? 'minmax(0,1fr)' : `${f.cw}px`});grid-template-rows:repeat(${f.rows},${f.ch}px);gap:${gap}px;--fs:${f.fs}px`;
  };

  // ---------- Lobby controls cards (P1-C14) ----------
  // A pad, wheel or key cluster that claimed a seat gets a card for its kind under the roster: its own glyphs, two sticks and
  // Identify/READY. It folds away once the host has seen every control used (the seat's first-drive prompt is over) and with
  // the lobby itself at the countdown; holding the source's Identify shows it again. A phone's seat never gets one.
  let strip = '';
  const stripHtml = (room: RoomView): string => {
    const data = controlsData();
    return [...room.seats]
      .sort((a, b) => a.number - b.number)
      .flatMap((s) => {
        const src = sourceOf(s.localSource);
        if (!src || s.presence === 'Left') return [];
        const held = localView(s.localSource)?.identifyHeld === true;
        // The six controls (steer, go, brake, launch, OI!, cone: no drift since R128).
        const used = (localView(s.localSource)?.used.length ?? 0) >= 6;
        // Where this pick sits in the roster, as the phone's picker says it (br-bwju.9): every option and how many there are.
        const at = roster.cars.findIndex((c) => c.id === s.vehicle);
        const count = `<span class="lb-local-count tnum" data-local-count>${at >= 0 ? `Car ${at + 1} of ${roster.cars.length}` : `${roster.cars.length} cars`}</span>`;
        const badge = `<span class="badge" style="${colourVars(s.colourIndex)}">#${s.number}</span>`;
        const choice = `<div class="lb-local-choice">${badge}<label><span class="lb-sr">Vehicle for #${s.number}</span>${count}<select data-local-vehicle="${s.localSource}" aria-label="Vehicle for #${s.number}">${roster.cars.map((c) => `<option value="${c.id}"${c.id === s.vehicle ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label><button class="btn brush" data-local-use="${s.localSource}">Use vehicle</button><button class="btn brush primary" data-local-ready="${s.localSource}"${!s.vehicle || s.choosing ? ' disabled' : ''}>${s.ready ? 'Ready ✓' : 'Ready'}</button><small>${s.choosing || !s.vehicle ? 'Steer to choose · Ready button to confirm, then Ready again' : 'Vehicle chosen · press Ready when you are'}</small></div>`;
        return ['<div class="lb-cc" data-seat="' + s.seat + '" data-number="' + s.number + '" data-held="' + held + '">' + choice + (!used || held ? controlsCard(src, data, { compact: true }) : '') + '</div>'];
      })
      .join('');
  };
  const paintStrip = (room: RoomView, force = false) => {
    const el = screen.querySelector<HTMLElement>('[data-controls]');
    if (!el) return;
    const html = stripHtml(room);
    if (!force && html === strip) return;
    strip = html;
    el.innerHTML = html;
    paintKit(el);
    el.querySelectorAll<HTMLSelectElement>('[data-local-vehicle]').forEach((select) => select.addEventListener('change', () => join.localChoose?.(Number(select.dataset.localVehicle), select.value, true)));
    el.querySelectorAll<HTMLButtonElement>('[data-local-use]').forEach((button) => button.addEventListener('click', () => {
      const source = Number(button.dataset.localUse);
      const select = el.querySelector<HTMLSelectElement>(`[data-local-vehicle="${source}"]`)!;
      join.localChoose?.(source, select.value, false);
    }));
    el.querySelectorAll<HTMLButtonElement>('[data-local-ready]').forEach((button) => button.addEventListener('click', () => join.localReady?.(Number(button.dataset.localReady))));
    el.hidden = !html;
    relayout?.();
    paintCooees();
  };

  // ---------- Identify in the Lobby (P1-R06) ----------
  // The HUD tiles only show in a race, so in the Lobby an Identify showed nothing on the TV (council review 2026-11-15), just
  // when a couch of pads asks "which one am I?". The seat's roster card (and its controls card) pulse in its colour with
  // "Cooee #N", the race's look. The roster is redrawn on every room change, so a redrawn card picks the pulse up where it
  // was (a negative animation delay) instead of restarting or losing it.
  const COOEE_MS = 1600;
  const cooees = new Map<number, number>();
  const paintCooees = () => {
    const now = performance.now();
    for (const [seat, at] of cooees) if (now - at >= COOEE_MS) cooees.delete(seat);
    for (const el of screen.querySelectorAll<HTMLElement>('.lobby [data-seat]')) {
      const seat = Number(el.dataset.seat);
      const at = cooees.get(seat);
      if (at === undefined) {
        if (el.classList.contains('identify')) {
          el.classList.remove('identify');
          el.querySelector(':scope > .lb-cooee')?.remove();
        }
        continue;
      }
      if (el.classList.contains('identify') && el.dataset.cooeeAt === String(at)) continue;
      el.dataset.cooeeAt = String(at);
      el.style.setProperty('--cooee-delay', `${-(now - at)}ms`);
      el.querySelector(':scope > .lb-cooee')?.remove();
      el.classList.remove('identify');
      void el.offsetWidth; // a second press restarts the pulse
      el.classList.add('identify');
      if (el.classList.contains('lcard')) {
        const label = document.createElement('b');
        label.className = 'lb-cooee display';
        label.textContent = `Cooee #${el.dataset.number}`;
        el.append(label);
      }
    }
  };
  const lobbyIdentify = (seat: number): boolean => {
    if (!screen.querySelector('[data-screen=lobby]')) return false;
    const at = performance.now();
    cooees.set(seat, at);
    paintCooees();
    setTimeout(paintCooees, COOEE_MS + 20);
    return !!screen.querySelector(`.lcard[data-seat="${seat}"]`);
  };
  const raceIdentify = hud.identify;
  hud.identify = (seat) => raceIdentify(seat) || lobbyIdentify(seat);

  // br-m1xe: the lobby says when the next race is a kept track (the host chose it on the Tracks page).
  const nextKept = (room: RoomView) => {
    const fav = room.preparation?.favourite;
    if (!fav) return '';
    const k = kept().find((t) => t.seed === fav.seed && t.recipe === fav.recipe);
    return `<p class="lb-hint lb-kept">Next track: kept ${esc(k?.code ?? 'track')}</p>`;
  };

  // ---------- Lobby ----------
  const lobby = (room: RoomView) => {
    const ready = room.seats.filter((s) => stateOf(s) === 'ready').length;
    const n = room.seats.length;
    // P1-G06: the next round's mode, Race or Derby (applies from the next round; remembered on this device).
    const derby = room.nextMode === 'derby';
    // Ready, presence and unplugged timers change while a host is pressing Start. Keep the shell and
    // its actions mounted throughout the Lobby; rebuilding it between pointerdown and click loses Start.
    const fresh = !screen.querySelector('[data-screen=lobby]');
    if (fresh) screen.innerHTML = `<section class="lobby" data-screen="lobby" data-count="${n}">
      <header class="lb-head"><span class="bn display">Lob<span class="acc">by</span></span>
        <span class="tag"><b data-count-label>${n}</b> in the room · <b data-ready-label>${ready}</b> ready<span data-away-label></span></span>
        <span class="strip">Join → choose your vehicle → Ready</span><span class="strip lb-standings" data-standings hidden></span></header>
      <div class="lb-side"><div class="lb-join"></div>
      <div class="lb-go"><div class="lb-mode" role="group" aria-label="Next round">${(['race', 'derby'] as const).map((m) => `<button class="btn brush${derby === (m === 'derby') ? ' primary' : ''}" type="button" data-act="mode" data-mode="${m}" aria-pressed="${derby === (m === 'derby')}">${m === 'derby' ? 'Derby' : 'Race'}</button>`).join('')}</div>
        <button class="btn brush primary big" data-act="start" type="button" ${n ? '' : 'disabled'}><span data-start-label>${derby ? 'Start derby' : 'Start race'}</span></button>
        <p class="lb-hint" data-start-hint></p><p class="lb-hint lb-waiting" data-waiting hidden></p>
        ${nextKept(room)}<p class="lb-hint lb-pads">Got a pad or keyboard? Press any button to join · Host menu → Controllers</p></div></div>
      <div class="lb-rwrap"><div class="lb-roster" data-players></div><div class="lb-controls" data-controls hidden></div></div></section>`;
    const box = screen.querySelector<HTMLElement>('.lb-roster')!;
    const joinEl = screen.querySelector<HTMLElement>('.lb-join')!;
    if (fresh) joinEl.append(qrCard(Math.min(window.innerHeight * 0.44, 380 * screenK())));
    const joinCard = joinEl.querySelector<HTMLElement>('.qr-card')!;
    screen.querySelector<HTMLElement>('[data-screen=lobby]')!.dataset.count = String(n);
    screen.querySelector('[data-count-label]')!.textContent = String(n);
    screen.querySelector('[data-ready-label]')!.textContent = String(ready);
    // Away seats (left, or a pad unplugged) are counted on their own: in the room, not playing (council review 2026-11-15).
    const away = room.seats.filter((s) => stateOf(s) === 'away').length;
    screen.querySelector('[data-away-label]')!.textContent = away ? ` · ${away} away` : '';
    const start = screen.querySelector<HTMLButtonElement>('[data-act=start]')!;
    start.disabled = n === 0;
    const startText = derby ? 'Start derby' : 'Start race';
    const startLabel = start.querySelector('[data-start-label]')!;
    if (startLabel.textContent !== startText) startLabel.textContent = startText;
    // Bots alone can't start a round (council review 2026-11-15: with only bots Start was greyed and the hint never said why).
    const joinHow = 'Scan to join on your phone, or press a key cluster or pad';
    screen.querySelector('[data-start-hint]')!.textContent = n ? `${room.armed ? `Everyone ready starts the ${derby ? 'derby' : 'race'} on its own` : `Start the ${derby ? 'derby' : 'race'} when everyone's ready`} · ${derby ? `${derbyLength(room.derbyMs ?? 180_000)} in the bowl, most points wins: hit with your nose, side hits score double` : lapsHint(room)}` : botRows(room).length ? `Needs at least one player: bots don't count\n${joinHow}` : joinHow;
    const lead = leaderLine(room);
    const standEl = screen.querySelector<HTMLElement>('[data-standings]')!;
    if (standEl.textContent !== lead) standEl.textContent = lead;
    standEl.hidden = !lead;
    const waiting = waitingFor(room.seats);
    const waitEl = screen.querySelector<HTMLElement>('[data-waiting]')!;
    if (waitEl.textContent !== waiting) waitEl.textContent = waiting;
    waitEl.hidden = !waiting;
    for (const b of screen.querySelectorAll<HTMLButtonElement>('[data-act=mode]')) {
      const selected = b.dataset.mode === (room.nextMode ?? 'race');
      b.classList.toggle('primary', selected);
      b.setAttribute('aria-pressed', String(selected));
    }
    const keptHtml = nextKept(room);
    const keptEl = screen.querySelector('.lb-kept');
    if (!keptHtml) keptEl?.remove();
    else if (keptEl) {
      const template = document.createElement('template');
      template.innerHTML = keptHtml;
      keptEl.textContent = template.content.textContent;
    } else screen.querySelector('[data-start-hint]')!.insertAdjacentHTML('afterend', keptHtml);
    const table = standingsOf(room);
    const cardHtml = (s: RoomView['seats'][number], tier: string) => {
      const st = stateOf(s);
      const row = table.get(s.seat);
      // A seat that joined since the last round has no row yet: it starts on nothing.
      const pts = table.size && (tier === 'full' || tier === 'name') ? `<span class="lb-pts tnum" aria-label="${row ? `${ORD(row.place)}, ` : ''}${row?.points ?? 0} points">${tier === 'full' && row ? `<small>${ORD(row.place)}</small> ` : ''}${row?.points ?? 0}<small> pts</small></span>` : '';
      const tick = `<span class="tick ${st}" aria-label="${esc(sayOf(st, s))}">${st === 'ready' ? '✓' : st === 'away' ? '–' : st === 'picked' ? '•' : '…'}</span>`;
      const badge = `<span class="badge" style="${colourVars(s.colourIndex)}">#${s.number}</span>`;
      const nm = `<span class="nm">${esc(shortName(nameOf(s)))}</span>`;
      const chip = `<span class="chip lb-state ${st}" aria-label="${esc(sayOf(st, s))}">${esc(labelOf(st, s))}</span>`;
      // The name tier shows the car being browsed in place of its tick (2026-11-15): the tick alone can't say which car.
      const body =
        tier === 'full' ? `${badge}${nm}${chip}${pts}` : tier === 'name' ? `${badge}${nm}${st === 'choosing' && s.vehicle ? chip : tick}${pts}` : tier === 'seat' ? `${badge}${tick}` : badge;
      return `<div class="lcard ${st}" role="button" tabindex="0" data-seat="${s.seat}" data-number="${s.number}" data-state="${st}" data-ready="${st === 'ready'}" style="--seat:var(--id-${s.colourIndex % tokenData.seatColors.length});--seat-on:var(--id-${s.colourIndex % tokenData.seatColors.length}-on)" title="#${s.number} ${esc(nameOf(s))} · ${esc(sayOf(st, s))} (select to remove)">${body}</div>`;
    };
    const botCardHtml = (b: ReturnType<typeof botRows>[number], tier: string) => {
      const badge = `<span class="badge bot">#${b.number}</span>`;
      const lp = b.assist ? '<span class="mn-lp" aria-label="L-plater">L</span>' : '';
      const label = `Bot · ${SKILLS[b.skill]}${b.assist ? ` · L ${HELP[b.assist]}` : ''}`;
      const body =
        tier === 'full' ? `${badge}<span class="nm">Bot</span>${lp}<span class="chip lb-state">${SKILLS[b.skill]}</span>` : tier === 'name' ? `${badge}<span class="nm">Bot</span>${lp}` : badge;
      return `<div class="lcard bot" data-bot="${b.index}" data-number="${b.number}" title="#${b.number} ${label} (Host menu → Bots)">${body}</div>`;
    };
    relayout = () => {
      const k = screenK();
      const portrait = window.innerWidth / window.innerHeight <= 1.1;
      joinCard.style.setProperty('--qr-size', qrCard(Math.min(window.innerHeight * (portrait ? .18 : .44), 380 * k)).style.getPropertyValue('--qr-size'));
      const gap = 8 * k;
      const tiers = LOBBY.map((t) => ({ ...t, minW: t.minW * k, minH: t.minH * k, maxW: t.maxW * k, maxH: t.maxH * k }));
      // br-8h3u.14: the host's bots line up after the seats, marked as bots (no Ready: they never hold up the start).
      const bots = botRows(room);
      const total = n + bots.length;
      // Council review 2026-11-15 (#12): with 30 host pads the controls cards took their full 45 % of the roster column and
      // 32 seats lost their names. The cards get what the roster's best tier leaves over, and never less than their first
      // row (the rest scrolls, and each seat's card still names the car it is browsing).
      const wrap = box.parentElement!;
      const ctl = wrap.querySelector<HTMLElement>('[data-controls]');
      if (ctl && !ctl.hidden) {
        ctl.style.maxHeight = '';
        const wh = wrap.clientHeight;
        const whole = fitGrid(total, box.clientWidth, wh, gap, tiers, 40 * k);
        const need = whole.rows * whole.tier.minH + (whole.rows - 1) * gap + (parseFloat(getComputedStyle(wrap).rowGap) || 0);
        const firstRow = (ctl.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0;
        ctl.style.maxHeight = `${Math.min(wh * 0.45, Math.max(firstRow, wh - need))}px`;
      }
      const r = box.getBoundingClientRect();
      const f0 = fitGrid(total, r.width, r.height, gap, tiers, 40 * k);
      // Council review 2026-11-15 (sonnet #9): a few cards at their largest stacked in one column and left the middle of the
      // screen empty. At the same card size they spread over every column that fits, balanced so no column is near empty.
      const across = Math.min(Math.max(1, total), Math.max(f0.cols, Math.floor((r.width + gap) / (f0.cw + gap))));
      const rows = Math.ceil(Math.max(1, total) / across);
      const f = { ...f0, rows, cols: Math.ceil(Math.max(1, total) / rows) };
      applyFit(box, f, gap);
      box.className = `lb-roster t-${f.tier.id}`;
      box.innerHTML = room.seats.map((s) => cardHtml(s, f.tier.id)).join('') + bots.map((b) => botCardHtml(b, f.tier.id)).join('');
      paintKit(box);
      paintCooees();
    };
    relayout();
    paintStrip(room, fresh);
    if (!fresh) return;
    paintKit(screen);
    screen.querySelector('[data-act=start]')?.addEventListener('click', () => client.input({ type: 'ui', ui: 'start' }));
    screen.querySelectorAll<HTMLButtonElement>('[data-act=mode]').forEach((b) => b.addEventListener('click', () => setRule((i) => client.input(i), 'mode', b.dataset.mode!)));
    screen.querySelector('[data-act=catch-up]')?.addEventListener('click', () => client.input({ type: 'ui', ui: 'catch-up', on: room.catchUp === false }));
    // Select a card to remove that player (P1-G07): works at every tier, and asks first.
    const pick = (e: Event) => {
      const c = (e.target as HTMLElement).closest<HTMLElement>('.lcard');
      if (c) chrome.askRemove(Number(c.dataset.seat));
    };
    box.addEventListener('click', pick);
    box.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), pick(e)));
  };

  // ---------- Countdown ----------
  const countdown = (room: RoomView) => {
    const prep = room.phase === 'Preparing' || room.remainingMs === null;
    const n = secs(room.remainingMs);
    const word = prep ? 'Get set…' : String(n);
    // br-bhkz.2: a derby's countdown says how to win (owner 2026-11-17: the winning strategy wasn't clear).
    const derby = room.mode === 'derby';
    const key = `cd:${word}:${derby}:${room.laps}`;
    if (shown === key) return;
    shown = key;
    relayout = null;
    // br-654o.2.1: a race's countdown says the race in one line (each tile says it too, for a player watching their own).
    const tips = derby ? `<ul class="cd-tips" data-derby-tips>${DERBY_TIPS.map((t) => `<li>${t}</li>`).join('')}</ul>` : room.laps > 0 ? `<ul class="cd-tips" data-race-plan><li>${racePlan(room.laps)}</li></ul>` : '';
    screen.innerHTML = `<div class="countdown ${prep ? 'prep' : ''}" data-screen="countdown" data-count="${prep ? '' : n}"><span class="display cd-num" key="${word}">${word}</span>${tips}</div>`;
  };
  const go = () => {
    shown = 'go';
    relayout = null;
    screen.innerHTML = `<div class="countdown" data-screen="countdown" data-count="GO"><span class="display cd-num go">GO!</span></div>`;
    clearTimeout(goTimer);
    goTimer = window.setTimeout(() => {
      if (shown === 'go') screen.replaceChildren();
    }, 900);
  };

  // ---------- Between rounds (br-qw28, R125) ----------
  // The vote on the results screen: three cards with their tallies, the leader lit while it's open, the result once it's
  // closed. The host taps one to choose instead (tap it again to go back to the vote).
  const CHOICES = [
    ['rematch', 'Rematch', 'Same track'],
    ['new', 'New track', 'Same style'],
    ['surprise', 'Surprise me', 'Any style'],
  ] as const;
  // Council review round 3 (#8): a derby next is in an arena, not on a track (a derby's arena has no biome style).
  const ARENA_CHOICES: Record<(typeof CHOICES)[number][0], readonly [string, string]> = {
    rematch: ['Rematch', 'Same arena'],
    new: ['New arena', 'A fresh bowl'],
    surprise: ['Surprise me', 'Any arena'],
  };
  const arenaNext = () => lastRoom?.nextMode === 'derby';
  const choiceWords = (k: (typeof CHOICES)[number][0]): readonly [string, string] => {
    if (arenaNext()) return ARENA_CHOICES[k];
    const [, title, sub] = CHOICES.find(([c]) => c === k)!;
    return [title, sub];
  };
  const choiceName = (c: string | null | undefined) => {
    const k = CHOICES.find(([key]) => key === c)?.[0] ?? 'rematch';
    return choiceWords(k)[0];
  };
  // The room view's times are as of its last change: the seconds count down here between updates.
  let roomAt = performance.now();
  const left = (ms: number | null) => (ms == null ? null : Math.max(0, ms - (performance.now() - roomAt)));
  let voteTimer = 0;
  // Built once per results screen; afterwards only its words, counts and states change, so a press on a card is never
  // lost to a redraw (the seconds tick four times a second).
  const paintVote = (room: RoomView) => {
    const el = screen.querySelector<HTMLElement>('[data-vote]');
    if (!el) return;
    clearTimeout(voteTimer);
    const b = room.between;
    if (b?.active && !b.decided) voteTimer = window.setTimeout(() => lastRoom && paintVote(lastRoom), 250);
    if (!b) {
      el.innerHTML = `<span class="tag next" data-next>Next race in ${secs(room.remainingMs)} s</span>`;
      return;
    }
    if (!el.querySelector('.vcards')) {
      el.innerHTML = `<div class="vhead" data-vote-head></div><div class="vcards">${CHOICES.map(([k]) => `<button class="vcard" type="button" data-act="next-track" data-choice="${k}" aria-pressed="false">
        <b data-choice-title></b><small data-choice-sub></small><span class="vn" data-votes="${k}">0</span></button>`).join('')}</div><div class="vfoot"></div>`;
      paintKit(el);
    }
    // The cards' words follow the next round's mode: the host can switch Race/Derby here (council review round 3, #8).
    el.setAttribute('aria-label', arenaNext() ? 'Next arena' : 'Next track');
    for (const [k] of CHOICES) {
      const [title, sub] = choiceWords(k);
      const card = el.querySelector<HTMLElement>(`[data-choice=${k}]`)!;
      const t = card.querySelector<HTMLElement>('[data-choice-title]')!;
      const u = card.querySelector<HTMLElement>('[data-choice-sub]')!;
      if (t.textContent !== title) t.textContent = title;
      if (u.textContent !== sub) u.textContent = sub;
    }
    paintMode(room);
    const head = b.decided
      ? `Next: <b>${choiceName(b.decided)}</b>`
      : b.voteOpen
        ? `Vote on your phone · <b>${secs(left(b.voteLeftMs))} s</b>`
        : `Get your phone out: the vote opens in ${secs(left(b.resultsLeftMs))} s`;
    const headEl = el.querySelector<HTMLElement>('[data-vote-head]')!;
    if (headEl.innerHTML !== head) headEl.innerHTML = head;
    // The card that will win: the result, else the host's pick, else the vote's leader.
    const winning = b.decided ?? b.hostChoice ?? (b.voteOpen ? b.leading : null);
    for (const [k] of CHOICES) {
      const card = el.querySelector<HTMLElement>(`[data-choice=${k}]`)!;
      const n = String(b.votes[k]);
      const count = card.querySelector<HTMLElement>('[data-votes]')!;
      if (count.textContent !== n) count.textContent = n;
      card.classList.toggle('lead', winning === k);
      card.classList.toggle('host', b.hostChoice === k);
      card.setAttribute('aria-pressed', String(b.hostChoice === k));
    }
    const foot = b.hostChoice ? `Host's pick · ${choiceName(b.hostChoice)} (tap again for the vote)` : `Most votes wins · a tie is a new ${arenaNext() ? 'arena' : 'track'} · host: tap to choose`;
    const footEl = el.querySelector<HTMLElement>('.vfoot')!;
    if (footEl.textContent !== foot) footEl.textContent = foot;
  };
  // Round complete's Race/Derby switch for the next round (council review round 3, #8: after a derby nothing on the screen
  // went back to racing; the switch was only in the Lobby and the Host menu).
  const paintMode = (room: RoomView) => {
    const next = room.nextMode ?? 'race';
    for (const b of screen.querySelectorAll<HTMLButtonElement>('[data-screen=results] [data-act=mode]')) {
      const on = b.dataset.mode === next;
      b.classList.toggle('primary', on);
      b.setAttribute('aria-pressed', String(on));
    }
  };
  // The flyover: the TV flies along the next track; nothing but a caption over it.
  const flyover = (room: RoomView) => {
    const key = `fly:${room.between?.decided}`;
    if (shown === key) return;
    shown = key;
    relayout = null;
    screen.innerHTML = `<div class="flyover" data-screen="flyover"><span class="fo-tag display">Next: ${esc(choiceName(room.between?.decided))}</span>
      <span class="fo-hint">Any button skips · you can still change car</span>
      <button class="btn brush" type="button" data-act="start">Skip</button></div>`;
    paintKit(screen);
    screen.querySelector('[data-act=start]')?.addEventListener('click', () => client.input({ type: 'ui', ui: 'start' }));
  };

  // br-m1xe: a race's results offer to keep its track (with its share code) and show the track's best lap per car,
  // this round's laps counted in first (once a round). Derbies and authored maps have no kept track.
  let lapsNoted = '';
  const paintKeep = async (room: RoomView) => {
    const keep = screen.querySelector<HTMLElement>('[data-keep]');
    const best = screen.querySelector<HTMLElement>('.rs-best[data-best]');
    if (!keep || !best || room.mode === 'derby') return;
    const now = await currentKey();
    // br-654o.2.7: a race's results hold these two lines' room from their first paint (they fill in a moment later, and
    // the placings above them moved when they did). A round with no generated track to keep gives the room back.
    if (!now) {
      keep.hidden = best.hidden = true;
      return;
    }
    const roundKey = `${now.key}#${room.round}`;
    if (lapsNoted !== roundKey) {
      lapsNoted = roundKey;
      // A seat that never picked drives the roster's first car (the host's default).
      const laps = room.seats
        .filter((s) => (s.lapMs?.length ?? 0) > 0)
        .map((s) => ({ vehicle: s.vehicle ?? room.vehicles?.[0] ?? 'car', ms: Math.min(...s.lapMs!), name: s.name || 'Player' }));
      noteLaps(now.key, laps);
    }
    const isKept = kept().some((k) => keyOf(k) === now.key);
    keep.hidden = false;
    keep.removeAttribute('data-pending');
    const btn = keep.querySelector<HTMLButtonElement>('[data-act=keep]')!;
    btn.disabled = isKept;
    // The button holds its room from the first paint, so it has its brush outline already: new words replace the
    // outline with them (seen in a live room: "Keep this track" as bare text), so it is drawn again after them.
    const words = isKept ? 'Kept ✓' : 'Keep this track';
    if (btn.textContent !== words) {
      btn.textContent = words;
      paintKit(keep);
    }
    keep.querySelector<HTMLElement>('[data-code]')!.textContent = now.code ?? 'tuned generator: kept on this host only';
    const rows = Object.entries(bestLaps(now.key)).sort((a, b) => a[1].ms - b[1].ms);
    // Nobody has a lap here yet (no car finished one): the line gives its room back.
    best.hidden = rows.length === 0;
    best.removeAttribute('data-pending');
    best.innerHTML = rows.length
      ? `<b>Best laps here</b> ${rows.map(([car, l]) => `<span class="bl">${esc(CAR_NAMES.get(car) ?? car)} ${raceTime(l.ms)} <small>${esc(shortName(l.name, 12))}</small></span>`).join(' · ')}`
      : '';
  };

  // ---------- Round complete ----------
  const results = (room: RoomView) => {
    // br-8h3u.14: the race's bots in their places among the seats, marked as bots, with no points. A row's index is its car's
    // slot, so a bot the host removed mid-round still finishes under the number it raced with (it was "#0 Bot").
    const rows = [
      ...(room.results ?? []).map((r) => ({ ...r, bot: false })),
      ...(room.mode === 'derby' ? [] : (room.botResults ?? [])).map((b) => ({ number: b.number || botNumber(room, b.index), name: 'Bot', place: b.place, time_ms: b.timeMs, points: 0, rank: 0, total: 0, award: null, autopilot: false, bot: true })),
    ].sort((a, b) => (a.place || 1e9) - (b.place || 1e9));
    const seatOf = (num: number) => room.seats.find((s) => s.number === num);
    // br-654o.2.7: the players in the order their points follow (their place among the players), each with its award.
    const players: ResultRow[] = [...(room.results ?? [])].sort((a, b) => (a.rank || 1e9) - (b.rank || 1e9) || (a.place || 1e9) - (b.place || 1e9) || a.number - b.number);
    // P1-G06: a derby ranks by raw points; it has no times.
    const derby = room.mode === 'derby';
    // Council review round 3 (#4): between rounds everyone in the room has joined already, so the join QR docks small in the
    // footer as it does in a race (it still opens the big join card) and the placings and the vote get its space. An empty
    // room keeps the big one.
    const docked = room.seats.length > 0;
    // The running total beside this round's points once it differs (council review 2026-11-15, round 2).
    const totalOf = (r: (typeof rows)[number]) => {
      const s = r.bot ? undefined : seatOf(r.number);
      const total = s ? standingsOf(room).get(s.seat)?.points : undefined;
      return total !== undefined && total !== r.points ? total : undefined;
    };
    // Council review round 3 (#4): "+30 · 60 total" took the name's room and cut it to "S": the tiers' width budget counts
    // the total (~5.5 em), so a name keeps ~6 em (a 12-character short name) in the tiers that show one.
    const totalEm = rows.some((r) => totalOf(r) !== undefined) ? 5.5 : 0;
    // br-654o.2.13: a seat the autopilot drove is on the board where its car came, marked, with no points; the head says
    // the rule once.
    const anyBot = rows.some((r) => r.bot);
    const anyAuto = players.some((r) => r.autopilot);
    const rule = anyAuto ? (anyBot ? AUTOPILOT_BOTS_RULE : AUTOPILOT_RULE) : anyBot ? BOTS_RULE : derby ? 'Round points by derby points · an award each' : 'Points by finishing order · an award each';
    screen.innerHTML = `<section class="results${docked ? ' qr-docked' : ''}" data-screen="results" data-count="${rows.length}">
      <div class="rs-reel" data-reel>
        <header class="rs-head"><span class="bn display">${derby ? 'Derby' : 'Round'} ${room.round ?? ''} <span class="acc">complete</span></span>
          <span class="strip">${derby ? 'Most points wins: nose hits, side hits double · same cars, same numbers next round' : 'Vote on your phone for the next track · same cars, same numbers'}</span></header>
        ${players.length ? `<div class="rs-awards" data-awards><div class="ra-head"><b class="display">${players.length === 1 ? 'Your round' : 'Players'}</b><span data-rule>${rule}</span></div><div class="ra-list" data-award-rows></div></div>` : ''}
      </div>
      <div class="rs-side">
        <div class="rs-list" data-results data-count="${rows.length}"></div>
        <div class="rs-foot"><div class="rs-join"></div>
          <div class="rs-acts"><p class="rs-thanks display" data-thanks>Cheers for ${derby ? 'the carnage' : 'racing'}!</p><div class="rs-vote" data-vote role="group" aria-label="Next track"></div>
            <div class="rs-keep" data-keep ${derby ? 'hidden' : 'data-pending'}><button class="btn brush" data-act="keep" type="button">Keep this track</button><span class="rs-code" data-code></span></div>
            <p class="rs-best" data-best ${derby ? 'hidden' : 'data-pending'}>&nbsp;</p>
            <div class="rs-mode" role="group" aria-label="Next round"><span class="rs-mode-k">Next round</span>${(['race', 'derby'] as const).map((m) => `<button class="btn brush" type="button" data-act="mode" data-mode="${m}" aria-pressed="false">${m === 'derby' ? 'Derby' : 'Race'}</button>`).join('')}</div>
            <button class="btn brush primary big" data-act="start" type="button">Start next round now</button>
            <button class="btn brush" data-act="lobby" type="button">Return to lobby</button></div></div>
      </div></section>`;
    const list = screen.querySelector<HTMLElement>('[data-results]')!;
    if (!docked) screen.querySelector<HTMLElement>('.rs-join')!.append(qrCard(Math.min(window.innerHeight * 0.3, 240 * screenK())));
    document.documentElement.toggleAttribute('data-results-qr-docked', docked);
    // A derby row's damage dealt beside the points it earned (council review 2026-11-15: the strip said "201" and the
    // results "+25" with nothing to say they were different scales).
    const dmgOf = (r: (typeof rows)[number]) => {
      const d = seatOf(r.number)?.derby?.points;
      return d === undefined || d === null ? '' : `${Math.round(d)} derby pts`;
    };
    const rowHtml = (r: (typeof rows)[number], tier: string, i: number) => {
      const s = seatOf(r.number);
      const place = r.place || '–';
      const badge = r.bot ? `<span class="badge bot">#${r.number}</span>` : `<span class="badge" style="${colourVars(s?.colourIndex ?? r.number - 1)}">#${r.number}</span>`;
      // The running total beside this round's points once a total differs (council review 2026-11-15, round 2: the
      // results gave no reason to stay for one more; the lobby already keeps the table). The seat tier has no room for it.
      const total = tier === 'row' || tier === 'name' ? totalOf(r) : undefined;
      const pts = `<span class="pts">+${r.points}${total !== undefined ? `<small class="tot"> · ${total} total</small>` : ''}</span>`;
      const nm = `<span class="nm">${esc(shortName(r.name || 'Player', 12))}</span>${r.bot ? '<span class="bot-tag">Bot</span>' : r.autopilot ? `<span class="bot-tag" data-autopilot>${AUTOPILOT_WORDS.name}</span>` : ''}`;
      const body =
        tier === 'row' ? `<span class="pl display">${place}</span>${badge}${nm}<span class="tm">${derby ? dmgOf(r) : raceTime(r.time_ms)}</span>${pts}`
        : tier === 'name' ? `<span class="pl display">${place}</span>${badge}${nm}${pts}`
        : tier === 'seat' ? `<span class="pl display">${place}</span>${badge}${pts}`
        : `<span class="pl display">${place}</span>${badge}`;
      // br-654o.2.7: a player's row wears its seat colour down its edge; a bot's row is plain, so players read at a glance.
      const seatVar = r.bot ? '' : ` style="--seat:var(--id-${(s?.colourIndex ?? r.number - 1) % tokenData.seatColors.length})"`;
      return `<div class="rcard ${i < 3 && r.place ? `top top-${i + 1}` : ''}${r.bot ? ' bot' : ' player'}" data-row${r.bot ? ' data-bot' : ''} data-place="${r.place}" data-number="${r.number}"${seatVar}>${body}</div>`;
    };
    // br-654o.2.7: a player's own line: the place its points follow, who, the points and the room's total, its award
    // from the round, and how it crossed the line (its place among every car when bots raced, its time or derby points).
    let listHtml = '';
    let boardHtml = '';
    const awardHtml = (r: ResultRow, tier: string) => {
      const s = seatOf(r.number);
      const badge = `<span class="badge" style="${colourVars(s?.colourIndex ?? r.number - 1)}">#${r.number}</span>`;
      // A seat nobody drove has no award: its slot says why there are no points.
      const w = r.autopilot ? { name: AUTOPILOT_WORDS.name, detail: AUTOPILOT_WORDS.detail } : r.award ? awardWords(r.award) : null;
      const award = w ? `<span class="ar-award"${r.autopilot ? ' data-autopilot' : r.award!.best ? ' data-title' : ''}><b class="display">${esc(w.name)}</b>${tier === 'seat' ? '' : `<i>${esc(w.detail)}</i>`}</span>` : '<span class="ar-award" data-none></span>';
      if (tier === 'num') return `<div class="acard" data-award-row data-number="${r.number}" data-rank="${r.rank}" title="${esc(w ? `${w.name}: ${w.detail}` : '')}">${badge}</div>`;
      if (tier === 'seat') return `<div class="acard" data-award-row data-number="${r.number}" data-rank="${r.rank}">${badge}${award}</div>`;
      const total = r.total !== r.points ? `<small> · ${r.total} total</small>` : '';
      const over = derby ? dmgOf({ ...r, bot: false }) : `${r.rank !== r.place && r.place ? `${placeOrDash(r.place)} over the line · ` : ''}${r.time_ms === null ? 'out of time' : finishTime(r.time_ms)}`;
      return `<div class="acard${r.rank === 1 ? ' first' : ''}" data-award-row data-number="${r.number}" data-rank="${r.rank}"><span class="ar-rank display">${placeOrDash(r.rank)}</span>${badge}<span class="nm">${esc(shortName(r.name || 'Player', 24))}</span><span class="pts">+${r.points}${total}</span>${award}${tier === 'two' ? `<span class="ar-how">${esc(over)}</span>` : ''}</div>`;
    };
    const fitAwards = (k: number) => {
      const board = screen.querySelector<HTMLElement>('[data-awards]');
      const reel = screen.querySelector<HTMLElement>('.rs-reel');
      if (!board || !reel) return;
      const box = board.querySelector<HTMLElement>('[data-award-rows]')!;
      // Over a replay the board is a strip along the bottom of the panel, as tall as its rows need and never more than
      // two fifths of it; with no replay it has the panel under the heading.
      const over = reel.classList.contains('has-replay');
      const gap = 8 * k;
      // With the panel to itself a few players' cards grow taller, so the panel is not left half empty. Their type stays
      // the size that keeps the award's name whole beside "7th over the line · 1:36.1" (bigger type cut it).
      const roomy = !over && !screen.querySelector('.results.replay-hidden');
      const tiers = AWARDS.map((t) => ({ ...t, minW: t.minW * k, minH: t.minH * k, maxW: t.maxW * k, maxH: (roomy && t.id === 'two' ? 150 : t.maxH) * k }));
      const head = board.querySelector<HTMLElement>('.ra-head')!.offsetHeight + gap;
      // Hide replay gives the replay's room to the placings: the board is then a band across the top.
      const band = !!screen.querySelector('.results.replay-hidden');
      const avail = band ? window.innerHeight * 0.26 - head : over ? reel.clientHeight * 0.4 - head : board.clientHeight - head;
      const f = fitGrid(players.length, box.clientWidth, Math.max(1, avail), gap, tiers, (over || band ? 28 : 36) * k);
      // br-654o.5: a two-line card needs 3.3 em of height for its lines (the badge's row, the gap, the award's) inside its
      // border. fitGrid sizes type for one line (0.42 of the card), so over a replay four players' cards at the tier's
      // 72 px floor got 28 px type and the award and "7th over the line" were cut through the middle (seen at 1080p).
      if (f.tier.id === 'two') f.fs = Math.max(8, Math.min(f.fs, (f.ch - 6 * k) / 3.3));
      applyFit(box, f, gap, true);
      const html = players.map((r) => awardHtml(r, f.tier.id)).join('');
      if (html !== boardHtml) box.innerHTML = boardHtml = html;
      paintKit(box);
      reel.style.setProperty('--board-h', over ? `${board.offsetHeight}px` : '0px');
    };
    relayout = () => {
      const k = screenK();
      fitAwards(k);
      const side = screen.querySelector<HTMLElement>('.rs-side')!;
      // On a short landscape screen (round.css, council review 2026-11-15) the side's list and foot sit in the results grid
      // itself: the QR and actions under the replay, sized to share that column with it.
      const split = getComputedStyle(side).display === 'contents';
      const sideRect = split ? screen.querySelector<HTMLElement>('.rs-reel')!.getBoundingClientRect() : side.getBoundingClientRect();
      const compact = split || (sideRect.width < 560 && sideRect.height < 500);
      side.classList.toggle('compact-foot', compact);
      // The small portrait results region cannot stack a full QR above all its actions and placings.
      // Keep the QR's whole modules and minimum pitch, while using the adjacent column for actions.
      const card = side.querySelector<HTMLElement>('.rs-join .qr-card');
      const desired = split ? Math.min(sideRect.width * .3, window.innerHeight * .34) : compact ? Math.min(sideRect.width * .44, sideRect.height * .52) : Math.min(window.innerHeight * .3, 240 * k);
      card?.style.setProperty('--qr-size', qrCard(desired).style.getPropertyValue('--qr-size'));
      const rect = list.getBoundingClientRect();
      const gap = 6 * k;
      const tiers = PLACINGS.map((t) => ({ ...t, em: t.id === 'row' || t.id === 'name' ? t.em + totalEm : t.em, minW: t.minW * k, minH: t.minH * k, maxW: t.maxW * k, maxH: t.maxH * k }));
      const f = fitGrid(rows.length, rect.width, rect.height, gap, tiers, 34 * k);
      applyFit(list, f, gap, true);
      list.dataset.tier = f.tier.id;
      // br-654o.2.7, br-cjko.1: a refit that changes no row's words keeps the row elements (their sizes follow the grid).
      // They were replaced on every refit, and the foot refits the list a moment after the screen appears: the eye saw
      // the list redrawn, and a test holding a row between two reads held a detached one (its font size read as NaN).
      const html = rows.map((r, i) => rowHtml(r, f.tier.id, i)).join('');
      if (html !== listHtml) list.innerHTML = listHtml = html;
      paintKit(list);
    };
    relayout();
    paintKit(screen);
    paintVote(room);
    void paintKeep(room);
    paintMode(room);
    screen.querySelectorAll<HTMLButtonElement>('.rs-mode [data-act=mode]').forEach((b) => b.addEventListener('click', () => setRule((i) => client.input(i), 'mode', b.dataset.mode!)));
    screen.querySelector('[data-act=keep]')?.addEventListener('click', () => void keepCurrent().then(() => lastRoom && paintKeep(lastRoom)));
    screen.querySelector('[data-act=start]')?.addEventListener('click', () => client.input({ type: 'ui', ui: 'start' }));
    screen.querySelector('[data-act=lobby]')?.addEventListener('click', () => client.input({ type: 'ui', ui: 'end' }));
    screen.querySelector('[data-vote]')?.addEventListener('click', (e) => {
      const c = (e.target as HTMLElement).closest<HTMLElement>('[data-act=next-track]')?.dataset.choice as 'rematch' | 'new' | 'surprise' | undefined;
      if (!c) return;
      client.input({ type: 'ui', ui: `next-track:${lastRoom?.between?.hostChoice === c ? 'vote' : c}` });
    });
    resultsObserver?.disconnect();
    resultsObserver = new ResizeObserver(() => relayout?.());
    resultsObserver.observe(screen.querySelector('.rs-side')!);
    // The foot grows after the first fit (the vote opens, Keep this track and the best laps fill in), which shrinks the list:
    // fit the rows again, or the last rows run under the vote (owner-size TV, 6 racers: rows 5-6 hidden, 2026-11-14).
    resultsObserver.observe(screen.querySelector('.rs-foot')!);
  };

  // br-654o.4: who just walked in, called on the TV (its own surface for journeys and captures, R90).
  const arrivals = mountArrivals();
  (window as unknown as { __jjArrivals: unknown }).__jjArrivals = { shown: arrivals.shown };

  const render = (room: RoomView) => {
    lastRoom = room;
    roomAt = performance.now();
    hud.update(room);
    chrome.update(room);
    arrivals.update(room);
    const phase = room.phase;
    if (phase !== 'Intermission') { resultsObserver?.disconnect(); resultsObserver = null; document.documentElement.removeAttribute('data-results-qr-docked'); }
    const wasCountdown = lastPhase === 'Countdown';
    lastPhase = phase;
    document.documentElement.dataset.jjPhase = phase;
    // The lobby's Race/Derby choice, its hint (laps or derby length) and the results' derby layout are part of what's drawn.
    const key = `${phase}:${room.round}:${JSON.stringify(room.standings ?? [])}:${room.armed}:${room.catchUp}:${room.nextMode}:${room.mode}:${room.derbyMs}:${room.laps}:${room.lapsAuto}:${room.nextLaps}:${JSON.stringify(room.preparation?.favourite ?? null)}:${room.seats.map((s) => `${s.seat}${s.number}${s.name}${s.ready}${s.presence}${s.unpluggedMs == null ? '' : Math.floor(s.unpluggedMs / 1000)}${s.vehicle ?? ''}${s.choosing ? 1 : 0}`).join()}:${JSON.stringify(room.botList?.map((b) => [b.skill, b.assist]) ?? [])}`;
    const racing = phase === 'Running' || phase === 'Finalising' || phase === 'Countdown';
    hud.show(racing);
    if (room.between?.flyoverLeftMs != null) return flyover(room);
    if (phase === 'Countdown' || phase === 'Preparing') return countdown(room);
    if (phase === 'Intermission') {
      // The results screen shows the round's results and nothing of the roster's churn: it is rebuilt only when the results
      // themselves change. Keyed on the seats (ready, presence) it rebuilt every time a phone's heartbeat flapped, which on
      // a slow host replaced the "Start next round now" button faster than a click could find it still.
      const rkey = `${phase}:${room.round}:${room.mode}:${(room.results ?? []).map((r) => `${r.number}:${r.place}:${r.points}:${r.time_ms}:${r.rank}:${r.total}:${r.award?.kind}:${r.award?.value}:${r.autopilot ? 'a' : ''}`).join()}:${JSON.stringify(room.botResults ?? [])}`;
      if (shown === rkey) {
        const next = screen.querySelector('[data-next]');
        if (next) next.textContent = `Next race in ${secs(room.remainingMs)} s`;
        paintVote(room);
        paintMode(room);
        return;
      }
      shown = rkey;
      return results(room);
    }
    if (phase === 'Lobby' || phase === 'Disbanded') {
      if (shown !== key) {
        shown = key;
        lobby(room);
      } else paintStrip(room);
      return;
    }
    // Running and Finalising: the tiles and their HUD are the screen; GO! shows for the first moment of the race.
    if (wasCountdown && phase === 'Running') return go();
    if (shown !== 'go') {
      shown = key;
      relayout = null;
      screen.replaceChildren();
    }
  };

  const reflow = () => {
    applyK();
    relayout?.();
    hud.update(client.room ?? lastRoom!);
  };
  window.addEventListener('resize', () => {
    applyK();
    relayout?.();
  });
  onProfileChange(() => lastRoom && reflow());
  // What a pad or cluster has used, and whether its Identify is down, live on this page rather than in the room view: the lobby's
  // controls cards follow it a few times a second (a room update isn't sent for a stick moving).
  setInterval(() => {
    if (lastRoom?.phase === 'Lobby') paintStrip(lastRoom);
  }, 200);
  client.onRoom = render;
  if (client.room) render(client.room);
  return {
    hud,
    chrome,
    place: (r, s) => hud.place(r, s),
    show: render,
    replaySlot: () => screen.querySelector<HTMLElement>('[data-reel]'),
    refit: () => relayout?.(),
  };
}
