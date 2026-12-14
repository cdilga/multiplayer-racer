// br-654o.2.3 (owner 2026-12-14: "a clear way to have fun in races"): where the road goes, read from the map's own data.
// Every fork feature of a generated track gives a guide (where it splits, which side the branch leaves by, which way is
// shorter); the signs (fork-signs.ts), the tile's fork cue (round/hud.ts) and the camera's way on (camera/rig.ts) all
// read these, so they are right on every track the generator makes. No three.js here: plain numbers, testable in node.
import type { MapJson } from './map';
import { forkPath, forkSurface } from './fork';

export interface ForkGuide {
  /** Index into `map.features`. */
  feature: number;
  /** Route points where the branch leaves and rejoins the road. */
  from: number;
  to: number;
  /** The map's own side param (jj-map's lateral sign), kept for reference; `onRight` is what a driver sees. */
  side: 1 | -1;
  /** The branch leaves to the driver's right (measured from the branch's line against the road's direction). */
  onRight: boolean;
  /** A short cut across one bend (jj-map `cut`), not a long branch. */
  cut: boolean;
  /** What the branch is paved with: tarmac, packed-dirt or gravel. */
  surface: string;
  /** The branch's centreline, m ([x, z]), and its length and the length of road it skips. */
  branch: number[][];
  branchM: number;
  roadM: number;
  /** Which way is the shorter by at least a tenth (null: about the same). */
  shorter: 'branch' | 'road' | null;
  /** How far past `from` along the road the two ways have parted (the branch's inner edge is clear of the road's), m. */
  goreM: number;
  /** The gore: the point between the two ways there (m), and the road's direction (radians about +y). */
  gore: [number, number];
  goreYaw: number;
}

/** What a tile says coming up to a fork. */
export interface ForkCue {
  fork: number;
  /** The side of the screen the branch leaves by, from behind the car. */
  side: 'left' | 'right';
  /** Metres of road to the split (0 once the car is in its mouth). */
  aheadM: number;
  branch: string;
  branchSub: string;
  road: string;
  roadSub: string;
  /** Which way wears the shortcut colour. */
  shorter: 'branch' | 'road' | null;
}

/** The cue goes up this long before the split at the car's speed, and never nearer than `FORK_MIN_AHEAD_M`: 3 s at
 *  50 m/s, so a car that boosts after the cue went up (measured on eris: 25 to 35 m/s inside 115 m) still has its 3 s. */
export const FORK_LEAD_S = 5;
export const FORK_MIN_AHEAD_M = 150;
/** A car this far off the road is not coming up to anything (m from the centreline). */
const OFF_ROAD_M = 30;

const SURFACE_WORD: Record<string, string> = { tarmac: 'bitumen', 'packed-dirt': 'dirt', gravel: 'gravel' };

