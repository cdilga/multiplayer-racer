/// <reference types="vite/client" />
import { View, type Tile } from './view';
import { openParty } from './room';
import type { Course, Frame, GameEvent, Input, Replay } from './types';

const ui = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const loading = ui('loading');
const call = ui('call');
const fullscreen = ui<HTMLButtonElement>('fullscreen');
const worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
const keys = new Set<string>();
const touch = { steer: 0, throttle: 0, boost: false };
let view: View | undefined;
let frame: Frame | undefined;
let start = performance.now();
let shownUntil = 0;
let rank = 0;
let pending = false;
let keyboardUsed = false;
let party: Awaited<ReturnType<typeof openParty>> | undefined;
const panels = new Map<number, { root: HTMLElement; name: HTMLElement; stats: HTMLElement; call: HTMLElement; until: number; rank: number }>();
const roster: string[] = [];
let board = '';

const driveKeys = new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowLeft','ArrowDown','ArrowRight','ShiftLeft','ShiftRight','Space']);

function send() {
  const held = (...codes: string[]) => codes.some(c => keys.has(c));
  const input: Input = {
    steer: Number(held('KeyA','ArrowLeft')) - Number(held('KeyD','ArrowRight')) || touch.steer,
    throttle: Number(held('KeyW','ArrowUp')) - Number(held('KeyS','ArrowDown')) || touch.throttle,
    boost: held('ShiftLeft','ShiftRight') || touch.boost,
    handbrake: held('Space'),
  };
  keyboardUsed ||= Boolean(input.steer || input.throttle || input.boost);
  worker.postMessage({ input });
}

window.addEventListener('keydown', e => {
  if (e.target === fullscreen && e.code === 'Space') return;
  if (e.code === 'KeyC' && !e.repeat && frame && roster.length) {
    const next = roster[(roster.indexOf(frame.cars[0]!.vehicle) + 1) % roster.length]!;
    worker.postMessage({ vehicle: next });
    say(0, next.replace(/-/g, ' '), '', 3);
    return;
  }
  if (!driveKeys.has(e.code)) return;
  e.preventDefault();
  if (!keys.has(e.code)) { keys.add(e.code); send(); }
});
window.addEventListener('keyup', e => { if (keys.delete(e.code)) send(); });
addEventListener('blur', () => { keys.clear(); touch.steer=touch.throttle=0; touch.boost=false; send(); });
ui<HTMLButtonElement>('restart').addEventListener('click', reset);

if (document.fullscreenEnabled && document.documentElement.requestFullscreen) {
  fullscreen.hidden = false;
  const syncFullscreen = () => {
    fullscreen.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  };
  document.addEventListener('fullscreenchange', syncFullscreen);
  fullscreen.addEventListener('click', async (event) => {
    if (event.detail > 0) fullscreen.blur();
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch { /* The browser can refuse fullscreen. */ }
  });
  syncFullscreen();
}

function stick(id: 'steer' | 'drive') {
  const pad = ui(id);
  let pointer: number | null = null;
  const axis = (delta: number) => Math.abs(delta) < 5 ? 0 : Math.min(1, Math.max(-1, delta/32));
  const move = (e: PointerEvent) => {
    if (pointer !== e.pointerId) return;
    const box=pad.getBoundingClientRect();
    const x=e.clientX-box.left-box.width/2, y=e.clientY-box.top-box.height/2;
    if (id === 'steer') touch.steer=axis(-x);
    else { touch.throttle=axis(-y); touch.boost=x>22; }
    send();
  };
  pad.addEventListener('pointerdown', e => { if (pointer===null) { pointer=e.pointerId; pad.setPointerCapture(pointer); move(e); } });
  pad.addEventListener('pointermove', move);
  const release = (e:PointerEvent) => {
    if (pointer!==e.pointerId) return;
    pointer=null;
    if(id==='steer') touch.steer=0;
    else { touch.throttle=0; touch.boost=false; }
    send();
  };
  pad.addEventListener('pointerup',release);
  pad.addEventListener('lostpointercapture',release);
}
stick('steer');
stick('drive');

function reset() {
  call.replaceChildren();
  rank=0; shownUntil=0;
  worker.postMessage({ reset: true });
  send();
}

