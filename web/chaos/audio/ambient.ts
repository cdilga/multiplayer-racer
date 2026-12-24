// The hazards you hear coming: the willy-willy's howl and the road train's diesel and air horn, louder as they near a
// player's car.
import type { Mix } from '../../host/src/audio/mix';
import type { HeardFrame } from './hits';

export class Ambient {
  private willy: GainNode | null = null;
  private train: GainNode | null = null;
  private lastHorn = 0;

  constructor(private mix: Mix) {}

  start() {
    const ctx = this.mix.ctx!;
    const bus = this.mix.bus('sfx')!;
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const silent = () => { const g = ctx.createGain(); g.gain.value = 0; g.connect(bus); return g; };

    this.willy = silent();
    const wind = ctx.createBufferSource();
    wind.buffer = noise;
    wind.loop = true;
    const howl = ctx.createBiquadFilter();
    howl.type = 'bandpass';
    howl.frequency.value = 520;
    howl.Q.value = 4;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.9;
    const depth = ctx.createGain();
    depth.gain.value = 260;
    lfo.connect(depth).connect(howl.frequency);
    wind.connect(howl).connect(this.willy);
    wind.start();
    lfo.start();

    this.train = silent();
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 320;
    low.connect(this.train);
    for (const hz of [41, 55.5]) {
      const engine = ctx.createOscillator();
      engine.type = 'sawtooth';
      engine.frequency.value = hz;
      engine.connect(low);
      engine.start();
    }
  }

  horn() {
    const now = performance.now();
    if (!this.mix.live || now - this.lastHorn < 4000) return;
    this.lastHorn = now;
    const ctx = this.mix.ctx!;
    const gain = ctx.createGain();
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.22, t + 0.05);
    gain.gain.setValueAtTime(0.22, t + 0.9);
    gain.gain.linearRampToValueAtTime(0, t + 1.1);
    gain.connect(this.mix.bus('sfx')!);
    for (const hz of [155, 196, 233]) {
      const tone = ctx.createOscillator();
      tone.type = 'sawtooth';
      tone.frequency.value = hz;
      tone.connect(gain);
      tone.start(t);
      tone.stop(t + 1.15);
    }
  }

  update(frame: HeardFrame, own: number[]) {
    if (!this.willy || !this.train) return;
    const t = this.mix.ctx!.currentTime;
    const distance = (p?: number[]) => p ? Math.min(Infinity, ...own.flatMap(i => {
      const car = frame.cars[i];
      return car?.active ? [Math.hypot(car.x - p[0]!, car.z - p[2]!)] : [];
    })) : Infinity;
    const level = (d: number, reach: number) => Math.max(0, 1 - d / reach) ** 2;
    const train = distance(frame.train?.[0]);
    this.willy.gain.setTargetAtTime(level(distance(frame.willy), 60) * 0.9, t, 0.15);
    this.train.gain.setTargetAtTime(level(train, 80) * 0.5, t, 0.15);
    if (train < 22) this.horn();
  }

  quiet() {
    if (!this.willy || !this.train) return;
    const t = this.mix.ctx!.currentTime;
    this.willy.gain.setTargetAtTime(0, t, 0.1);
    this.train.gain.setTargetAtTime(0, t, 0.1);
  }
}