/** The words for the two ways of a fork. The shorter way is the shortcut; a branch that is the long way round says so. */
export function forkWords(g: Pick<ForkGuide, 'shorter' | 'surface' | 'branchM' | 'roadM'>): Pick<ForkCue, 'branch' | 'branchSub' | 'road' | 'roadSub'> {
  const ground = SURFACE_WORD[g.surface] ?? 'dirt';
  const saved = Math.round(Math.abs(g.roadM - g.branchM) / 10) * 10;
  if (g.shorter === 'branch') return { branch: 'Shortcut', branchSub: `${ground} · ${saved} m shorter`, road: 'Road', roadSub: 'the long way' };
  if (g.shorter === 'road') return { branch: `${ground} track`, branchSub: 'the long way', road: 'Road', roadSub: `${saved} m shorter` };
  return { branch: `${ground} track`, branchSub: 'same distance', road: 'Road', roadSub: '' };
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Wayfinder {
  readonly forks: ForkGuide[] = [];
  /** Route points (m) and the distance along the road to each (m); `total` is the lap. */
  private readonly px: Float64Array;
  private readonly pz: Float64Array;
  private readonly cum: Float64Array;
  private readonly half: Float64Array;
  private readonly total: number;
  private readonly n: number;
  private readonly closed: boolean;
  /** Per car: the fork whose cue is up (it stays up until the car is through the mouth), and the log's open entry. */
  private readonly up = new Map<number, { fork: number; shownTick: number; shownMps: number; aheadM: number; logged: boolean }>();
  /** Every approach (R90): the tick the cue went up, the car's speed and distance then, and the tick it reached the split. */
  readonly approaches: Array<{ car: number; fork: number; shownTick: number; splitTick: number; shownMps: number; aheadM: number }> = [];

  constructor(map: MapJson) {
    const pts = map.route?.points ?? [];
    this.n = pts.length;
    this.closed = !!map.route?.closed;
    this.px = Float64Array.from(pts, (p) => p.x / 1000);
    this.pz = Float64Array.from(pts, (p) => p.z / 1000);
    this.half = Float64Array.from(pts, (p) => (p.width ?? 12000) / 2000);
    this.cum = new Float64Array(this.n + 1);
    for (let i = 0; i < this.n; i++) {
      const j = (i + 1) % this.n;
      this.cum[i + 1] = this.cum[i]! + Math.hypot(this.px[j]! - this.px[i]!, this.pz[j]! - this.pz[i]!);
    }
    this.total = this.closed ? this.cum[this.n]! : (this.cum[this.n - 1] ?? 0);
    if (this.n < 3) return;
    map.features.forEach((f, feature) => {
      if (f.kind !== 'fork') return;
      const branch = forkPath(map, f.params);
      if (branch.length < 2) return;
      const [from, to] = [f.params.fromAt!, f.params.toAt!];
      const side = (f.params.side ?? 1) < 0 ? -1 : 1;
      let branchM = 0;
      for (let k = 1; k < branch.length; k++) branchM += Math.hypot(branch[k]![0]! - branch[k - 1]![0]!, branch[k]![1]! - branch[k - 1]![1]!);
      const roadM = this.along(from, to);
      const shorter = branchM < roadM * 0.9 ? 'branch' : roadM < branchM * 0.9 ? 'road' : null;
      // The gore: the first branch point whose edge is clear of the road's edge, and the road beside it.
      const half = (pts[from]!.width ?? 12000) / 2000;
      const bHalf = (f.params.widthMm ?? 9000) / 2000;
      let [gi, gb] = [from, branch[Math.min(branch.length - 1, 8)]!];
      for (const b of branch) {
        const i = this.nearest(b[0]!, b[1]!, from, 80);
        if (Math.hypot(this.px[i]! - b[0]!, this.pz[i]! - b[1]!) >= half + bHalf + 1.5) {
          [gi, gb] = [i, b];
          break;
        }
      }
      // Half way between the road's edge and the branch's edge.
      const [rx, rz] = [this.px[gi]!, this.pz[gi]!];
      const d = Math.max(Math.hypot(gb[0]! - rx, gb[1]! - rz), 1e-6);
      const mid = (half + (d - bHalf)) / 2 / d;
      // The driver's right of a heading `yaw` is (-cos yaw, sin yaw) in this right-handed, y-up world.
      const yaw = this.yawAt(gi);
      const onRight = (gb[0]! - rx) * -Math.cos(yaw) + (gb[1]! - rz) * Math.sin(yaw) > 0;
      this.forks.push({
        feature, from, to, side, onRight, cut: f.params.cut === 1, surface: forkSurface(f.params), branch, branchM, roadM, shorter,
        goreM: this.along(from, gi),
        gore: [rx + (gb[0]! - rx) * mid, rz + (gb[1]! - rz) * mid],
        goreYaw: yaw,
      });
    });
  }

  /** Metres of road from route point `a` on to route point `b` (round the lap on a closed route). */
  along(a: number, b: number): number {
    const d = this.cum[b]! - this.cum[a]!;
    return d >= 0 || !this.closed ? d : d + this.total;
  }

  /** The route point `m` metres back down the road from point `i`. */
  back(i: number, m: number): number {
    let [k, left] = [i, m];
    for (let guard = 0; guard < this.n && left > 0; guard++) {
      const p = (k + this.n - 1) % this.n;
      if (!this.closed && k === 0) break;
      left -= Math.hypot(this.px[k]! - this.px[p]!, this.pz[k]! - this.pz[p]!);
      k = p;
    }
    return k;
  }

  /** Half the road's width at point `i`, m. */
  halfWidth(i: number): number {
    return this.half[i] ?? 6;
  }

  point(i: number): [number, number] {
    return [this.px[i]!, this.pz[i]!];
  }

  /** The road's direction at point `i` (radians about +y: atan2(dx, dz)). */
  yawAt(i: number): number {
    const a = this.closed ? (i + this.n - 1) % this.n : Math.max(0, i - 1);
    const b = this.closed ? (i + 1) % this.n : Math.min(this.n - 1, i + 1);
    return Math.atan2(this.px[b]! - this.px[a]!, this.pz[b]! - this.pz[a]!);
  }

  /** The route point nearest (x, z): all of them, or `span` points on from `from`. */
  nearest(x: number, z: number, from = 0, span = this.n): number {
    let [best, bd] = [from, Infinity];
    for (let k = 0; k < span; k++) {
      const i = (from + k) % this.n;
      const d = (this.px[i]! - x) ** 2 + (this.pz[i]! - z) ** 2;
      if (d < bd) [best, bd] = [i, d];
    }
    return best;
  }

  /** The way on from (x, z) (radians about +y), or null on a map with no road: along whichever line is nearer, the road
   *  or a fork's branch; away from both, towards the road a little further on. */
  wayOn(x: number, z: number): number | null {
    if (this.n < 3) return null;
    const i = this.nearest(x, z);
    let [bd, yaw] = [Math.hypot(this.px[i]! - x, this.pz[i]! - z), this.yawAt(i)];
    for (const f of this.forks) {
      const b = f.branch;
      for (let k = 0; k < b.length; k++) {
        const d = Math.hypot(b[k]![0]! - x, b[k]![1]! - z);
        if (d >= bd) continue;
        const [p, q] = [b[Math.max(0, k - 1)]!, b[Math.min(b.length - 1, k + 1)]!];
        [bd, yaw] = [d, Math.atan2(q[0]! - p[0]!, q[1]! - p[1]!)];
      }
    }
    if (bd <= 12) return yaw;
    // Off the road: the way on is back to it, a little further round.
    let j = i;
    for (let m = 0, guard = 0; m < 25 && guard < this.n; guard++) {
      const nx = this.closed ? (j + 1) % this.n : Math.min(this.n - 1, j + 1);
      if (nx === j) break;
      m += Math.hypot(this.px[nx]! - this.px[j]!, this.pz[nx]! - this.pz[j]!);
      j = nx;
    }
    return Math.atan2(this.px[j]! - x, this.pz[j]! - z);
  }

  /** The fork cue for car `car` at (x, z) doing `mps` on sim tick `tick`, or null. Goes up `FORK_LEAD_S` before the
   *  split at the car's speed (never nearer than `FORK_MIN_AHEAD_M`) and stays up until the car is through the mouth. */
  cue(car: number, x: number, z: number, mps: number, tick: number): ForkCue | null {
    if (!this.forks.length) return null;
    const i = this.nearest(x, z);
    const off = Math.hypot(this.px[i]! - x, this.pz[i]! - z);
    const was = this.up.get(car);
    for (const [k, f] of this.forks.entries()) {
      const ahead = this.along(i, f.from);
      const past = this.along(f.from, i);
      const open = was?.fork === k;
      const coming = off <= OFF_ROAD_M && ahead > 0 && ahead <= Math.max(FORK_MIN_AHEAD_M, FORK_LEAD_S * mps);
      const inMouth = past <= f.goreM + 4 && off <= OFF_ROAD_M;
      if (!(coming || (open && inMouth))) continue;
      if (!open) this.up.set(car, { fork: k, shownTick: tick, shownMps: mps, aheadM: ahead, logged: false });
      else if (!coming && was) this.reached(car, was, tick);
      return { fork: k, side: f.onRight ? 'right' : 'left', aheadM: coming ? ahead : 0, shorter: f.shorter, ...forkWords(f) };
    }
    // The cue came down some other way (the car left the road, or was put back): not an approach.
    if (was) this.up.delete(car);
    return null;
  }

  /** Logs an approach once: the car is at (or through) the split. A car that left the road before the split isn't one. */
  private reached(car: number, was: { fork: number; shownTick: number; shownMps: number; aheadM: number; logged: boolean }, tick: number): void {
    if (was.logged) return;
    was.logged = true;
    this.approaches.push({ car, fork: was.fork, shownTick: was.shownTick, splitTick: tick, shownMps: +was.shownMps.toFixed(1), aheadM: Math.round(was.aheadM) });
    if (this.approaches.length > 2000) this.approaches.shift();
  }

  /** A respawn or a new round: the car's cue starts over. */
  forget(car?: number): void {
    if (car === undefined) this.up.clear();
    else this.up.delete(car);
  }
}

/** The bearing of (tx, tz) from (x, z) against a view looking along `viewYaw`: 0 dead ahead, + to the right, radians. */
export function bearingFrom(x: number, z: number, viewYaw: number, tx: number, tz: number): number {
  // Yaw is atan2(dx, dz) and +x is to the left of +z in this (right-handed, y up) world, so right is the negative turn.
  return wrap(viewYaw - Math.atan2(tx - x, tz - z));
}
