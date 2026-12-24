import * as T from 'three/webgpu';
import { color, float, mix, mx_noise_float, positionWorld, smoothstep, uv } from 'three/tsl';
import type { Course } from './types';

export function buildRoad(scene: T.Scene, course: Course) {
  const gravel = new T.MeshStandardNodeMaterial({ roughness: 1, side: T.DoubleSide });
  const noise = mx_noise_float(positionWorld.mul(3.6));
  const grain = mx_noise_float(positionWorld.mul(44));
  gravel.colorNode = mix(color('#61402e'), color('#a87046'), smoothstep(-0.65, 0.65, noise.add(grain.mul(0.25))));

  const asphalt = new T.MeshStandardNodeMaterial({ roughness: 0.87, side: T.DoubleSide });
  const asphaltTone = mix(color('#25242b'), color('#4f4949'), smoothstep(-0.8, 0.85, noise.mul(0.27).add(grain.mul(0.54))));
  const lateral = uv().x.sub(0.5).abs();
  const edge = float(1).sub(smoothstep(0.004, 0.008, lateral.sub(0.471).abs()));
  const dash = float(1).sub(smoothstep(0.004, 0.009, lateral)).mul(smoothstep(0.64, 0.68, uv().y.div(6.8).fract()));
  const launch = float(1).sub(smoothstep(0.1, 0.16, positionWorld.z.sub(course.ramp.lip - 0.53).mod(0.62).sub(0.31).abs()))
    .mul(smoothstep(course.ramp.lip - 2.7, course.ramp.lip - 2.55, positionWorld.z))
    .mul(float(1).sub(smoothstep(course.ramp.lip - 0.06, course.ramp.lip + 0.01, positionWorld.z)))
    .mul(smoothstep(0.26, 0.38, positionWorld.y))
    .mul(float(1).sub(smoothstep(6.4, 7.7, positionWorld.x.abs())));
  asphalt.colorNode = mix(mix(asphaltTone, color('#ddd1a5'), edge), color('#f5bd58'), dash.max(launch));

  const dirt = new T.MeshStandardNodeMaterial({ roughness: 1, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 });
  const rut = float(1).sub(smoothstep(0.018, 0.085, lateral.sub(0.16).abs()));
  dirt.colorNode = mix(color('#aa6240'), color('#d89153'),
    smoothstep(-0.7, 0.65, noise.mul(0.52).add(grain.mul(0.22)).sub(rut.mul(0.43))));

  let asphaltDistance = 0;
  for (const path of course.road) {
    const positions: number[] = [], texcoords: number[] = [];
    const centers = path.centers;
    let distance = path.dirt ? 0 : asphaltDistance;
    path.rings.forEach((ring, i) => {
      const c = centers[i]!;
      const p = centers[i - 1];
      if (p) distance += Math.hypot(c[0] - p[0], c[2] - p[2]);
      ring.forEach((point, strip) => {
        positions.push(point[0], point[1], point[2]);
        texcoords.push(strip - 1, distance);
      });
    });
    if (!path.dirt) asphaltDistance = distance;
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(texcoords, 2));
    const indices: number[] = [];
    for (const strip of [0, 1, 2]) {
      const start = indices.length;
      for (let i = 0; i < path.rings.length - 1; i++) {
        const a = i * 4 + strip, b = a + 1, c = a + 4, d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
      geometry.addGroup(start, indices.length - start, strip === 1 ? 1 : 0);
    }
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new T.Mesh(geometry, [gravel, path.dirt ? dirt : asphalt]);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
}
