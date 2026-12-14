import { Soup } from './soup';
// The map renderer (P1-R03): draws a `jj.map.v1` map (plan §8.1; positions in mm, heights in cm) as the sim sees it.
// - Terrain: the heightfield, each heightfield cell split into four quarters at its edge midpoints, every quarter
//   painted by its nearest sample's surface: exactly the sim's surface lookup (jj-sim `surface_at`), so the colour
//   under a car is the grip it gets. One draw. A derby arena's jumps are painted in their own frame instead (relief.ts):
//   straight edges, tan ramps with ink lips, each face lit by its own plane; the triangles are the same.
// - Route: the centerline ribbon at each point's width and surface, white edge lines and the start line. One draw.
// - Features: route-aligned ground markings (a jump's ramp footprint and landing envelope, kerbs) until the sim drives
//   them as shapes (P1-M03d). One draw.
// - Dressing: one InstancedMesh per kit-piece type (render/kit), so draws scale with types, not placements.
// Props are dynamic: PropRenderer draws them from the snapshot's debris records with the same kit modules.
import { stationBunger, stationEsky, stationMagpie, stationMystery, stationPad, stationPie, stationRooBar, stationSanga, stationThong, stationTinnie } from '../kit/generic/item-station';
import { bungerGeometry, magpieGeometry, pieGeometry, puddleGeometry, rooBarGeometry, thongGeometry } from '../kit/generic/weapons';
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
  type Scene,
} from 'three';
import { colliderSize, ENTRIES, MODULES, withDefaults } from '../kit/registry';
import { COARSE_LAYER, DETAIL_LAYER } from '../vehicles/vehicles';
import type { Params } from '../kit/types';
import type { Frame } from '../snapshot';
import { InkHull, toon } from '../look';
import { finishBanner } from './banner';
import { bowlDesign, bowlQuads } from './bowl';
import { bridgeIndices, bridgeMesh } from './bridge';
import { forkPath, forkSurface } from './fork';
import { loopFrame, loopMesh } from './loop';
import { arenaRelief, type Emit, type JumpFrame, type V3 } from './relief';
import type { LoopShot } from '../../camera/rig';

export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}
export interface MapJson {
  terrain: { cols: number; rows: number; spacing: number; originX: number; originZ: number; heights: number[]; surfaces: string[] };
  route: {
    closed: boolean;
    start: { at: number };
    points: { x: number; y: number; z: number; width: number; bank?: number; surface: string }[];
  };
  features: { kind: string; pose: Pose; params: Params }[];
  dressing: { kitPiece: string; pose: Pose; params?: Params; collides?: boolean }[];
  props: { kitPiece: string; pose: Pose; params?: Params }[];
}

/** Surface colours: distinguishable at a glance (P1-R10 owns the final look). */
export const SURFACE_COLOURS: Record<string, string> = {
  tarmac: '#3f3f46',
  'packed-dirt': '#e0b684',
  gravel: '#a8a092',
  rock: '#7a5546',
  'off-track': '#a4502e',
};

/** The surface classes a route ribbon draws (everything but the ground beside it). */
const ROAD_SURFACES = new Set(['tarmac', 'packed-dirt', 'gravel']);

const mm = (v: number) => v / 1000;
/** The sim's yaw: centidegrees, turned clockwise seen from above (jj-sim `yaw_rotation`). */
export const yawQuat = (yaw: number, q = new Quaternion()) => q.setFromAxisAngle(new Vector3(0, 1, 0), -((yaw / 100) * Math.PI) / 180);

/** A sharp jump's design (jj-map `jump.rs`): its ramp, table and landing ramp are exact geometry above the ground, not part of
 *  the height grid. Lengths in metres. */
interface JumpDesign {
  ramp: number;
  rampW: number;
  lip: number;
  table: number;
  landW: number;
  down: number;
  blend: number;
  downBlend: number;
  launchOnly: boolean;
  /** A set piece's kicker (jj-map `setpiece`): the ramp alone, closed by a back face at the lip; the gap opens past it. */
  backFace: boolean;
  /** A set piece's gap and landing lengths (m): its exact landing surface runs from the far rim (`setpiece::landing_lift`). */
  gap: number;
  landing: number;
}
const LANDING_LIFT = 0.6;
const LANDING_TAPER = 6;
const LANDING_RISE = 3;
const LANDING_STEP = 0.5;
/** br-gw74.13.1.1.1: the last metres of a ramp up to its lip, and the first of a landing from its rim, are painted in
 *  whichever of ink or paper stands out from the surface under them (ink on the tan ramps and dirt, paper on tarmac): up
 *  close a kerb at the lip, and at whole-lap scale (the overview) two lines across the road that bracket the jump, where
 *  the tan ramp alone read as more road. */
const LIP_BAND_M = 1.5;
const lipColour = (surface: string) => {
  const n = parseInt(surface.slice(1), 16);
  const lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum > 0.45 ? '#15203a' : '#fff4de';
};
const EDGE_SLOPE = 1.5;
const jumpDesign = (p: Params, kind = 'jump'): JumpDesign | null => {
  if (p.sharp !== 1) return null;
  const m = (k: string) => (p[k] ?? 0) / 1000;
  const lip = (p.lipHeightCm ?? 0) / 100;
  if (kind === 'set-piece') {
    return { ramp: m('rampLengthMm'), rampW: m('rampWidthMm'), lip, table: 0, landW: m('rampWidthMm'), down: 0, blend: m('blendMm'), downBlend: 0, launchOnly: false, backFace: true, gap: m('gapLengthMm'), landing: m('landingLengthMm') };
  }
  const downBlend = m('downBlendMm');
  const launchOnly = p.roofTarget !== undefined;
  return { ramp: m('rampLengthMm'), rampW: m('rampWidthMm'), lip, table: launchOnly ? 0 : m('tableLengthMm'), landW: launchOnly ? m('rampWidthMm') : m('landingWidthMm'), down: launchOnly ? 0 : lip / m('downSlopeMilli') + downBlend / 2, blend: m('blendMm'), downBlend: launchOnly ? 0 : downBlend, launchOnly, backFace: false, gap: 0, landing: 0 };
};
const jumpLength = (d: JumpDesign) => d.ramp + d.table + d.down;
/** Height along the centreline before any edge slope: the blended kicker, the table, the landing ramp. */
const jumpProfile = (d: JumpDesign, u: number): number => {
  // A free kicker (no table or landing ramp): a section a ulp past its end is still its lip.
  if (d.table === 0 && d.down === 0 && u > d.ramp && u <= d.ramp + 1e-9) u = d.ramp;
  if (u < 0 || u > jumpLength(d) + 1e-9) return 0;
  if (u <= d.ramp) {
    const slope = d.lip / (d.ramp - d.blend / 2);
    return u < d.blend ? (slope * u * u) / (2 * d.blend) : slope * (u - d.blend / 2);
  }
  if (u <= d.ramp + d.table) return d.lip;
  const remaining = jumpLength(d) - u;
  const slope = d.lip / (d.down - d.downBlend / 2);
  return remaining < d.downBlend ? slope * remaining * remaining / (2 * d.downBlend) : slope * (remaining - d.downBlend / 2);
};
const jumpSide = (w: number, lat: number): number => Math.min(1, Math.max(0, (w / 2 + EDGE_SLOPE - Math.abs(lat)) / EDGE_SLOPE));
/** Height above the ground (m) at `u` along the jump and `lat` from its centreline. */
const jumpHeight = (d: JumpDesign, u: number, lat: number): number => jumpProfile(d, u) * jumpSide(u <= d.ramp ? d.rampW : d.landW, lat);

