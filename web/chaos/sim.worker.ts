import init, { Chaos } from './pkg/jj_chaos';
import type { Input, Replay } from './types';

const neutral: Input = { steer: 0, throttle: 0, boost: false, handbrake: false };
await init();
let sim = new Chaos();
let input = neutral;
let tick = 0;
let started = false;
let journal: Replay['changes'] = [];
let playback: Replay | null = null;
let nextChange = 0;
let next = performance.now();
let published = 0;

postMessage({ course: JSON.parse(Chaos.course()), frame: JSON.parse(sim.snapshot()) });

onmessage = ({ data }) => {
  if (data.input) {
    const control: Input = data.input;
    if (input.steer !== control.steer || input.throttle !== control.throttle ||
      input.boost !== control.boost || input.handbrake !== control.handbrake) {
      input = control;
      if (!playback) journal.push({ tick, input });
    }
    started ||= Boolean(control.throttle || control.steer || control.boost);
  }
  if (data.export) postMessage({ replay: { ticks: tick, changes: journal } });
  if (data.reset || data.playback) {
    sim.free();
    sim = new Chaos();
    input = neutral;
    tick = 0;
    published = 0;
    journal = [];
    playback = data.playback ?? null;
    nextChange = 0;
    started = playback !== null;
    postMessage({ frame: JSON.parse(sim.snapshot()) });
  }
};

const dt = 1000 / 60;
setInterval(() => {
  const now = performance.now();
  if (!started) { next = now; return; }
  // A throttled tab resumes on the next tick. Replays depend only on input ticks.
  if (now - next > 180) next = now;
  while (now >= next) {
    if (playback) {
      if (tick >= playback.ticks) { started = false; break; }
      while (playback.changes[nextChange]?.tick === tick) input = playback.changes[nextChange++]!.input;
    }
    sim.step(input.steer, input.throttle, input.boost, input.handbrake);
    tick++;
    next += dt;
  }
  if (tick - published >= 2 || (tick !== published && tick === playback?.ticks)) {
    published = tick;
    postMessage({ frame: JSON.parse(sim.snapshot()) });
  }
}, 8);
