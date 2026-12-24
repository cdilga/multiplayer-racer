// Copper Creek's sound. It listens beside the game to the frames the sim worker already posts, so it needs nothing from the
// renderer or the page. The mix, tyre/air layers and effect recipes are the previous host's (web/host/src/audio), used
// where they are; they move here when that host goes. Sound files live in this folder.
import { Mix, type BusName } from '../../host/src/audio/mix';
import { MotionBank, MotionTracker, type MotionCar } from '../../host/src/audio/motion';
import { Sfx } from '../../host/src/audio/sfx';
import init, { Chaos } from '../pkg/jj_chaos';
import { Ambient } from './ambient';
import { Announcer } from './announcer';
import { EngineBank, type CarFact } from './engine';
import { hitStrength, type HeardCar, type HeardEvent, type HeardFrame } from './hits';

const music = Object.values(import.meta.glob('./music/*.ogg', { query: '?url', import: 'default', eager: true }) as Record<string, string>);
const CELL = 8;

export function mountAudio(worker: Worker) {
  const mix = new Mix();
  const sfx = new Sfx(mix);
  const engines = new EngineBank(mix);
  const motion = new MotionBank(mix);
  const tracker = new MotionTracker();
  const announcer = new Announcer(mix);
  const ambient = new Ambient(mix);
  const own = new Set<number>([0]);
  const vehicles = new Map<number, string>();
  const before = new Map<number, HeardCar>();
  const dirt = new Set<string>();
  const counts: Record<string, number> = {};
  const meters = new Map<BusName, AnalyserNode>();
  let drivers = new Set<number>();
  let tick = -1;
  let heardAt = 0;
  let leader: number | undefined;

  engines.own = () => own;
  engines.profileOf = car => vehicles.get(car) ?? 'cruz-missile';
  motion.voiced = car => engines.isVoiced(car);

  const last = new Map<string, number>();
  function play(kind: Parameters<Sfx['trigger']>[0], strength: number, source: string) {
    const apart = kind === 'boost-whoosh' || kind === 'takeoff-whoosh' ? 1500 : kind === 'slide-start' ? 600 : 0;
    if (apart && performance.now() - (last.get(kind + source) ?? -apart) < apart) return;
    last.set(kind + source, performance.now());
    counts[kind] = (counts[kind] ?? 0) + 1;
    sfx.trigger(kind, strength, 'chaos', {}, source);
  }

  // Which ground is dirt, from the course the sim builds (roads of loose surface).
  void init().then(() => {
    const course = JSON.parse(Chaos.course()) as { road?: { centers: number[][]; dirt: boolean }[] };
    for (const road of course.road ?? []) if (road.dirt) for (const [x, , z] of road.centers) {
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) dirt.add(`${Math.round(x! / CELL) + i},${Math.round(z! / CELL) + j}`);
    }
  });

  // Music: the race tracks, one after another. Decoded whole: a media element gave up on some servers' range replies.
  let track = Math.floor(Math.random() * music.length);
  let playing = '';
  async function nextTrack() {
    const url = music[track++ % music.length]!;
    const buffer = await mix.ctx!.decodeAudioData(await (await fetch(url)).arrayBuffer());
    const source = mix.ctx!.createBufferSource();
    source.buffer = buffer;
    source.connect(mix.bus('music')!);
    source.addEventListener('ended', () => void nextTrack());
    source.start();
    playing = url;
  }
  mix.whenRunning(() => {
    void nextTrack().catch(error => console.warn('music:', error));
    for (const name of ['music', 'voice', 'sfx', 'engine'] as const) {
      const meter = mix.ctx!.createAnalyser();
      mix.bus(name)!.connect(meter);
      meters.set(name, meter);
    }
    ambient.start();
    void announcer.load().then(() => announcer.call('welcome', 2));
  });
  mix.installGestures();
  void mix.unlock();
  mountButton(mix);
  addEventListener('pointerdown', e => { if ((e.target as Element).closest?.('button')) play('ready-tick', 0.6, 'ui'); });

  function event(e: HeardEvent) {
    const mine = own.has(e.car) || (e.by !== null && own.has(e.by));
    const near = own.has(e.car) ? 1 : 0.6;
    const hit = hitStrength(e);
    const say = (moment: string, priority: number) => announcer.call(moment, priority + (mine ? 2 : 0));
    switch (e.kind) {
      case 'crash': case 'train':
        play('impact', (0.5 + hit / 2) * near, `${e.car}`);
        if (hit > 0.6) play('wreck-crunch', hit * near, `${e.car}`);
        if (e.kind === 'train') { ambient.horn(); say('train', 6); }
        else if (e.by !== null) say(own.has(e.by) ? 'takedown' : 'putin', 5);
        else if (hit > 0.5) say('wreck', 3);
        break;
      case 'willy': play('takeoff-whoosh', near, `${e.car}`); say('willy', 4); break;
      case 'smash': case 'break':
        play('debris-rattle', (0.4 + hit / 2) * near, `${e.car}`);
        play('cone-thunk', near, `${e.car}`);
        if ((e.power ?? 0) >= 8) say('smash', 3);
        break;
      case 'detach': play('part-clunk', near, `${e.car}`); play('part-rattle', near, `${e.car}`); say('bits', 2); break;
      case 'rider': play('part-clunk', near, `${e.car}`); say('rider', 4); break;
      case 'flip': say('flip', 4); break;
      case 'air': if (e.points > 60) say('air', 2); break;
      case 'shortcut': play('ready-tick', near, `${e.car}`); if (mine) say('shortcut', 1); break;
    }
  }

  function frame(f: HeardFrame) {
    const now = performance.now();
    const dt = heardAt ? Math.min(0.25, Math.max(0.005, (now - heardAt) / 1000)) : 1 / 30;
    const restarted = f.tick < tick;
    const advanced = f.tick !== tick;
    heardAt = now;
    tick = f.tick;

    const joined = Object.keys(f.drivers).map(Number);
    if (joined.some(car => !drivers.has(car)) && !restarted) { play('join-chime', 1, 'join'); announcer.call('join', 7); }
    drivers = new Set(joined);
    own.clear();
    own.add(0);
    for (const car of joined) own.add(car);
    if (restarted) { before.clear(); leader = undefined; play('countdown-go', 0.8, 'restart'); }

    const facts: CarFact[] = [];
    const moving: MotionCar[] = [];
    f.cars.forEach((car, i) => {
      if (!car.active) return;
      vehicles.set(i, car.vehicle ?? 'cruz-missile');
      const speed = Math.hypot(car.vx, car.vz);
      const was = before.get(i);
      const q = car.q ?? [0, Math.sin(car.yaw / 2), 0, Math.cos(car.yaw / 2)];
      const slip = tracker.step(i, 0, car.y, q, [car.vx, car.vy, car.vz]).slip;
      const loose = dirt.has(`${Math.round(car.x / CELL)},${Math.round(car.z / CELL)}`);
      const sliding = car.grounded && slip > 0.25 && speed > 6;
      const damage = car.damage?.length ? car.damage.filter(d => d > 0).length / car.damage.length : 0;
      const gaining = was ? (speed - Math.hypot(was.vx, was.vz)) / dt : 0;
      const near = own.has(i) ? 1 : 0.5;
      if (was && was.life === car.life && advanced) {
        const knock = Math.hypot(car.vx - was.vx, car.vz - was.vz);
        if (knock > 2.5) play('impact', Math.min(1, knock / 14) * near, `${i}`);
        if (car.flame && !was.flame) play('boost-whoosh', near, `${i}`);
        if (!car.grounded && was.grounded && speed > 8) play('takeoff-whoosh', Math.min(1, speed / 30) * near, `${i}`);
        if (car.grounded && !was.grounded && was.vy < -2.5) play('landing-thud', Math.min(1, -was.vy / 12) * near, `${i}`);
        if (sliding && !(motion.levels().find(l => l.car === i)?.squeal)) play('slide-start', near, `${i}`);
      }
      before.set(i, car);
      const throttle = speed < 0.5 ? 0 : Math.min(1, Math.max(0.1, 0.55 + gaining * 0.12));
      facts.push({ car: i, speed, throttle, boosting: car.flame, boost: car.boost, sliding, surface: loose ? 1 : 0, damage, held: false });
      moving.push({ car: i, speed, sliding, surface: loose ? 1 : 0, slip, airborne: !car.grounded, airS: car.grounded ? 0 : 1, height: car.grounded ? 0 : Math.max(0, car.y), held: false });
      if (car.place === 1 && advanced && f.tick > 600) {
        if (leader !== undefined && leader !== i) announcer.call('leader', own.has(i) ? 3 : 1);
        leader = i;
      }
    });
    engines.update(facts, now);
    motion.update(moving);
    ambient.update(f, [...own]);
    for (const e of f.events) event(e);
    if (mix.log.length > 400) mix.log.splice(0, 200);
  }

  worker.addEventListener('message', ({ data }: MessageEvent<{ frame?: HeardFrame }>) => {
    if (!data.frame) return;
    try { frame(data.frame); } catch (error) { if (!counts.failed) console.warn('chaos audio:', error); counts.failed = (counts.failed ?? 0) + 1; }
  });
  // A sim that stops (end of a replay) takes its engines with it.
  setInterval(() => {
    if (heardAt && performance.now() - heardAt > 1000) { heardAt = 0; engines.update([]); motion.update([]); ambient.quiet(); }
  }, 500);

  Object.assign(window, { chaosAudio: {
    /** Signal level (RMS) on each bus right now, what has played, and the engines. */
    probe: () => ({
      state: mix.state, muted: mix.isMuted, music: playing, counts: { ...counts }, said: [...announcer.said], engines: engines.engines(),
      rms: Object.fromEntries([...meters].map(([name, meter]) => {
        const data = new Float32Array(meter.fftSize);
        meter.getFloatTimeDomainData(data);
        return [name, Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length)];
      })),
    }),
  } });
}

function mountButton(mix: Mix) {
  const button = document.createElement('button');
  button.id = 'sound';
  button.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);top:8px;z-index:9;padding:6px 10px;border:2px solid #211e1b;border-radius:999px;background:#fff3d6;color:#211e1b;font:700 13px system-ui;cursor:pointer';
  const paint = () => { button.textContent = mix.state !== 'running' ? '🔇 Tap for sound' : mix.isMuted ? '🔇 Sound off' : '🔊 Sound on'; };
  button.addEventListener('click', async () => {
    const locked = mix.state !== 'running';
    await mix.unlock();
    if (!locked) mix.setMuted(!mix.isMuted);
    else if (mix.isMuted) mix.setMuted(false);
    paint();
  });
  // The click that unlocks must not also toggle the mute, so the label follows on a short beat.
  setInterval(paint, 500);
  paint();
  document.body.append(button);
}
