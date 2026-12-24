import { buildRoad } from './road';
import * as T from 'three/webgpu';
import { color, mix, mx_noise_float, positionWorld, smoothstep } from 'three/tsl';
import type { Course } from './types';

const box = new T.BoxGeometry(1, 1, 1);
const dummy = new T.Object3D();
type Block = [number, number, number, number, number, number, number, string | number];

export function blocks(scene: T.Scene, rows: Block[], shape: T.BufferGeometry = box) {
  const mesh = new T.InstancedMesh(shape, new T.MeshStandardNodeMaterial({ roughness: 0.86 }), rows.length);
  rows.forEach(([x, y, z, w, h, d, yaw, paint], i) => {
    dummy.position.set(x, y, z);
    dummy.scale.set(w, h, d);
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, new T.Color(paint));
  });
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

export function buildCourse(scene: T.Scene, course: Course) {
  const soil = new T.MeshStandardNodeMaterial({ roughness: 1 });
  const fleck = mx_noise_float(positionWorld.mul(0.85));
  const broad = mx_noise_float(positionWorld.mul(0.035));
  soil.colorNode = mix(color('#8a4a31'), color('#ad7348'), smoothstep(-0.75, 0.85, broad.add(fleck.mul(0.22))));
  const ground = new T.Mesh(new T.PlaneGeometry(2700, 2700), soil);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.055;
  ground.receiveShadow = true;
  scene.add(ground);

  buildRoad(scene, course);
  const scrub: Block[] = [], hills: Block[] = [];
  const point = (i: number) => course.nodes[i]!;

  // Deterministic dressing. Only the authored roadside objects enter the collision graph.
  let seed = 781;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2**32; };
  for (let i = 0; i < 1750; i++) {
    const px = rand() * 260 - 67, pz = rand() * 235 - 53;
    if (course.edges.some(([a,b,,w]) => distance(px,pz,point(a),point(b)) < w+1.1)) continue;
    const s = 0.2 + rand()*0.62;
    scrub.push([px,s*0.22,pz,s,s*0.61,s,rand()*6,rand() < 0.5 ? '#9c914f' : '#b18a53']);
  }
  for (let i = 0; i < 25; i++) {
    const a = i*2.399, r = 230 + rand()*270, w = 55 + rand()*80, h = 12 + rand()*62;
    hills.push([60+Math.cos(a)*r, -h*0.3, 65+Math.sin(a)*r,w,h,w*0.9,a,i%3?'#8d6557':'#625d5e']);
  }
  blocks(scene, scrub, new T.ConeGeometry(0.54, 1, 4));
  const horizon = blocks(scene, hills, new T.IcosahedronGeometry(0.85, 2));
  horizon.castShadow = false;
}

function distance(x: number,z: number,[ax,az]: [number,number],[bx,bz]: [number,number]) {
  const dx=bx-ax, dz=bz-az;
  const t=Math.min(1,Math.max(0,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz)));
  return Math.hypot(x-ax-t*dx,z-az-t*dz);
}
