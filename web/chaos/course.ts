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

export const cargoPaint = ['#a86138', '#628a7e', '#d1a74c'];
const cargoShapes = [box, new T.CylinderGeometry(0.58, 0.58, 1, 10), new T.CylinderGeometry(0.57, 0.57, 1, 9)];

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

  const road: Block[] = [], markings: Block[] = [], rails: Block[] = [], buildings: Block[] = [];
  const corners: Block[] = [], trees: Block[] = [], foliage: Block[] = [], scrub: Block[] = [], hills: Block[] = [];
  const hard = '#50484a', dirt = '#ac7953', verge = '#955d40';
  const point = (i: number) => course.nodes[i]!;
  for (const [a, b, kind, width] of course.edges) {
    const [ax, az] = point(a), [bx, bz] = point(b);
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    const sx = dz / len, sz = -dx / len;
    const yaw = Math.atan2(dx, dz);
    const surface = kind === 'shortcut' ? dirt : hard;
    road.push([(ax + bx) / 2, -0.036, (az + bz) / 2, width * 2 + 1.8, 0.02, len, yaw, verge]);
    road.push([(ax + bx) / 2, -0.013, (az + bz) / 2, width * 2, 0.025, len, yaw, surface]);
    corners.push([ax, -0.02, az, width * 2, 0.032, width * 2, 0, surface]);
    if (kind === 'shortcut') continue;
    for (const side of [-1, 1]) {
      markings.push([(ax + bx) / 2 + side * sx * (width - 0.36), 0.013, (az + bz) / 2 + side * sz * (width - 0.36), 0.10, 0.014, len - 2, yaw, '#e6ca99']);
    }
    for (let t = 2.8; t < len - 2; t += 6.5) {
      markings.push([ax + dx * t / len, 0.02, az + dz * t / len, 0.14, 0.014, 2.15, yaw, '#e0a757']);
    }
  }
  blocks(scene, road);
  blocks(scene, corners, new T.CylinderGeometry(0.5, 0.5, 1, 32));
  blocks(scene, markings);

  const { x, start, lip, height, halfWidth } = course.ramp;
  const vertices = [
    x-halfWidth,0,start, x+halfWidth,0,start, x-halfWidth,height,lip, x+halfWidth,height,lip,
    x-halfWidth,0,lip, x+halfWidth,0,lip,
  ];
  const wedge = new T.BufferGeometry();
  wedge.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  wedge.setIndex([0,2,1,1,2,3,0,4,2,1,3,5,2,4,3,3,4,5]);
  wedge.computeVertexNormals();
  const ramp = new T.Mesh(wedge, new T.MeshStandardNodeMaterial({ color: '#826450', side: T.DoubleSide, flatShading: true }));
  ramp.castShadow = ramp.receiveShadow = true;
  scene.add(ramp);
  const paint = new T.MeshBasicNodeMaterial({ color: '#fbc769', side: T.DoubleSide });
  for (let stripe = 0; stripe < 3; stripe++) {
    const line = new T.Mesh(new T.PlaneGeometry(halfWidth * 1.96, 0.23), paint);
    const z = lip - 0.38 - stripe * 0.64;
    line.position.set(x, (z - start) * height / (lip - start) + 0.03, z);
    line.rotation.x = -Math.PI / 2 + Math.atan2(height, lip - start);
    scene.add(line);
  }

  for (const [ax, az, bx, bz] of course.barriers) {
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz), heading = Math.atan2(dx, dz);
    rails.push([(ax + bx) / 2, 0.64, (az + bz) / 2, 0.18, 0.26, len, heading, '#a29c89']);
    rails.push([(ax + bx) / 2, 0.72, (az + bz) / 2, 0.24, 0.06, len, heading, '#d2c5aa']);
    for (let t = 0; t <= len; t += 3.2) rails.push([ax + dx*t/len, 0.35, az + dz*t/len, 0.17, 0.73, 0.18, 0, '#73665b']);
  }
  blocks(scene, rails);

  const roof = new T.ConeGeometry(0.71, 1, 4);
  roof.rotateY(Math.PI / 4);
  const roofs: Block[] = [];
  for (const [bx, bz, w, h, d, kind] of course.buildings) {
    const paint = kind === 'pub' ? '#d5a072' : kind === 'servo' ? '#eee2bf' : '#b98a61';
    const trim = kind === 'pub' ? '#763a33' : kind === 'servo' ? '#25675f' : '#65514c';
    buildings.push([bx, h/2, bz, w, h, d, 0, paint]);
    roofs.push([bx, h + 0.61, bz, w + 1, 1.2, d + 1, 0, trim]);
    buildings.push([bx, h*0.64, bz-d/2-1.4, w+0.6, 0.22, 2.9, 0, trim]);
    for (const direction of [-1, 1]) {
      buildings.push([bx+direction*(w/2-0.2), h*0.32, bz-d/2-2.42, 0.23, h*0.64, 0.23, 0, '#4c372b']);
      buildings.push([bx+direction*w*0.28, h*0.36, bz-d/2-0.04, 1.4, 1.45, 0.13, 0, '#353d35']);
    }
    if (kind === 'pub' || kind === 'servo') {
      sign(scene, kind === 'pub' ? 'COPPER CREEK PUB' : 'CREEK SERVO', bx, h*0.8, bz-d/2-0.05, w*0.8, 0, trim);
      if (kind === 'servo') {
        for (const off of [-3, 3]) buildings.push([bx+off, 0.83, bz-d/2-2.2, 0.76, 1.65, 0.65, 0, '#a44631']);
      }
    }
  }
  blocks(scene, buildings);
  blocks(scene, roofs, roof);
  marker(scene, '↖ SHORTCUT', 8.0, 52, 4.8);
  marker(scene, 'JUMP AHEAD', -8.7, 14, 4.3);

  const cargo = course.breakables.map(([bx, bz, size, kind]) => {
    const index = kind === 'crate' ? 0 : kind === 'tank' ? 1 : 2;
    const prop = new T.Mesh(cargoShapes[index], new T.MeshStandardNodeMaterial({ color: cargoPaint[index], roughness: 0.77 }));
    prop.position.set(bx, size * 0.5, bz);
    prop.scale.setScalar(size);
    if (kind === 'hay') prop.rotation.z = Math.PI / 2;
    prop.castShadow = prop.receiveShadow = true;
    if (kind !== 'hay') {
      const bindings = new T.Mesh(kind === 'tank' ? new T.CylinderGeometry(0.595, 0.595, 0.12, 10) : box,
        new T.MeshStandardNodeMaterial({ color: kind === 'tank' ? '#cda775' : '#62402e' }));
      for (const y of [-0.33, 0.33]) {
        const ring = bindings.clone();
        if (kind === 'crate') ring.scale.set(1.035, 0.1, 1.035);
        ring.position.y = y;
        prop.add(ring);
      }
    }
    scene.add(prop);
    return prop;
  });

  // Deterministic dressing. Only the authored roadside objects enter the collision graph.
  let seed = 781;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2**32; };
  for (let i = 0; i < 300; i++) {
    const px = rand() * 370 - 115, pz = rand() * 320 - 76;
    const clear = course.edges.every(([a,b,,w]) => distance(px,pz,point(a),point(b)) > w + 3.8);
    const built = course.buildings.some(([x,z,w,,d]) => Math.abs(x-px)<w/2+3 && Math.abs(z-pz)<d/2+3);
    if (!clear || built) continue;
    const h = 2 + rand() * 7;
    trees.push([px,h*0.32,pz,h*0.045,h*0.64,h*0.045,0,'#71604e']);
    for (let k = 0; k < 3; k++) foliage.push([px + (k-1)*h*0.23,h*(0.59+rand()*0.21),pz+(rand()-.5)*h*0.55,h*0.67,h*0.38,h*0.62,rand()*6,k===0?'#566448':'#6e7950']);
  }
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
  blocks(scene, trees, new T.CylinderGeometry(0.24, 0.55, 1, 6));
  blocks(scene, foliage, new T.IcosahedronGeometry(0.77, 1));
  blocks(scene, scrub, new T.ConeGeometry(0.54, 1, 4));
  const horizon = blocks(scene, hills, new T.IcosahedronGeometry(0.85, 2));
  horizon.castShadow = false;
  return cargo;
}

