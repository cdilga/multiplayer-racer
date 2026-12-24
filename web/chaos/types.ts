export type Point = [number, number];
export type Course = {
  name: string;
  nodes: Point[];
  edges: [number, number, 'town' | 'highway' | 'jump' | 'shortcut', number][];
  ramp: { x: number; start: number; lip: number; height: number; halfWidth: number };
  spawn: [number, number, number, number][];
  breakables: [number, number, number, 'crate' | 'tank' | 'hay'][];
  barriers: [number, number, number, number][];
  buildings: [number, number, number, number, number, 'pub' | 'shop' | 'servo' | 'shed'][];
};

export type Input = { steer: number; throttle: number; boost: boolean; handbrake: boolean };
export type Car = {
  x: number; y: number; z: number; yaw: number; pitch: number; roll: number;
  vx: number; vz: number; vy: number; grounded: boolean; flame: boolean;
  boost: number; life: number; score: number; lap: number; tumble: number;
};
export type GameEvent = {
  kind: 'crash' | 'air' | 'shortcut' | 'break' | 'flip';
  car: number; by: number | null; x: number; y: number; z: number; points: number;
};
export type Frame = {
  tick: number; cars: Car[]; broken: boolean[]; names: string[];
  chunks: { x: number; y: number; z: number; angle: number; size: number; kind: number }[];
  events: GameEvent[];
};
export type Replay = { ticks: number; changes: { tick: number; input: Input }[] };