export interface MapStats {
  terrainCells: number;
  routePoints: number;
  features: number;
  kitTypes: number;
  kitInstances: number;
  /** Draw calls the map adds to one view: terrain, route, features, one per kit-piece type in use. */
  draws: number;
  /** A derby arena's jumps as its terrain paints them (relief.ts, R90): each one's frame, footprint, lips and table. */
  relief: JumpFrame[];
}

export class MapRenderer {
  readonly group = new Group();
  readonly kit = new Map<string, InstancedMesh>();
  /** Visual extras of kit pieces (a chevron's board), one instanced mesh per type in use. */
  readonly decor = new Map<string, InstancedMesh>();
  /** Ink hulls of the outlined kit types (one draw per type). */
  readonly hulls: InkHull[] = [];
  readonly stats: MapStats;
  private material = toon(new MeshLambertMaterial({ vertexColors: true }), { halftone: true, grit: true });
  /** Printed sign faces (`decor.face`): unlit, in the haze like everything else. */
  private faceMaterial = new MeshBasicMaterial({ vertexColors: true });
  private railInstances = new Map<number, { index: number; rest: Matrix4; normal: Vector3 }[]>();
  private railMatrix = new Matrix4();
  private relief: JumpFrame[] = [];
  private jumpRanges: { feature: number; from: number; to: number }[] = [];
  private bridgeRanges: { feature: number; from: number; to: number }[] = [];
  private loopRanges: { feature: number; from: number; to: number }[] = [];

  /** Hash the actual uploaded jump triangles (R90), excluding paint and decorative walls. No work until queried. */
  jumpShapes(): { feature: number; triangles: number; fingerprint: string }[] {
    return this.shapeFingerprints(this.jumpRanges);
  }

  bridgeShapes(): { feature: number; triangles: number; fingerprint: string }[] {
    return this.shapeFingerprints(this.bridgeRanges);
  }

  /** The uploaded loop triangles (jj-map `looping::loop_mesh`), hashed like `bridgeShapes`. */
  loopShapes(): { feature: number; triangles: number; fingerprint: string }[] {
    return this.shapeFingerprints(this.loopRanges);
  }

  private shapeFingerprints(ranges: {feature:number;from:number;to:number}[]): {feature:number;triangles:number;fingerprint:string}[] {
    const mesh = this.group.getObjectByName('features') as Mesh;
    const positions = mesh.geometry.getAttribute('position').array as Float32Array;
    return ranges.map(({ feature, from, to }) => {
      const bytes = new Uint8Array(positions.buffer, positions.byteOffset + from * 4, (to - from) * 4);
      let hash = 0xcbf29ce484222325n;
      for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
      return { feature, triangles: (to - from) / 9, fingerprint: hash.toString(16).padStart(16, '0') };
    });
  }

  /** Simulated W-beam motion, indexed by the map's dressing entries. Still one instanced draw for the family. */
  updateRails(f: Frame | null): void {
    const im = this.kit.get('wayfinding/guard-rail');
    if (!im || !f) return;
    for (let i = 0; i < f.rails; i++) {
      for (const rail of this.railInstances.get(f.railDressing[i]!) ?? []) {
        this.railMatrix.copy(rail.rest);
        this.railMatrix.elements[12]! += rail.normal.x * f.railOffset[i]!;
        this.railMatrix.elements[14]! += rail.normal.z * f.railOffset[i]!;
        im.setMatrixAt(rail.index, this.railMatrix);
      }
    }
    if (f.rails) im.instanceMatrix.needsUpdate = true;
  }

  /** R90: the matrices actually drawn, rather than the map's rest poses. */
  railPoses(): { dressing: number; instance: number; position: number[] }[] {
    const im = this.kit.get('wayfinding/guard-rail');
    const out: { dressing: number; instance: number; position: number[] }[] = [];
    if (im) for (const [dressing, instances] of this.railInstances) for (const rail of instances) {
      im.getMatrixAt(rail.index, this.railMatrix);
      out.push({ dressing, instance: rail.index, position: this.railMatrix.elements.slice(12, 15) });
    }
    return out;
  }

  /** `repeat`: draw the dressing this many times over (offset copies), to show draws don't grow with placements. */
  constructor(
    readonly map: MapJson,
    opts: { repeat?: number } = {},
  ) {
    this.group.name = 'map';
    this.group.add(this.terrain(), this.coarseTerrain(), this.route(), this.features());
    const kitInstances = this.dressing(opts.repeat ?? 1);
    const banner = finishBanner(map);
    if (banner) this.group.add(...banner);
    this.stats = {
      terrainCells: (map.terrain.cols - 1) * (map.terrain.rows - 1),
      routePoints: map.route.points.length,
      features: map.features.length,
      kitTypes: this.kit.size,
      kitInstances,
      draws: 3 + this.kit.size + this.decor.size + this.hulls.length + (banner?.length ?? 0),
      relief: this.relief,
    };
  }

  addTo(scene: Scene): this {
    scene.add(this.group);
    return this;
  }

  /** Frees the map's own geometry (the kit's modules are shared and stay). */
  dispose(): void {
    for (const child of this.group.children) if (child instanceof Mesh && !(child instanceof InstancedMesh)) child.geometry.dispose();
    for (const h of this.hulls) h.mesh.geometry.dispose();
    for (const d of this.decor.values()) d.geometry.dispose();
  }

  private terrain(): Mesh {
    const t = this.map.terrain;
    const s = new Soup();
    const at = (i: number, j: number) => i * t.cols + j;
    const x = (j: number) => mm(t.originX + j * t.spacing);
    const z = (i: number) => mm(t.originZ + i * t.spacing);
    // A derby arena's relief is painted by its heights (relief.ts, br-qb0l); a track's ground keeps the nearest-sample paint.
    const relief = arenaRelief(this.map, SURFACE_COLOURS['off-track']!, SURFACE_COLOURS.rock!);
    const h = (i: number, j: number) => t.heights[at(i, j)]! / 100;
    this.relief = relief?.jumps ?? [];
    const emit: Emit = (a, b, c, colour, normal) => s.tri(a, b, c, colour, normal);
    for (let i = 0; i + 1 < t.rows; i++) {
      for (let j = 0; j + 1 < t.cols; j++) {
        const [x0, x1, xm] = [x(j), x(j + 1), (x(j) + x(j + 1)) / 2];
        const [z0, z1, zm] = [z(i), z(i + 1), (z(i) + z(i + 1)) / 2];
        const [h00, h01, h10, h11] = [h(i, j), h(i, j + 1), h(i + 1, j), h(i + 1, j + 1)];
        const c = (h00 + h01 + h10 + h11) / 4;
        const e = { n: (h00 + h01) / 2, s: (h10 + h11) / 2, w: (h00 + h10) / 2, e: (h01 + h11) / 2 };
        // The road is the route ribbon's (smooth edges, banked with the road); the ground cells never paint it, or its edge
        // would step at the grid's spacing on a diagonal.
        const paint = (ii: number, jj: number) => (ROAD_SURFACES.has(t.surfaces[ii * t.cols + jj]!) ? SURFACE_COLOURS['off-track']! : SURFACE_COLOURS[t.surfaces[at(ii, jj)]!] ?? SURFACE_COLOURS['off-track']!);
        // Each quarter belongs to the sample at its corner (the sim's nearest-sample rule). Wound to face +y.
        const quad = relief
          ? (qa: V3, qb: V3, qc: V3, qd: V3, colour: string) => {
              relief.tri(qa, qb, qc, colour, emit);
              relief.tri(qa, qc, qd, colour, emit);
            }
          : (qa: V3, qb: V3, qc: V3, qd: V3, colour: string) => s.quad(qa, qb, qc, qd, colour);
        quad([x0, h00, z0], [x0, e.w, zm], [xm, c, zm], [xm, e.n, z0], paint(i, j));
        quad([xm, e.n, z0], [xm, c, zm], [x1, e.e, zm], [x1, h01, z0], paint(i, j + 1));
        quad([x0, e.w, zm], [x0, h10, z1], [xm, e.s, z1], [xm, c, zm], paint(i + 1, j));
        quad([xm, c, zm], [xm, e.s, z1], [x1, h11, z1], [x1, e.e, zm], paint(i + 1, j + 1));
      }
    }
    const m = s.mesh(this.material);
    m.name = 'terrain';
    m.layers.set(DETAIL_LAYER);
    return m;
  }

