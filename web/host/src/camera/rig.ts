// Per-seat race cameras (P1-R05). Framing is data (assets/profiles/camera.json, seeded from the POC's U05.2 framing,
// R98): cameras sit high and show the road ahead; distance is a preset (near, mid, far) with a host default by player
// count that each player may override.
// - Third person: the camera sits the preset's distance behind and above the car along a smoothed heading: the
//   heading follows the car's on a critically damped spring (`follow`, rad/s), so turns swing the camera smoothly while
//   the distance never stretches with speed; the aim looks further ahead the faster the car goes; when a barrier or
//   building stands between the car and the camera, it pulls in in front of it; when the car drives backwards for a
//   moment (camera.json `reverse`, state machine in reverse.ts) the chase swings right round, eased, to look the way it
//   travels, and swings back when it drives forward again. First person never swings (its mirror is the look-back).
// - First person: an eye over the bonnet riding the car body (its pitch and roll, damped for comfort, are the
//   suspension's head-bob), a speed FOV kick, and a rear-view mirror in a strip of the tile (segmented first person).
// - A respawn cuts: the camera jumps straight to its new place, never swoops across the map.
// - A loop (br-xlvx.6, br-8h3u.2): a chase camera behind the car would end up outside the deck at the top, looking at the
//   deck's underside, with its heading swinging round as the car turns over. While the car is up on a loop the chase
//   holds the loop's heading and eases in towards the car, to a point part of the way from the car to the loop's axis
//   and a little behind it, so it sees the car from inside the loop all the way round; it eases back out after the
//   exit. It never cuts and never rolls: up stays world-up (the owner found the cut to a side-on shot disconcerting).
// - A jump (br-8h3u.1): the car keeps its screen place however high the chase stands over it (the pitch tips by the extra
//   angle the body is seen at), no corner of the car leaves the tile's bottom (the keep-in), and a body pitched steep or
//   turned over hands the chase heading to the flight path, so an over-rotating car never swings the camera round.
// The mode and distance never touch input: held steering means the same in either camera (master §4.1).
import { Quaternion, Vector3, type PerspectiveCamera } from 'three';
import profile from '../../../../assets/profiles/camera.json';
import { newReverse, reverseYaw, stepReverse, type ReverseState } from './reverse';

export type CameraMode = 'tp' | 'fp';
export type Distance = 'near' | 'mid' | 'far';
export const PROFILE = profile;

/** An oriented box the chase camera mustn't look through (a `collides` dressing piece). */
export interface Obstacle {
  centre: Vector3;
  half: Vector3;
  /** World → box rotation (inverse of the piece's yaw). */
  inv: Quaternion;
}

/** A loop's frame (render/map/loop.ts `loopFrame`), for the loop shot. */
export interface LoopShot {
  /** The entry point on the road, the road's direction there and its left (ground plane, unit). */
  entry: Vector3;
  forward: Vector3;
  left: Vector3;
  /** The exit's offset from the entry along `forward` and `left`, its radius and the deck's half width (m), and the
   *  exit's height above the entry. */
  runOut: number;
  shift: number;
  radius: number;
  halfWidth: number;
  rise: number;
}

export interface CarView {
  pos: Vector3;
  rot: Quaternion;
  life: number;
  /** br-654o.2.3: the way on from where the car is (radians about +y; world.ts reads it from the map's road, its fork
   *  branches and a missed gate), or null where there is none (an arena, a practice course). */
  wayOn?: number | null;
}

interface SeatState {
  id: number;
  mode: CameraMode;
  distance: Distance | null; // null: the host default
  pos: Vector3;
  look: Vector3;
  /** The chase heading (radians about +y) and its rate, following the car's heading. */
  heading: number;
  headingRate: number;
  life: number;
  init: boolean;
  last: Vector3;
  speed: number;
  cuts: number;
  /** The farthest the camera has been from its car (m): the chase holds its preset offset exactly, so a swoop after a
   *  respawn (the camera travelling across the map) would show here. */
  maxGapM: number;
  pulledIn: boolean;
  /** The reversing camera's state and the car's signed longitudinal speed (m/s, negative backwards). */
  rev: ReverseState;
  signedMps: number;
  /** The loop (index into `loops`) the car is up on, or null; the last one it rode (the ease out follows it); and how
   *  far the chase has eased in towards the car (0 the chase, 1 the loop framing). */
  loop: number | null;
  lastLoop: number | null;
  loopIn: number;
  /** The chase's distance to its car (m) and the distance at the preset's FOV that frames the car the same (its zoom). */
  gapM: number;
  zoomM: number;
  /** The chase's roll (degrees, its right vector off level): 0 on the ground and round a loop alike. */
  rollDeg: number;
  /** How far (m) the chase stands above its preset height to clear the ground, and how fast that changes (m/s): a
   *  spring, quick up and slow down, never under the line-of-sight floor, so relief never makes it pop (br-gw74.14.1). */
  groundLift: number;
  groundLiftRate: number;
  groundWant: number;
  /** The car's flat travel direction (radians about +y, the last one moving faster than `air.minMps`), how far the chase
   *  heading has turned from the car's own to it (0..1: a steep or overturned body) and the heading it gets. */
  travelYaw: number;
  travelBlend: number;
  chaseYaw: number;
  /** br-654o.2.3: the chase is turning to (1) or holding (0..1) the way on because the car is spun; how long it has
   *  been (s), and whether this turn's time to face the way on has been logged. */
  wayGoal: number;
  wayBlend: number;
  wayS: number;
  wayHeldS: number;
  wayLogged: boolean;
}