function distance(x: number,z: number,[ax,az]: [number,number],[bx,bz]: [number,number]) {
  const dx=bx-ax, dz=bz-az;
  const t=Math.min(1,Math.max(0,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz)));
  return Math.hypot(x-ax-t*dx,z-az-t*dz);
}

function marker(scene: T.Scene, words: string, x: number, z: number, width: number) {
  blocks(scene, [[x,1.12,z,0.13,2.24,0.13,0,'#4e3c30']]);
  sign(scene, words, x, 2.3, z-0.1, width, 0, '#294c45');
}

function sign(scene: T.Scene, words: string, x: number,y: number,z: number, width: number,yaw: number, fill: string) {
  const canvas = document.createElement('canvas');
  canvas.width=512; canvas.height=128;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle=fill; ctx.fillRect(0,0,512,128);
  ctx.strokeStyle='#f9d68a'; ctx.lineWidth=4; ctx.strokeRect(10,10,492,108);
  ctx.fillStyle='#fff1bf'; ctx.textAlign='center'; ctx.textBaseline='middle';
  ctx.font='bold 45px system-ui'; ctx.fillText(words,256,64,470);
  const tex=new T.CanvasTexture(canvas); tex.colorSpace=T.SRGBColorSpace;
  const mesh=new T.Mesh(new T.PlaneGeometry(width,width/4),new T.MeshBasicNodeMaterial({map:tex,side:T.DoubleSide}));
  mesh.position.set(x,y,z); mesh.rotation.y=yaw+Math.PI; scene.add(mesh);
}