  /** The terrain for tiles too small for detail (`COARSE_LAYER`): one quad per block of cells, at most ~4000 blocks,
   *  each painted as its corner sample (br-jv69). */
  private coarseTerrain(): Mesh {
    const t = this.map.terrain;
    const k = Math.max(1, Math.ceil(Math.sqrt(((t.cols - 1) * (t.rows - 1)) / 4000)));
    const s = new Soup();
    const at = (i: number, j: number) => i * t.cols + j;
    const x = (j: number) => mm(t.originX + j * t.spacing);
    const z = (i: number) => mm(t.originZ + i * t.spacing);
    const paint = (i: number, j: number) => (ROAD_SURFACES.has(t.surfaces[at(i, j)]!) ? SURFACE_COLOURS['off-track']! : SURFACE_COLOURS[t.surfaces[at(i, j)]!] ?? SURFACE_COLOURS['off-track']!);
    const relief = arenaRelief(this.map, SURFACE_COLOURS['off-track']!, SURFACE_COLOURS.rock!);
    const h = (i: number, j: number) => t.heights[at(i, j)]! / 100;
    const emit: Emit = (a, b, c, colour, normal) => s.tri(a, b, c, colour, normal);
    for (let i = 0; i + 1 < t.rows; i += k) {
      const i1 = Math.min(i + k, t.rows - 1);
      for (let j = 0; j + 1 < t.cols; j += k) {
        const j1 = Math.min(j + k, t.cols - 1);
        const q: V3[] = [[x(j), h(i, j), z(i)], [x(j), h(i1, j), z(i1)], [x(j1), h(i1, j1), z(i1)], [x(j1), h(i, j1), z(i)]];
        if (relief) {
          relief.tri(q[0]!, q[1]!, q[2]!, paint(i, j), emit);
          relief.tri(q[0]!, q[2]!, q[3]!, paint(i, j), emit);
        } else s.quad(q[0]!, q[1]!, q[2]!, q[3]!, paint(i, j));
      }
    }
    const m = s.mesh(this.material);
    m.name = 'terrain-coarse';
    m.layers.set(COARSE_LAYER);
    return m;
  }

  /** Left-pointing unit normal of the route at point k (from its neighbours). */
  private side(k: number): [number, number] {
    const p = this.map.route.points;
    const n = p.length;
    const closed = this.map.route.closed;
    const a = p[closed ? (k - 1 + n) % n : Math.max(0, k - 1)]!;
    const b = p[closed ? (k + 1) % n : Math.min(n - 1, k + 1)]!;
    const tx = b.x - a.x;
    const tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    return [tz / l, -tx / l];
  }

  private route(): Mesh {
    const r = this.map.route;
    const p = r.points;
    const s = new Soup();
    // A derby bowl's route is the bots' ring round its floor (P1-M10), not a road: no ribbon, edge lines or start line.
    if (this.map.features.some((f) => f.kind === 'bowl')) {
      const m = s.mesh(this.material);
      m.name = 'route';
      return m;
    }
    const lift = 0.05;
    const edge = 0.3;
    const segs = r.closed ? p.length : p.length - 1;
    const elevated = new Set<number>();
    for (const f of this.map.features) if (f.kind === 'bridge') {
      const ix = bridgeIndices(this.map,f.params);
      for (const i of ix.slice(0,-1)) elevated.add(i);
    }
    // No road under a loop: the deck carries the car from the entry to the exit point.
    for (const f of this.map.features) if (f.kind === 'loop') {
      const { entry, exit } = f.params;
      if (Number.isInteger(entry) && Number.isInteger(exit)) for (let i = entry!; i < exit!; i++) elevated.add(i);
    }
    // No road over a set piece's gap (jj-map `setpiece::gap_points`): the ribbon stops under the kicker's lip and
    // starts again at the far rim.
    for (const f of this.map.features) if (f.kind === 'set-piece') {
      for (const i of this.gapPoints(f)) {
        elevated.add(i);
        elevated.add((i + p.length - 1) % p.length);
      }
    }
    // A point at lateral offset `off` from route point `k`, `y` above the ground the sim collides with there (the road lies
    // on the heightfield, so a ramp narrower than the road, or a banked corner, never leaves the ribbon floating).
    const rail = (k: number, off: number, y: number) => {
      const q = p[k % p.length]!;
      const [nx, nz] = this.side(k % p.length);
      const [x, z] = [mm(q.x) + nx * off, mm(q.z) + nz * off];
      return [x, this.groundAt(x, z) + y, z];
    };
    for (let k = 0; k < segs; k++) {
      // The explicit upper deck supplies its road. Never draw that span as a second ribbon on the lower terrain.
      if (elevated.has(k)) continue;
      const a = p[k]!;
      const b = p[(k + 1) % p.length]!;
      const [wa, wb] = [mm(a.width) / 2, mm(b.width) / 2];
      const surface = SURFACE_COLOURS[a.surface] ?? SURFACE_COLOURS.tarmac!;
      // A band between two lateral offsets (right to left, so it faces +y).
      const band = (r0: number, r1: number, l0: number, l1: number, y: number, colour: string) =>
        s.quad(rail(k, r0, y), rail(k + 1, r1, y), rail(k + 1, l1, y), rail(k, l0, y), colour);
      // The road in strips about a metre wide, each following the ground.
      const strips = Math.max(1, Math.ceil((2 * wa) / 1.2));
      for (let j = 0; j < strips; j++) {
        const [f0, f1] = [j / strips, (j + 1) / strips];
        band(-wa + 2 * wa * f0, -wb + 2 * wb * f0, -wa + 2 * wa * f1, -wb + 2 * wb * f1, lift, surface);
      }
      band(wa - edge, wb - edge, wa, wb, lift + 0.01, '#f2efe6');
      band(-wa, -wb, -wa + edge, -wb + edge, lift + 0.01, '#f2efe6');
    }
    // The start line: a chequered band across the road at the start point.
    const k = r.start.at;
    const q = p[k]!;
    const [nx, nz] = this.side(k);
    const [tx, tz] = [-nz, nx];
    const w = mm(q.width) / 2;
    const cells = 12;
    for (let c = 0; c < cells; c++) {
      for (let row = 0; row < 2; row++) {
        const l0 = -w + (2 * w * c) / cells;
        const l1 = -w + (2 * w * (c + 1)) / cells;
        const f0 = row * 0.6 - 0.6;
        const f1 = f0 + 0.6;
        const pt = (l: number, f: number) => {
          const [x, z] = [mm(q.x) + nx * l + tx * f, mm(q.z) + nz * l + tz * f];
          return [x, this.groundAt(x, z) + lift + 0.02, z];
        };
        s.quad(pt(l0, f0), pt(l0, f1), pt(l1, f1), pt(l1, f0), (c + row) % 2 ? '#f2efe6' : '#1d1c21');
      }
    }
    const m = s.mesh(this.material);
    m.name = 'route';
    return m;
  }

