import init, { Chaos } from './pkg/jj_chaos';
import { neutral, type Driver, type DriverChange, type Frame, type Input, type Place, type Replay, type ReplayChange } from './types';

await init();
let sim = new Chaos();
let inputs = new Map<number, Input>();
const liveDrivers = new Map<number, Driver>();
let drivers = new Map<number, Driver>();
let axes = new Float32Array(4);
let tick = 0;
let started = false;
let journal: ReplayChange[] = [];
let playback: Replay | null = null;
let nextChange = 0;
let next = performance.now();
let published = 0;
let slowUntil = 0;
let car0 = 'cruz-missile';

function snapshot() {
  const frame: Frame = JSON.parse(sim.snapshot());
  frame.moved = sim.moved();
  frame.drivers = Object.fromEntries(drivers);
  frame.playback = playback !== null;
  for (const [car, driver] of drivers) frame.names[car] = driver.name;
  return frame;
}

postMessage({ course: JSON.parse(Chaos.course()), frame: snapshot() });

function setDriver(change: DriverChange) {
  sim.set_driver(change.car, change.name !== null, change.name === null ? '' : change.vehicle ?? '');
  if (change.name === null) {
    drivers.delete(change.car);
    inputs.delete(change.car);
  } else {
    drivers.set(change.car, change);
    if (axes.length <= change.car * 4) axes = new Float32Array((change.car + 1) * 4);
  }
}

function setVehicle(vehicle: string) {
  car0 = vehicle;
  sim.set_driver(0, true, vehicle);
}

onmessage = ({ data }) => {
  // A moment of slow motion to sell a big hit; replays are unaffected because they count ticks.
  if (data.slow) slowUntil = performance.now() + data.slow;
  if (data.vehicle && !playback) {
    setVehicle(data.vehicle);
    journal.push({ tick, vehicle: data.vehicle });
    postMessage({ frame: snapshot() });
  }
  if (data.place && !playback) {
    sim.place(...data.place as Place);
    journal.push({ tick, place: data.place });
    started = true;
  }
  if (data.driver) {
    const change: DriverChange = data.driver;
    if (change.name === null) liveDrivers.delete(change.car);
    else liveDrivers.set(change.car, change);
    if (!playback) {
      setDriver(change);
      journal.push({ tick, driver: change });
      postMessage({ frame: snapshot() });
    }
  }
  if (data.input && !playback) {
    const car: number = data.car ?? 0;
    if (car && !drivers.has(car)) return;
    const control: Input = data.input;
    const previous = inputs.get(car) ?? neutral;
    if (previous.steer !== control.steer || previous.throttle !== control.throttle ||
      previous.boost !== control.boost || previous.handbrake !== control.handbrake) {
      inputs.set(car, control);
      journal.push({ tick, car, input: control });
    }
    started ||= Boolean(control.throttle || control.steer || control.boost);
  }
  if (data.export) postMessage({ replay: playback ?? { ticks: tick, changes: journal } });
  if (data.reset || data.playback) {
    sim.free();
    sim = new Chaos();
    inputs = new Map();
    axes = new Float32Array(4);
    drivers = new Map();
    tick = 0;
    published = 0;
    journal = [];
    playback = data.playback ?? null;
    nextChange = 0;
    started = playback !== null;
    if (!playback) {
      setVehicle(car0);
      journal.push({ tick, vehicle: car0 });
    }
    if (!playback) for (const [car, driver] of liveDrivers) {
      const change = { car, ...driver };
      setDriver(change);
      journal.push({ tick, driver: change });
    }
    postMessage({ frame: snapshot() });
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
      while (playback.changes[nextChange]?.tick === tick) {
        const change = playback.changes[nextChange++]!;
        if ('driver' in change) setDriver(change.driver);
        else if ('vehicle' in change) setVehicle(change.vehicle);
        else if ('place' in change) sim.place(...change.place);
        else inputs.set(change.car ?? 0, change.input);
      }
      if (tick >= playback.ticks) { started = false; break; }
    }
    axes.fill(0);
    for (const [car, control] of inputs) {
      axes.set([control.steer, control.throttle, Number(control.boost), Number(control.handbrake)], car * 4);
    }
    sim.step_players(axes);
    tick++;
    next += now < slowUntil ? dt / 0.35 : dt;
  }
  if (tick - published >= 2 || (tick !== published && tick === playback?.ticks) || (!started && playback?.ticks === 0)) {
    published = tick;
    postMessage({ frame: snapshot() });
  }
}, 8);
