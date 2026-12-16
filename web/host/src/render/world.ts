// The host renderer's foundation (P1-R01): one canvas at the display's native pixel resolution (R111), the world scene,
// interpolated from snapshots (the sim worker's or the synthetic source's), and one overview camera. Cars are the
// instanced vehicle renderer's (P1-R02) and the map and props the map renderer's (P1-R03); the grid of player tiles is P1-R04 and
// the cameras P1-R05 (`tiles` is a plain chase-camera view until then). Instance buffers grow with the field: there is
// no car or debris cap.
import { flightZones } from '../camera/flights';
import {
  type Camera,
  Color,
  DirectionalLight,
  GridHelper,
  HemisphereLight,
  Matrix4,
  Mesh,
  Object3D,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  Vector3,
} from 'three';
import type { Snapshot } from '../worker/client';
import type { Backend } from './backend';
import { Interpolator, type Sampled } from './interp';
import { decodeSnapshot, isPractice, type Frame } from './snapshot';
import { followSun } from './look';
import type { SnapshotSource } from './synthetic';
import { MapRenderer, PropRenderer, SURFACE_COLOURS, type MapJson } from './map/map';
import { rosterSources } from './vehicles/registry';
import { lodForTileHeight, useLod, VehicleRenderer } from './vehicles/vehicles';
import { GridAnimator, type Layout } from '../layout/grid';
import { CameraRig, PROFILE as CAMERA, type CameraMode, type Obstacle } from '../camera/rig';
import { FrameBudget, stepBelow, type AutoEvent, type Source } from './resolution';
import { IdentifyMarks } from './identify';
import { LaunchCallouts, type CalloutView } from './launch-callout';
import { MissedGates } from './missed-gate';
import { ForkSigns } from './map/fork-signs';
import { Wayfinder, bearingFrom, type ForkCue } from './map/wayfinding';
import { OVERVIEW, OverviewRig, type OverviewPose } from '../camera/overview/rig';
import { OverviewRings } from '../ui/overview/rings';
import { Flyover } from '../camera/flyover';
import { TICK_HZ } from './synthetic';

export interface NameplatePoint {
  tile: number; car: number; id: number; x: number; y: number; font: number;
  /** Where the car itself is (CSS px): the label's leader line points to it. */
  carX: number;
  carY: number;
  /** The overview only: the screen direction (unit, y down) beside the car, away from the road it is on, that the label
   *  stands off in. Null in a tile (the label stands above the car). */
  side: [number, number] | null;
  /** The arena Overview (P1-R11): the plate carries the name as well as the number. */
  named?: boolean;
  clip: { left: number; right: number; top: number; bottom: number };
}

/** The host's camera choice (P1-R11): Auto is the Overview on an arena map and the Grid on a track. */
export type ViewChoice = 'auto' | 'grid' | 'overview';

/** The arena Overview's framing as data (R90): each car's screen box, the median car height against the TV target, the
 *  padded envelope's unused share of the gameplay frame, and whether the cars are spread wider than the arena view. */
export interface OverviewStats {
  /** Gameplay frame, CSS px (the canvas between the HUD's edge bands). */
  frame: { left: number; top: number; right: number; bottom: number };
  cars: Array<{ car: number; box: [number, number, number, number]; inFrame: boolean }>;
  medianCarPx: number;
  targetPx: number;
  envelope: [number, number, number, number] | null;
  unusedShare: number;
  /** The cars want more than the whole arena view, or read smaller than the target: offer the Grid. */
  spread: boolean;
  frameM: number;
  wantedM: number;
  maxFrameM: number;
}

/** Spare cells and gutters: the painted paper backdrop, never black (tokens.json palette.paper). */
const PAPER = new Color('#FFF4DE');
const SKY = new Color('#9fc6d8');

/** The host's Render resolution setting (R111): Native by default; the host may choose less. */
export type ResolutionMode = Source;

/** The tiled view (P1-R04's grid; a plain chase camera per tile until the cameras, P1-R05). */
export interface TileView {
  /** Seats on screen; tile k is seat k + 1 in join order. */
  count: number;
  /** A LOD class per tile; otherwise from the tile's height (lodForTileHeight). */
  lods?: number[];
  /** The car (index in the snapshot) each tile follows; otherwise tile k follows car k. */
  follow?: number[];
  /** Degrees a tile's debug camera swings round its car from behind (captures of a car's side); a tile with an orbit
   *  bypasses its seat's camera. */
  orbit?: number[];
  /** Capture framing of an actual car-under-car crossing; used only by the debug orbit. */
  orbitDistance?: number;
  orbitHeight?: number;
  orbitTargetHeight?: number;
  /** Each seat's starting camera mode (the controller's SetCamera changes it). */
  modes?: CameraMode[];
  /** Free drive (P1-G04): one tile per car in the snapshot, growing and shrinking as seats join and leave. */
  auto?: boolean;
}

export interface WorldStats {
  backend: string;
  /** Backing store in device pixels, and the CSS size it covers. */
  width: number;
  height: number;
  cssWidth: number;
  cssHeight: number;
  dpr: number;
  /** The scale actually drawn at (the choice, or lower after an automatic step). */
  scale: number;
  /** The host's chosen scale (1 = Native). */
  userScale: number;
  /** Where the resolution comes from: native, the host's choice (user), or an automatic measured last resort (auto). */
  resolution: ResolutionMode;
  /** The native size the canvas wanted (device pixels), before the setting or any browser limit. */
  nativeWidth: number;
  nativeHeight: number;
  /** Automatic lowerings so far (each after a measured frame-budget miss), and the last frame interval / p95 seen. */
  autoEvents: AutoEvent[];
  frameMs: number;
  p95Ms: number;
  budgetMs: number;
  /** Set when the browser's limit (max canvas/texture size) stopped native resolution. */
  limitedBy: string | null;
  frames: number;
  tick: number;
  cars: number;
  debris: number;
  snapped: number;
  drawCalls: number;
  triangles: number;
  /** The LOD class each tile drew (one entry for the overview camera). */
  lods: number[];
  /** P1-C10: shadow passes drawn for practice tiles since the page opened (one per practising tile per frame). */
  practiceShadowPasses?: number;
}

/** A map built but not yet shown (`World.stageMap`). */
export interface StagedMap {
  map: MapJson;
  renderer: MapRenderer;
}

/** One frame of seat 1's camera, as the judder probe reads it. */
export interface CameraTraceFrame {
  now: number;
  /** The frame's rAF timestamp: when it reaches the screen (0 for a frame drawn outside the loop). */
  vsync: number;
  tick: number;
  mode: CameraMode;
  cam: [number, number, number];
  fov: number;
  car: [number, number, number];
  speed: number;
}

/** br-654o.2.3/.2.6: what one tile tells its player about where to go: the fork ahead, or the gate it missed (the
 *  bearing against the tile's own camera, radians, + to the right; and how far, m). */
export interface TileGuide {
  tile: number;
  car: number;
  fork?: ForkCue;
  gate?: { bearing: number; m: number };
}