  /** The lip (ground point under it, m) and its unit heading for a set piece's kicker. */
  private setPieceLip(f: { pose: Pose; params: Params }): { x: number; z: number; tx: number; tz: number } {
    return this.routeAlong(this.nearestIndex(f.pose.x, f.pose.z), mm(f.params.rampLengthMm ?? 0));
  }

  /** Route points strictly inside a set piece's gap (jj-map `setpiece::gap_points`). */
  private gapPoints(f: { pose: Pose; params: Params }): number[] {
    const p = this.map.route.points;
    const n = p.length;
    const lip = this.setPieceLip(f);
    const gap = mm(f.params.gapLengthMm ?? 0);
    const base = this.nearestIndex(f.pose.x, f.pose.z);
    const out: number[] = [];
    for (let k = 0; k < n; k++) {
      const i = (base + k) % n;
      const u = (mm(p[i]!.x) - lip.x) * lip.tx + (mm(p[i]!.z) - lip.z) * lip.tz;
      if (u > gap) break;
      if (u > 0) out.push(i);
    }
    return out;
  }

  /** A set piece's safe detour (jj-map `setpiece::detour_path`): a dirt track on the ground, offset from the route
   *  from `fromAt` to `toAt`, easing out and back over 40 m at each end. */
  private detour(s: Soup, params: Params): void {
    const p = this.map.route.points;
    const n = p.length;
    const [from, to] = [params.fromAt ?? 0, params.toAt ?? 0];
    const count = ((to - from + n) % n) + 1;
    const ix = Array.from({ length: count }, (_, k) => (from + k) % n);
    const u: number[] = [0];
    for (let k = 1; k < count; k++) u.push(u[k - 1]! + Math.hypot(mm(p[ix[k]!]!.x - p[ix[k - 1]!]!.x), mm(p[ix[k]!]!.z - p[ix[k - 1]!]!.z)));
    const len = u[count - 1]!;
    const smooth = (t: number) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
    const side = params.detourSide ?? 1;
    const offset = mm(params.detourOffsetMm ?? 0);
    const half = mm(params.detourWidthMm ?? 8000) / 2;
    // An overpass leap (piece 4, br-xlvx.5) has no detour.
    if (half <= 0) return;
    const centre = ix.map((i, k) => {
      const [a, b] = [p[(i + n - 1) % n]!, p[(i + 1) % n]!];
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const [tx, tz] = [(b.x - a.x) / l, (b.z - a.z) / l];
      const lat = side * offset * smooth(u[k]! / 40) * smooth((len - u[k]!) / 40);
      return { x: mm(p[i]!.x) - tz * lat, z: mm(p[i]!.z) + tx * lat, tx, tz };
    });
    const colour = SURFACE_COLOURS['packed-dirt'] ?? '#b5793f';
    const pt = (c: { x: number; z: number; tx: number; tz: number }, lat: number) => {
      const [x, z] = [c.x - c.tz * lat, c.z + c.tx * lat];
      return [x, this.groundAt(x, z) + 0.06, z];
    };
    for (let k = 0; k + 1 < count; k++) {
      const [a, b] = [centre[k]!, centre[k + 1]!];
      // Only where the track has left the road: the road's own ribbon covers the rest.
      const off = Math.hypot(a.x - mm(p[ix[k]!]!.x), a.z - mm(p[ix[k]!]!.z));
      if (off < half + mm(p[ix[k]!]!.width) / 2) continue;
      s.quad(pt(a, half), pt(b, half), pt(b, -half), pt(a, -half), colour);
    }
  }

