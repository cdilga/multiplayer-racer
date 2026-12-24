import * as T from 'three/webgpu';
import type { PieceDef, Vis } from './types';

/**
 * Every standing thing, drawn from the same definitions the simulation builds its bodies from: one instanced mesh per
 * primitive, and a piece's instances move only when its body does.
 */
type Part = { mesh: T.InstancedMesh | T.Mesh; index: number; local: T.Matrix4 };
type Drawn = { home: T.Matrix4; parts: Part[] };

const shapes = [
  () => new T.BoxGeometry(1, 1, 1),
  () => new T.CylinderGeometry(0.5, 0.5, 1, 12),
  () => new T.IcosahedronGeometry(0.5, 1),
];
const one = new T.Vector3(1, 1, 1);

function local({ p, r, d }: Vis, scale = true) {
  return new T.Matrix4().compose(new T.Vector3(...p), new T.Quaternion().setFromEuler(new T.Euler(...r)),
    scale ? new T.Vector3(...d) : one);
}

function board(words: string, width: number, height: number, fill: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = `#${fill.toString(16).padStart(6, '0')}`; ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#f9d68a'; ctx.lineWidth = 5; ctx.strokeRect(10, 10, 492, 108);
  ctx.fillStyle = '#fff1bf'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = 'bold 54px system-ui'; ctx.fillText(words, 256, 66, 470);
  const map = new T.CanvasTexture(canvas); map.colorSpace = T.SRGBColorSpace;
  const material = new T.MeshStandardNodeMaterial({ map, roughness: 0.8 });
  // Both faces read the right way round.
  const group = new T.BufferGeometry();
  const w = width / 2, h = height / 2, z = 0.09;
  group.setAttribute('position', new T.Float32BufferAttribute([
    w, -h, -z, -w, -h, -z, -w, h, -z, w, h, -z, -w, -h, z, w, -h, z, w, h, z, -w, h, z,
  ], 3));
  group.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1], 2));
  group.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  group.computeVertexNormals();
  return new T.Mesh(group, material);
}

export class Pieces {
  private readonly drawn: Drawn[] = [];
  private readonly meshes: T.InstancedMesh[];
  private readonly moved = new Set<number>();
  private readonly pose = new T.Matrix4();
  private readonly matrix = new T.Matrix4();
  private readonly position = new T.Vector3();
  private readonly rotation = new T.Quaternion();

  constructor(scene: T.Scene, defs: PieceDef[]) {
    const counts = shapes.map((_, s) => defs.reduce((n, d) => n + d.vis.filter(v => v.s === s && !v.label).length, 0));
    this.meshes = shapes.map((shape, s) => {
      const mesh = new T.InstancedMesh(shape(), new T.MeshStandardNodeMaterial({ roughness: 0.85, flatShading: s === 2 }),
        Math.max(1, counts[s]!));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = counts[s]!;
      scene.add(mesh);
      return mesh;
    });
    const used = shapes.map(() => 0);
    const tint = new T.Color();
    for (const def of defs) {
      const home = new T.Matrix4().compose(new T.Vector3(...def.p), new T.Quaternion(...def.q), one);
      const parts = def.vis.map((v): Part => {
        if (v.label) {
          const mesh = board(v.label, v.d[0], v.d[1], v.c);
          mesh.matrixAutoUpdate = false;
          scene.add(mesh);
          return { mesh, index: 0, local: local(v, false) };
        }
        const mesh = this.meshes[v.s]!;
        const index = used[v.s]!++;
        mesh.setColorAt(index, tint.setHex(v.c));
        return { mesh, index, local: local(v) };
      });
      const drawn = { home, parts };
      this.drawn.push(drawn);
      this.place(drawn, home);
    }
  }

  private place({ parts }: Drawn, pose: T.Matrix4) {
    for (const { mesh, index, local } of parts) {
      this.matrix.multiplyMatrices(pose, local);
      if (mesh instanceof T.InstancedMesh) {
        mesh.setMatrixAt(index, this.matrix);
        mesh.instanceMatrix.needsUpdate = true;
      } else {
        mesh.matrix.copy(this.matrix);
        mesh.matrixWorldNeedsUpdate = true;
      }
    }
  }

  /** Applies `[id, position, quaternion]` rows. Ids past the standing pieces are car parts, drawn elsewhere. */
  update(rows: Float32Array) {
    for (let i = 0; i < rows.length; i += 8) {
      const id = rows[i]!;
      const drawn = this.drawn[id];
      if (!drawn) continue;
      this.position.set(rows[i + 1]!, rows[i + 2]!, rows[i + 3]!);
      this.rotation.set(rows[i + 4]!, rows[i + 5]!, rows[i + 6]!, rows[i + 7]!);
      this.place(drawn, this.pose.compose(this.position, this.rotation, one));
      this.moved.add(id);
    }
  }

  reset() {
    for (const id of this.moved) this.place(this.drawn[id]!, this.drawn[id]!.home);
    this.moved.clear();
  }
}
