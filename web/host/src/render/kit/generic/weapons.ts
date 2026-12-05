// The derby's weapons in play (br-bhkz.3), code-built (R81) and cartoon-sized so they read on a TV across the room:
// a magpie in flight, a lit bunger and a fitted roo bar; and (br-pz5a.3) a thong in flight, a pie and its gravy puddle. Each is drawn at a debris record of its own snapshot kind
// (`jj_sim::Sim::weapon_poses`): the magpie faces +z along its flight, the bunger stands where it lies, and the roo bar's
// origin is the middle of its car's nose at ground height, +z forward.
import type { BufferGeometry } from 'three';
import { drum, merge, slab, spire } from '../shapes';

const BLACK = '#17181c';
const WHITE = '#f4f1ea';

/** A magpie, wings out: black with the white nape, wing bars and tail band, a grey beak. About 2.6 m across. */
export function magpieGeometry(): BufferGeometry {
  const along = (g: BufferGeometry) => g.rotateX(Math.PI / 2); // a vertical drum or spire laid along +z
  const wing = (side: 1 | -1) => [
    slab(1.25, 0, 0.09, 0.62, BLACK).translate(side * 0.72, 0, 0.05).rotateZ(side * 0.22),
    slab(0.95, 0.09, 0.12, 0.24, WHITE).translate(side * 0.74, 0, 0.1).rotateZ(side * 0.22),
  ];
  return merge([
    along(drum(0.3, -0.62, 0.5, BLACK, 8)),
    along(drum(0.22, 0.5, 0.82, BLACK, 8)),
    along(spire(0.09, 0.01, 0.82, 1.2, '#c9ccd1', 6)),
    slab(0.4, 0.2, 0.31, 0.5, WHITE).translate(0, 0, 0.2),
    ...wing(1),
    ...wing(-1),
    slab(0.5, -0.03, 0.05, 0.55, BLACK).translate(0, 0, -0.85),
    slab(0.5, 0.05, 0.08, 0.22, WHITE).translate(0, 0, -0.72),
  ]);
}

/** A lit bunger: a fat red firecracker with yellow bands, a fuse and its spark. About a metre tall. */
export function bungerGeometry(): BufferGeometry {
  return merge([
    drum(0.34, -0.2, 0.62, '#d8452f', 10),
    drum(0.35, -0.08, 0.04, '#f2c230', 10),
    drum(0.35, 0.38, 0.5, '#f2c230', 10),
    drum(0.05, 0.62, 0.92, '#3b3a40', 6),
    drum(0.13, 0.9, 1.02, '#fff3a0', 6),
  ]);
}

/** A roo bar: a chrome frame of three rails on two posts with a pair of spot lamps, across the nose. */
export function rooBarGeometry(): BufferGeometry {
  const CHROME = '#d9dde2';
  const rail = (y: number, w: number) => slab(w, y - 0.045, y + 0.045, 0.09, CHROME).translate(0, 0, 0.16);
  const post = (x: number) => slab(0.1, 0.28, 1.02, 0.1, CHROME).translate(x, 0, 0.16);
  const lamp = (x: number) => drum(0.11, 0, 0.08, '#fff3a0', 8).rotateX(Math.PI / 2).translate(x, 1.02, 0.2);
  return merge([rail(0.36, 1.78), rail(0.66, 1.78), rail(0.96, 1.5), post(-0.55), post(0.55), slab(0.09, 0.3, 0.9, 0.3, '#9aa1ab').translate(-0.84, 0, 0.02), slab(0.09, 0.3, 0.9, 0.3, '#9aa1ab').translate(0.84, 0, 0.02), lamp(-0.3), lamp(0.3)]);
}

/** br-pz5a.3: a thong (flip-flop), cartoon-big (1.5 m) so it reads in flight: a blue rubber sole, rounded at heel and toe,
 *  with the yellow Y strap. +z is the toe, along its flight; the sim's pose tumbles it about x. */
export function thongGeometry(): BufferGeometry {
  const SOLE = '#2f6fd8';
  const STRAP = '#f2c230';
  // The strap stands proud of the sole on both faces, so it shows whichever way up the thong tumbles.
  const strap = (side: 1 | -1) => slab(0.12, -0.1, 0.26, 0.66, STRAP).rotateY(side * 0.55).translate(side * 0.17, 0, 0.02);
  return merge([
    slab(0.5, -0.04, 0.08, 1.0, SOLE),
    drum(0.25, -0.04, 0.08, SOLE, 10).translate(0, 0, 0.5),
    drum(0.22, -0.04, 0.08, SOLE, 10).translate(0, 0, -0.5),
    slab(0.42, 0.08, 0.1, 0.9, '#5a9bff'),
    strap(1),
    strap(-1),
    drum(0.08, -0.1, 0.3, STRAP, 6).translate(0, 0, 0.34),
  ]);
}

/** A servo pie in the air: a golden crust with a darker lid and a slit of gravy, about a metre across. */
export function pieGeometry(): BufferGeometry {
  return merge([
    spire(0.5, 0.42, -0.15, 0.1, '#c9cdd2', 12),
    drum(0.48, 0.08, 0.2, '#d99a3e', 12),
    drum(0.36, 0.2, 0.24, '#b5722a', 12),
    slab(0.3, 0.24, 0.25, 0.06, '#5a2e10'),
  ]);
}

/** A pie's gravy puddle on the road (the sim's 3.2 m radius): flat brown, lumps of pie, the squashed tin in the middle. */
export function puddleGeometry(): BufferGeometry {
  const lump = (x: number, z: number, r: number) => drum(r, 0.0, 0.07, '#d99a3e', 7).translate(x, 0, z);
  return merge([
    drum(3.2, -0.02, 0.02, '#6b3a14', 20),
    drum(2.2, 0.0, 0.03, '#7d4718', 14).translate(0.5, 0, -0.3),
    drum(1.1, 0.0, 0.035, '#8f5520', 10).translate(-1.3, 0, 0.9),
    lump(0.9, 0.7, 0.28),
    lump(-0.6, -1.1, 0.22),
    lump(1.6, -1.2, 0.18),
    lump(-1.8, 0.2, 0.2),
    drum(0.5, 0.0, 0.06, '#c9cdd2', 12).scale(1, 1, 0.7),
  ]);
}