  /** A route fork's branch (jj-map `fork::path_of`): its loose-surface road on the ground the generator stamped for it,
   *  drawn from where its centre is a metre inside the road's edge, over the road's paint, so its mouth breaks the edge
   *  line and reads as a junction. */
  private fork(s: Soup, params: Params): void {
    const line = forkPath(this.map, params);
    const half = mm(params.widthMm ?? 10000) / 2;
    const colour = SURFACE_COLOURS[forkSurface(params)] ?? '#b5793f';
    const frames = line.map((q, k) => {
      const [a, b] = [line[Math.max(k - 1, 0)]!, line[Math.min(k + 1, line.length - 1)]!];
      const l = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!) || 1;
      return { x: q[0]!, z: q[1]!, tx: (b[0]! - a[0]!) / l, tz: (b[1]! - a[1]!) / l };
    });
    const pt = (c: { x: number; z: number; tx: number; tz: number }, lat: number) => {
      const [x, z] = [c.x - c.tz * lat, c.z + c.tx * lat];
      return [x, this.groundAt(x, z) + 0.08, z];
    };
    for (let k = 0; k + 1 < frames.length; k++) {
      const [a, b] = [frames[k]!, frames[k + 1]!];
      const road = this.nearest(a.x * 1000, a.z * 1000).point;
      if (Math.hypot(a.x - mm(road.x), a.z - mm(road.z)) < mm(road.width) / 2 - 1) continue;
      s.quad(pt(a, half), pt(b, half), pt(b, -half), pt(a, -half), colour);
    }
  }

  /** The route point nearest (x, z) mm, with its forward and left directions. */
  private nearest(x: number, z: number) {
    const p = this.map.route.points;
    let best = 0;
    let d = Infinity;
    p.forEach((q, k) => {
      const dd = (q.x - x) ** 2 + (q.z - z) ** 2;
      if (dd < d) [d, best] = [dd, k];
    });
    const [nx, nz] = this.side(best);
    return { point: p[best]!, left: [nx, nz] as const, fwd: [-nz, nx] as const };
  }

  /** Index of the route point nearest (x, z) mm. */
  private nearestIndex(x: number, z: number): number {
    let best = 0;
    let d = Infinity;
    this.map.route.points.forEach((q, k) => {
      const dd = (q.x - x) ** 2 + (q.z - z) ** 2;
      if (dd < d) [d, best] = [dd, k];
    });
    return best;
  }

  /** The point `u` metres along the route polyline from point `base`, with its unit tangent (jj-map `jump.rs` `along`). */
  private routeAlong(base: number, u: number): { x: number; z: number; tx: number; tz: number } {
    const p = this.map.route.points;
    const n = p.length;
    let rest = Math.max(u, 0);
    for (let i = base, guard = 0; ; i++, guard++) {
      const openEnd = !this.map.route.closed && i + 1 >= n;
      const a = openEnd ? p[n - 2]! : p[i % n]!;
      const b = openEnd ? p[n - 1]! : p[(i + 1) % n]!;
      const [dx, dz] = [mm(b.x - a.x), mm(b.z - a.z)];
      const len = Math.max(Math.hypot(dx, dz), 1e-9);
      if (openEnd || rest <= len || guard > n) {
        const o = openEnd ? b : a;
        const [tx, tz] = [dx / len, dz / len];
        return { x: mm(o.x) + tx * rest, z: mm(o.z) + tz * rest, tx, tz };
      }
      rest -= len;
    }
  }

  private jumpFrame(base: number, u: number, pose?: Pose): { x: number; z: number; tx: number; tz: number } {
    if (!pose) return this.routeAlong(base, u);
    const angle = pose.yaw / 100 * Math.PI / 180;
    const [tx, tz] = [Math.cos(angle), Math.sin(angle)];
    return { x: mm(pose.x) + tx * u, z: mm(pose.z) + tz * u, tx, tz };
  }

  /** A sharp jump's surface: the same triangles the sim collides with (jj-map `jump_mesh`): cross-sections every 25 cm up the
   *  ramp, then the table and the landing ramp, plus the table's front skirt at the lip. */
  private jumpMesh(s: Soup, d: JumpDesign, base: number, pose?: Pose): void {
    const colour = '#c08a5a';
    const section = (u: number, w: number): number[][] =>
      [-w / 2 - EDGE_SLOPE, -w / 2, w / 2, w / 2 + EDGE_SLOPE].map((lat) => {
        const r = this.jumpFrame(base, u, pose);
        const [x, z] = [r.x - r.tz * lat, r.z + r.tx * lat];
        return [x, this.groundAt(x, z) + jumpProfile(d, u) * jumpSide(w, lat), z];
      });
    // Counter-clockwise from above, whatever order the corners came in.
    const tri = (a: number[], b: number[], c: number[], paint = colour) => {
      const ny = (b[2]! - a[2]!) * (c[0]! - a[0]!) - (b[0]! - a[0]!) * (c[2]! - a[2]!);
      if (ny >= 0) s.tri(a, b, c, paint);
      else s.tri(a, c, b, paint);
    };
    const strip = (a: number[][], b: number[][], paint = colour) => {
      for (let j = 0; j < 3; j++) {
        tri(a[j]!, b[j]!, a[j + 1]!, paint);
        tri(a[j + 1]!, b[j]!, b[j + 1]!, paint);
      }
    };
    const steps = Math.ceil(d.ramp / 0.25);
    let prev = section(0, d.rampW);
    for (let k = 1; k <= steps; k++) {
      const next = section((d.ramp * k) / steps, d.rampW);
      strip(prev, next, d.ramp * k / steps > d.ramp - LIP_BAND_M ? lipColour(colour) : colour);
      prev = next;
    }
    if (d.launchOnly) return;
    if (d.backFace) {
      const back = prev.map((v) => [v[0]!, this.groundAt(v[0]!, v[2]!), v[2]!]);
      // Wound exactly as jj-map's (no flip, no zero-area corner), so the uploaded triangles hash the same (R90).
      const same = (a: number[], b: number[]) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
      const face = (a: number[], b: number[], c: number[]) => { if (!same(a, b) && !same(b, c) && !same(a, c)) s.tri(a, b, c, colour); };
      for (let j = 0; j < 3; j++) {
        face(prev[j]!, back[j]!, prev[j + 1]!);
        face(prev[j + 1]!, back[j]!, back[j + 1]!);
      }
      // The landing's exact surface, from the far rim (jj-map `jump_mesh` / `setpiece::landing_lift`), road coloured.
      const road = SURFACE_COLOURS[this.map.route.points[base]!.surface] ?? SURFACE_COLOURS.tarmac!;
      const [rim, end] = [d.ramp + d.gap, d.ramp + d.gap + d.landing];
      const lift = (u: number, lat: number) => {
        if (u < rim || u > end) return 0;
        const sm = (x: number) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
        return LANDING_LIFT * jumpSide(d.landW, lat) * (sm((u - rim) / LANDING_RISE) * sm((end - u) / LANDING_TAPER));
      };
      const land = (u: number): number[][] =>
        [-d.landW / 2 - EDGE_SLOPE, -d.landW / 2, d.landW / 2, d.landW / 2 + EDGE_SLOPE].map((lat) => {
          const r = this.jumpFrame(base, u, pose);
          const [x, z] = [r.x - r.tz * lat, r.z + r.tx * lat];
          return [x, this.groundAt(x, z) + lift(u, lat), z];
        });
      prev = land(rim);
      const front = prev.map((v) => [v[0]!, this.groundAt(v[0]!, v[2]!), v[2]!]);
      for (let j = 0; j < 3; j++) {
        face(prev[j]!, prev[j + 1]!, front[j]!);
        face(prev[j + 1]!, front[j + 1]!, front[j]!);
      }
      const landSteps = Math.ceil(d.landing / LANDING_STEP);
      for (let k = 1; k <= landSteps; k++) {
        const next = land(rim + (d.landing * k) / landSteps);
        const deck = (d.landing * (k - 1)) / landSteps < LIP_BAND_M ? lipColour(road) : road;
        for (let j = 0; j < 3; j++) {
          tri(prev[j]!, next[j]!, prev[j + 1]!, j === 1 ? deck : colour);
          tri(prev[j + 1]!, next[j]!, next[j + 1]!, j === 1 ? deck : colour);
        }
        prev = next;
      }
      return;
    }
    prev = section(d.ramp, d.landW);
    const skirt = prev.map((v) => [v[0]!, this.groundAt(v[0]!, v[2]!), v[2]!]);
    for (let j = 0; j < 3; j++) {
      tri(prev[j]!, skirt[j]!, prev[j + 1]!);
      tri(prev[j + 1]!, skirt[j]!, skirt[j + 1]!);
    }
    const tableSteps = Math.max(1, Math.ceil(d.table / .25));
    for (let k = 1; k <= tableSteps; k++) {
      const next = section(d.ramp + d.table * k / tableSteps, d.landW);
      // The table's far edge, where it drops to the landing ramp, gets the band too.
      strip(prev, next, d.table > 2 * LIP_BAND_M && d.table * k / tableSteps > d.table - LIP_BAND_M ? lipColour(colour) : colour);
      prev = next;
    }
    const downSteps = Math.ceil(d.down / .25);
    for (let k = 1; k <= downSteps; k++) {
      const next = section(d.ramp + d.table + d.down * k / downSteps, d.landW);
      strip(prev, next);
      prev = next;
    }
  }

  /** The core's features as painted markings and ramp walls on the ground they lie on (never floating pads): a jump is a ramp
   *  with low stone walls along its sides and white lines across it; a creek dip is a muddy wash; crests and whoops show as
   *  the ground itself. Everything follows the heightfield. */
  private features(): Mesh {
    const s = new Soup();
    for (const [feature, f] of this.map.features.entries()) {
      if (f.kind === 'bridge') {
        const mesh = bridgeMesh(this.map,f.params);
        if (mesh) {
          const from = s.pos.length;
          for (const [i,tri] of mesh.triangles.entries()) {
            // Deck in the road's colour, barriers white, piers concrete.
            const colour = mesh.beams[i] === 3 ? '#a39d92' : mesh.beams[i] ? '#f2efe6' : SURFACE_COLOURS[mesh.surfaces[i]!] ?? SURFACE_COLOURS.tarmac!;
            s.tri(mesh.vertices[tri[0]!]!,mesh.vertices[tri[1]!]!,mesh.vertices[tri[2]!]!,colour);
          }
          this.bridgeRanges.push({feature,from,to:s.pos.length});
        }
        continue;
      }
      if (f.kind === 'loop') {
        const mesh = loopMesh(this.map, f.params);
        if (mesh) {
          const from = s.pos.length;
          for (const [i, tri] of mesh.triangles.entries()) {
            // Deck in the road's colour, barriers white (as a bridge).
            const colour = mesh.beams[i] ? '#f2efe6' : SURFACE_COLOURS[mesh.surfaces[i]!] ?? SURFACE_COLOURS.tarmac!;
            s.tri(mesh.vertices[tri[0]!]!, mesh.vertices[tri[1]!]!, mesh.vertices[tri[2]!]!, colour);
          }
          this.loopRanges.push({ feature, from, to: s.pos.length });
        }
        continue;
      }
      if (f.kind === 'fork') {
        this.fork(s, f.params);
        continue;
      }
      // The derby bowl (P1-M10) is its own revolved mesh, the sim's triangles: no route to follow.
      if (f.kind === 'bowl') {
        const bowl = bowlDesign(f.pose, f.params);
        if (bowl) bowlQuads(bowl, (a, b, c, d, colour) => s.quad(a, b, c, d, colour));
        continue;
      }
      const near = this.nearest(f.pose.x, f.pose.z);
      const [fx, fz] = near.fwd;
      const [lx, lz] = near.left;
      const ox = mm(f.pose.x);
      const oz = mm(f.pose.z);
      // A sharp jump follows the route's polyline and stands above the ground by its exact height (see `jumpMesh`).
      const design = f.kind === 'jump' || f.kind === 'set-piece' ? jumpDesign(f.params, f.kind) : null;
      const base = design ? this.nearestIndex(f.pose.x, f.pose.z) : 0;
      const freePose = design?.launchOnly ? f.pose : undefined;
      const at = (along: number, lat: number, lift: number): number[] => {
        if (design) {
          const r = this.jumpFrame(base, along, freePose);
          const [x, z] = [r.x - r.tz * lat, r.z + r.tx * lat];
          return [x, this.groundAt(x, z) + jumpHeight(design, along, lat) + lift, z];
        }
        const [x, z] = [ox + fx * along + lx * lat, oz + fz * along + lz * lat];
        return [x, this.groundAt(x, z) + lift, z];
      };
      // Paint on the ground over `a..b` metres along the route and `half` metres either side, in squares about a metre across.
      const paint = (a: number, b: number, half: number, colour: string, lift: number) => {
        const [na, nl] = [Math.max(1, Math.ceil((b - a) / 1)), Math.max(1, Math.ceil((2 * half) / 1))];
        for (let i = 0; i < na; i++) {
          for (let j = 0; j < nl; j++) {
            const [a0, a1] = [a + ((b - a) * i) / na, a + ((b - a) * (i + 1)) / na];
            const [l0, l1] = [-half + (2 * half * j) / nl, -half + (2 * half * (j + 1)) / nl];
            s.quad(at(a0, l0, lift), at(a1, l0, lift), at(a1, l1, lift), at(a0, l1, lift), colour);
          }
        }
      };
      // A low stone wall along `a..b`, centred `lat` metres from the route (positive left), 0.5 m wide and standing 0.55 m high.
      const wall = (a: number, b: number, lat: number, colour: string) => {
        const n = Math.max(1, Math.ceil((b - a) / 1));
        for (let i = 0; i < n; i++) {
          const [a0, a1] = [a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n];
          const [l0, l1] = [lat - 0.25, lat + 0.25];
          const top = (aa: number, ll: number) => at(aa, ll, 0.55);
          const foot = (aa: number, ll: number) => at(aa, ll, -0.1);
          s.quad(top(a0, l0), top(a1, l0), top(a1, l1), top(a0, l1), colour);
          s.quad(foot(a0, l0), foot(a1, l0), top(a1, l0), top(a0, l0), '#7a3a26');
          s.quad(top(a0, l1), top(a1, l1), foot(a1, l1), foot(a0, l1), '#7a3a26');
        }
      };
      if (design) {
        const from = s.pos.length;
        this.jumpMesh(s, design, base, freePose);
        this.jumpRanges.push({ feature, from, to: s.pos.length });
      }
      if (f.kind === 'set-piece') this.detour(s, f.params);
      if (f.kind === 'jump' || f.kind === 'set-piece') {
        const ramp = mm(f.params.rampLengthMm ?? 8000);
        const width = mm(f.params.rampWidthMm ?? 4500) / 2;
        for (const k of [0.3, 0.55, 0.8]) paint(ramp * k, ramp * k + 0.18, width, '#f2efe6', 0.075);
        wall(0, ramp, -width - 0.1, '#a2502f');
        wall(0, ramp, width + 0.1, '#a2502f');
      } else if (f.kind === 'creek-dip') {
        paint(0, mm(f.params.lengthMm ?? 20000), 6, '#8f6a45', 0.07);
      } else if (f.kind === 'kerb') {
        const depth = mm(f.params.depthMm ?? 400);
        for (let b = 0; b < 8; b++) paint(b * 0.75 - 3, (b + 1) * 0.75 - 3, depth / 2, b % 2 ? '#f2efe6' : '#d8432f', 0.06);
      }
    }
    const m = s.mesh(this.material);
    m.name = 'features';
    return m;
  }

  private dressing(repeat: number): number {
    const byType = new Map<string, { pose: Pose; params: Params; dressing: number }[]>();
    for (let r = 0; r < repeat; r++) {
      for (const [dressing, d] of this.map.dressing.entries()) {
        // Item stations are drawn from the snapshot (ready or recharging, P1-W04), not as static dressing.
        if (d.kitPiece === 'generic/item-station') continue;
        // Copies shift 3 m sideways per repeat: a draw-count probe, never a shipped placement.
        const pose = r === 0 ? d.pose : { ...d.pose, x: d.pose.x + r * 3000, z: d.pose.z + r * 3000 };
        (byType.get(d.kitPiece) ?? byType.set(d.kitPiece, []).get(d.kitPiece)!).push({ pose, params: d.params ?? {}, dressing });
      }
    }
    const m = new Matrix4();
    const q = new Quaternion();
    const v = new Vector3();
    const sc = new Vector3();
    let total = 0;
    for (const [id, list] of byType) {
      const entry = ENTRIES[id];
      const mod = MODULES[id];
      if (!entry || !mod) throw new Error(`no kit module for ${id}`);
      const im = new InstancedMesh(mod.geometry(), this.material, list.length);
      im.name = id;
      // Roadside scatter and wayfinding are fine detail: tiles too small for them don't draw them (br-jv69).
      if (id.startsWith('outback_dirt/') || id.startsWith('wayfinding/')) im.layers.set(DETAIL_LAYER);
      im.castShadow = true;
      im.receiveShadow = true;
      im.frustumCulled = false;
      list.forEach(({ pose, params, dressing }, i) => {
        const p = withDefaults(entry, params);
        im.setMatrixAt(i, m.compose(v.set(mm(pose.x), mm(pose.y), mm(pose.z)), yawQuat(pose.yaw, q), sc.fromArray(mod.scale(p))));
        if (id === 'wayfinding/guard-rail') {
          const instances = this.railInstances.get(dressing) ?? [];
          instances.push({ index: i, rest: m.clone(), normal: new Vector3(0, 0, 1).applyQuaternion(q) });
          this.railInstances.set(dressing, instances);
        }
      });
      this.kit.set(id, im);
      this.group.add(im);
      if (mod.ink || id.startsWith('generic/')) {
        const hull = new InkHull(im);
        this.hulls.push(hull);
        this.group.add(hull.mesh);
      }
      if (mod.decor) {
        const variants = new Map<string, typeof list>();
        for (const item of list) {
          const variant = mod.decor.variant?.(withDefaults(entry, item.params)) ?? '';
          (variants.get(variant) ?? variants.set(variant, []).get(variant)!).push(item);
        }
        for (const [variant, instances] of variants) {
          const d = new InstancedMesh(mod.decor.geometry(variant), mod.decor.face ? this.faceMaterial : this.material, instances.length);
          d.name = `${id}.decor`;
          d.castShadow = true;
          d.frustumCulled = false;
          instances.forEach(({ pose, params }, i) => {
            const p = withDefaults(entry, params);
            d.setMatrixAt(i, m.compose(v.set(mm(pose.x), mm(pose.y) + mod.decor!.lift(p), mm(pose.z)), yawQuat(pose.yaw, q), sc.fromArray(mod.decor!.scale(p))));
          });
          this.decor.set(variant ? `${id}:${variant}` : id, d);
          this.group.add(d);
        }
      }
      total += list.length;
    }
    return total;
  }

  /** The terrain's height (m) at (x, z), bilinear over the heightfield like the ground the car drives on. */
  groundAt = (x: number, z: number): number => {
    const t = this.map.terrain;
    const c = Math.min(Math.max((x * 1000 - t.originX) / t.spacing, 0), t.cols - 1);
    const r = Math.min(Math.max((z * 1000 - t.originZ) / t.spacing, 0), t.rows - 1);
    const [c0, r0] = [Math.floor(c), Math.floor(r)];
    const [c1, r1] = [Math.min(c0 + 1, t.cols - 1), Math.min(r0 + 1, t.rows - 1)];
    const h = (cc: number, rr: number) => t.heights[rr * t.cols + cc]! / 100;
    const top = h(c0, r0) + (h(c1, r0) - h(c0, r0)) * (c - c0);
    const bot = h(c0, r1) + (h(c1, r1) - h(c0, r1)) * (c - c0);
    return top + (bot - top) * (r - r0);
  };

  /** The `collides` dressing as oriented boxes: what the chase cameras pull in front of (P1-R05). */
  /** Each loop's frame for the chase camera's loop shot (camera/rig.ts `LoopShot`). */
  loopShots(): LoopShot[] {
    const shots: LoopShot[] = [];
    for (const f of this.map.features) if (f.kind === 'loop') {
      const fr = loopFrame(this.map, f.params);
      if (fr) shots.push({ entry: new Vector3(...fr.e), forward: new Vector3(fr.forward[0], 0, fr.forward[1]), left: new Vector3(fr.left[0], 0, fr.left[1]),
        runOut: fr.runOut, shift: fr.shift, radius: f.params.radiusMm! / 1000, halfWidth: fr.halfWidth, rise: fr.yExit - fr.e[1] });
    }
    return shots;
  }

  obstacles(): { centre: Vector3; half: Vector3; inv: Quaternion }[] {
    return this.map.dressing
      .filter((d) => d.collides && ENTRIES[d.kitPiece])
      .map((d) => {
        const size = colliderSize(ENTRIES[d.kitPiece]!, d.params ?? {});
        return {
          centre: new Vector3(mm(d.pose.x), mm(d.pose.y) + size[1] / 2, mm(d.pose.z)),
          half: new Vector3(size[0] / 2, size[1] / 2, size[2] / 2),
          inv: yawQuat(d.pose.yaw).invert(),
        };
      });
  }

  /** Each registry entry's collider extent next to its rendered bounds at the same params (sim and render agree). */
  static kitBounds(): { id: string; collider: number[]; rendered: number[] }[] {
    return Object.values(ENTRIES).map((entry) => {
      const mod = MODULES[entry.id];
      if (!mod) return { id: entry.id, collider: colliderSize(entry, {}), rendered: [] };
      const p = withDefaults(entry, {});
      const g = mod.geometry();
      g.computeBoundingBox();
      const b = g.boundingBox!;
      const [sx, sy, sz] = mod.scale(p);
      return {
        id: entry.id,
        collider: colliderSize(entry, p),
        rendered: [(b.max.x - b.min.x) * sx, b.max.y * sy, (b.max.z - b.min.z) * sz, b.min.y * sy],
      };
    });
  }
}

