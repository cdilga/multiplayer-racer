// br-654o.2.3: a fork you can read from the chase camera. Built from the map's fork guides (wayfinding.ts), so every
// generated fork gets the same set, none placed by hand:
// - a board on the gore, a panel for each way with its arrow and its name (the shorter way in the shortcut's orange);
// - an advance board beside the road `ADVANCE_M` before the split: the junction as a diagram, the same names;
// - arrows painted on the road coming up to the split, one for each way, on the side its way leaves by;
// - chevrons painted down the branch's first metres, so its mouth reads as a road and not as a patch of dirt.
// Paint only: nothing here collides, and the sim, the bots and the map's hash never see it.
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  type Scene,
  type Texture,
} from 'three';
import type { ForkGuide, Wayfinder } from './wayfinding';
import { forkWords } from './wayfinding';

const INK = '#15203A';
const PAPER = '#FFF6E0';
const SHORT = '#FF7A1A';
const ROAD = '#2B3A67';
const FONT = '"Barlow Condensed", "Arial Narrow", system-ui, sans-serif';

/** The advance board stands this far before the split, and the road arrows at these distances (m). */
export const ADVANCE_M = 95;
export const ROAD_ARROWS_M = [130, 95, 60, 28];
/** Chevrons down the branch at these distances from the split (m). */
const BRANCH_CHEVRONS_M = [14, 24, 34, 44, 54];
const GORE = { w: 11, h: 3.2, clear: 3.4 };
const ADVANCE = { w: 6.4, h: 4.6, clear: 3.2, off: 3.4 };

