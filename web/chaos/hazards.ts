import * as T from 'three/webgpu';
import type { Frame } from './types';

/** The road train and the willy-willy, where the simulation says they are. */
const box = new T.BoxGeometry(1, 1, 1);
const wheel = new T.CylinderGeometry(0.55, 0.55, 0.45, 12).rotateZ(Math.PI / 2);
const paint = (color: string, roughness = 0.7) => new T.MeshStandardNodeMaterial({ color, roughness });

function block(group: T.Group, material: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) {
  const mesh = new T.Mesh(box, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
}

function wheels(group: T.Group, at: number[]) {
  const tyre = paint('#1d1b1b', 0.95);
  for (const z of at) for (const x of [-1.15, 1.15]) {
    const mesh = new T.Mesh(wheel, tyre);
    mesh.position.set(x, 0.55, z);
    mesh.castShadow = true;
    group.add(mesh);
  }
}

function cab() {
  const g = new T.Group(), red = paint('#9e2b23', 0.4), steel = paint('#c9c6bd', 0.25), glass = paint('#26333c', 0.15);
  block(g, red, 0, 2.0, -0.7, 2.5, 2.4, 2.4);
  block(g, red, 0, 1.55, 1.45, 2.1, 1.3, 2.0);
  block(g, glass, 0, 2.6, 0.53, 2.3, 0.8, 0.08);
  block(g, steel, 0, 1.45, 2.5, 1.7, 1.2, 0.16);
  block(g, steel, 0, 0.75, 2.66, 2.7, 0.45, 0.3);
  for (const x of [-1, 1]) block(g, steel, x * 1.0, 3.6, -1.6, 0.22, 1.5, 0.22);
  wheels(g, [1.7, -1.0, -2.2]);
  return g;
}

function trailer(i: number) {
  const g = new T.Group();
  const load = paint(['#c8bfa8', '#54756e', '#b98a36'][i % 3]!, 0.6), dark = paint('#3b3532');
  block(g, dark, 0, 0.95, 0, 2.3, 0.3, 7.9);
  block(g, load, 0, 2.15, 0, 2.5, 2.1, 7.8);
  for (let z = -3.4; z <= 3.5; z += 1.15) block(g, dark, 0, 2.15, z, 2.54, 2.14, 0.09);
  wheels(g, [-3, -1.85, 3]);
  return g;
}

export class Hazards {
  private readonly train: T.Group[] = [];
  private readonly willy = new T.Group();
  private age = 0;

  constructor(scene: T.Scene) {
    this.train.push(cab(), trailer(0), trailer(1), trailer(2));
    scene.add(...this.train);
    const dust = new T.MeshBasicNodeMaterial({ color: '#c9895a', transparent: true, opacity: 0.17, side: T.DoubleSide, depthWrite: false });
    for (let i = 0; i < 9; i++) {
      const funnel = new T.Mesh(new T.CylinderGeometry(1.3 + i * 0.6, 0.8 + i * 0.52, 1.7, 11, 1, true, 0, Math.PI * 1.55), dust);
      funnel.position.y = 0.8 + i * 1.25;
      this.willy.add(funnel);
    }
    const scrap = paint('#6d4a30');
    for (let i = 0; i < 40; i++) {
      const bit = new T.Mesh(box, scrap);
      bit.scale.set(0.3, 0.08, 0.18);
      this.willy.add(bit);
    }
    scene.add(this.willy);
  }

  update(frame: Frame, dt: number) {
    this.age += dt;
    frame.train.forEach(([x, y, z, yaw, pitch], i) => {
      const part = this.train[i]!;
      const jump = part.position.distanceToSquared({ x, y, z } as T.Vector3) > 100;
      part.position.lerp({ x, y, z } as T.Vector3, jump ? 1 : 1 - Math.exp(-dt * 30));
      part.rotation.set(pitch, yaw, 0, 'YXZ');
    });
    this.willy.position.set(...frame.willy);
    this.willy.children.forEach((child, i) => {
      if (i < 9) {
        child.rotation.y = this.age * (6 - i * 0.35) + i * 2.1;
        child.position.x = Math.sin(this.age * 1.7 + i * 0.6) * i * 0.12;
        return;
      }
      const a = this.age * (3 + (i % 5) * 0.6) + i * 2.4, r = 1.5 + (i % 7) * 0.75;
      child.position.set(Math.cos(a) * r, 0.5 + ((i * 0.77 + this.age * 1.8) % 10), Math.sin(a) * r);
      child.rotation.set(a, a * 1.3, a * 0.7);
    });
  }
}