export class World {
  readonly scene = new Scene();
  /** Identify's number over the car, in every view (P1-R06). */
  readonly identifyMarks = new IdentifyMarks(this.scene);
  readonly launchCallouts = new LaunchCallouts(this.scene);
  /** br-8h3u.18: the way back to a missed gate: a beacon on the gate (the arrow is the tile's guide, br-654o.2.6). */
  readonly missedGates = new MissedGates(this.scene, (car) => this.vehicles?.paintOf(car) ?? '#FF7A1A');
  /** br-654o.2.3: the committed map's road and forks as a guide (null before a map, empty on an arena), its fork signs,
   *  and what each tile tells its player now: the fork it is coming up to, or the way back to a gate it missed. */
  way: Wayfinder | null = null;
  forkSigns: ForkSigns | null = null;
  onGuides: (guides: TileGuide[]) => void = () => {};
  /** br-654o.1.2.3: every frame a grid tile can see a live callout, what each tile sees (and once more, empty, when the
   *  last one ends): the HUD places them. */
  onCallouts: (views: CalloutView[]) => void = () => {};
  private calloutsWere = false;
  private guideKey = '';
  private readonly guideSpeed = new Map<number, { x: number; z: number; tick: number; mps: number }>();
  readonly camera = new PerspectiveCamera(50, 16 / 9, 0.5, 2000);
  readonly interp = new Interpolator();
  vehicles: VehicleRenderer | null = null;
  /** Set for the plain multi-tile view; null draws the overview camera. */
  tiles: TileView | null = null;
  private tileCams: PerspectiveCamera[] = [];
  private tileGrid: GridAnimator | null = null;
  /** Per-seat race cameras (P1-R05). */
  readonly rig = new CameraRig();
  private mirrorCam = new PerspectiveCamera(46, 2, 0.3, 600);
  private lastFrame = 0;
  /** Set to an array to record seat 1's camera every frame (br-gw74.14's judder probe); null records nothing. */
  cameraTrace: CameraTraceFrame[] | null = null;
  /** Latency probe (P1-FL17): while recording, each drawn frame's vsync time (shared clock, ms), the tick it
   *  showed and the newest snapshot it had. */
  tickTrace: Array<{ at: number; tick: number; newest: number }> | null = null;
  /** Paused (any pause reason): frames are drawn only until `heldUntil` after the last change, then the loop idles. */
  private held = false;
  /** The Lobby screen covers the whole world (br-15gd): drawn only after a change, as a held world, but not a pause. */
  private covered = false;
  private heldUntil = 0;
  /** Frames skipped while held (introspection for the pause probe, R90). */
  heldSkips = 0;
  /** Frames drawn from the page's queue, after what was waiting had run, instead of at their animation frame: a host
   *  that draws slower than its display (introspection, R90; see `start`). */
  queueWaits = 0;
  /** What was queued for the page when the last frame was drawn has run (`start`). */
  private caughtUp = true;
  /** An animation frame came before that: the draw is owed as soon as it has. */
  private drawDue = false;
  private running = false;
  /** Called when the set of off-screen arrows changes: per tile, the rect (device px) and the arrow's angle. */
  onArrows: (arrows: { x: number; y: number; w: number; h: number; angle: number }[], dpr: number) => void = () => {};
  private arrowKey = '';
  /** Called with the grid's layout (device pixels) and the device pixel ratio when the tiles move. */
  onLayout: (layout: Layout | null, dpr: number) => void = () => {};
  onNameplates: (points: NameplatePoint[]) => void = () => {};
  /** Rival nameplates (P1-R13) float only in a derby, to tell cars apart in the melee (R141: no badges
   *  floating over a race). The room sets it from the round's mode. */
  nameplatesOn = false;
  private nameplatePoints: NameplatePoint[] = [];
  map: MapRenderer | null = null;
  /** P1-C10: the practice courses (`round/practice`), drawn from each snapshot's practice trailer far from the round's map.
   *  Their ground and obstacles join the camera rig's beside the round map's (a practice tile's chase rides its course). */
  practice: { update(f: Frame | null): void; groundAt(x: number, z: number): number | null; obstacles(): Obstacle[] } | null = null;
  private mapObstacles: Obstacle[] = [];
  private props: PropRenderer;
  private ground: Mesh;
  private grid: GridHelper;
  /** Where the map lies (metres: minX, maxX, minZ, maxZ), framed when nothing is on the field. */
  private mapBox: [number, number, number, number] | null = null;
  /** A derby arena's circle the overview always frames (P1-M10, R107): the bowl out to its nearest rock, so the rocks
   *  dressing stands in frame around the bowl however few cars there are. Null on a course. */
  private arena: { x: number; z: number; r: number } | null = null;
  /** The host's camera choice (P1-R11); `setView` switches it with the transition. */
  view: ViewChoice = 'auto';
  /** Harness camera (`?overview=arena`, P1-M10's captures): the whole bowl out to its rocks instead of the cars. */
  frameArena = false;
  private overviewRig: OverviewRig | null = null;
  private overviewRings = new OverviewRings(this.scene);
  private overviewTick: number | null = null;
  private overviewWas = false;
  /** The spread condition and the tick it last changed: the suggestion follows it after a second of game time. */
  private spreadState = { on: false, raw: false, since: 0 };
  /** br-qw28: the next track's flyover between rounds (the route of the map shown now), while one runs. */
  private routeFly: Flyover | null = null;
  private flyover: { start: number; ms: number } | null = null;
  /** Set to an array to record the flyover camera every drawn frame: the fraction of the route it has followed and its
   *  position (br-qw28's journey). */
  flyoverTrace: Array<{ at: number; along: number; position: [number, number, number] }> | null = null;
  /** The arena Overview's last pose and framing stats (null outside it). */
  overviewPose: OverviewPose | null = null;
  overviewStats: OverviewStats | null = null;
  /** Set to an array to record the arena Overview camera every frame: its tick, position, framed ground and
   *  view-projection matrix (P1-R11's motion and look-ahead checks). */
  overviewTrace: Array<{ tick: number; position: [number, number, number]; frame: number; vp: number[] }> | null = null;
  private sample: Sampled | undefined;
  private raf = 0;
  private observer: ResizeObserver;
  private devicePx: [number, number] | null = null;
  private q = new Quaternion();
  private v = new Vector3();
  private target = new Vector3();
  private half: [number, number] = [25, 25];
  private overviewDepth = 0;
  private mapBottom = 0;
  private mapTop = 0;
  private mapMid = 0;
  readonly stats: WorldStats;
  private userScale: number;
  /** Set only by a measured frame-budget miss; always below the user's choice; cleared only by choosing a setting. */
  private autoScale: number | null;
  /** The tile grid moved or animated last frame (one more layout callback once it settles). */
  private layoutMoving = false;
  readonly budget = new FrameBudget();
  /** Automatic lowering is a last resort; tests and `?res=` overrides switch it off. */
  autoLower = true;
  /** Test hook (`?autores=injected`): the budget sees only injected frame times, so tests are deterministic. */
  realFrameTimes = true;
  private lastRaf = 0;
  /** Called when the effective resolution changes (the settings panel and overlay refresh). */
  onResolution: () => void = () => {};
  /** Called after each drawn frame. */
  onFrame: (stats: WorldStats) => void = () => {};
  /** Decoded presentation data, before the pooled wire buffer is released. */
  onSnapshotFrame: (frame: Frame) => void = () => {};
  /** A separate playback world's broadcast camera, keyed by recorded car identity. */
  replayCamera: { car: number; orbit: number } | null = null;