type Ground = (x: number, z: number) => number;

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function texture(c: HTMLCanvasElement): CanvasTexture {
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** An arrow from the canvas' bottom towards its top, leaning `lean` (-1 left, 0 straight up, 1 right). */
function arrow(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, lean: number, fill: string): void {
  g.save();
  g.translate(x + w / 2, y + h / 2);
  g.rotate((lean * 40 * Math.PI) / 180);
  g.fillStyle = fill;
  g.strokeStyle = INK;
  g.lineWidth = Math.max(4, w * 0.06);
  g.lineJoin = 'round';
  const [hw, hh, shaft, head] = [w / 2, h / 2, w * 0.17, h * 0.46];
  g.beginPath();
  g.moveTo(0, -hh);
  g.lineTo(hw, -hh + head);
  g.lineTo(shaft, -hh + head);
  g.lineTo(shaft, hh);
  g.lineTo(-shaft, hh);
  g.lineTo(-shaft, -hh + head);
  g.lineTo(-hw, -hh + head);
  g.closePath();
  g.fill();
  g.stroke();
  g.restore();
}

function fitText(g: CanvasRenderingContext2D, text: string, weight: string, size: number, max: number): void {
  let s = size;
  g.font = `${weight} ${s}px ${FONT}`;
  while (g.measureText(text).width > max && s > 14) g.font = `${weight} ${(s -= 2)}px ${FONT}`;
}

/** One way's panel: its arrow leaning its way, its name and the line under it. */
function panel(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, lean: number, name: string, sub: string, hot: boolean): void {
  g.fillStyle = INK;
  g.beginPath();
  g.roundRect(x, y, w, h, 26);
  g.fill();
  g.fillStyle = hot ? SHORT : ROAD;
  g.beginPath();
  g.roundRect(x + 12, y + 12, w - 24, h - 24, 16);
  g.fill();
  const a = h * 0.62;
  const ax = lean < 0 ? x + 26 : x + w - 26 - a;
  arrow(g, ax, y + (h - a) / 2, a, a, lean, PAPER);
  const tx = lean < 0 ? x + 26 + a + 14 : x + 30;
  const tw = w - a - 76;
  g.fillStyle = hot ? INK : PAPER;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  fitText(g, name.toUpperCase(), 'italic 900', h * 0.46, tw);
  g.fillText(name.toUpperCase(), tx, y + h * (sub ? 0.4 : 0.52));
  if (sub) {
    fitText(g, sub, '800', h * 0.19, tw);
    g.fillText(sub, tx, y + h * 0.74);
  }
}

/** The gore board's face as approaching traffic sees it: the left way's panel on the left. */
function goreFace(f: ForkGuide): CanvasTexture {
  const [c, g] = canvas(1408, 410);
  const w = forkWords(f);
  const branch = { name: w.branch, sub: w.branchSub, hot: f.shorter === 'branch' };
  const road = { name: w.road, sub: w.roadSub, hot: f.shorter === 'road' };
  const [l, r] = f.onRight ? [road, branch] : [branch, road];
  panel(g, 0, 0, 690, 410, -1, l.name, l.sub, l.hot);
  panel(g, 718, 0, 690, 410, 1, r.name, r.sub, r.hot);
  return texture(c);
}

/** The advance board: the junction drawn from above (the road straight on, the branch leaving by its side), each way named. */
function advanceFace(f: ForkGuide): CanvasTexture {
  const [c, g] = canvas(640, 460);
  const w = forkWords(f);
  g.fillStyle = INK;
  g.beginPath();
  g.roundRect(0, 0, 640, 460, 30);
  g.fill();
  g.fillStyle = PAPER;
  g.beginPath();
  g.roundRect(12, 12, 616, 436, 20);
  g.fill();
  const s = f.onRight ? 1 : -1;
  const line = (pts: number[][], colour: string, width: number) => {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.lineCap = 'butt';
    g.lineJoin = 'round';
    g.beginPath();
    pts.forEach(([x, y], k) => (k ? g.lineTo(x!, y!) : g.moveTo(x!, y!)));
    g.stroke();
  };
  const [stemX, branchX] = [320 - s * 70, 320 + s * 150];
  const head = (x: number, y: number, lean: number, colour: string) => arrow(g, x - 42, y - 60, 84, 96, lean, colour);
  for (const [colour, extra] of [[INK, 16], ['', 0]] as const) {
    line([[stemX, 440], [stemX, 150]], colour || ROAD, 44 + extra);
    line([[stemX, 300], [stemX + s * 60, 240], [branchX, 150]], colour || (f.shorter === 'branch' ? SHORT : '#B98A55'), 40 + extra);
  }
  head(stemX, 128, 0, ROAD);
  head(branchX + s * 14, 128, s * 0.9, f.shorter === 'branch' ? SHORT : '#B98A55');
  g.fillStyle = INK;
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  fitText(g, w.branch.toUpperCase(), 'italic 900', 78, 300);
  g.fillText(w.branch.toUpperCase(), 320 + s * 150, 52);
  fitText(g, w.road.toUpperCase(), 'italic 900', 64, 190);
  g.fillText(w.road.toUpperCase(), 320 - s * 190, 300);
  return texture(c);
}

/** Road paint: one arrow, straight on or bending to `lean`'s side. */
function paintArrow(lean: number, colour: string): CanvasTexture {
  const [c, g] = canvas(128, 384);
  g.fillStyle = colour;
  g.strokeStyle = INK;
  g.lineWidth = 6;
  g.lineJoin = 'round';
  g.beginPath();
  if (lean === 0) {
    g.moveTo(64, 8); g.lineTo(118, 150); g.lineTo(84, 150); g.lineTo(84, 376); g.lineTo(44, 376); g.lineTo(44, 150); g.lineTo(10, 150);
  } else {
    // A shaft up the far side from the turn, an elbow, a head pointing up and across.
    const m = (x: number) => (lean > 0 ? x : 128 - x);
    g.moveTo(m(14), 376); g.lineTo(m(54), 376); g.lineTo(m(54), 190); g.lineTo(m(84), 130); g.lineTo(m(104), 150); g.lineTo(m(120), 14); g.lineTo(m(26), 78); g.lineTo(m(52), 100); g.lineTo(m(14), 172);
  }
  g.closePath();
  g.fill();
  g.stroke();
  return texture(c);
}

function paintChevron(colour: string): CanvasTexture {
  const [c, g] = canvas(256, 128);
  g.fillStyle = colour;
  g.strokeStyle = INK;
  g.lineWidth = 8;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(128, 6); g.lineTo(250, 92); g.lineTo(250, 122); g.lineTo(128, 50); g.lineTo(6, 122); g.lineTo(6, 92);
  g.closePath();
  g.fill();
  g.stroke();
  return texture(c);
}

export class ForkSigns {
  readonly group = new Group();
  /** What stands where (R90): each fork's boards and paint, m. */
  readonly placed: Array<{ fork: number; kind: 'gore' | 'advance' | 'road-arrow' | 'branch-chevron'; x: number; z: number; beforeM: number }> = [];
  private readonly textures: Texture[] = [];

  constructor(scene: Scene, way: Wayfinder, private readonly groundAt: Ground) {
    this.group.name = 'fork-signs';
    for (const [k, f] of way.forks.entries()) this.fork(k, f, way);
    scene.add(this.group);
  }

  private keep<T extends Texture>(t: T): T {
    this.textures.push(t);
    return t;
  }

  private fork(k: number, f: ForkGuide, way: Wayfinder): void {
    // The gore board, facing the cars coming up to it.
    // One post: the board overhangs both ways, and a post at each end would stand in the lanes.
    this.board(f.gore[0], f.gore[1], f.goreYaw, GORE.w, GORE.h, GORE.clear, this.keep(goreFace(f)), [0]);
    this.placed.push({ fork: k, kind: 'gore', x: f.gore[0], z: f.gore[1], beforeM: -f.goreM });
    const branchColour = f.shorter === 'branch' ? SHORT : '#E0B684';
    const side = f.onRight ? 1 : -1;
    const half = (i: number) => way.halfWidth(i);
    // The advance board on the branch's side of the road, clear of the edge.
    {
      const i = way.back(f.from, ADVANCE_M);
      const [x, z] = way.point(i);
      const yaw = way.yawAt(i);
      const off = side * (half(i) + ADVANCE.off + ADVANCE.w / 2);
      const [bx, bz] = [x - Math.cos(yaw) * off, z + Math.sin(yaw) * off];
      this.board(bx, bz, yaw, ADVANCE.w, ADVANCE.h, ADVANCE.clear, this.keep(advanceFace(f)), [-(ADVANCE.w / 2 - 0.5), ADVANCE.w / 2 - 0.5]);
      this.placed.push({ fork: k, kind: 'advance', x: bx, z: bz, beforeM: ADVANCE_M });
    }
    // Arrows on the road: the branch's on its side bending off, the road's on the other going straight on.
    const bent = this.keep(paintArrow(side, branchColour));
    const straight = this.keep(paintArrow(0, f.shorter === 'road' ? SHORT : PAPER));
    for (const m of ROAD_ARROWS_M) {
      const i = way.back(f.from, m);
      const [x, z] = way.point(i);
      const yaw = way.yawAt(i);
      const lane = half(i) * 0.5;
      for (const [sgn, tex] of [[side, bent], [-side, straight]] as const) {
        this.drape(x - Math.cos(yaw) * sgn * lane, z + Math.sin(yaw) * sgn * lane, yaw, 2.6, 8.5, tex);
      }
      this.placed.push({ fork: k, kind: 'road-arrow', x, z, beforeM: m });
    }
    // Chevrons down the branch's mouth.
    const chev = this.keep(paintChevron(branchColour));
    let u = 0;
    let next = 0;
    for (let j = 1; j < f.branch.length && next < BRANCH_CHEVRONS_M.length; j++) {
      const [a, b] = [f.branch[j - 1]!, f.branch[j]!];
      u += Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
      if (u < BRANCH_CHEVRONS_M[next]!) continue;
      this.drape(b[0]!, b[1]!, Math.atan2(b[0]! - a[0]!, b[1]! - a[1]!), 5.2, 3.2, chev);
      this.placed.push({ fork: k, kind: 'branch-chevron', x: b[0]!, z: b[1]!, beforeM: -BRANCH_CHEVRONS_M[next]! });
      next++;
    }
  }

  /** A board `w` by `h` m on posts (`posts`: each one's offset along the board, m), its foot `clear` m over the ground at
   *  (x, z), its face towards traffic heading `yaw`. */
  private board(x: number, z: number, yaw: number, w: number, h: number, clear: number, face: Texture, posts: number[]): void {
    const y = this.groundAt(x, z);
    const b = new Group();
    const front = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map: face, fog: true }));
    const back = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: INK, fog: true }));
    back.rotation.y = Math.PI;
    back.position.z = -0.06;
    front.position.y = back.position.y = clear + h / 2;
    b.add(front, back);
    for (const px of posts) {
      const r = posts.length === 1 ? 0.3 : 0.16;
      const post = new Mesh(new CylinderGeometry(r, r, clear + h, 8), new MeshBasicMaterial({ color: '#5A6072', fog: true }));
      post.position.set(px, (clear + h) / 2, -0.1 - r);
      b.add(post);
    }
    // A plane faces +z; traffic heading `yaw` looks along (sin yaw, cos yaw), so the face turns to look back at it.
    b.rotation.y = yaw + Math.PI;
    b.position.set(x, y, z);
    this.group.add(b);
  }

  /** Paint on the ground: a `w` by `len` m patch centred on (x, z), its texture's top towards `yaw`, laid over the surface. */
  private drape(x: number, z: number, yaw: number, w: number, len: number, tex: Texture): void {
    const [nu, nv] = [2, 8];
    const [fx, fz] = [Math.sin(yaw), Math.cos(yaw)];
    // The driver's right of `yaw` (texture u runs left to right as the driver sees it).
    const [rx, rz] = [-Math.cos(yaw), Math.sin(yaw)];
    const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
    const uv = new Float32Array((nu + 1) * (nv + 1) * 2);
    const idx: number[] = [];
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const [u, v] = [i / nu, j / nv];
        const px = x + rx * (u - 0.5) * w + fx * (v - 0.5) * len;
        const pz = z + rz * (u - 0.5) * w + fz * (v - 0.5) * len;
        const o = j * (nu + 1) + i;
        pos.set([px, this.groundAt(px, pz) + 0.12, pz], o * 3);
        uv.set([u, v], o * 2);
        if (i < nu && j < nv) idx.push(o, o + nu + 1, o + 1, o + 1, o + nu + 1, o + nu + 2);
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('uv', new BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const mesh = new Mesh(geo, new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: DoubleSide, fog: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    mesh.renderOrder = 2;
    this.group.add(mesh);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      if (o instanceof Mesh) {
        o.geometry.dispose();
        (o.material as MeshBasicMaterial).dispose();
      }
    });
    for (const t of this.textures) t.dispose();
  }
}