/** What this player is told about an event, if anything, and how much it matters. */
function words(me: number, event: GameEvent, state: Frame): [string, string, number] | undefined {
  const { kind, car, by, points, power } = event;
  const them = (i: number) => state.names[i] ?? 'A rival';
  if (car === me) {
    switch (kind) {
      case 'crash': return [by === null ? 'STACKED IT' : `${them(by)} put you in`, '', 5];
      case 'train': return [by === null ? 'Cleaned up by the road train' : `${them(by)} fed you to the road train`, '', 6];
      case 'willy': return [by === null ? 'Into the willy-willy' : `${them(by)} put you in the willy-willy`, '', 4];
      case 'rider': return ['OVER THE BARS', '', 4];
      case 'detach': return ['BITS OFF', '', 2];
      case 'air': return points > 60 ? ['BIG AIR', `+${points}`, 2] : undefined;
      case 'flip': return ['FULL SEND', `+${points} FLIP`, 4];
      case 'shortcut': return ['DIRT CUT', '', 2];
      case 'smash': return power >= 8 ? ['DEMOLITION', `+${points}`, 3] : power >= 3 ? ['SMASHED IT', `+${points}`, 1] : undefined;
    }
  }
  if (by === me) {
    if (kind === 'crash') return [`You put ${them(car)} in`, '+180 TAKEDOWN', 5];
    if (kind === 'train') return [`You fed ${them(car)} to the road train`, '+180', 6];
    if (kind === 'willy') return [`You fed ${them(car)} to the willy-willy`, '', 4];
  }
  return undefined;
}

let shownRank = 0;
/** Big letters in the middle for a lone player; a strip in their own tile when the screen is shared. */
function say(me: number, text: string, suffix: string, priority: number) {
  const now = performance.now();
  const panel = panels.get(me);
  if (!panel && me !== 0) return;
  const target = panel?.call ?? call;
  if (now < (panel?.until ?? shownUntil) && priority < (panel?.rank ?? shownRank)) return;
  target.textContent = text;
  if (suffix) {
    const detail = document.createElement('small');
    detail.textContent = suffix;
    target.append(detail);
  }
  const until = now + (priority >= 4 ? 2000 : 1250);
  if (panel) { panel.until = until; panel.rank = priority; }
  else { shownUntil = until; shownRank = priority; }
}

function callout(event: GameEvent, state: Frame) {
  for (const me of panels.size ? [...panels.keys()] : [0]) {
    const line = words(me, event, state);
    if (line) say(me, ...line);
  }
  // A heartbeat of slow motion when a lone player is in a big one.
  const big = (event.kind === 'crash' || event.kind === 'train') && event.power > 11;
  if (big && !panels.size && (event.car === 0 || event.by === 0)) worker.postMessage({ slow: 650 });
}

function leaderboard(state: Frame) {
  const rows = state.cars.map((car, i) => ({ car, i })).filter(r => r.car.active)
    .sort((a, b) => a.car.place - b.car.place);
  const next = rows.map(({ car, i }) => `${i}:${car.score}`).join();
  if (next === board) return;
  board = next;
  ui('board').replaceChildren(...rows.map(({ car, i }) => {
    const row = document.createElement('li');
    const name = document.createElement('b');
    const score = document.createElement('span');
    name.textContent = state.names[i] ?? `Car ${i + 1}`;
    score.textContent = String(car.score);
    row.classList.toggle('me', i === 0 || i in state.drivers);
    row.append(name, score);
    return row;
  }));
}

const events: { tick: number; event: GameEvent }[] = [];
let resolveReplay: ((data: Replay) => void) | undefined;
worker.onmessage = async ({ data }: MessageEvent<{ course?: Course; frame?: Frame; replay?: Replay }>) => {
  if (data.replay) { resolveReplay?.(data.replay); return; }
  if (data.frame) {
    if (frame && data.frame.tick < frame.tick) events.length=0;
    frame=data.frame;
    party?.update(frame);
    for (const event of frame.events) {
      events.push({ tick: frame.tick, event });
      view?.event(event);
      callout(event,frame);
    }
  }
  if (data.course && !pending) {
    pending=true;
    roster.push(...data.course.vehicles.map(v => v.id));
    const room = ui('join');
    void openParty(worker, room, data.course.spawn.length).then(value => { party = value; }).catch(() => {
      room.textContent = 'Local drive · room server unavailable';
    });
    try {
      view=await View.create(ui('game'),data.course);
      loading.hidden=true;
      requestAnimationFrame(draw);
    } catch (error) {
      loading.textContent='3D renderer could not start.';
      console.error(error);
    }
  }
};
worker.onerror = event => {
  loading.hidden=false;
  loading.textContent='Simulation could not start.';
  console.error(event.message);
};