/** Draws the snapshot's dynamic props (map props, dropped cones, spawned debris) with the kit modules. */
export class PropRenderer {
  private meshes = new Map<string, InstancedMesh>();
  private material = toon(new MeshLambertMaterial({ vertexColors: true }), { halftone: true });
  private m = new Matrix4();
  private local = new Matrix4();
  private q = new Quaternion();
  private v = new Vector3();
  private one = new Vector3(1, 1, 1);
  /** The kit piece of each map prop the sim created, in its order (the sim skips a prop with no registry entry). */
  private mapProps: { id: string; params: Params }[];

  constructor(
    private scene: Scene,
    map: MapJson | null,
  ) {
    this.mapProps = (map?.props ?? []).filter((p) => ENTRIES[p.kitPiece]).map((p) => ({ id: p.kitPiece, params: p.params ?? {} }));
  }

  /** Takes this map's prop meshes out of the scene (the next map brings its own). */
  dispose(): void {
    for (const im of this.meshes.values()) this.scene.remove(im);
    this.meshes.clear();
  }

  /** Debris i: a map prop while i is one of them (kind 0), a dropped cone (kind 1), else spawned debris. */
  private pieceOf(i: number, kind: number): { id: string; params: Params } {
    if (kind === 1) return { id: 'generic/cone', params: {} };
    if (kind === DEBRIS_BOOMERANG) return { id: 'item/boomerang', params: {} };
    if (kind === STATION_BOOMERANG) return { id: 'generic/item-station', params: {} };
    if (kind === STATION_SANGA) return { id: 'item/station-sanga', params: {} };
    if (kind === STATION_TINNIE) return { id: 'item/station-tinnie', params: {} };
    if (kind === STATION_ESKY) return { id: 'item/station-esky', params: {} };
    if (kind === DEBRIS_ESKY) return { id: 'item/esky', params: {} };
    if (kind === STATION_RECHARGING) return { id: 'item/station-charging', params: {} };
    const weapon = WEAPON_PIECES[kind];
    if (weapon) return { id: weapon, params: {} };
    return this.mapProps[i] ?? { id: 'debris', params: {} };
  }