  constructor(
    readonly backend: Backend,
    readonly canvas: HTMLCanvasElement,
    /** The Render resolution setting: 1 is native; lower steps are the host's choice (R111). */
    userScale = 1,
  ) {
    this.userScale = userScale;
    this.autoScale = null;
    const scale = userScale;
    this.stats = {
      backend: backend.label,
      width: 0,
      height: 0,
      cssWidth: 0,
      cssHeight: 0,
      dpr: 1,
      scale,
      userScale: scale,
      resolution: scale === 1 ? 'native' : 'user',
      nativeWidth: 0,
      nativeHeight: 0,
      autoEvents: [],
      frameMs: 0,
      p95Ms: 0,
      budgetMs: 0,
      limitedBy: null,
      frames: 0,
      tick: 0,
      cars: 0,
      debris: 0,
      snapped: 0,
      drawCalls: 0,
      triangles: 0,
      lods: [],
    };
    const r = backend.renderer;
    r.setPixelRatio(1); // sizes below are device pixels already
    r.shadowMap.enabled = true;
    r.shadowMap.autoUpdate = false; // once per frame, not once per tile (§6.1)
    this.scene.background = new Color('#9fc6d8');
    this.scene.add(new HemisphereLight('#ffffff', '#8a7a60', 1.6));
    const sun = new DirectionalLight('#fff4e0', 2.2);
    sun.position.set(60, 120, 40);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -150, right: 150, top: 150, bottom: -150, near: 1, far: 400 });
    this.scene.add(sun, sun.target);
    const ground = (this.ground = new Mesh(new PlaneGeometry(1000, 1000), new MeshLambertMaterial({ color: '#b59f82', polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    // A 5 m grid, so an empty field still reads as ground with scale and depth (P1-R03 brings the map).
    const grid = (this.grid = new GridHelper(1000, 200, '#8f7b62', '#a48e72'));
    grid.position.y = 0.01;
    this.scene.add(ground, grid);
    this.props = new PropRenderer(this.scene, null);
    this.observer = new ResizeObserver((entries) => {
      const e = entries[0];
      const box = e?.devicePixelContentBoxSize?.[0];
      this.devicePx = box ? [box.inlineSize, box.blockSize] : null;
      this.invalidate();
    });
    try {
      this.observer.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      this.observer.observe(canvas);
    }
  }

  /** Draws a `jj.map.v1` map (P1-R03) and its props from the snapshot; the ground beyond it is off-track. */
  loadMap(map: MapJson, opts: { repeat?: number } = {}): MapRenderer {
    return this.commitMap(this.stageMap(map, opts));
  }

  /** Builds a map's meshes without showing them (P1-M08a): the round's presentation stays as it is until `commitMap`. */
  stageMap(map: MapJson, opts: { repeat?: number } = {}): StagedMap {
    return { map, renderer: new MapRenderer(map, opts) };
  }

  /** Swaps a staged map in: the old map and its props go, the camera rig and the plain follow the new ground. */
  commitMap(staged: StagedMap): MapRenderer {
    const { map } = staged;
    if (this.map) {
      this.map.group.removeFromParent();
      this.map.dispose();
    }
    this.props?.dispose();
    // A new track: no car is being pointed back to a gate of the old one.
    this.missedGates.clearAll();
    this.map = staged.renderer.addTo(this.scene);
    // br-654o.2.3: the new map's forks, signed from its own data.
    this.forkSigns?.dispose();
    // A derby arena has no way on: its cameras and tiles are left alone.
    this.way = map.features.some((f) => f.kind === 'bowl') ? null : new Wayfinder(map);
    this.forkSigns = this.way ? new ForkSigns(this.scene, this.way, this.map.groundAt) : null;
    this.guideSpeed.clear();
    this.props = new PropRenderer(this.scene, map);
    this.mapObstacles = this.map.obstacles();
    this.practiceChanged();
    const ground = this.map.groundAt;
    this.rig.groundAt = (x, z) => this.practice?.groundAt(x, z) ?? ground(x, z);
    this.rig.loops = this.map.loopShots();
    this.rig.inFlight = flightZones(map);
    this.grid.visible = false;
    (this.ground.material as MeshLambertMaterial).color.set(SURFACE_COLOURS['off-track']!);
    // The plain beyond the map sits just under its lowest ground, or it would cover terrain that dips below zero.
    // (A loop, not Math.min(...heights): a large grid's spread overflows the argument stack.)
    let [lo, hi] = [Infinity, -Infinity];
    for (const h of map.terrain.heights) [lo, hi] = [Math.min(lo, h / 100), Math.max(hi, h / 100)];
    this.mapBottom = Math.min(0, lo);
    this.mapTop = Math.max(this.mapBottom, hi);
    // The overview looks at the course's own height: terrain-first maps (P1-FL15a) sit tens of metres above zero.
    const route = map.route.points;
    this.mapMid = route.length ? route.reduce((sum, q) => sum + q.y / 1000, 0) / route.length : 0;
    this.routeFly = route.length > 2 ? new Flyover(route) : null;
    this.ground.position.y = this.mapBottom - 0.05;
    const t = map.terrain;
    this.invalidate();
    this.mapBox = [t.originX / 1000, (t.originX + (t.cols - 1) * t.spacing) / 1000, t.originZ / 1000, (t.originZ + (t.rows - 1) * t.spacing) / 1000];
    const bowl = map.features.find((f) => f.kind === 'bowl') as { pose?: { x: number; z: number }; params: Record<string, number> } | undefined;
    const wasArena = !!this.arena;
    this.arena = null;
    this.overviewRig = null;
    this.overviewTick = null;
    if (bowl) {
      const [x, z] = [(bowl.pose?.x ?? 0) / 1000, (bowl.pose?.z ?? 0) / 1000];
      const p = bowl.params;
      const outer = ((p.floorRadiusMm ?? 0) + (p.bankRadiusMm ?? 0) + (p.lipWidthMm ?? 0)) / 1000;
      const rocks = (map.dressing ?? []).map((d) => Math.hypot(d.pose.x / 1000 - x, d.pose.z / 1000 - z)).filter((d) => d > outer);
      this.arena = { x, z, r: rocks.length ? Math.min(...rocks) : outer * 1.25 };
      this.overviewRig = new OverviewRig({ x, z, r: outer, y: this.mapMid });
    }
    // Arena maps start in the Overview and tracks in the Grid (P1-R11): the host's choice holds while the kind of map
    // stays the same, and goes back to Auto when it changes.
    if (wasArena !== !!this.arena) this.view = 'auto';
    return this.map;
  }

  /** The practice courses came or went (P1-C10): the camera rig's obstacles are the round map's and theirs. */
  practiceChanged(): void {
    const extra = this.practice?.obstacles() ?? [];
    this.rig.obstacles = extra.length ? [...this.mapObstacles, ...extra] : this.mapObstacles;
  }

  /** Instances drawn per prop type (map props, dropped cones, debris). */
  propCounts(): Record<string, number> {
    return this.props.counts();
  }

  /** Triangles per named object under the scene (instanced meshes count every instance), and the layers each sits on:
   *  what a camera pays per pass, for the many-tile cost work (br-jv69, R90). */
  sceneTriangles(): Array<{ name: string; triangles: number; layers: number }> {
    const out: Array<{ name: string; triangles: number; layers: number }> = [];
    const walk = (o: Object3D, path: string) => {
      const name = path ? `${path}/${o.name || o.type}` : o.name || o.type;
      const m = o as Mesh & { count?: number; isInstancedMesh?: boolean };
      if (m.isMesh && m.geometry && o.visible) {
        const g = m.geometry;
        const tris = (g.index ? g.index.count : g.getAttribute('position')?.count ?? 0) / 3;
        out.push({ name, triangles: Math.round(tris * (m.isInstancedMesh ? m.count ?? 1 : 1)), layers: o.layers.mask });
      }
      if (o.visible) for (const c of o.children) walk(c, name);
    };
    walk(this.scene, '');
    const byName = new Map<string, { name: string; triangles: number; layers: number }>();
    for (const r of out) {
      const k = r.name.split('/').slice(0, 3).join('/');
      const e = byName.get(k) ?? { name: k, triangles: 0, layers: r.layers };
      e.triangles += r.triangles;
      byName.set(k, e);
    }
    return [...byName.values()].sort((a, b) => b.triangles - a.triangles);
  }

  /** True while the arena Overview draws (an arena map, the host hasn't chosen the Grid, no replay camera). */
  get overviewOn(): boolean {
    return !!this.overviewRig && this.view !== 'grid' && !this.replayCamera;
  }

  /** The arena the Overview frames (centre, lip radius, ground height), or null on a track. */
  get overviewArena(): { x: number; z: number; r: number; y: number } | null {
    return this.overviewRig?.arena ?? null;
  }

  /** Whether the Overview can be chosen: only on an arena map (a track keeps every player's own tile). */
  get overviewAvailable(): boolean {
    return !!this.overviewRig;
  }

  /** br-qw28: flies over the route of the map shown for `ms` (the round screens start it when the host says so). */
  startFlyover(ms: number): void {
    if (this.flyover) return;
    this.flyover = { start: performance.now(), ms: Math.max(1, ms) };
    this.invalidate();
  }

  stopFlyover(): void {
    this.flyover = null;
    this.invalidate();
  }

  get flyoverOn(): boolean {
    return !!this.flyover && !!this.routeFly;
  }

  /** Switches Grid ⇄ Overview (P1-R11): a ~300 ms dip through the paper backdrop, the cut at its middle. */
  setView(view: ViewChoice): void {
    if (view === this.view) return;
    const ms = OVERVIEW.transitionMs;
    this.canvas.animate?.([{ opacity: 1 }, { opacity: 0.15 }, { opacity: 1 }], { duration: ms, easing: 'ease-in-out' });
    setTimeout(() => {
      this.view = view;
      this.invalidate();
    }, ms / 2);
  }

  /** Where world point (x, y, z) m lands on the canvas in CSS pixels, through the overview camera. */
  project(x: number, y: number, z: number): [number, number] {
    const p = new Vector3(x, y, z).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
  }

  /** Loads the baked vehicle (P1-V02) and draws cars with it. */
  async loadVehicles(): Promise<VehicleRenderer> {
    this.vehicles = await VehicleRenderer.load(this.scene, rosterSources());
    this.vehicles.onLoaded = () => this.invalidate();
    return this.vehicles;
  }

  /** Feeds a source's snapshots into the interpolator (decoded copies), then passes each on to the handler the source
   *  already had (by default it returns the buffer to the pool; the test chunk holds the latest). */
  attach(source: SnapshotSource): void {
    const next = source.onSnapshot;
    source.onSnapshot = (s: Snapshot) => {
      const frame = decodeSnapshot(s.view);
      this.interp.push(frame);
      this.onSnapshotFrame(frame);
      // Under the opaque Lobby a snapshot is not a visible change: the sim publishes one every step there too, and
      // waking on each kept the covered world drawing every frame (CI run 26145: a SwiftShader host's main thread ran
      // back-to-back 0.4-0.9 s frames in the Lobby and a Tracks-page click timed out after 30 s; br-15gd's cover).
      if (!this.covered) this.invalidate();
      next(s);
    };
  }

  /** The scale drawn at now. */
  get scale(): number {
    return this.autoScale ?? this.userScale;
  }

  /** The host chose a Render resolution: honoured as given, applied on the next frame, and any automatic step is cleared
   *  (the host's choice is never silently overridden or raised). */
  setUserScale(scale: number): void {
    this.userScale = scale;
    this.autoScale = null;
    this.budget.reset();
    this.stats.autoEvents = [];
    this.changed();
  }

  /** Feeds a frame interval (ms) to the budget; a measured miss lowers one step (never below the lowest, never raised). */
  noteFrameTime(dtMs: number): void {
    this.stats.frameMs = dtMs;
    this.stats.budgetMs = this.budget.cfgMs;
    const p95 = this.budget.push(dtMs);
    this.stats.p95Ms = this.budget.p95Ms;
    if (p95 === null || !this.autoLower) return;
    const to = stepBelow(this.scale);
    if (to === null) return;
    this.stats.autoEvents.push({ from: this.scale, to, p95Ms: p95, budgetMs: this.budget.cfgMs, seconds: this.budget.cfgSeconds, atFrame: this.stats.frames });
    this.autoScale = to;
    this.changed();
  }

  private changed(): void {
    this.invalidate();
    this.resize();
    this.onResolution();
  }

  /** Pauses or resumes drawing (owner playtest 1: a paused host should be paused). While held the world is frozen, so
   *  a frame is drawn only for a while after something changes (`invalidate`) or while an Identify mark is up. */
  hold(on: boolean): void {
    if (on === this.held) return;
    this.held = on;
    this.invalidate();
  }

  /** An opaque screen (the Lobby) covers the world, or no longer does. Covered, it draws like a held world: only for a
   *  moment after a change. Drawing at full rate under the Lobby's paper starved software-GL hosts (a lobby layout check
   *  took 592 s in CI run 15095) and spends a laptop host's battery on frames nobody sees. */
  cover(on: boolean): void {
    if (on === this.covered) return;
    this.covered = on;
    this.invalidate();
  }

  /** Something visible changed (a resize, a setting, the room, an event): a held world draws for the next 600 ms. */
  invalidate(): void {
    this.heldUntil = performance.now() + 600;
  }

  get isHeld(): boolean {
    return this.held;
  }

  start(): void {
    this.running = true;
    // A frame is drawn only once the page has heard everything that was waiting when the last one was drawn (CI 30892,
    // 30894, 30912: g02-churn-32). The browser puts the next animation frame ahead of the page's other work, so a host
    // whose frames take longer than its display's interval went from one frame straight into the next, and what the sim
    // worker and the phones had sent (room views, events, controller input, a click's handler) waited behind every frame
    // to come: with 32 cars on a software-drawn TV a call into the page waited 119 s and the wait kept growing. Each draw
    // now posts itself a message and the reply posts another; the second is behind all that arrived while the frame was
    // drawn and shown. An animation frame that comes before it leaves the draw to it. A host that keeps up answers both
    // between two frames and draws at every animation frame as before.
    const turn = new MessageChannel();
    let hops = 0;
    turn.port1.onmessage = () => {
      if (++hops < 2) return turn.port2.postMessage(0);
      this.caughtUp = true;
      if (!this.drawDue || !this.running) return;
      this.drawDue = false;
      this.queueWaits++;
      loop(performance.now());
    };
    const loop = (now: number) => {
      if ((this.held || this.covered) && now > this.heldUntil && this.identifyMarks.active().length === 0) {
        // Idle: no draw, and the gap isn't fed to the frame budget when drawing resumes.
        this.raf = requestAnimationFrame(loop);
        this.heldSkips++;
        this.lastRaf = 0;
        return;
      }
      if (!this.caughtUp) {
        this.drawDue = true;
        return;
      }
      this.raf = requestAnimationFrame(loop);
      this.caughtUp = false;
      hops = 0;
      turn.port2.postMessage(0);
      if (this.lastRaf && this.realFrameTimes) this.noteFrameTime(now - this.lastRaf);
      this.lastRaf = now;
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    this.drawDue = false;
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
  }

  /** Capture hook (br-8h3u.4): stops the frame loop and draws the whole canvas once from `eye` looking at `target` (m), so
   *  a self-review can look at any piece of the map from any side; `frame()` or a reload goes back to the game's cameras. */
  peek(eye: [number, number, number], target: [number, number, number], fov = 50): void {
    this.stop();
    const { width: w, height: h } = this.stats;
    const cam = new PerspectiveCamera(fov, w / Math.max(1, h), 0.3, 4000);
    cam.position.set(...eye);
    cam.lookAt(...target);
    cam.updateMatrixWorld();
    useLod(cam, lodForTileHeight(h));
    const r = this.backend.renderer;
    r.setScissorTest(false);
    r.setViewport(0, 0, w, h);
    this.backend.render(this.scene, cam);
  }

  /** Release an independently owned playback world and its renderer. Shared vehicle assets stay cache-owned. */
  dispose(): void {
    this.stop();
    this.map?.dispose();
    this.props.dispose();
    this.vehicles?.dispose();
    this.ground.geometry.dispose();
    (this.ground.material as MeshLambertMaterial).dispose();
    this.grid.geometry.dispose();
    for (const m of Array.isArray(this.grid.material) ? this.grid.material : [this.grid.material]) m.dispose();
    this.scene.traverse(object => { if (object instanceof DirectionalLight) object.shadow.dispose(); });
    this.backend.renderer.dispose();
    this.scene.clear();
  }

  /** Matches the backing store to the canvas's on-screen size in device pixels (R111), times the setting. */
  private resize(): void {
    const css = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    // The observer's device-pixel box is exact where CSS × DPR is fractional; it is used only when it agrees with CSS × DPR
    // to rounding (emulated DPRs, as in Playwright, report it at 1×).
    let [dw, dh] = [Math.round(css.width * dpr), Math.round(css.height * dpr)];
    if (this.devicePx && Math.abs(this.devicePx[0] - dw) <= 2 && Math.abs(this.devicePx[1] - dh) <= 2) [dw, dh] = this.devicePx;
    const scale = this.scale;
    let w = Math.max(1, Math.round(dw * scale));
    let h = Math.max(1, Math.round(dh * scale));
    const max = this.backend.maxSize;
    let limitedBy: string | null = null;
    if (w > max || h > max) {
      const k = max / Math.max(w, h);
      w = Math.floor(w * k);
      h = Math.floor(h * k);
      limitedBy = `browser max size ${max}px`;
    }
    const st = this.stats;
    if (w !== st.width || h !== st.height) {
      this.backend.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    const resolution: ResolutionMode = scale >= 1 ? 'native' : this.autoScale !== null ? 'auto' : 'user';
    Object.assign(st, { width: w, height: h, cssWidth: Math.round(css.width), cssHeight: Math.round(css.height), dpr, limitedBy, scale, userScale: this.userScale, resolution, nativeWidth: dw, nativeHeight: dh });
  }

  /** Draws one frame at the interpolator's render tick. `now` is the frame's vsync time (rAF's timestamp): the playback
   *  clock and the cameras step by it, not by when this code happens to run, or main-thread jitter shows as judder. */
  frame(now = performance.now()): void {
    this.nameplatePoints.length = 0;
    this.resize();
    const t = this.interp.renderTick(now);
    this.tickTrace?.push({ at: performance.timeOrigin + now, tick: t, newest: this.interp.latest?.tick ?? t });
    const s = (this.sample = this.interp.sample(t, this.sample));
    this.place(s);
    if (this.replayCamera) {
      const i = s.id.subarray(0, s.cars).indexOf(this.replayCamera.car);
      if (i >= 0) {
        this.v.fromArray(s.pos, i * 3);
        const angle = this.replayCamera.orbit * Math.PI / 180;
        this.camera.position.set(8 * Math.sin(angle), 4.2, 8 * Math.cos(angle)).add(this.v);
        this.target.copy(this.v).y += .6;
        this.camera.near = .3; this.camera.far = 2000;
        this.camera.updateProjectionMatrix(); this.camera.lookAt(this.target);
      }
    }
    // br-qw28: the flyover shows the new track alone: last round's cars aren't on it.
    const fly = this.flyover && this.routeFly ? this.routeFly.pose((now - this.flyover.start) / this.flyover.ms) : null;
    const drawn = fly ? { ...s, cars: 0 } : s;
    if (fly) {
      const cam = this.camera;
      cam.fov = 55;
      cam.position.fromArray(fly.position);
      this.target.fromArray(fly.target);
      cam.near = 0.5;
      cam.far = 2000;
      cam.updateProjectionMatrix();
      cam.lookAt(this.target);
      cam.updateMatrixWorld();
      this.overviewDepth = 0;
      this.flyoverTrace?.push({ at: now, along: fly.along, position: fly.position });
    }
    this.vehicles?.update(drawn);
    this.identifyMarks.update(drawn);
    this.launchCallouts.flat = this.overviewOn && !fly;
    // The grid's tiles say their callouts in their own HUD (no billboards there).
    this.launchCallouts.tiles = !!this.tiles && !this.overviewOn && !fly && !(this.tiles.auto && (this.tiles.follow?.length ?? s.cars) === 0);
    this.launchCallouts.update(drawn);
    this.missedGates.update();
    const r = this.backend.renderer;
    const st = this.stats;
    r.shadowMap.needsUpdate = true;
    r.info.autoReset = false;
    r.info.reset();
    // An auto grid with nobody on the field (an empty room's TV) shows the whole map, not one tile chasing no car.
    const overview = this.overviewOn;
    const noTiles = overview || !!fly;
    if (noTiles !== this.overviewWas) {
      this.overviewWas = noTiles;
      // The tiles' overlays (pills, arrows) go when the Overview (or a flyover) comes in, and come back with the grid's
      // next layout.
      if (noTiles) {
        this.onLayout(null, this.stats.dpr * this.scale);
        this.arrowKey = '';
        this.onArrows([], this.stats.dpr * this.scale);
        if (this.guideKey) this.onGuides([]);
        this.guideKey = '';
      } else this.layoutMoving = true;
    }
    if (!overview || fly) this.overviewRings.hide();
    if (this.tiles && !overview && !fly && !(this.tiles.auto && (this.tiles.follow?.length ?? s.cars) === 0)) st.lods = this.drawTiles(s, this.tiles, now);
    else {
      const lod = lodForTileHeight(st.height);
      useLod(this.camera, lod);
      r.setScissorTest(false);
      r.setViewport(0, 0, st.width, st.height);
      this.launchCallouts.fit(this.camera);
      this.backend.render(this.scene, this.camera, this.replayCamera || fly ? undefined : { hazeBeyond: this.overviewDepth });
      if (!fly && this.nameplatesOn) this.nameplates(s, this.camera, { x: 0, y: 0, w: st.width, h: st.height }, 0, -1, overview);
      st.lods = [lod];
    }
    st.frames++;
    st.tick = t;
    st.cars = s.cars;
    st.debris = s.frame?.debris ?? 0;
    st.snapped = s.snapped;
    st.drawCalls = this.backend.drawCalls();
    st.triangles = this.backend.triangles();
    this.onNameplates(this.nameplatePoints);
    const said = this.launchCallouts.takeViews();
    if (said.length || this.calloutsWere) this.onCallouts(said);
    this.calloutsWere = said.length > 0;
    this.placeBanner(overview && !fly);
    this.onFrame(st);
  }

  /** The arena Overview's callout banner (council review 2026-11-15): beside its car, clear of every car and name label. */
  private placeBanner(on: boolean): void {
    const st = this.overviewStats, root = this.canvas.parentElement;
    if (!on || !st || !root) return this.launchCallouts.place(null);
    const v = this.vehicles;
    // The name labels where nameplates.ts just put them (after its reflow), in the canvas's CSS px. Read only while a
    // banner is up: one layout read a frame then, none otherwise.
    const labels = () => {
      const c = this.canvas.getBoundingClientRect();
      return [...root.querySelectorAll<HTMLElement>('.identity-nameplate')].map((e): [number, number, number, number] => {
        const r = e.getBoundingClientRect();
        return [r.left - c.left, r.top - c.top, r.right - c.left, r.bottom - c.top];
      });
    };
    this.launchCallouts.place({
      root,
      frame: st.frame,
      cars: st.cars,
      labels,
      badge: (car) => ({ number: v?.numberOf(car) ?? car, paint: v?.paintOf(car) ?? '#15203A' }),
    });
  }

  /** The grid (P1-R04): each seat's tile chases its car with its own camera at its LOD class; spare cells and gutters
   *  are the paper backdrop. The shadow map was drawn once already. */
  private drawTiles(s: Sampled, view: TileView, now: number): number[] {
    // Auto: one tile per followed car (a room's seated cars), else per car in the snapshot.
    if (view.auto) view.count = Math.max(1, view.follow?.length ?? s.cars);
    const r = this.backend.renderer;
    const { width: w, height: h } = this.stats;
    // The host footer (round screens, R07) has the bottom strip: the grid fills the rest of the display.
    const foot = document.querySelector<HTMLElement>('.jj-foot');
    const toDevice = this.backend.renderer.domElement.width / Math.max(1, this.backend.renderer.domElement.clientWidth);
    const footPx = foot && !foot.hidden ? Math.ceil(foot.getBoundingClientRect().height * toDevice) : 0;
    const gridH = h - footPx;
    const display = { x: 0, y: 0, w, h: gridH };
    const safe = { x: w * 0.05, y: gridH * 0.05, w: w * 0.9, h: gridH * 0.9 };
    const gutter = gutterOf(w, h);
    this.tileGrid ??= new GridAnimator(display, safe, { gutter });
    const seats = Array.from({ length: view.count }, (_, k) => k + 1);
    const moved = this.tileGrid.update(seats, now, display, safe);
    // While the grid moves, and once more when it settles: on a slow host a whole reflow can fall inside one frame, and
    // the DOM layers (per-tile HUD, frames, join chip) must end on the final rects, not the first frame's (G02).
    const animating = this.tileGrid.animating(now);
    if (moved || animating || this.layoutMoving) this.onLayout(this.tileGrid.layout, this.stats.dpr * this.scale);
    this.layoutMoving = moved || animating;
    const lods: number[] = [];
    r.autoClear = false;
    r.setScissorTest(false);
    r.setClearColor(PAPER);
    r.clear();
    r.setScissorTest(true);
    const dt = this.lastFrame ? (now - this.lastFrame) / 1000 : 0;
    this.lastFrame = now;
    this.rig.players = view.count;
    const arrows: { x: number; y: number; w: number; h: number; angle: number }[] = [];
    const guides: TileGuide[] = [];
    // P1-C10: tiles on a practice course draw last, each after moving the sun's shadow box over its car and redrawing the
    // shadow map (one extra shadow pass per practising tile, of the practice course alone); the round's tiles before them
    // share the frame's one shadow pass as always.
    const onPractice = (seat: number) => {
      const i = followIndex(s, view.follow?.[seat - 1] ?? seat - 1);
      return i >= 0 && isPractice(s.flags[i]!);
    };
    const tiles = this.tileGrid.tiles(now);
    for (const t of [...tiles.filter((t) => !onPractice(t.seat)), ...tiles.filter((t) => onPractice(t.seat))]) {
      const k = t.seat - 1;
      if (t.w < 1 || t.h < 1) continue;
      const cam = (this.tileCams[k] ??= new PerspectiveCamera(55, 16 / 9, 0.3, 2000));
      cam.aspect = t.w / t.h;
      cam.updateProjectionMatrix();
      const i = followIndex(s, view.follow?.[k] ?? k);
      const mode = this.rig.mode(t.seat);
      if (i >= 0) {
        this.q.fromArray(s.rot, i * 4);
        this.v.fromArray(s.pos, i * 3);
        const orbit = view.orbit?.[k];
        if (orbit !== undefined && orbit !== 0) {
          const a = (orbit * Math.PI) / 180;
          const distance=view.orbitDistance ?? 6.2;
          cam.position.set(-distance * Math.sin(a), view.orbitHeight ?? 2.4, -distance * Math.cos(a)).applyQuaternion(this.q).add(this.v);
          this.target.set(0, view.orbitTargetHeight ?? 0.6, 0).applyQuaternion(this.q).add(this.v);
          cam.lookAt(this.target);
        } else {
          // br-654o.2.3: the way on for this car: back to a gate it missed, else along the road or the fork branch it is on.
          const [cx, cz] = [this.v.x, this.v.z];
          const racing = !!this.way && !isPractice(s.flags[i]!);
          const missed = racing ? this.missedGates.gateOf(i) : null;
          const wayOn = !racing ? null : missed ? Math.atan2(missed[0] - cx, missed[2] - cz) : this.way!.wayOn(cx, cz);
          this.rig.update(t.seat, cam, { pos: this.v.clone(), rot: this.q.clone(), life: s.life[i]!, wayOn }, dt);
          if (racing) {
            const was = this.guideSpeed.get(i);
            const ticks = was ? s.tick - was.tick : 0;
            const raw = was && ticks > 0 ? (Math.hypot(cx - was.x, cz - was.z) / ticks) * TICK_HZ : (was?.mps ?? 0);
            // A respawn's jump is not speed.
            const mps = raw > 120 ? 0 : was && ticks > 0 ? was.mps + (raw - was.mps) * 0.25 : raw;
            if (!was || ticks !== 0) this.guideSpeed.set(i, { x: cx, z: cz, tick: s.tick, mps });
            if (missed) {
              const view = cam.getWorldDirection(this.target);
              guides.push({ tile: t.seat, car: i, gate: { bearing: bearingFrom(cx, cz, Math.atan2(view.x, view.z), missed[0], missed[2]), m: Math.hypot(missed[0] - cx, missed[2] - cz) } });
            } else {
              const fork = this.way!.cue(i, cx, cz, mps, s.tick);
              if (fork) guides.push({ tile: t.seat, car: i, fork });
            }
          }
          if (this.cameraTrace && t.seat === 1) {
            const p = cam.position;
            this.cameraTrace.push({ now, vsync: this.lastRaf, tick: s.tick, mode, cam: [p.x, p.y, p.z], fov: cam.fov, car: [this.v.x, this.v.y, this.v.z], speed: this.rig.inspect()[1]?.speed ?? 0 });
          }
          if (mode === 'tp') {
            // The off-screen arrow: the own car projected outside its tile (the chase aims at it; this is the backstop).
            // Through this frame's camera: its matrices otherwise update in render, so a cut (a respawn, the loop shot)
            // would project through the last frame's.
            cam.updateMatrixWorld();
            const p = this.v.clone().setY(this.v.y + 0.6).project(cam);
            if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || p.z > 1) arrows.push({ x: t.x, y: t.y, w: t.w, h: t.h, angle: Math.atan2(-p.y, p.x) });
          }
        }
      }
      const lod = view.lods?.[k] ?? lodForTileHeight(t.h);
      useLod(cam, lod);
      lods.push(lod);
      // Layout rects are top-down; GL viewports are bottom-up.
      const [x, y, tw, th] = [Math.round(t.x), Math.round(h - t.y - t.h), Math.round(t.w), Math.round(t.h)];
      r.setViewport(x, y, tw, th);
      r.setScissor(x, y, tw, th);
      r.setClearColor(SKY);
      r.clear();
      if (i >= 0 && isPractice(s.flags[i]!)) {
        followSun(s.pos[i * 3]!, s.pos[i * 3 + 2]!);
        r.shadowMap.needsUpdate = true;
        this.stats.practiceShadowPasses = (this.stats.practiceShadowPasses ?? 0) + 1;
      }
      this.launchCallouts.see(cam, t.seat, i);
      this.backend.render(this.scene, cam);
      if (this.nameplatesOn) this.nameplates(s, cam, t, t.seat, i);
      if (mode === 'fp' && i >= 0) {
        // Segmented first person: the rear-view mirror in its strip of the tile (rects are fractions, top-down).
        const M = CAMERA.firstPerson.mirror;
        const [mx, mw, mh] = [x + Math.round(M.x * tw), Math.round(M.w * tw), Math.round(M.h * th)];
        const my = y + th - Math.round(M.y * th) - mh;
        this.mirrorCam.aspect = mw / mh;
        this.mirrorCam.updateProjectionMatrix();
        this.rig.aimMirror(t.seat, this.mirrorCam, { pos: this.v.clone(), rot: this.q.clone(), life: s.life[i]! });
        useLod(this.mirrorCam, lodForTileHeight(mh));
        r.setViewport(mx, my, mw, mh);
        r.setScissor(mx, my, mw, mh);
        r.clear();
        this.launchCallouts.fit(this.mirrorCam);
        this.backend.render(this.scene, this.mirrorCam);
      }
    }
    // The tiles' guides go to the HUD when what they say changes (the distance in 10 m steps, the bearing in 10° ones).
    const gk = guides.map((g) => `${g.tile}:${g.fork ? `f${g.fork.fork}:${Math.ceil(g.fork.aheadM / 10)}` : `g${Math.round((g.gate!.bearing * 18) / Math.PI)}:${Math.round(g.gate!.m / 5)}`}`).join('|');
    if (gk !== this.guideKey) {
      this.guideKey = gk;
      this.onGuides(guides);
    }
    const key = arrows.map((a) => `${a.x},${a.y},${a.angle.toFixed(1)}`).join('|');
    if (key !== this.arrowKey) {
      this.arrowKey = key;
      this.onArrows(arrows, this.stats.dpr * this.scale);
    }
    r.setScissorTest(false);
    r.autoClear = true;
    return lods;
  }

  private nameplates(s: Sampled, camera: Camera, rect: { x: number; y: number; w: number; h: number }, tile: number, own = -1, arena = false): void {
    const scale = this.stats.dpr * this.scale;
    const clip = { left: rect.x / scale, right: (rect.x + rect.w) / scale, top: rect.y / scale, bottom: (rect.y + rect.h) / scale };
    if (arena && this.overviewStats) Object.assign(clip, { top: this.overviewStats.frame.top, bottom: this.overviewStats.frame.bottom });
    for (let car = 0; car < s.cars; car++) {
      if (car === own) continue;
      const p = new Vector3(s.pos[car * 3]!, s.pos[car * 3 + 1]! + 2.2, s.pos[car * 3 + 2]!).project(camera);
      if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || p.z < -1 || p.z > 1) continue;
      const c = new Vector3(s.pos[car * 3]!, s.pos[car * 3 + 1]!, s.pos[car * 3 + 2]!).project(camera);
      // The arena Overview's plates scale with the camera's distance: half the car's height on screen, never under 14 px
      // at 1080p (28 device px at 4K) and never over 30.
      const carPx = arena ? (this.overviewStats?.cars[car]?.box ?? [0, 0, 0, 0]) : null;
      const floor = Math.max(14, (14 * rect.h) / scale / 1080);
      const font = carPx ? Math.max(floor, Math.min(floor * 2.1, (carPx[3] - carPx[1]) * 0.5)) : Math.max(14, Math.min(28, rect.h / scale * .07));
      const carY = (rect.y + (1 - c.y) * rect.h / 2) / scale;
      // br-gw74.13.1.1.1: 2.2 m above the car is a pixel or two at whole-lap scale (the overview), so the label sat on the
      // car and the jump or loop it was on. It stands at least a line's height above the car, with a leader down to it.
      const y = Math.min((rect.y + (1 - p.y) * rect.h / 2) / scale, carY - font * 1.2);
      const carX = (rect.x + (c.x + 1) * rect.w / 2) / scale;
      // In the overview a label above the car can sit on the road ahead of it (the jump or loop it is on, when the road
      // runs up the screen), so it stands off to the side of the car's travel, on whichever side faces up the screen.
      let side: [number, number] | null = null;
      if (tile === 0 && !arena) {
        this.q.set(s.rot[car * 4]!, s.rot[car * 4 + 1]!, s.rot[car * 4 + 2]!, s.rot[car * 4 + 3]!);
        const f = new Vector3(0, 0, 4).applyQuaternion(this.q).add(new Vector3(s.pos[car * 3]!, s.pos[car * 3 + 1]!, s.pos[car * 3 + 2]!)).project(camera);
        let dx = (f.x - c.x) * rect.w, dy = -(f.y - c.y) * rect.h;
        const len = Math.hypot(dx, dy);
        [dx, dy] = len > 1e-6 ? [dx / len, dy / len] : [1, 0];
        side = dx >= 0 ? [dy, -dx] : [-dy, dx];
      }
      this.nameplatePoints.push({ tile, car, id: s.id[car]!, x: (rect.x + (p.x + 1) * rect.w / 2) / scale, y, carX, carY, side, font, clip, ...(arena ? { named: true } : {}) });
    }
  }

  /** Each tile's rect on the backing store, in device pixels (what the viewports drew into), for the receipts. */
  tileRects(): { seat: number; x: number; y: number; w: number; h: number }[] | null {
    if (!this.tileGrid) return null;
    return this.tileGrid.tiles(performance.now()).map((t) => ({ seat: t.seat, x: Math.round(t.x), y: Math.round(t.y), w: Math.round(t.w), h: Math.round(t.h) }));
  }

  /** Per tile: which of the world points `pts` (x, y, z m) its camera has in view (inside the frustum). The journeys use it
   *  to ask whether a piece of debris is visible in the tile of the car it came off (P1-G05). */
  tilesSee(pts: [number, number, number][]): { seat: number; sees: boolean[] }[] {
    const rects = this.tileRects();
    if (!rects) return [];
    const v = new Vector3();
    return rects
      .filter((t) => t.w >= 1)
      .map((t) => {
        const cam = this.tileCams[t.seat - 1];
        if (!cam) return { seat: t.seat, sees: pts.map(() => false) };
        cam.updateMatrixWorld();
        return {
          seat: t.seat,
          sees: pts.map(([x, y, z]) => {
            v.set(x, y, z).project(cam);
            return Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1 && v.z <= 1;
          }),
        };
      });
  }

  /** Per tile, how large the other cars are on its screen: the on-screen length (device px) of a 4.4 m span along each
   *  visible car, smallest first. The far car's size N of the P1-R acceptance, measured through the tile's own camera. */
  farCars(): { seat: number; tileW: number; tileH: number; visible: number; minPx: number; maxPx: number; farthestM: number }[] {
    const s = this.sample;
    const rects = this.tileRects();
    if (!s || !rects) return [];
    const out = [];
    const a = new Vector3();
    const b = new Vector3();
    const dir = new Vector3();
    const q = new Quaternion();
    for (const t of rects) {
      const k = t.seat - 1;
      const cam = this.tileCams[k];
      if (!cam || t.w < 1) continue;
      cam.updateMatrixWorld();
      const self = followIndex(s, this.tiles?.follow?.[k] ?? k);
      let [visible, minPx, maxPx, farthest] = [0, Infinity, 0, 0];
      for (let i = 0; i < s.cars; i++) {
        if (i === self) continue;
        q.fromArray(s.rot, i * 4);
        dir.set(0, 0, 2.2).applyQuaternion(q);
        a.fromArray(s.pos, i * 3).setY(s.pos[i * 3 + 1]! + 0.6);
        b.copy(a).sub(dir);
        a.add(dir);
        const dist = cam.position.distanceTo(a);
        a.project(cam);
        b.project(cam);
        if ([a, b].some((p) => Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || p.z > 1)) continue;
        const px = Math.hypot(((a.x - b.x) * t.w) / 2, ((a.y - b.y) * t.h) / 2);
        visible++;
        minPx = Math.min(minPx, px);
        maxPx = Math.max(maxPx, px);
        farthest = Math.max(farthest, dist);
      }
      out.push({ seat: t.seat, tileW: t.w, tileH: t.h, visible, minPx: visible ? +minPx.toFixed(1) : 0, maxPx: +maxPx.toFixed(1), farthestM: +farthest.toFixed(1) });
    }
    return out;
  }

  private place(s: Sampled): void {
    const box = [Infinity, -Infinity, Infinity, -Infinity]; // minX, maxX, minZ, maxZ of everything drawn
    const grow = (x: number, z: number) => {
      box[0] = Math.min(box[0]!, x);
      box[1] = Math.max(box[1]!, x);
      box[2] = Math.min(box[2]!, z);
      box[3] = Math.max(box[3]!, z);
    };
    for (let i = 0; i < s.cars; i++) if (!isPractice(s.flags[i]!)) grow(s.pos[i * 3]!, s.pos[i * 3 + 2]!);
    if (this.arena) {
      const a = this.arena;
      grow(a.x - a.r, a.z - a.r);
      grow(a.x + a.r, a.z + a.r);
    }
    const f = s.frame;
    this.props.update(f, s);
    this.practice?.update(f);
    this.map?.updateRails(f);
    if (this.overviewOn && !this.frameArena) return this.placeOverview(s);
    this.overviewPose = this.overviewStats = null;
    this.camera.fov = 50;
    // With cars on the field the camera frames them and the props; with none, the whole map (or the props).
    if (s.cars > 0 || !this.mapBox) for (let i = 0; f && i < f.debris; i++) grow(f.debrisPos[i * 3]!, f.debrisPos[i * 3 + 2]!);
    else [box[0], box[1], box[2], box[3]] = this.mapBox;
    // The overview camera frames everything on the field (P1-R05 brings the real cameras): looking down at 50 degrees,
    // it starts close and backs off until the field's four corners all project inside the frame.
    if (box[0]! <= box[1]!) {
      this.target.set((box[0]! + box[1]!) / 2, this.mapMid, (box[2]! + box[3]!) / 2);
      this.half = [Math.max(12, (box[1]! - box[0]!) / 2 + 4), Math.max(12, (box[3]! - box[2]!) / 2 + 4)];
    }
    const tilt = (50 * Math.PI) / 180;
    const cam = this.camera;
    const [hx, hz] = this.half;
    let dist = Math.max(hx, hz) * 0.8;
    for (let k = 0; k < 120; k++, dist *= 1.03) {
      cam.position.set(this.target.x, this.target.y + dist * Math.sin(tilt), this.target.z - dist * Math.cos(tilt));
      cam.near = Math.max(0.5, dist * 0.02); // depth precision for the grid at overview distances
      cam.far = dist * 4;
      cam.updateProjectionMatrix();
      cam.lookAt(this.target);
      cam.updateMatrixWorld();
      let fits = true;
      // The field's corners at its lowest and highest ground both fit.
      for (const y of [this.mapBottom, this.mapTop]) for (const [dx, dz] of [[-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]] as const) {
        this.v.set(this.target.x + dx, y, this.target.z + dz).project(cam);
        if (Math.abs(this.v.x) > 0.94 || Math.abs(this.v.y) > 0.9 || this.v.z > 1) fits = false;
      }
      if (fits) break;
    }
    // Camera-space depth of the far ground edge. Near/far haze follows the overview's actual framing after resize;
    // chase and replay cameras pass no override and retain the accepted road-level look.
    this.overviewDepth = dist + hz * Math.cos(tilt) - (this.mapBottom - this.target.y) * Math.sin(tilt);
  }

  /** A hard spread (the field wants nearly the whole arena view, or its cars read under the TV target) offers the Grid
   *  once it has held for a second of game time, and withdraws the offer a second after it ends: no flicker. */
  private spread(raw: boolean, tick: number): boolean {
    const st = this.spreadState;
    if (raw !== st.raw) Object.assign(st, { raw, since: tick });
    if (raw !== st.on && tick - st.since >= TICK_HZ) st.on = raw;
    return st.on;
  }

  /** The HUD's edge bands round the arena Overview's gameplay frame (CSS px) and the share of the height left to it. */
  private overviewBands(): { css: DOMRect; cssH: number; top: number; foot: number; share: number } {
    const css = this.canvas.getBoundingClientRect();
    const band = (sel: string) => {
      const el = document.querySelector<HTMLElement>(sel);
      return el && !el.hidden && el.offsetParent !== null ? el.getBoundingClientRect().height : 0;
    };
    const cssH = Math.max(1, css.height);
    const top = Math.min(cssH * 0.2, band('.jj-ov-band'));
    const foot = Math.min(cssH * 0.3, band('.jj-foot'));
    return { css, cssH, top, foot, share: Math.max(0.5, (cssH - top - foot) / cssH) };
  }

  /** Points `cam` along an Overview pose, its image centred on the gameplay frame between the bands; returns its
   *  view-projection matrix. */
  private aimOverview(cam: PerspectiveCamera, pose: OverviewPose, top: number, foot: number, cssH: number): Matrix4 {
    cam.fov = OVERVIEW.fovDeg;
    cam.aspect = this.camera.aspect;
    cam.position.fromArray(pose.position);
    this.target.fromArray(pose.target);
    const dist = cam.position.distanceTo(this.target);
    cam.near = Math.max(0.5, dist * 0.02);
    cam.far = dist * 4;
    cam.updateProjectionMatrix();
    cam.lookAt(this.target);
    cam.updateMatrixWorld();
    // The camera centres on the canvas: shift the image by half the bands' difference (in NDC, their difference over the
    // height) to centre it on the gameplay frame.
    cam.projectionMatrix.elements[9] += (top - foot) / cssH;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    return new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  }

  /** Replays recorded car positions (per sample, [id, x, z, y] per car, `dtS` apart) through a fresh Overview rig for this
   *  arena and this screen: each sample's camera position, framed ground and view-projection matrix (P1-R11's motion
   *  and look-ahead checks, deterministic whatever the frame rate). Null off an arena. */
  replayOverview(samples: Array<Array<[number, number, number, number?]>>, dtS: number): Array<{ position: [number, number, number]; frame: number; vp: number[] }> | null {
    if (!this.overviewRig) return null;
    const rig = new OverviewRig(this.overviewRig.arena);
    const cam = new PerspectiveCamera();
    const { cssH, top, foot, share } = this.overviewBands();
    const { width: w, height: h } = this.stats;
    const keep = this.target.clone();
    const out = samples.map((cars, i) => {
      const pose = rig.update(cars, i ? dtS : 0, w / Math.max(1, h * share), share);
      const vp = this.aimOverview(cam, pose, top, foot, cssH);
      return { position: [cam.position.x, cam.position.y, cam.position.z] as [number, number, number], frame: pose.frame, vp: [...vp.elements] };
    });
    this.target.copy(keep);
    return out;
  }

  /** The arena Overview (P1-R11): the rig frames the cars in the gameplay frame between the HUD's edge bands, stepped
   *  by game time (a held or paused game holds the camera too); rings under the cars; the framing measured as data. */
  private placeOverview(s: Sampled): void {
    const rig = this.overviewRig!;
    const t = s.tick;
    if (this.overviewTick !== null && t < this.overviewTick - TICK_HZ) rig.reset();
    // Council review 2026-11-15: the whole game step (up to a second; the rig slices it), not 0.1 s a frame, so a slow
    // host's camera keeps up with the cars.
    const dt = this.overviewTick === null ? 0 : Math.max(0, Math.min(1, (t - this.overviewTick) / TICK_HZ));
    this.overviewTick = t;
    const cars: Array<[number, number, number, number]> = [];
    for (let i = 0; i < s.cars; i++) if (!isPractice(s.flags[i]!)) cars.push([s.id[i]!, s.pos[i * 3]!, s.pos[i * 3 + 2]!, s.pos[i * 3 + 1]!]);
    const { width: w, height: h } = this.stats;
    const { css, cssH, top, foot, share } = this.overviewBands();
    const pose = rig.update(cars, dt, w / Math.max(1, h * share), share);
    const cam = this.camera;
    const vp = this.aimOverview(cam, pose, top, foot, cssH);
    this.overviewDepth = cam.position.distanceTo(this.target) + pose.frame;
    this.overviewPose = pose;
    this.overviewTrace?.push({ tick: t, position: [cam.position.x, cam.position.y, cam.position.z], frame: pose.frame, vp: [...vp.elements] });
    // The framing as data: each car's screen box (its oriented extents), the median car height and the padded envelope.
    const kx = css.width / Math.max(1, w), frameBox = { left: 0, top, right: css.width, bottom: cssH - foot };
    const pad = OVERVIEW.padM;
    const boxes: OverviewStats['cars'] = [];
    let env: [number, number, number, number] | null = null;
    const heights: number[] = [];
    for (let i = 0; i < s.cars; i++) {
      // A practice car (P1-C10) is on its own course, never in the arena's frame.
      if (isPractice(s.flags[i]!)) continue;
      this.q.fromArray(s.rot, i * 4);
      const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      const padded: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [sx, sy, sz] of [[-1, 0, -1], [1, 0, -1], [-1, 0, 1], [1, 0, 1], [-1, 1, -1], [1, 1, -1], [-1, 1, 1], [1, 1, 1]] as const) {
        for (const [b, extra] of [[box, 0], [padded, pad]] as const) {
          this.v.set(sx * (CAR_HALF[0] + extra), sy * CAR_HALF[1], sz * (CAR_HALF[2] + extra)).applyQuaternion(this.q);
          this.v.x += s.pos[i * 3]!;
          this.v.y += s.pos[i * 3 + 1]!;
          this.v.z += s.pos[i * 3 + 2]!;
          this.v.applyMatrix4(vp);
          const x = ((this.v.x + 1) / 2) * w * kx, y = ((1 - this.v.y) / 2) * h * kx;
          b[0] = Math.min(b[0], x);
          b[1] = Math.min(b[1], y);
          b[2] = Math.max(b[2], x);
          b[3] = Math.max(b[3], y);
        }
      }
      const inFrame = box[0] >= frameBox.left && box[2] <= frameBox.right && box[1] >= frameBox.top && box[3] <= frameBox.bottom;
      boxes.push({ car: s.id[i]!, box: box.map((n) => +n.toFixed(1)) as [number, number, number, number], inFrame });
      heights.push(box[3] - box[1]);
      env = env ? [Math.min(env[0], padded[0]), Math.min(env[1], padded[1]), Math.max(env[2], padded[2]), Math.max(env[3], padded[3])] : [...padded];
    }
    heights.sort((a, b) => a - b);
    const medianCarPx = heights.length ? heights[heights.length >> 1]! : 0;
    const frameW = frameBox.right - frameBox.left, frameH = frameBox.bottom - frameBox.top;
    const targetPx = OVERVIEW.carHeightTarget * frameH;
    let unused = 1;
    if (env) {
      const ew = Math.max(0, Math.min(env[2], frameBox.right) - Math.max(env[0], frameBox.left));
      const eh = Math.max(0, Math.min(env[3], frameBox.bottom) - Math.max(env[1], frameBox.top));
      unused = 1 - (ew * eh) / Math.max(1, frameW * frameH);
    }
    this.overviewStats = {
      frame: frameBox,
      cars: boxes,
      medianCarPx: +medianCarPx.toFixed(1),
      targetPx: +targetPx.toFixed(1),
      envelope: env ? (env.map((n) => +n.toFixed(1)) as [number, number, number, number]) : null,
      unusedShare: +unused.toFixed(3),
      spread: this.spread(s.cars > 1 && (pose.wanted >= pose.maxFrame * OVERVIEW.spreadOfArena || medianCarPx < targetPx), t),
      frameM: +pose.frame.toFixed(2),
      wantedM: +pose.wanted.toFixed(2),
      maxFrameM: +pose.maxFrame.toFixed(2),
    };
    const ringR = Math.max(OVERVIEW.ringM, pose.frame * 0.03);
    const paint = this.vehicles ? (i: number) => this.vehicles!.paintOf(s.id[i]!) : () => '#f5c542';
    this.overviewRings.update(s.cars, s.pos, s.rot, ringR, paint);
  }
}

/** The snapshot index of the car a tile follows: the car with that id (a room's tiles follow car ids, and a practice car's
 *  id, P1-C10, is far past the count), else the id read as an index (the bench's `?follow=`), wrapping. -1 with no cars. */
function followIndex(s: { cars: number; id: Uint32Array }, car: number): number {
  if (!s.cars) return -1;
  const at = s.id.subarray(0, s.cars).indexOf(car);
  return at >= 0 ? at : car % s.cars;
}

/** Each car's half extents for the Overview's screen boxes (m): half width, height, half length. */
const CAR_HALF: [number, number, number] = [1, 1.5, 2.2];

/** The grid's gutter between tiles, in device px. */
function gutterOf(w: number, h: number): number {
  return Math.max(2, Math.round(Math.min(w, h) * 0.004));
}