const UP = new Vector3(0, 1, 0);

/** 0 at `a`, 1 at `b` (either way round), smooth in between. */
function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** The host default distance for this many players on screen (camera.json `byCount`). */
export function distanceFor(players: number): Distance {
  for (const b of profile.distance.byCount) if (b.upTo === null || players <= b.upTo) return b.preset as Distance;
  return profile.distance.default as Distance;
}

export class CameraRig {
  private seats = new Map<number, SeatState>();
  /** The host's default distance; 'auto' follows the player count. */
  hostDistance: Distance | 'auto' = 'auto';
  players = 1;
  obstacles: Obstacle[] = [];
  /** The ground's height (m) under (x, z): the chase stays above it and keeps its line of sight to the car over it. */
  groundAt: ((x: number, z: number) => number) | null = null;
  /** Over a jump's flight or landing (camera/flights.ts), or null: the relief look-ahead caps falling ground there. */
  inFlight: ((x: number, z: number) => boolean) | null = null;
  /** The map's loops: a car up on one gets the loop shot. */
  get loops(): LoopShot[] {
    return this.loopShots;
  }
  /** A new map's loops: every seat's loop state goes with the old map's (g01: round 2's map has other loops, or none). */
  set loops(shots: LoopShot[]) {
    this.loopShots = shots;
    for (const s of this.seats.values()) {
      s.loop = null;
      s.lastLoop = null;
      s.loopIn = 0;
    }
  }
  private loopShots: LoopShot[] = [];
  /** br-654o.2.3 (R90): each time a spun car's chase turned to the way on, how long it took to face it (s). */
  readonly wayOnShown: Array<{ seat: number; s: number }> = [];
  private fwd = new Vector3();
  private head = new Vector3();
  private v = new Vector3();
  private w = new Vector3();
  private q = new Quaternion();
  private loopPos = new Vector3();
  private loopLook = new Vector3();
  private offA = new Vector3();
  private offB = new Vector3();

  private seat(id: number): SeatState {
    let s = this.seats.get(id);
    if (!s) {
      s = { id, mode: 'tp', distance: null, pos: new Vector3(), look: new Vector3(), heading: 0, headingRate: 0, life: -1, init: false, last: new Vector3(), speed: 0, cuts: 0, maxGapM: 0, pulledIn: false, rev: newReverse(), signedMps: 0, loop: null, lastLoop: null, loopIn: 0, gapM: 0, zoomM: 0, rollDeg: 0, groundLift: 0, groundLiftRate: 0, groundWant: 0, travelYaw: 0, travelBlend: 0, chaseYaw: 0, wayGoal: 0, wayBlend: 0, wayS: 0, wayHeldS: 0, wayLogged: true };
      this.seats.set(id, s);
    }
    return s;
  }

  /** `SetCamera{fp|tp}` for a seat (the controller's camera button, C02). */
  setMode(seat: number, mode: CameraMode): void {
    this.seat(seat).mode = mode;
  }

  mode(seat: number): CameraMode {
    return this.seat(seat).mode;
  }

  /** A player's own distance for their tile; null goes back to the host default. */
  setDistance(seat: number, d: Distance | null): void {
    this.seat(seat).distance = d;
  }

  distance(seat: number): Distance {
    const own = this.seat(seat).distance;
    if (own) return own;
    return this.hostDistance === 'auto' ? distanceFor(this.players) : this.hostDistance;
  }

