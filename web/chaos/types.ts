export type RoadPoint = [number, number, number];
export type RoadRing = [RoadPoint, RoadPoint, RoadPoint, RoadPoint];
export type Point = [number, number];
/** A drawn primitive of a standing piece: 0 box, 1 cylinder, 2 ball. */
export type Vis = { s: number; p: RoadPoint; r: RoadPoint; d: RoadPoint; c: number; label?: string };
export type PieceDef = { p: RoadPoint; q: [number, number, number, number]; vis: Vis[] };
export type VehiclePart = { name: string; pivot: RoadPoint; hinge: [RoadPoint, number, number] | null };
export type Course = {
  name: string;
  road: { rings: RoadRing[]; centers: RoadPoint[]; dirt: boolean }[];
  pieces: PieceDef[];
  vehicles: { id: string; parts: VehiclePart[] }[];
  nodes: Point[];
  edges: [number, number, 'town' | 'highway' | 'jump' | 'shortcut', number][];
  ramp: { x: number; start: number; lip: number; height: number; halfWidth: number };
  spawn: [number, number, number, number][];
  buildings: [number, number, number, number, number, 'pub' | 'shop' | 'servo' | 'shed'][];
};

export type Input = { steer: number; throttle: number; boost: boolean; handbrake: boolean };
export const neutral: Input = { steer: 0, throttle: 0, boost: false, handbrake: false };
export type Driver = { name: string; vehicle?: string; rgb: [number, number, number] };
export type DriverChange = { car: number } & (Driver | { name: null });
export type Car = {
  active: boolean; vehicle: string;
  x: number; y: number; z: number; yaw: number; q: [number, number, number, number];
  vx: number; vz: number; vy: number; grounded: boolean; flame: boolean;
  boost: number; life: number; score: number; lap: number; place: number; tumble: number;
  /** Per profile part: 0 intact, 1 loose, 2 gone. */
  damage: number[];
  /** Per drawn wheel: drop from design height, spin, steer. */
  wheels: [number, number, number][];
};
export type GameEvent = {
  kind: 'crash' | 'train' | 'willy' | 'air' | 'flip' | 'shortcut' | 'smash' | 'detach' | 'rider';
  car: number; by: number | null; x: number; y: number; z: number; points: number; power: number;
};
export type Frame = {
  tick: number; playback: boolean; drivers: Record<number, Driver>; cars: Car[]; names: string[];
  events: GameEvent[];
  spawned: { id: number; vehicle: string; part: string; car: number; origin: RoadPoint }[];
  /** x, y, z, yaw, pitch of the cab and each trailer. */
  train: [number, number, number, number, number][];
  willy: RoadPoint;
  /** id, position, quaternion of every loose piece that moved. */
  moved: Float32Array;
};
/** car, x, z, yaw, speed */
export type Place = [number, number, number, number, number];
export type ReplayChange = { tick: number } & ({ input: Input; car?: number } | { driver: DriverChange } | { vehicle: string } | { place: Place });
export type Replay = { ticks: number; changes: ReplayChange[] };