  private mesh(id: string, n: number): InstancedMesh {
    let im = this.meshes.get(id);
    if (!im || im.instanceMatrix.count < n) {
      let cap = Math.max(8, im?.instanceMatrix.count ?? 8);
      while (cap < n) cap *= 2;
      if (im) this.scene.remove(im);
      const mod = MODULES[id];
      const special: Record<string, () => BufferGeometry> = {
        'item/boomerang': boomerangGeometry,
        'item/station-sanga': stationSanga,
        'item/station-tinnie': stationTinnie,
        'item/station-esky': stationEsky,
        'item/esky': eskyGeometry,
        'item/station-charging': stationPad,
        'item/station-roo-bar': stationRooBar,
        'item/station-bunger': stationBunger,
        'item/station-magpie': stationMagpie,
        'item/magpie': magpieGeometry,
        'item/bunger': bungerGeometry,
        'item/roo-bar': rooBarGeometry,
        'item/thong': thongGeometry,
        'item/pie': pieGeometry,
        'item/pie-puddle': puddleGeometry,
        'item/station-thong': stationThong,
        'item/station-pie': stationPie,
        'item/station-mystery': stationMystery,
        // A blast has no body: the effects draw its ring (fx/emit.ts).
        'item/blast': () => new BufferGeometry(),
      };
      im = new InstancedMesh(mod ? mod.geometry() : (special[id] ?? debrisGeometry)(), this.material, cap);
      im.name = `prop:${id}`;
      im.castShadow = true;
      im.frustumCulled = false;
      this.meshes.set(id, im);
      this.scene.add(im);
    }
    return im;
  }