  /** Aims `cam` at its seat's car for this frame; `dt` in seconds. */
  update(seat: number, cam: PerspectiveCamera, car: CarView, dt: number): void {
    const s = this.seat(seat);
    const step = Math.min(Math.max(dt, 0), profile.rig.maxDtS);
    const cut = !s.init || car.life !== s.life;
    if (!cut && dt > 0) s.speed = s.last.distanceTo(car.pos) / dt; // real time: a slow frame is not a fast car
    // Heading on the ground plane: the chase never rolls or pitches with the car.
    this.fwd.set(0, 0, 1).applyQuaternion(car.rot).setY(0);
    if (this.fwd.lengthSq() < 1e-6) this.fwd.set(0, 0, 1);
    this.fwd.normalize();
    // The chase's heading: the car's own, or the way it travels once its body stands steep or overturned (br-8h3u.1).
    // A car pitched past `air.pitchFromDeg` (a held throttle raises the nose in the air, and a long jump over-rotates) has
    // almost no flat forward left, and past vertical its forward points back down the road: the chase swung round to the
    // car's nose, the reversing camera read the flight as driving backwards, and the car left the tile. The flat travel
    // direction (from the same real-time position delta, smoothed over `air.travelS`: a tumbling car's path wobbles frame
    // to frame) is the flight's own and never flips; below `air.minMps` the last one holds. The turn onto it is quick
    // (`air.blendInS`: the body is still nearly level then, so the two agree) and the turn back is slow (`air.blendOutS`: a
    // car yawed in the air comes back down facing off its path, and the chase's aim follows this heading directly).
    const A = profile.air;
    const moved = !cut && dt > 0 ? this.w.copy(car.pos).sub(s.last) : null;
    const bodyYaw = Math.atan2(this.fwd.x, this.fwd.z);
    if (cut) s.travelYaw = bodyYaw;
    else if (moved && Math.hypot(moved.x, moved.z) / dt >= A.minMps) {
      const d = Math.atan2(moved.x, moved.z) - s.travelYaw;
      s.travelYaw += Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-dt / A.travelS));
    }
    const nose = this.v.set(0, 0, 1).applyQuaternion(car.rot);
    const pitchDeg = (Math.asin(Math.min(1, Math.abs(nose.y))) * 180) / Math.PI;
    const upY = this.v.set(0, 1, 0).applyQuaternion(car.rot).y;
    const steep = Math.max(smoothstep(A.pitchFromDeg, A.pitchToDeg, pitchDeg), smoothstep(A.upFrom, A.upTo, upY));
    s.travelBlend = cut ? steep : steep + (s.travelBlend - steep) * Math.exp(-step / (steep > s.travelBlend ? A.blendInS : A.blendOutS));
    let turn = s.travelYaw - bodyYaw;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    s.chaseYaw = bodyYaw + s.travelBlend * turn;
    this.head.set(Math.sin(s.chaseYaw), 0, Math.cos(s.chaseYaw));
    // Signed speed along the chase's heading (negative: reversing), from the same real-time position delta.
    s.signedMps = moved ? moved.dot(this.head) / dt : 0;
    if (cut) {
      s.speed = 0;
      s.rev = newReverse(); // a respawn cuts straight to the chase from behind
    } else stepReverse(s.rev, s.signedMps, step, profile.reverse);
    // br-654o.2.3: a spun car's chase shows the way on. The chase follows the car's nose, so a car knocked round near a
    // fork (or anywhere) showed its player the road behind, a cliff or open dirt, and nothing of where to go. While the
    // nose points more than `wayOn.offDeg` off the way on and the car isn't driving off that way on purpose (under
    // `wayOn.belowMps` along its nose: spinning, sliding, stopped or just setting off), the chase heading turns to the
    // way on (time constant `inS`, and the heading spring stiffens to `follow`), and turns back (`outS`) once the nose
    // is within `backDeg` of it or the car drives off faster. First person never turns: it is the driver's eyes.
    const W = profile.wayOn;
    const wayOn = s.mode === 'tp' ? (car.wayOn ?? null) : null;
    if (wayOn === null) s.wayGoal = s.wayHeldS = 0;
    else {
      const offDeg = (Math.abs(Math.atan2(Math.sin(bodyYaw - wayOn), Math.cos(bodyYaw - wayOn))) * 180) / Math.PI;
      const noseMps = moved ? (moved.x * this.fwd.x + moved.z * this.fwd.z) / dt : 0;
      const was = s.wayGoal;
      // Both tests have hysteresis (the angle's is `backDeg`; the speed's is a third over `belowMps`), so a car on
      // either edge doesn't flick the chase to and fro.
      // A body standing steep or overturned is the air camera's (`air`, above), and the test must hold for `afterS`
      // before the chase turns: a tumbling car's nose passes through every bearing, and one frame of it is not a spin.
      const spun = steep < 0.5 && offDeg > (was ? W.backDeg : W.offDeg) && noseMps < (was ? W.belowMps * 1.35 : W.belowMps);
      s.wayHeldS = spun ? s.wayHeldS + step : 0;
      s.wayGoal = spun && (was || s.wayHeldS >= W.afterS) ? 1 : 0;
      if (s.wayGoal && !was) {
        // The log's clock starts when the car was first spun, not when the chase began to turn.
        s.wayS = s.wayHeldS;
        s.wayLogged = false;
      }
    }
    s.wayBlend = cut ? 0 : s.wayGoal + (s.wayBlend - s.wayGoal) * Math.exp(-step / (s.wayGoal ? W.inS : W.outS));
    if (s.wayBlend < 1e-3) s.wayBlend = 0;
    if (wayOn !== null && s.wayBlend > 0) {
      const d = Math.atan2(Math.sin(wayOn - s.chaseYaw), Math.cos(wayOn - s.chaseYaw));
      s.chaseYaw += s.wayBlend * d;
    }
    s.last.copy(car.pos);
    if (s.mode === 'fp') this.firstPerson(s, cam, car);
    else this.chase(s, cam, car, step, cut);
    if (cut) {
      s.cuts += s.init ? 1 : 0;
      s.init = true;
      s.life = car.life;
    }
    s.maxGapM = Math.max(s.maxGapM, s.pos.distanceTo(car.pos));
  }

  /** The loop the car is up on (inside its plan footprint and `loop.enterUpM` above the line from entry to exit), or null. */
  private loopAt(pos: Vector3): number | null {
    const L = profile.loop;
    for (const [k, l] of this.loops.entries()) {
      const d = this.v.copy(pos).sub(l.entry);
      const along = d.dot(l.forward);
      const lateral = d.dot(l.left);
      const reach = l.halfWidth + L.marginM;
      if (along < -l.radius || along > l.runOut + l.radius) continue;
      if (lateral < Math.min(0, l.shift) - reach || lateral > Math.max(0, l.shift) + reach) continue;
      const base = l.entry.y + l.rise * Math.min(Math.max(along / l.runOut, 0), 1);
      if (pos.y - base > L.enterUpM) return k;
    }
    return null;
  }

  /** The loop framing. The loop's centre travels with the car (along A·t, up R, sideways with the car), and the
   *  camera rides beside it on the exit's side, `loop.azimuthDeg` round from side-on (+ towards the way out), `loop.outRadii`
   *  radii out and `loop.upOfTop` of the way up to the top, aiming `loop.lookToCar` of the way from that centre to the car. A
   *  camera behind the car can't follow it round: over the top the car runs backwards and on the way down it is on the
   *  deck's forward face. Side-on, the barriers at the top hide the car; the oblique view looks in under the deck. The car's
   *  place round the helix comes from its sideways progress (lateral = S(t − sin 2πt / 2π) rises monotonically). */
  private loopFrame(car: CarView, l: LoopShot, pos: Vector3, look: Vector3): void {
    const L = profile.loop;
    const d = this.v.copy(car.pos).sub(l.entry);
    let t = Math.min(Math.max(d.dot(l.forward) / l.runOut, 0), 1);
    if (Math.abs(l.shift) > 1e-3) {
      const g = Math.min(Math.max(d.dot(l.left) / l.shift, 0), 1);
      let lo = 0, hi = 1;
      for (let k = 0; k < 24; k++) {
        const m = (lo + hi) / 2;
        if (m - Math.sin(2 * Math.PI * m) / (2 * Math.PI) < g) lo = m;
        else hi = m;
      }
      t = (lo + hi) / 2;
    }
    // The centre is the car less its offset round the circle (A·t inside the loop), so before the entry and after the exit
    // it travels with the car and an ease never drags the camera back towards the loop.
    const along = d.dot(l.forward) - l.radius * Math.sin(2 * Math.PI * t);
    const centre = this.w.copy(l.entry).addScaledVector(l.forward, along).addScaledVector(l.left, d.dot(l.left));
    centre.y += l.rise * t;
    const a = (L.azimuthDeg * Math.PI) / 180;
    pos.copy(centre).addScaledVector(l.left, (l.shift < 0 ? -1 : 1) * Math.cos(a) * L.outRadii * l.radius).addScaledVector(l.forward, Math.sin(a) * L.outRadii * l.radius);
    pos.y += 2 * l.radius * L.upOfTop;
    centre.y += l.radius;
    look.copy(centre).lerp(car.pos, L.lookToCar);
  }

  private chase(s: SeatState, cam: PerspectiveCamera, car: CarView, dt: number, cut: boolean): void {
    const R = profile.chase[this.distance(s.id)];
    const loop = this.loopAt(car.pos);
    s.loop = loop;
    if (loop !== null) s.lastLoop = loop;
    // Up on a loop the car's own heading flips over the top: the chase holds the loop's.
    const l = loop !== null ? this.loops[loop]! : null;
    const want = l ? Math.atan2(l.forward.x, l.forward.z) : s.chaseYaw;
    if (cut) {
      s.heading = want;
      s.headingRate = 0;
    } else {
      // Critically damped spring on the heading (the short way round): θ'' = ω²(θ* − θ) − 2ω θ'.
      const om = R.follow + (Math.max(R.follow, profile.wayOn.follow) - R.follow) * s.wayBlend;
      let err = want - s.heading;
      err = Math.atan2(Math.sin(err), Math.cos(err));
      s.headingRate += (om * om * err - 2 * om * s.headingRate) * dt;
      s.heading += s.headingRate * dt;
    }
    // The reversing camera's swing gives way to the way on (a spun car rolling backwards is going the right way).
    const revYaw = reverseYaw(s.rev) * (1 - s.wayBlend);
    const yaw = s.heading + revYaw;
    // How long a spun car's chase took to face the way on (within `wayOn.shownDeg`): the log the 1 s is measured from.
    if (s.wayGoal && !s.wayLogged && car.wayOn != null) {
      s.wayS += dt;
      if ((Math.abs(Math.atan2(Math.sin(yaw - car.wayOn), Math.cos(yaw - car.wayOn))) * 180) / Math.PI <= profile.wayOn.shownDeg) {
        s.wayLogged = true;
        this.wayOnShown.push({ seat: s.id, s: +s.wayS.toFixed(3) });
        if (this.wayOnShown.length > 500) this.wayOnShown.shift();
      }
    }
    const dir = this.fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
    const target = this.w.copy(car.pos).addScaledVector(dir, -R.backM);
    target.y = car.pos.y + R.upM - this.airHold(car);
    this.pullIn(s, car, target);
    this.overGround(s, car, target, dt, cut, Math.sin(want) * s.speed, Math.cos(want) * s.speed);
    s.pos.copy(target);
    // Look ahead along the car's own heading (in a turn it leads the camera's smoothed heading), further the faster it
    // goes, at the preset's pitch whatever the distance, so speed never tips the view up into the sky (R98); the pitch only
    // ever tips further down, below.
    const ahead = R.lookAheadM + Math.min(profile.rig.lookAheadMaxM, s.speed * profile.rig.lookAheadPerMps);
    // Turning to the way on, the aim rides the chase's own (stiffened) heading instead of leading it: a lead of half a
    // turn would look past the car and lose it from the tile for the length of the swing.
    const lead = Math.atan2(Math.sin(want - s.heading), Math.cos(want - s.heading));
    const lookYaw = s.heading + lead * (1 - s.wayBlend) + revYaw;
    const lx = Math.sin(lookYaw), lz = Math.cos(lookYaw);
    // The car keeps its screen place whatever lifts the chase or turns the car over (br-8h3u.1, owner 2026-12-05: "the car
    // remains more in the screen when jumping"). The chase stands higher over its car than the preset whenever the ground
    // needs it (the relief lift and its slow settle, which carried a lip's look-ahead raise on through the whole flight) or
    // a pull-in moves it, and an over-rotating car swings its body's middle round its origin; at a fixed pitch either sank
    // the car towards the tile's bottom edge, where its rear bumper already sits. So the pitch tips by exactly the extra
    // angle the body's middle (`rig.bodyUpM` up the car's own up) is seen at (`rig.aimHold` of it: 1 holds its place, 0 is
    // the old fixed pitch). Upright on flat ground at the preset height the extra is 0: the framing is the preset's.
    // Then, whatever the body does, no part of it leaves the tile's bottom: a car standing on its tail or tumbling reaches
    // 2 m from its middle, past the bottom edge, so the pitch tips further until the lowest corner of `keepIn`'s box sits
    // at `keepIn.ndc` (an upright car on flat ground never reaches it; a pitch about the camera's level right axis moves
    // every point's vertical angle by the same amount, so one step is exact).
    s.look.set(lx, 0, lz).multiplyScalar(ahead).add(car.pos);
    const flat = Math.hypot(s.look.x - s.pos.x, s.look.z - s.pos.z);
    const cx = flat > 1e-6 ? (s.look.x - s.pos.x) / flat : lx, cz = flat > 1e-6 ? (s.look.z - s.pos.z) / flat : lz;
    const body = this.v.set(0, profile.rig.bodyUpM, 0).applyQuaternion(car.rot).add(car.pos);
    const along = (body.x - s.pos.x) * cx + (body.z - s.pos.z) * cz;
    const seen = along > profile.rig.aimHoldMinM ? Math.atan2(s.pos.y - body.y, along) - Math.atan2(R.upM - profile.rig.bodyUpM, along) : 0;
    let pitch = Math.atan2(R.upM - R.lookUpM, R.backM + R.lookAheadM) + profile.rig.aimHold * seen;
    pitch += this.keepIn(s.pos, car, cx, cz, pitch, R.fovDeg);
    s.look.y = s.pos.y - Math.tan(pitch) * flat;
    // Ease in towards the car on a loop and back out after it (exponential, `loop.easeInS` / `loop.easeOutS`).
    const L = profile.loop;
    const goal = loop !== null ? 1 : 0;
    s.loopIn = cut ? goal : goal + (s.loopIn - goal) * Math.exp(-dt / (goal ? L.easeInS : L.easeOutS));
    if (s.loopIn < 1e-3) s.loopIn = 0;
    let fov = R.fovDeg;
    const easing = s.lastLoop !== null ? this.loopShots[s.lastLoop] : undefined;
    if (s.loopIn > 0 && easing) {
      this.loopFrame(car, easing, this.loopPos, this.loopLook);
      // A straight blend between behind and beside passes close to the car (it cut in to 7 m and lost the car easing out
      // of a 12-14 m loop): the camera stays at least the nearer framing's distance from the car, pushed out along its
      // own line from the car.
      const near = Math.min(this.offA.copy(s.pos).sub(car.pos).length(), this.offB.copy(this.loopPos).sub(car.pos).length());
      s.pos.lerp(this.loopPos, s.loopIn);
      const off = this.offA.copy(s.pos).sub(car.pos), d = off.length();
      // Only easing out, past the exit: easing in, the straight blend is the one that clears the deck.
      if (loop === null && d < near && d > 1e-6) s.pos.copy(car.pos).addScaledVector(off, near / d);
      // Part way between the two, neither aim need hold the car: the aim comes onto the car over the first quarter of
      // the ease and goes on to the loop's aim over the rest.
      // Easing out the camera still stands partly beside the car, so the aim stays on it longer (full until 0.1 of the
      // ease) before it swings back down the road.
      s.look.lerp(this.v.copy(car.pos).setY(car.pos.y + profile.rig.pullInEyeUpM), Math.min(1, (loop === null ? 10 : 4) * s.loopIn));
      s.look.lerp(this.loopLook, Math.max(0, (4 * s.loopIn - 1) / 3));
      // Zoom in: the car fills the frame as it would from `loop.zoomM` away at the preset's FOV (never under `loop.minFovDeg`).
      const tan0 = Math.tan((R.fovDeg * Math.PI) / 360);
      const zoomed = Math.max(L.minFovDeg, (360 / Math.PI) * Math.atan((tan0 * L.zoomM) / Math.max(s.pos.distanceTo(car.pos), L.zoomM)));
      fov += (zoomed - R.fovDeg) * s.loopIn * s.loopIn; // the aim settles on the car before the frame tightens
    }
    if (cam.fov !== fov) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.position.copy(s.pos);
    cam.up.copy(UP);
    cam.lookAt(s.look);
    s.gapM = s.pos.distanceTo(car.pos);
    s.zoomM = (s.gapM * Math.tan((fov * Math.PI) / 360)) / Math.tan((R.fovDeg * Math.PI) / 360);
    s.rollDeg = (Math.asin(Math.min(1, Math.max(-1, this.v.set(1, 0, 0).applyQuaternion(cam.quaternion).y))) * 180) / Math.PI;
  }

  /** How much further (radians, down) the chase at `eye` looking along (cx, 0, cz) at `pitch` (down) must tip so the lowest
   *  corner of the car's `keepIn` box is no lower than `keepIn.ndc` in a tile `fovDeg` high; 0 when it already is. */
  private keepIn(eye: Vector3, car: CarView, cx: number, cz: number, pitch: number, fovDeg: number): number {
    const K = profile.keepIn;
    const keep = Math.atan(K.ndc * Math.tan((fovDeg * Math.PI) / 360));
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    let worst = -Infinity;
    for (let k = 0; k < 8; k++) {
      const p = this.offB.set(k & 1 ? K.halfWidthM : -K.halfWidthM, k & 2 ? K.highM : K.lowM, k & 4 ? K.halfLengthM : -K.halfLengthM).applyQuaternion(car.rot).add(car.pos).sub(eye);
      // The camera's forward (cx·cp, −sp, cz·cp) and up (cx·sp, cp, cz·sp); the angle below the axis in their plane.
      const f = (p.x * cx + p.z * cz) * cp - p.y * sp;
      const u = (p.x * cx + p.z * cz) * sp + p.y * cp;
      if (f > 0.1) worst = Math.max(worst, Math.atan2(-u, f));
    }
    return worst > keep ? worst - keep : 0;
  }

  /** How far (m) the chase stays below its usual height over the car while the car is off the ground: `rig.airHold` of
   *  the car's height above `rig.airFromM` (up to `rig.airHoldMaxM`). br-gw74.13.1.1 held it low so the car climbed in
   *  frame; the owner (2026-10-24, br-8h3u.1) wants the car to keep its grounded screen position, so it ships at 0
   *  (tunable). Continuous in the height, so no pop at the lip. */
  private airHold(car: CarView): number {
    const ground = this.groundAt;
    if (!ground) return 0;
    const air = car.pos.y - ground(car.pos.x, car.pos.z) - profile.rig.airFromM;
    return air > 0 ? Math.min(profile.rig.airHoldMaxM, air * profile.rig.airHold) : 0;
  }

  /** Raises `target` until it is clear of the ground under it and the ground doesn't hide the car (undulating maps:
   *  in a dip the chase point can sit inside the rise behind the car). */
  private overGround(s: SeatState, car: CarView, target: Vector3, dt: number, cut: boolean, vx: number, vz: number): void {
    const ground = this.groundAt;
    if (!ground) return;
    const base = target.y;
    // The least height that clears the ground under the chase point and keeps the line of sight to the car 0.2 m over
    // the ground at each sample, solved exactly (y(t) = Y + (eye − Y)t ≥ g + 0.2  ⇔  Y ≥ (g + 0.2 − eye·t) / (1 − t)),
    // so it moves continuously with the car instead of in 0.5 m steps (br-gw74.14.1).
    const R = profile.rig;
    const eye = car.pos.y + R.pullInEyeUpM;
    // `ahead` s from now, both points carried along the car's travel and the car riding the ground (relief look-ahead).
    // Over a jump's flight or landing (`inFlight`) ground that falls away counts at most `rig.lookAheadDropM`: the car
    // flies there rather than following the ground down, and pre-raising for the fall sank it out of the frame before
    // the lip (br-8h3u.1). Elsewhere the car rides the ground and the pre-raise keeps the chase smooth (br-gw74.14.1).
    const flight = this.inFlight;
    const solve = (margin: number, ahead = 0) => {
      const dx = vx * ahead, dz = vz * ahead;
      const d = ahead ? ground(car.pos.x + dx, car.pos.z + dz) - ground(car.pos.x, car.pos.z) : 0;
      const rise = d < 0 && flight?.(car.pos.x + dx, car.pos.z + dz) ? Math.max(d, -R.lookAheadDropM) : d;
      const b = base + rise, e = eye + rise, tx = target.x + dx, tz = target.z + dz, cx = car.pos.x + dx, cz = car.pos.z + dz;
      let need = Math.max(b, ground(tx, tz) + R.groundClearM);
      for (let k = 1; k < 8; k++) {
        const t = k / 8;
        need = Math.max(need, (ground(tx + (cx - tx) * t, tz + (cz - tz) * t) + margin - e * t) / (1 - t));
      }
      return Math.min(need - b, R.losMaxLiftM);
    };
    // The lift follows what the ground needs (with headroom) on a critically damped spring, quick up and slow down, so
    // its acceleration stays continuous through every crest and dip; the floor (the line of sight 0.2 m over the
    // ground) holds whatever the spring does, so the car is never hidden.
    const floor = solve(0.2);
    // In the air (br-8h3u.1, owner 2026-10-24: "should just remain in the normal screen position") the lift aims only at
    // what the line of sight needs now, without headroom or the look-ahead over the landing ground, so the chase keeps the
    // car where it sits on the ground instead of rising over it and sinking it out of the frame.
    const airborne = car.pos.y - ground(car.pos.x, car.pos.z) > profile.rig.airFromM;
    let want = airborne ? floor : 0;
    if (!airborne) for (let k = 0; k <= 4; k++) want = Math.max(want, solve(0.2 + R.groundHeadroomM, (k / 4) * R.groundLookAheadS));
    if (cut) {
      s.groundWant = want;
      s.groundLift = want;
      s.groundLiftRate = 0;
    } else {
      // A first-order smoothing of the aim ahead of the spring: together third order, so the camera's jerk stays finite.
      s.groundWant += (want - s.groundWant) * (1 - Math.exp(-dt / R.groundAimS));
      const om = s.groundWant > s.groundLift ? R.groundRise : R.groundSettle;
      s.groundLiftRate += (om * om * (s.groundWant - s.groundLift) - 2 * om * s.groundLiftRate) * dt;
      s.groundLift += s.groundLiftRate * dt;
    }
    if (s.groundLift < floor) {
      s.groundLift = floor;
      s.groundLiftRate = Math.max(0, s.groundLiftRate);
    }
    target.y = base + s.groundLift;
  }

  /** Moves `target` in front of the first obstacle between the car and it. */
  private pullIn(s: SeatState, car: CarView, target: Vector3): void {
    s.pulledIn = false;
    if (!this.obstacles.length) return;
    const from = this.v.copy(car.pos);
    from.y += profile.rig.pullInEyeUpM;
    const dir = target.clone().sub(from);
    const len = dir.length();
    dir.divideScalar(len);
    let hit = len;
    for (const o of this.obstacles) {
      const t = rayBox(from, dir, o);
      if (t !== null && t < hit) hit = t;
    }
    if (hit < len) {
      const d = Math.max(profile.rig.pullInMinM, hit - profile.rig.pullInMarginM);
      target.copy(from).addScaledVector(dir, d);
      s.pulledIn = true;
    }
  }

  private firstPerson(s: SeatState, cam: PerspectiveCamera, car: CarView): void {
    const F = profile.firstPerson;
    // The body's pitch and roll, damped for comfort, ride on the heading: the suspension's head-bob.
    const body = this.q.copy(car.rot);
    const yawOnly = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), this.fwd);
    const tilt = yawOnly.clone().invert().multiply(body); // pitch and roll in the car's heading frame
    const comfort = new Quaternion().slerp(tilt, profile.rig.fpTiltKeep);
    const frame = yawOnly.multiply(comfort);
    s.pos.set(F.eye.rightM, F.eye.upM, F.eye.forwardM).applyQuaternion(frame).add(car.pos);
    s.look.set(0, F.lookUpM, F.lookAheadM).applyQuaternion(frame).add(car.pos);
    const fov = F.fovDeg + Math.min(profile.rig.fovKickMaxDeg, s.speed * profile.rig.fovKickPerMps);
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.position.copy(s.pos);
    cam.up.set(0, 1, 0).applyQuaternion(frame);
    cam.lookAt(s.look);
  }

  /** The mirror camera for a first-person seat: from above the roof, looking back down the road. */
  aimMirror(seat: number, cam: PerspectiveCamera, car: CarView): void {
    const M = profile.firstPerson.mirror;
    void seat;
    cam.position.copy(car.pos);
    cam.position.y += M.eyeUpM;
    if (cam.fov !== M.fovDeg) {
      cam.fov = M.fovDeg;
      cam.updateProjectionMatrix();
    }
    cam.up.copy(UP);
    cam.lookAt(this.w.copy(car.pos).addScaledVector(this.fwd, -M.lookBackM).setY(car.pos.y + M.lookUpM));
  }

  /** Introspection (R90): each seat's camera state. */
  inspect() {
    return Object.fromEntries(
      [...this.seats].map(([id, s]) => [
        id,
        { mode: s.mode, distance: this.distance(id), cuts: s.cuts, loop: s.loop, loopIn: +s.loopIn.toFixed(3), gapM: +s.gapM.toFixed(2), zoomM: +s.zoomM.toFixed(2), rollDeg: +s.rollDeg.toFixed(2), maxGapM: +s.maxGapM.toFixed(2), speed: +s.speed.toFixed(2), pulledIn: s.pulledIn, travelBlend: +s.travelBlend.toFixed(3), wayOn: +s.wayBlend.toFixed(3), liftM: +s.groundLift.toFixed(2),
          reverse: { reversing: s.rev.reversing, blend: +s.rev.t.toFixed(3), yawDeg: +((reverseYaw(s.rev) * 180) / Math.PI).toFixed(1), signedMps: +s.signedMps.toFixed(2) } },
      ]),
    );
  }
}

/** Distance along the ray to an oriented box, or null if it misses (slab test in the box's frame). */
function rayBox(from: Vector3, dir: Vector3, o: Obstacle): number | null {
  const p = from.clone().sub(o.centre).applyQuaternion(o.inv);
  const d = dir.clone().applyQuaternion(o.inv);
  let tmin = 0;
  let tmax = Infinity;
  for (const k of ['x', 'y', 'z'] as const) {
    if (Math.abs(d[k]) < 1e-9) {
      if (Math.abs(p[k]) > o.half[k]) return null;
      continue;
    }
    let t1 = (-o.half[k] - p[k]) / d[k];
    let t2 = (o.half[k] - p[k]) / d[k];
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin > 0 ? tmin : null;
}
