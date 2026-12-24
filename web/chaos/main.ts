/// <reference types="vite/client" />
import { View, type Tile } from './view';
import { openParty } from './room';
import type { Course, Frame, GameEvent, Input, Replay } from './types';

const ui = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const loading = ui('loading');
const call = ui('call');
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
const panels = new Map<number, { root: HTMLElement; name: HTMLElement; stats: HTMLElement }>();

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
  if (!driveKeys.has(e.code)) return;
  e.preventDefault();
  if (!keys.has(e.code)) { keys.add(e.code); send(); }
});
window.addEventListener('keyup', e => { if (keys.delete(e.code)) send(); });
addEventListener('blur', () => { keys.clear(); touch.steer=touch.throttle=0; touch.boost=false; send(); });
ui<HTMLButtonElement>('restart').addEventListener('click', reset);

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

function callout(event: GameEvent, state: Frame) {
  let text = '', suffix = '', priority = 0;
  if (event.kind === 'crash' && event.car === 0) {
    text = event.by === null ? 'STACKED IT' : `${state.names[event.by] ?? 'A rival'} put you in`;
    priority = 4;
  } else if (event.kind === 'crash' && event.by === 0) {
    text = `You sent ${state.names[event.car] ?? 'a rival'} flying`; suffix = '+180 TAKEDOWN'; priority = 4;
  } else if (event.car === 0 && event.kind === 'shortcut') {
    text = 'DIRT CUT'; priority = 2;
  } else if (event.car === 0 && event.kind === 'air') {
    text = 'BIG AIR'; suffix = `+${event.points}`; priority = 2;
  } else if (event.car === 0 && event.kind === 'flip') {
    text = 'FULL SEND'; suffix = `+${event.points} FLIP`; priority = 3;
  } else if (event.car === 0 && event.kind === 'break') {
    text = 'CRATE EXPECTATIONS'; suffix = `+${event.points}`; priority = 1;
  }
  const now=performance.now();
  if (!text || (now<shownUntil && priority<rank)) return;
  call.textContent=text;
  if (suffix) {
    const detail=document.createElement('small');
    detail.textContent=suffix;
    call.append(detail);
  }
  shownUntil=now+(priority===4?2000:1250);
  rank=priority;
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
    ui('speed').textContent=Math.round(Math.hypot(car.vx,car.vz)*3.6).toString();
    ui('lap').textContent=`LAP ${car.lap}`;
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
      root.append(name, stats);
      ui('hud').append(root);
      panels.set(tile.car, panel = { root, name, stats });
    }
    const car = state.cars[tile.car]!;
    const { x, y, w, h } = tile;
    panel.root.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
    panel.name.style.color = state.drivers[tile.car] ? `rgb(${state.drivers[tile.car]!.rgb.join(' ')})` : '';
    panel.name.textContent = state.names[tile.car] ?? 'Keyboard';
    panel.stats.textContent = `LAP ${car.lap} · ${car.score} PTS · ${Math.round(Math.hypot(car.vx, car.vz) * 3.6)} KM/H`;
  }
}

Object.assign(window, { chaos: {
  state: () => frame,
  room: () => party?.inspect(),
  events: () => events.slice(),
  exportReplay: () => new Promise<Replay>(resolve => { resolveReplay=resolve; worker.postMessage({ export: true }); }),
  playReplay: (playback: Replay) => worker.postMessage({ playback }),
} });
