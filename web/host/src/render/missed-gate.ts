// br-8h3u.18: a car that missed a gate is shown the way back on the TV until it takes the gate. A beacon (a column of
// light and a ring on the road, in the car's own paint) stands on the gate it missed: a world object, so every tile that
// can see the gate shows it.
// br-654o.2.6 (owner 2026-12-14): the arrow that lay flat over the car read as an orange mark on the ground from the
// chase camera, and the words over it pointed nowhere. The way back is now the tile's own guide (round/hud.ts): an arrow
// turned to the gate's bearing on that tile's screen, the distance, and the countdown to being put back on the road. The
// chase camera also turns a stopped or spun car's view towards the gate (camera/rig.ts `wayOn`).
import { CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, RingGeometry, type Scene } from 'three';

const ALARM = '#FF7A1A';
/** The beacon's column, m: tall enough to see over a crest or a building from the chase camera. */
const COLUMN_H = 28;
const COLUMN_R = 1.1;

interface Live {
  gate: [number, number, number];
  beacon: Group;
  column: MeshBasicMaterial;
}

export class MissedGates {
  private readonly live = new Map<number, Live>();
  /** Every car pointed back to a gate (car, gate x/y/z), oldest first: introspection for tests (R90). */
  readonly shown: Array<{ car: number; gate: [number, number, number] }> = [];

  constructor(
    private readonly scene: Scene,
    /** The car's paint (its seat's colour), for its beacon. */
    private readonly paintOf: (car: number) => string = () => ALARM,
  ) {}

  /** Car `car` missed the gate at (x, y, z) m: mark it until `clear`. */
  show(car: number, gate: [number, number, number]): void {
    this.clear(car);
    this.shown.push({ car, gate });
    if (this.shown.length > 500) this.shown.shift();
    const paint = this.paintOf(car);
    const beacon = new Group();
    const column = new MeshBasicMaterial({ color: paint, transparent: true, opacity: 0.5, depthWrite: false, side: DoubleSide });
    const col = new Mesh(new CylinderGeometry(COLUMN_R, COLUMN_R, COLUMN_H, 20, 1, true), column);
    col.position.y = COLUMN_H / 2;
    const ring = new Mesh(
      new RingGeometry(3.4, 4.6, 40),
      new MeshBasicMaterial({ color: paint, transparent: true, opacity: 0.85, depthWrite: false, side: DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.2;
    beacon.add(col, ring);
    beacon.position.set(gate[0], gate[1], gate[2]);
    beacon.renderOrder = 10;
    this.scene.add(beacon);
    this.live.set(car, { gate, beacon, column });
  }

  /** Car `car` took the gate (or its race ended): its marks go. */
  clear(car: number): void {
    const m = this.live.get(car);
    if (!m) return;
    this.scene.remove(m.beacon);
    m.beacon.traverse((x) => {
      if (x instanceof Mesh) {
        x.geometry.dispose();
        (x.material as MeshBasicMaterial).dispose();
      }
    });
    this.live.delete(car);
  }

  /** A new track or round: nobody is being pointed anywhere. */
  clearAll(): void {
    for (const car of [...this.live.keys()]) this.clear(car);
  }

  /** Each frame: the beacons pulse. */
  update(): void {
    const pulse = 0.38 + 0.22 * Math.sin(performance.now() / 180);
    for (const m of this.live.values()) m.column.opacity = pulse;
  }

  /** The gate car `car` is being pointed back to, or null. */
  gateOf(car: number): [number, number, number] | null {
    return this.live.get(car)?.gate ?? null;
  }

  /** Cars being pointed back to a gate now, with the gate. */
  active(): Array<{ car: number; gate: [number, number, number] }> {
    return [...this.live].map(([car, m]) => ({ car, gate: m.gate }));
  }
}