function draw(now: number) {
  if (frame && view) {
    const tiles = layout(frame);
    view.render(frame, Math.min(0.05, (now - start) / 1000), tiles);
    const solo = tiles.length === 1 && tiles[0]?.car === 0;
    ui('hud').classList.toggle('solo', solo);
    updatePanels(frame, solo ? [] : tiles);
    const car=frame.cars[0]!;
    leaderboard(frame);
    ui('speed').textContent=Math.round(Math.hypot(car.vx,car.vz)*3.6).toString();
    ui('lap').textContent=`LAP ${car.lap} · ${car.place}/${frame.cars.filter(c => c.active).length}`;
    ui('score').textContent=`${car.score} PTS`;
    ui<HTMLMeterElement>('boost').value=car.boost;
    if (now>shownUntil) call.replaceChildren();
  }
  start=now;
  requestAnimationFrame(draw);
}

function layout(state: Frame): Tile[] {
  const cars = Object.keys(state.drivers).map(Number);
  if (!cars.length || keyboardUsed) cars.unshift(0);
  const columns = Math.min(cars.length, Math.ceil(Math.sqrt(cars.length * innerWidth / (innerHeight * 1.65))));
  const rows = Math.ceil(cars.length / columns);
  const top = cars[0] === 0 && cars.length === 1 ? 0 : 64;
  const height = innerHeight - top;
  return cars.map((car, i) => {
    const row = Math.floor(i / columns);
    const col = i % columns;
    const across = Math.min(columns, cars.length - row * columns);
    const x = Math.round(col * innerWidth / across);
    const y = top + Math.round(row * height / rows);
    return { car, x, y, w: Math.round((col + 1) * innerWidth / across) - x,
      h: top + Math.round((row + 1) * height / rows) - y };
  });
}

function updatePanels(state: Frame, tiles: Tile[]) {
  for (const [car, panel] of panels) if (!tiles.some(tile => tile.car === car)) {
    panel.root.remove();
    panels.delete(car);
  }
  for (const tile of tiles) {
    let panel = panels.get(tile.car);
    if (!panel) {
      const root = document.createElement('section');
      const name = document.createElement('b');
      const stats = document.createElement('span');
      root.className = 'tile-hud';
      const line = document.createElement('p');
      root.append(name, stats, line);
      ui('hud').append(root);
      panels.set(tile.car, panel = { root, name, stats, call: line, until: 0, rank: 0 });
    }
    const car = state.cars[tile.car]!;
    const { x, y, w, h } = tile;
    panel.root.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
    panel.name.style.color = state.drivers[tile.car] ? `rgb(${state.drivers[tile.car]!.rgb.join(' ')})` : '';
    panel.name.textContent = state.names[tile.car] ?? 'Keyboard';
    if (performance.now() > panel.until) panel.call.replaceChildren();
    panel.stats.textContent = `${car.place}${['ST','ND','RD'][car.place - 1] ?? 'TH'} · LAP ${car.lap} · ${car.score} PTS · ${Math.round(Math.hypot(car.vx, car.vz) * 3.6)} KM/H`;
  }
}

Object.assign(window, { chaos: {
  state: () => frame,
  room: () => party?.inspect(),
  side: (on: boolean) => { if (view) view.side = on; },
  slow: (ms: number) => worker.postMessage({ slow: ms }),
  place: (...place: [number, number, number, number, number]) => worker.postMessage({ place }),
  vehicle: (vehicle: string) => worker.postMessage({ vehicle }),
  events: () => events.slice(),
  exportReplay: () => new Promise<Replay>(resolve => { resolveReplay=resolve; worker.postMessage({ export: true }); }),
  playReplay: (playback: Replay) => worker.postMessage({ playback }),
} });
