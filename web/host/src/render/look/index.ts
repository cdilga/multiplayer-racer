// The in-world look (R144, br-7nqk.1), for the WebGLRenderer route the host ships on (backend.ts DEFAULT_BACKEND):
// loud, lit and atmospheric, at material level with no screen post.
//   - smooth sunlight from a low warm sun, long cast shadows, a sky/earth fill;
//   - a painted golden-hour sky with big lit cumulus, and warm dust haze into the distance;
//   - patchy ground: world-space noise at paddock, clump and grain scales (each fades out under ~2 px);
//   - a thin inverted-hull outline on small tiles only, so a car still reads when it is a few dozen pixels high.
// Per-tile cost tiers are `tierFor(tileHeightPx)`; `look.tile(w, h)` is called before each viewport is drawn
// (backend.render does it) and switches the shared uniforms, so a tier never costs a pass.
import {
  BackSide,
  BufferAttribute,
  CanvasTexture,
  Color,
  DirectionalLight,
  EquirectangularReflectionMapping,
  Fog,
  HemisphereLight,
  InstancedMesh,
  type Mesh,
  ShaderChunk,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Material,
  type Scene,
} from 'three';

/** art/ui/tokens.json palette.ink. */
export const INK = '#15203A';

export interface Tier {
  name: 'L' | 'M' | 'S' | 'XS';
  /** Outline width in device pixels; 0 = none. */
  inkPx: number;
  /** Ground detail strength 0..1. */
  grit: number;
}

/** Cost tier by tile height in device pixels (jammers-look): L >= 540, M 270-540, S 110-270, XS < 110. */
export function tierFor(tileHeightPx: number): Tier {
  const h = tileHeightPx;
  if (h >= 540) return { name: 'L', inkPx: 0, grit: 1 };
  if (h >= 270) return { name: 'M', inkPx: 0, grit: 0.8 };
  if (h >= 110) return { name: 'S', inkPx: 1.5, grit: 0.5 };
  return { name: 'XS', inkPx: 1, grit: 0 };
}

/** The uniforms every look material shares: one set, switched per tile. */
export const uniforms = {
  uInk: { value: new Color(INK) },
  uGrit: { value: 1 },
  uInkPx: { value: 4 },
  uView: { value: new Vector2(1920, 1080) },
};

export const look = {
  uniforms,
  /** The tier the last `tile` call chose. */
  tier: tierFor(1080) as Tier,
  /** On by default on the WebGLRenderer route; off with `?look=plain` (backend.ts). */
  enabled: false,
  /** The effects' switch: the look's, or `?fx=on` alone. */
  fxEnabled: false,
  /** Switches the shared uniforms for a viewport `w` x `h` device pixels. */
  tile(w: number, h: number): Tier {
    const t = (this.tier = tierFor(h));
    uniforms.uView.value.set(w, h);
    uniforms.uInkPx.value = this.enabled ? t.inkPx : 0;
    uniforms.uGrit.value = this.enabled ? t.grit : 0;
    return t;
  },
};

const W = 'vec3( 0.2126, 0.7152, 0.0722 )';

const NOISE = /* glsl */ `
float jjHash( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float jjNoise( vec3 x ) { vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( jjHash( i ), jjHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( jjHash( i + vec3( 0, 1, 0 ) ), jjHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( jjHash( i + vec3( 0, 0, 1 ) ), jjHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( jjHash( i + vec3( 0, 1, 1 ) ), jjHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z ); }
`;
const GRIT = /* glsl */ `
{
  float lum = dot( diffuseColor.rgb, ${W} );
  // Paddock-sized patches, then clumps, then grain: the ground stops reading as one flat fill.
  float wide = jjNoise( vJjWorld * 0.045 );
  float clump = jjNoise( vJjWorld * 0.35 );
  vec3 dry = vec3( lum ) * vec3( 1.35, 1.08, 0.62 );
  diffuseColor.rgb = mix( diffuseColor.rgb, dry, 0.35 * uGrit * smoothstep( 0.5, 0.75, wide ) );
  diffuseColor.rgb *= 1.0 + uGrit * ( 0.55 * ( wide - 0.5 ) + 0.34 * ( clump - 0.5 ) );
  vec3 id = floor( vJjWorld * 5.0 ); float fleck = jjHash( id );
  float fade = 1.0 - smoothstep( 0.25, 0.6, length( fwidth( vJjWorld * 5.0 ) ) );
  diffuseColor.rgb *= 1.0 - step( 0.93, fleck ) * 0.18 * uGrit * fade;
}`;

