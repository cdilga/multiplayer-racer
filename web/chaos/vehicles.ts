import * as T from 'three/webgpu';
import { attribute, texture, vec4 } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VEHICLE_IDS, vehicleSource } from '../host/src/render/vehicles/registry';

export const rosterIds = VEHICLE_IDS;

export function rosterVehicle(car: number) {
  return VEHICLE_IDS[car % VEHICLE_IDS.length]!;
}

export function hasVehicle(id: string) {
  return VEHICLE_IDS.includes(id);
}

type Paint = string | [number, number, number];
export type VehiclePose = { id: string; matrix: T.Matrix4; paint: Paint };
type Bake = { geometry: T.BufferGeometry; material: T.MeshStandardNodeMaterial };

async function bake(id: string, url: string): Promise<Bake> {
  const src = vehicleSource(id);
  const model = await new GLTFLoader().loadAsync(url);
  model.scene.updateMatrixWorld(true);
  const pieces: T.BufferGeometry[] = [];
  let atlas: T.MeshStandardMaterial | undefined;
  model.scene.traverse(object => {
    const mesh = object as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
    if (!mesh.isMesh || !Object.hasOwn(src.sidecar.parts, mesh.name)) return;
    const geo = mesh.geometry.clone();
    geo.applyMatrix4(mesh.matrixWorld);
    pieces.push(geo);
    atlas ??= mesh.material;
  });
  const geometry = mergeGeometries(pieces);
  for (const part of pieces) part.dispose();
  if (!geometry || !atlas?.map) throw new Error(`Incomplete roster bake: ${id}`);
  const material = new T.MeshStandardNodeMaterial({
    flatShading: true, roughness: 0.7,
    emissiveMap: atlas.emissiveMap, emissive: 0xffffff, emissiveIntensity: atlas.emissiveMap ? 1.2 : 0,
  });
  // Same premultiplied paint key as the roster atlas, using a per-instance tint in TSL.
  const ink = texture(atlas.map);
  material.colorNode = vec4(ink.rgb.add(attribute('carPaint', 'vec3').mul(ink.a.oneMinus())), 1);
  return { geometry, material };
}

export class Roster {
  private readonly cars = new Map<string, { bake?: Bake; mesh?: T.InstancedMesh }>();
  private readonly tint = new T.Color();
  private readonly matrix = new T.Matrix4();
  private readonly origin = new T.Matrix4().makeTranslation(0, -0.75, 0);

  constructor(private readonly scene: T.Scene) {}

  async load(id: string) {
    const entry: { bake?: Bake; mesh?: T.InstancedMesh } = {};
    this.cars.set(id, entry);
    entry.bake = await bake(id, vehicleSource(id).lods[0]!);
  }

  update(poses: VehiclePose[]) {
    const groups = new Map<string, VehiclePose[]>();
    for (const pose of poses) {
      const group = groups.get(pose.id) ?? [];
      if (!group.length) groups.set(pose.id, group);
      group.push(pose);
    }
    for (const [id, entry] of this.cars) {
      const poses = groups.get(id) ?? [];
      const { bake } = entry;
      let mesh = entry.mesh;
      if (!bake) continue;
      if (poses.length > (mesh?.instanceMatrix.count ?? 0)) {
        if (mesh) {
          this.scene.remove(mesh);
          mesh.geometry.dispose();
          mesh.dispose();
        }
        const capacity = Math.max(4, poses.length * 2);
        const geometry = bake.geometry.clone();
        geometry.setAttribute('carPaint', new T.InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
        mesh = entry.mesh = new T.InstancedMesh(geometry, bake.material, capacity);
        mesh.name = id;
        mesh.frustumCulled = false;
        mesh.castShadow = mesh.receiveShadow = true;
        this.scene.add(mesh);
      }
      if (!mesh) continue;
      mesh.count = poses.length;
      const paints = mesh.geometry.getAttribute('carPaint');
      poses.forEach(({ matrix, paint }, index) => {
        mesh.setMatrixAt(index, this.matrix.multiplyMatrices(matrix, this.origin));
        if (typeof paint === 'string') this.tint.set(paint);
        else this.tint.setRGB(paint[0] / 255, paint[1] / 255, paint[2] / 255, T.SRGBColorSpace);
        paints.setXYZ(index, this.tint.r, this.tint.g, this.tint.b);
      });
      mesh.instanceMatrix.needsUpdate = paints.needsUpdate = true;
    }
  }
}
