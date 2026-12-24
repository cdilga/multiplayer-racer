import * as T from 'three/webgpu';
import { attribute, texture, vec4 } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VEHICLE_IDS, vehicleSource } from '../host/src/render/vehicles/registry';

export const rosterIds = VEHICLE_IDS;

export function rosterVehicle(car: number) {
  return VEHICLE_IDS[car % VEHICLE_IDS.length]!;
}

export function hasVehicle(id: string) {
  return VEHICLE_IDS.includes(id);
}

export type Paint = string | [number, number, number];
type Bake = { geometry: T.BufferGeometry; material: T.MeshStandardNodeMaterial };
type Pool = { bake: Bake; mesh?: T.InstancedMesh; count: number; rows: { matrix: T.Matrix4; paint: T.Color }[] };

/** One draw per vehicle part, so doors, panels, wheels and riders move and come off on their own. */
export class Roster {
  private readonly pools = new Map<string, Pool>();

  constructor(private readonly scene: T.Scene) {}

  async load(id: string) {
    const src = vehicleSource(id);
    const model = await new GLTFLoader().loadAsync(src.lods[0]!);
    model.scene.updateMatrixWorld(true);
    let material: T.MeshStandardNodeMaterial | undefined;
    model.scene.traverse(object => {
      const mesh = object as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
      if (!mesh.isMesh || !Object.hasOwn(src.sidecar.parts, mesh.name)) return;
      const geometry = mesh.geometry.clone();
      geometry.applyMatrix4(mesh.matrixWorld);
      if (!material) {
        const atlas = mesh.material;
        if (!atlas.map) throw new Error(`Incomplete roster bake: ${id}`);
        material = new T.MeshStandardNodeMaterial({
          flatShading: true, roughness: 0.7,
          emissiveMap: atlas.emissiveMap, emissive: 0xffffff, emissiveIntensity: atlas.emissiveMap ? 1.2 : 0,
        });
        // Same premultiplied paint key as the roster atlas, using a per-instance tint in TSL.
        const ink = texture(atlas.map);
        material.colorNode = vec4(ink.rgb.add(attribute('carPaint', 'vec3').mul(ink.a.oneMinus())), 1);
      }
      this.pools.set(`${id}/${mesh.name}`, { bake: { geometry, material }, count: 0, rows: [] });
    });
  }

  begin() {
    for (const pool of this.pools.values()) pool.count = 0;
  }

  draw(vehicle: string, part: string, matrix: T.Matrix4, paint: T.Color) {
    const pool = this.pools.get(`${vehicle}/${part}`);
    if (!pool) return;
    const row = pool.rows[pool.count] ??= { matrix: new T.Matrix4(), paint: new T.Color() };
    row.matrix.copy(matrix);
    row.paint.copy(paint);
    pool.count++;
  }

  end() {
    for (const pool of this.pools.values()) {
      let { mesh } = pool;
      if (pool.count > (mesh?.instanceMatrix.count ?? 0)) {
        if (mesh) {
          this.scene.remove(mesh);
          mesh.geometry.dispose();
          mesh.dispose();
        }
        const capacity = Math.max(4, pool.count * 2);
        const geometry = pool.bake.geometry.clone();
        geometry.setAttribute('carPaint', new T.InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
        mesh = pool.mesh = new T.InstancedMesh(geometry, pool.bake.material, capacity);
        mesh.frustumCulled = false;
        mesh.castShadow = mesh.receiveShadow = true;
        this.scene.add(mesh);
      }
      if (!mesh) continue;
      mesh.count = pool.count;
      mesh.visible = pool.count > 0;
      const paints = mesh.geometry.getAttribute('carPaint');
      for (let i = 0; i < pool.count; i++) {
        const { matrix, paint } = pool.rows[i]!;
        mesh.setMatrixAt(i, matrix);
        paints.setXYZ(i, paint.r, paint.g, paint.b);
      }
      mesh.instanceMatrix.needsUpdate = paints.needsUpdate = true;
    }
  }
}
