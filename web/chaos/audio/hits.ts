// What a frame says about hits, shared by the sound and the phones' rumble. The fields are read loosely: the sim's frame
// is still growing, and a missing one just means that sound does not happen.
export type HeardCar = {
  active: boolean; vehicle?: string; x: number; y: number; z: number; yaw: number; q?: [number, number, number, number];
  vx: number; vy: number; vz: number; grounded: boolean; flame: boolean; boost: number; life: number; place?: number;
  damage?: number[];
};
export type HeardEvent = { kind: string; car: number; by: number | null; points: number; power?: number };
export type HeardFrame = {
  tick: number; drivers: Record<number, unknown>; cars: HeardCar[]; events: HeardEvent[];
  willy?: number[]; train?: number[][];
};

/** 0..1: how hard the sim says an event was. */
export const hitStrength = (e: HeardEvent) => Math.min(1, Math.max(0, (e.power ?? 8) / 18));

const before = new Map<number, HeardCar>();

/** How long each car's phone should vibrate for what this frame did to it, ms. */
export function rumbles(frame: HeardFrame): Map<number, number> {
  const out = new Map<number, number>();
  const buzz = (car: number, ms: number) => out.set(car, Math.round(Math.max(ms, out.get(car) ?? 0)));
  frame.cars.forEach((car, i) => {
    const was = before.get(i);
    if (was && was.life === car.life) {
      const knock = Math.hypot(car.vx - was.vx, car.vz - was.vz);
      if (knock > 3) buzz(i, Math.min(200, knock * 12));
      if (car.grounded && !was.grounded && was.vy < -4) buzz(i, Math.min(160, -was.vy * 12));
    }
    before.set(i, car);
  });
  for (const e of frame.events) {
    const hit = hitStrength(e);
    if (e.kind === 'crash' || e.kind === 'train') {
      buzz(e.car, 150 + hit * 300);
      if (e.by !== null) buzz(e.by, 80);
    } else if (e.kind === 'willy' || e.kind === 'rider') buzz(e.car, 300);
    else if (e.kind === 'detach') buzz(e.car, 120);
    else if (e.kind === 'smash' || e.kind === 'break') buzz(e.car, 40 + hit * 120);
  }
  return out;
}