/** Gives a static surface's material the world-space ground detail, chaining any existing `onBeforeCompile`.
 *  Idempotent. */
export function surface<M extends Material>(material: M): M {
  const m = material as M & { jjSurface?: boolean };
  // Set in backend.ts before any material exists (on unless `?look=plain`): when off, the material is left as it was.
  if (m.jjSurface || !look.enabled) return material;
  m.jjSurface = true;
  const prev = material.onBeforeCompile;
  const key = `${material.customProgramCacheKey?.() ?? ''}|jj-surface`;
  material.onBeforeCompile = (sh, renderer) => {
    prev?.call(material, sh, renderer);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = 'varying vec3 vJjWorld;\n' + sh.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      { vec4 jw = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          jw = instanceMatrix * jw;
        #endif
        vJjWorld = ( modelMatrix * jw ).xyz; }`,
    );
    sh.fragmentShader =
      `uniform float uGrit;\nvarying vec3 vJjWorld;\n${NOISE}\n` +
      sh.fragmentShader.replace('#include <color_fragment>', () => `#include <color_fragment>\n${GRIT}`);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

// ---- Ink outlines: an inverted hull ------------------------------------------------------------------------------

/** Per-vertex smoothed normals (area-weighted by position, so a flat-shaded low-poly mesh's hull has no cracks). */
export function smoothNormals(g: BufferGeometry): BufferAttribute {
  const pos = g.attributes.position as BufferAttribute;
  const index = g.index;
  const n = pos.count;
  const q = (i: number) => `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
  const acc = new Map<string, [number, number, number]>();
  const tri = index ? index.count / 3 : n / 3;
  const at = (t: number, k: number) => (index ? index.getX(t * 3 + k) : t * 3 + k);
  const p = [new Vector3(), new Vector3(), new Vector3()];
  const e1 = new Vector3();
  const e2 = new Vector3();
  const fn = new Vector3();
  for (let t = 0; t < tri; t++) {
    const idx = [at(t, 0), at(t, 1), at(t, 2)] as const;
    idx.forEach((v, k) => p[k]!.fromBufferAttribute(pos, v));
    fn.crossVectors(e1.subVectors(p[1]!, p[0]!), e2.subVectors(p[2]!, p[0]!)).normalize();
    if (!Number.isFinite(fn.x)) continue;
    // Each corner takes the face normal weighted by the angle there (area weighting skews a corner of unequal fans).
    for (let k = 0; k < 3; k++) {
      e1.subVectors(p[(k + 1) % 3]!, p[k]!).normalize();
      e2.subVectors(p[(k + 2) % 3]!, p[k]!).normalize();
      const w = Math.acos(Math.min(1, Math.max(-1, e1.dot(e2))));
      const key = q(idx[k]!);
      const e = acc.get(key) ?? acc.set(key, [0, 0, 0]).get(key)!;
      e[0] += fn.x * w;
      e[1] += fn.y * w;
      e[2] += fn.z * w;
    }
  }
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const e = acc.get(q(i))!;
    const l = Math.hypot(e[0], e[1], e[2]) || 1;
    out.set([e[0] / l, e[1] / l, e[2] / l], i * 3);
  }
  return new BufferAttribute(out, 3);
}

const HULL_VERT = /* glsl */ `
attribute vec3 aSmooth;
uniform vec2 uView;
uniform float uInkPx;
void main() {
  mat4 mv = modelViewMatrix;
  #ifdef USE_INSTANCING
    mv = modelViewMatrix * instanceMatrix;
  #endif
  vec4 clip = projectionMatrix * ( mv * vec4( position, 1.0 ) );
  vec4 nc = projectionMatrix * vec4( mat3( mv ) * aSmooth, 0.0 );
  vec2 dir = nc.xy;
  float l = length( dir );
  dir = l > 1e-5 ? dir / l : vec2( 0.0 );
  // A constant width on screen: NDC is 2 units across the viewport, and clip.xy is divided by clip.w.
  clip.xy += dir * ( uInkPx * 2.0 / uView ) * clip.w;
  gl_Position = clip;
}`;
const HULL_FRAG = /* glsl */ `
uniform vec3 uInk;
void main() {
  gl_FragColor = vec4( uInk, 1.0 );
  #include <colorspace_fragment>
}`;

let hullMaterial: ShaderMaterial | null = null;
/** One material for every hull: the shared uniforms switch it per tile. */
export function inkMaterial(): ShaderMaterial {
  hullMaterial ??= new ShaderMaterial({
    vertexShader: HULL_VERT,
    fragmentShader: HULL_FRAG,
    side: BackSide,
    uniforms: { uInk: uniforms.uInk, uView: uniforms.uView, uInkPx: uniforms.uInkPx },
    fog: false,
    lights: false,
  });
  return hullMaterial;
}

/** An outline for an instanced mesh: the same geometry and instance matrices, pushed out along smoothed normals in
 *  screen space, back faces only. Draw calls scale with mesh types, never instances. Call `sync()` after the base mesh's
 *  instance buffer or count changes. */
export class InkHull {
  readonly mesh: InstancedMesh;
  readonly base: InstancedMesh;
  private geometry: BufferGeometry;

  constructor(base: InstancedMesh) {
    this.base = base;
    // The hull shares the base's attributes, plus the smoothed normal (stored once per geometry).
    this.geometry = base.geometry.clone();
    this.geometry.setAttribute('aSmooth', smoothNormals(base.geometry));
    this.mesh = new InstancedMesh(this.geometry, inkMaterial(), 1);
    this.mesh.name = `${base.name}.ink`;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = base.renderOrder;
    this.sync();
  }

  sync(): void {
    const m = this.mesh;
    if (m.instanceMatrix !== this.base.instanceMatrix) m.instanceMatrix = this.base.instanceMatrix;
    m.count = this.base.count;
    m.visible = this.base.visible && look.enabled;
    m.layers.mask = this.base.layers.mask;
  }
}

// ---- Light rig, haze, sky ---------------------------------------------------------------------------------------

/** The rig: a low golden sun against a cool sky fill, so lit faces glow and shaded ones go blue. */
export const RIG = {
  sun: { colour: '#ffd59a', intensity: 3.1 },
  sky: '#bcd4f5',
  ground: '#d0906a',
  hemi: 1.95,
  haze: '#f2b88a',
  hazeNear: 45,
  hazeFar: 420,
};

const prepared = new WeakSet<Scene>();
let sun: DirectionalLight | null = null;

/** Applies the rig to a scene once: retunes the host's hemisphere and sun lights in place (it never adds a second sun),
 *  adds the haze and the sky. Safe to call every frame. */
export function prepareScene(scene: Scene): void {
  if (prepared.has(scene) || !look.enabled) return;
  prepared.add(scene);
  scene.traverse((o) => {
    // The host's plain ground (the land beyond the map) gets the same ground detail as the map.
    const mat = (o as Mesh).material as Material | undefined;
    if ((o as Mesh).isMesh && mat?.type === 'MeshLambertMaterial') surface(mat);
    if ((o as HemisphereLight).isHemisphereLight) {
      const h = o as HemisphereLight;
      h.color.set(RIG.sky);
      h.groundColor.set(RIG.ground);
      h.intensity = RIG.hemi;
    } else if ((o as DirectionalLight).isDirectionalLight) {
      const s = o as DirectionalLight;
      s.color.set(RIG.sun.colour);
      s.intensity = RIG.sun.intensity;
      sun = s;
      s.shadow.bias = -0.0004;
      s.shadow.normalBias = 0.04;
    }
  });
  scene.fog = new Fog(RIG.haze, RIG.hazeNear, RIG.hazeFar);
  scene.background = sky();
}

/** An overview must show the field it frames. Start dust beyond its farthest ground corner; every player/replay
 *  view restores the accepted chase distances, including when it follows an overview on the same scene. */
export function frameHaze(scene: Scene, beyond?: number): void {
  if (!look.enabled || !(scene.fog instanceof Fog)) return;
  const near = beyond === undefined ? RIG.hazeNear : Math.max(RIG.hazeNear, beyond);
  scene.fog.near = near;
  scene.fog.far = near + RIG.hazeFar - RIG.hazeNear;
}

/** Keeps the sun's shadow box over the field: call each frame with the field's centre (metres). */
export function followSun(x: number, z: number): void {
  if (!sun || !look.enabled) return;
  sun.target.position.set(x, 0, z);
  // Low (about 27 degrees: long shadows) and from the -z side: a chase camera behind a car heading +z sees its rear lit.
  sun.position.set(54 + x, 61, -107 + z);
  sun.target.updateMatrixWorld();
}

let skyTexture: CanvasTexture | null = null;

/** A golden-hour sky as an equirect background: deep blue overhead to a burning horizon, a glow round the sun, and
 *  soft cumulus lit warm on top and bruised underneath. A background texture stays out of fog and lighting. */
export function sky(): CanvasTexture {
  if (skyTexture) return skyTexture;
  const [w, h] = [4096, 2048];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  // Rows: 0 = straight up, 0.5 = the horizon. A chase camera sees roughly 0.33 to 0.5.
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#1d3f78');
  grad.addColorStop(0.28, '#3f6fa8');
  grad.addColorStop(0.39, '#8a9cb4');
  grad.addColorStop(0.45, '#e3a878');
  grad.addColorStop(0.5, RIG.haze);
  grad.addColorStop(1, '#b06a48');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  const rowOf = (elevDeg: number) => ((90 - elevDeg) / 180) * h;
  const blob = (x: number, y: number, rx: number, ry: number, rgb: string, alpha: number) => {
    for (const ox of [0, -w, w]) {
      g.save();
      g.translate(x + ox, y);
      g.scale(rx, ry);
      const r = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      r.addColorStop(0, `rgba(${rgb},${alpha})`);
      r.addColorStop(0.65, `rgba(${rgb},${alpha * 0.75})`);
      r.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = r;
      g.beginPath();
      g.arc(0, 0, 1, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  };
  // The sun glow, at the key light's azimuth (followSun's offset) so shadows and sky agree.
  const sunU = Math.atan2(-107, 54) / (2 * Math.PI) + 0.5;
  blob(sunU * w, rowOf(24), 620, 420, '255,196,120', 0.75);
  blob(sunU * w, rowOf(26), 70, 70, '255,246,222', 1);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const clouds = 26;
  for (let k = 0; k < clouds; k++) {
    const x = (k / clouds) * w + rnd() * 90;
    const y = rowOf(6 + rnd() * 17);
    const size = 45 + rnd() * 75;
    const puffs: [number, number, number][] = [];
    for (let i = 0; i < 11; i++) puffs.push([(rnd() - 0.5) * 3.4, -rnd() * 0.9, 0.45 + rnd() * 0.6]);
    // Shadowed bellies first, then warm bodies, then the lit crowns.
    for (const [dx, dy, r] of puffs) blob(x + dx * size, y + (dy + 0.28) * size, r * size, r * size * 0.55, '112,94,122', 0.8);
    for (const [dx, dy, r] of puffs) blob(x + dx * size, y + dy * size, r * size * 0.85, r * size * 0.6, '224,168,140', 0.8);
    for (const [dx, dy, r] of puffs) blob(x + dx * size, y + (dy - 0.28) * size, r * size * 0.55, r * size * 0.38, '255,232,196', 0.75);
  }
  // Long thin streaks low on the horizon.
  for (let k = 0; k < 40; k++) blob(rnd() * w, rowOf(2 + rnd() * 6), 110 + rnd() * 260, 5 + rnd() * 9, '150,100,110', 0.35);
  const t = new CanvasTexture(c);
  t.mapping = EquirectangularReflectionMapping;
  t.colorSpace = SRGBColorSpace;
  skyTexture = t;
  return t;
}
