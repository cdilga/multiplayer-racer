import { View } from './view';
import type { Course, Frame, GameEvent, Input, Replay } from './types';
import './style.css';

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

const driveKeys = new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowLeft','ArrowDown','ArrowRight','ShiftLeft','ShiftRight','Space']);

function send() {
  const held = (...codes: string[]) => codes.some(c => keys.has(c));
  const input: Input = {
    steer: Number(held('KeyA','ArrowLeft')) - Number(held('KeyD','ArrowRight')) || touch.steer,
    throttle: Number(held('KeyW','ArrowUp')) - Number(held('KeyS','ArrowDown')) || touch.throttle,
    boost: held('ShiftLeft','ShiftRight') || touch.boost,
    handbrake: held('Space'),
  };
  worker.postMessage({ input });
}

addEventListener('keydown', e => {
  if (!driveKeys.has(e.code)) return;
  e.preventDefault();
  if (!keys.has(e.code)) { keys.add(e.code); send(); }
});
addEventListener('keyup', e => { if (keys.delete(e.code)) send(); });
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
    for (const event of frame.events) {
      events.push({ tick: frame.tick, event });
      view?.event(event);
      callout(event,frame);
    }
  }
  if (data.course && !pending) {
    pending=true;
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
    view.render(frame,Math.min(0.05,(now-start)/1000));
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

Object.assign(window, { chaos: {
  state: () => frame,
  events: () => events.slice(),
  exportReplay: () => new Promise<Replay>(resolve => { resolveReplay=resolve; worker.postMessage({ export: true }); }),
  playReplay: (playback: Replay) => worker.postMessage({ playback }),
} });