  /** `cars`: the frame's cars as drawn (interpolated), for what rides on a car (a fitted roo bar). */
  update(f: Frame | null, cars?: { cars: number; id: Uint32Array; pos: Float32Array; rot: Float32Array }): void {
    const groups = new Map<string, number[]>();
    for (let i = 0; f && i < f.debris; i++) {
      const { id } = this.pieceOf(i, f.debrisKind[i]!);
      (groups.get(id) ?? groups.set(id, []).get(id)!).push(i);
    }
    for (const [id, im] of this.meshes) if (!groups.has(id)) im.count = 0;
    for (const [id, list] of groups) {
      const im = this.mesh(id, list.length);
      const entry = ENTRIES[id];
      list.forEach((i, k) => {
        if (id === 'item/roo-bar') {
          // A fitted roo bar's record names its car (x) and the nose's offset along the car (y), not a place: it is drawn
          // on that car's own interpolated pose, so it never leads or trails the car between snapshots.
          const car = cars ? cars.id.subarray(0, cars.cars).indexOf(Math.round(f!.debrisPos[i * 3]!)) : -1;
          if (car < 0) return void im.setMatrixAt(k, this.m.makeScale(0, 0, 0));
          this.m.compose(this.v.fromArray(cars!.pos, car * 3), this.q.fromArray(cars!.rot, car * 4), this.one);
          this.local.makeTranslation(0, 0, f!.debrisPos[i * 3 + 1]!);
          return void im.setMatrixAt(k, this.m.multiply(this.local));
        }
        const piece = this.pieceOf(i, f!.debrisKind[i]!);
        // The sim's prop body sits at the middle of its proxy; kit geometry stands on its origin.
        const half = entry ? colliderSize(entry, piece.params)[1] / 2 : 0;
        const scale = MODULES[id]?.scale(entry ? withDefaults(entry, piece.params) : {}) ?? [1, 1, 1];
        this.m.compose(this.v.fromArray(f!.debrisPos, i * 3), this.q.fromArray(f!.debrisRot, i * 4), this.one);
        this.local.makeScale(scale[0], scale[1], scale[2]).setPosition(0, -half, 0);
        im.setMatrixAt(k, this.m.multiply(this.local));
      });
      im.count = list.length;
      im.instanceMatrix.needsUpdate = true;
    }
  }

  /** Instances drawn per prop type. */
  counts(): Record<string, number> {
    return Object.fromEntries([...this.meshes].map(([id, im]) => [id, im.count]));
  }
}

/** A boomerang in the air (P1-W02a), the snapshot's debris kind 4 after debris, cone, part and husk. */
const DEBRIS_BOOMERANG = 4;
/** Item stations (P1-W04): ready with a boomerang, recharging, ready with a sanga. */
const STATION_BOOMERANG = 5;
const STATION_RECHARGING = 6;
const STATION_SANGA = 7;
/** ... ready with a tinnie, ready with an esky; and a dropped esky (a dynamic prop that stays for the round). */
const STATION_TINNIE = 8;
const STATION_ESKY = 9;
const DEBRIS_ESKY = 10;
/** br-bhkz.3: stations ready with a roo bar, a bunger or a magpie (11-13); a magpie in flight (14), a lit bunger (15), its
 *  blast (16, drawn by the effects) and a roo bar fitted on a car's nose (17). `jj_sim::items`' snapshot kind words. */
const WEAPON_PIECES: Record<number, string> = {
  11: 'item/station-roo-bar',
  12: 'item/station-bunger',
  13: 'item/station-magpie',
  14: 'item/magpie',
  15: 'item/bunger',
  16: 'item/blast',
  17: 'item/roo-bar',
  // br-pz5a.3: a thong in flight (18), a pie in the air (19), its gravy puddle (20), stations ready with a thong or a pie (21-22).
  18: 'item/thong',
  19: 'item/pie',
  20: 'item/pie-puddle',
  21: 'item/station-thong',
  22: 'item/station-pie',
  // br-654o.1: a race's box, a mystery until a car takes it (what it gives depends on that car's position).
  23: 'item/station-mystery',
};

/** A dropped esky: a red cooler box with a white lid and a latch, matching the sim's 1.1 x 0.76 x 0.8 m body. */
function eskyGeometry(): BufferGeometry {
  const s = new Soup();
  const [hx, hy, hz] = [0.55, 0.38, 0.4];
  const box = (y0: number, y1: number, x: number, z: number, colour: string) => {
    const f: number[][][] = [
      [[-x, y0, z], [x, y0, z], [x, y1, z], [-x, y1, z]],
      [[x, y0, -z], [-x, y0, -z], [-x, y1, -z], [x, y1, -z]],
      [[-x, y1, z], [x, y1, z], [x, y1, -z], [-x, y1, -z]],
      [[-x, y0, -z], [x, y0, -z], [x, y0, z], [-x, y0, z]],
      [[x, y0, z], [x, y0, -z], [x, y1, -z], [x, y1, z]],
      [[-x, y0, -z], [-x, y0, z], [-x, y1, z], [-x, y1, -z]],
    ];
    for (const q of f) s.quad(q[0]!, q[1]!, q[2]!, q[3]!, colour);
  };
  box(-hy, hy * 0.35, hx, hz, '#d8452f');
  box(hy * 0.35, hy, hx + 0.02, hz + 0.02, '#f4f1ea');
  box(hy * 0.2, hy * 0.6, 0.1, hz + 0.04, '#3b3a40');
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(s.pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(s.colour), 3));
  g.computeVertexNormals();
  return g;
}

/** A code-built boomerang (R81): two flat wooden arms at 100 degrees with painted stripes, about 2.4 m tip to tip
 *  (cartoon-sized so it reads on a TV across the room), centred on its spin axis. */
function boomerangGeometry(): BufferGeometry {
  const s = new Soup();
  const arm = (angle: number, colour: string, lift: number, w: number) => {
    const [c, si] = [Math.cos(angle), Math.sin(angle)];
    const [l, t] = [1.25, 0.06];
    const corner = (u: number, v: number): number[] => [u * c - v * si, lift, u * si + v * c];
    const top = [corner(0, -w), corner(l, -w), corner(l, w), corner(0, w)].map(([x, y, z]) => [x!, y! + t, z!]);
    const bottom = [corner(0, w), corner(l, w), corner(l, -w), corner(0, -w)].map(([x, y, z]) => [x!, y! - t, z!]);
    s.quad(top[0]!, top[3]!, top[2]!, top[1]!, colour);
    s.quad(bottom[0]!, bottom[3]!, bottom[2]!, bottom[1]!, colour);
    for (let k = 0; k < 4; k++) {
      const [a, b] = [top[k]!, top[(k + 1) % 4]!];
      const [bb, ba] = [[b[0]!, b[1]! - 2 * t, b[2]!], [a[0]!, a[1]! - 2 * t, a[2]!]];
      s.quad(a, ba, bb, b, colour);
    }
  };
  const half = (100 * Math.PI) / 180 / 2;
  arm(-half, '#b5763a', 0, 0.2);
  arm(half, '#b5763a', 0, 0.2);
  arm(-half, '#f2c230', 0.001, 0.07);
  arm(half, '#d8452f', 0.001, 0.07);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(s.pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(s.colour), 3));
  g.computeVertexNormals();
  return g;
}

/** Spawned debris has no kit piece: a dark half-metre chunk. */
function debrisGeometry(): BufferGeometry {
  const s = new Soup();
  const h = 0.25;
  const faces: number[][][] = [
    [[-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]],
    [[h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h]],
    [[-h, h, h], [h, h, h], [h, h, -h], [-h, h, -h]],
    [[-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h]],
    [[h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h]],
    [[-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h]],
  ];
  for (const f of faces) s.quad(f[0]!, f[1]!, f[2]!, f[3]!, '#3b3a40');
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(s.pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(s.colour), 3));
  g.computeVertexNormals();
  return g;
}
