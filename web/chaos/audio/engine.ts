// One engine voice per car, on the shared engine synth. Taken from the previous host's engine bank (web/host/src/audio),
// with the roster's sound profiles beside it in ./profiles so the Chaos image has them.
import { assertProfile, create, createDrivetrain, type Drivetrain, type EngineProfile, type EngineVoice, type Surface } from '../../shared/audio/engine-synth';
import type { Mix } from '../../host/src/audio/mix';
import { MOTION } from '../../host/src/audio/motion';

const profileFiles = import.meta.glob('./profiles/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const PROFILES: Record<string, EngineProfile> = {};
for (const json of Object.values(profileFiles)) {
  const p = assertProfile(json);
  PROFILES[p.id] = p;
}
export const DEFAULT_PROFILE = 'cruz-missile';

export interface CarFact {
  car: number;
  speed: number;
  throttle: number;
  boosting: boolean;
  boost: number;
  sliding: boolean;
  surface: number;
  /** Loose plus detached parts as a fraction of the ten. */
  damage: number;
  held: boolean;
  /** The car's roster vehicle: an index into the room's `vehicles` (R123); absent in scripted facts that predate it. */
  vehicle?: number;
  /** Derived on the host from the car record (br-0uqj); absent in scripted facts that predate them. */
  slip?: number;
  airborne?: boolean;
  airS?: number;
  height?: number;
}

interface Slot {
  car: number;
  profile: EngineProfile;
  drive: Drivetrain;
  voice: EngineVoice | null;
  on: boolean;
  rpm: number;
  gear: number;
  fact: CarFact;
  score: number;
}

// Ground class 3 (off-track) has the dirt voice here; the motion layer (motion.ts) gives it its own rumble.
const SURFACES: Surface[] = ['tarmac', 'dirt', 'gravel', 'dirt'];
/** The voices the budget never goes below, and the most it grows to, however the cost reads. */
const MIN_VOICES = 4;
/** Update cost (ms per snapshot) the budget aims to stay under. */
const COST_TARGET_MS = 0.8;

export class EngineBank {
  private slots = new Map<number, Slot>();
  /** Which profile a car uses: its roster vehicle's id (the director sets this from the snapshot); a vehicle with no engine profile is voiced as the default. */
  profileOf: (car: number) => string = () => DEFAULT_PROFILE;
  /** Cars whose engine is wanted on, by the director (the round's phases). */
  wantOn: (car: number) => boolean = () => true;
  /** Cars that are a local player's own (always voiced). */
  own: () => ReadonlySet<number> = () => new Set();
  budget = 16;
  /** Steady cost of one snapshot's engine update, ms (EMA), and what building one voice's graph cost last time. */
  costMs = 0;
  buildMs = 0;
  private lastT = 0;

  constructor(private mix: Mix) {}

  /** One snapshot's worth of car facts. */
  update(facts: CarFact[], nowMs = performance.now()): void {
    const t0 = performance.now();
    const dt = this.lastT ? Math.min(0.25, Math.max(0.001, (nowMs - this.lastT) / 1000)) : 1 / 60;
    this.lastT = nowMs;
    const seen = new Set<number>();
    const own = this.own();
    for (const f of facts) {
      seen.add(f.car);
      let s = this.slots.get(f.car);
      const id = this.profileOf(f.car);
      const profile = PROFILES[id] ?? PROFILES[DEFAULT_PROFILE]!;
      if (!s || s.profile !== profile) {
        s?.voice?.dispose();
        s = { car: f.car, profile, drive: createDrivetrain(profile), voice: null, on: false, rpm: profile.engine.idleRpm, gear: 1, fact: f, score: 0 };
        this.slots.set(f.car, s);
        this.mix.note('engine', { car: f.car, profile: profile.id, boostLayer: Boolean(profile.boost), reason: 'car-seen' });
      }
      s.fact = f;
      const want = this.wantOn(f.car) && !f.held;
      if (want !== s.on) {
        s.on = want;
        this.mix.note('engine', { car: f.car, ignition: want, reason: want ? 'engine-on' : f.held ? 'wrecked-or-held' : 'engine-off' });
        s.voice?.set({ ignition: want });
      }
      const out = s.drive.step(dt, f.speed, f.throttle);
      s.rpm = out.rpm;
      s.gear = out.gear;
      s.score = f.speed + (own.has(f.car) ? 1000 : 0) + (s.on ? 5 : 0);
    }
    for (const [car, s] of this.slots) {
      if (!seen.has(car)) {
        s.voice?.dispose();
        this.slots.delete(car);
        this.mix.note('engine', { car, reason: 'car-gone' });
      }
    }
    const built = this.voice();
    // The budget follows the measured cost: over target it sheds voices (never below the floor and the own cars), well under
    // it grows back.
    // A frame that built a voice graph (a one-off, a few ms each) is counted apart: the steady per-snapshot cost is what the
    // budget follows.
    const cost = performance.now() - t0;
    if (built > 0) this.buildMs = cost / built;
    else this.costMs = this.costMs ? this.costMs * 0.9 + cost * 0.1 : cost;
    if (this.costMs > COST_TARGET_MS && this.budget > MIN_VOICES) this.budget--;
    else if (this.costMs < COST_TARGET_MS * 0.4 && this.budget < 64) this.budget++;
  }

  /** Builds voices for the top cars within the budget (when the context runs), drops the rest, and drives each. */
  private voice(): number {
    let created = 0;
    const ctx = this.mix.ctx;
    const bus = this.mix.bus('engine');
    const ranked = [...this.slots.values()].sort((a, b) => b.score - a.score || a.car - b.car);
    const own = this.own();
    let voiced = 0;
    for (const s of ranked) {
      const allowed = this.mix.live && ctx && bus && (own.has(s.car) || voiced < this.budget);
      if (!allowed) {
        if (s.voice) {
          s.voice.dispose();
          s.voice = null;
          this.mix.note('engine', { car: s.car, reason: 'culled' });
        }
        continue;
      }
      voiced++;
      if (!s.voice) {
        try {
          s.voice = create(ctx, s.profile, { destination: bus, seed: s.car + 1, initial: { ignition: s.on } });
          created++;
        } catch {
          continue;
        }
      }
      const f = s.fact;
      s.voice.set({
        rpm: s.rpm,
        // Wheels off the ground, the engine unloads (throttle falls away). Tyre squeal is the motion layer's (it follows slip).
        throttle: f.airborne ? f.throttle * MOTION.airThrottle : f.throttle,
        boost: f.boosting ? 1 : 0,
        slide: 0,
        surface: SURFACES[f.surface] ?? 'tarmac',
        damage: f.damage,
        gear: s.gear,
        speed: f.speed,
        ignition: s.on,
      });
    }
    return created;
  }

  /** True when the car's engine voice exists (the motion layers share its budget). */
  isVoiced(car: number): boolean {
    return this.slots.get(car)?.voice != null;
  }

  /** The engines now, for the introspection surface and the scripted-round tests. */
  engines() {
    return [...this.slots.values()].map((s) => ({
      car: s.car,
      profile: s.profile.id,
      ignition: s.on,
      phase: s.voice?.ignition().phase ?? (s.on ? 'running' : 'off'),
      rpm: Math.round(s.rpm),
      gear: s.gear,
      throttle: +s.fact.throttle.toFixed(2),
      speed: +s.fact.speed.toFixed(1),
      boosting: s.fact.boosting,
      surface: SURFACES[s.fact.surface] ?? 'tarmac',
      damage: +s.fact.damage.toFixed(2),
      voiced: s.voice !== null,
      boostLayerBuilt: Boolean(s.profile.boost),
      boostLevel: s.voice ? +s.voice.levels().boost.toFixed(3) : 0,
    }));
  }

  dispose(): void {
    for (const s of this.slots.values()) s.voice?.dispose();
    this.slots.clear();
  }
}

