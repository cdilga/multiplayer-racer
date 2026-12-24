import * as T from 'three/webgpu';
import { color, exp, float, mix, mx_noise_float, positionLocal, smoothstep, uv, vec2, vec3 } from 'three/tsl';
import { buildCourse, cargoPaint } from './course';
import { Roster, rosterIds, rosterVehicle, type VehiclePose } from './vehicles';
import type { Car, Course, Frame, GameEvent } from './types';

const sunDirection = new T.Vector3(-0.60, 0.20, 0.77).normalize();
const paints = ['#d73621', '#45a398', '#e8a738', '#627dd0'];
const cube = new T.BoxGeometry(1, 1, 1);
const mat = (color: string, roughness = 0.8) => new T.MeshStandardNodeMaterial({ color, roughness });

type Speck = {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  age: number; life: number; size: number; shade: T.Color;
};

function boostFlare(parent: T.Group) {
  const flare=new T.Mesh(new T.ConeGeometry(0.25,1.8,9),new T.MeshBasicNodeMaterial({color:'#ffa948'}));
  flare.position.set(0,-.19,-2.73);
  flare.rotation.x=-Math.PI/2;
  flare.visible=false;
  parent.add(flare);
  return flare;
}

export type Tile = { car: number; x: number; y: number; w: number; h: number };

function chaseCamera() {
  return {
    camera: new T.PerspectiveCamera(59, 1, 0.2, 1800),
    aim: new T.Vector3(), heading: 0, kick: 0, age: 0, ready: false,
    tags: [] as HTMLSpanElement[],
  };
}

export class View {
  private readonly scene = new T.Scene();
  private readonly cameras = new Map<number, ReturnType<typeof chaseCamera>>();
  private readonly sky: T.Mesh;
  private readonly roster = new Roster(this.scene);
  private readonly sun = new T.DirectionalLight('#ffd39a', 3.45);
  private readonly cars: { group: T.Group; flare: T.Mesh }[] = [];
  private readonly cargo: T.Mesh[];
  private readonly debris = new Map<number, T.Mesh>();
  private readonly dustMaterial = new T.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide });
  private dustMesh: T.InstancedMesh | null = null;
  private readonly particleQuad = new T.PlaneGeometry();
  private readonly specks: Speck[] = [];
  private readonly dummy = new T.Object3D();
  private readonly eyeGoal = new T.Vector3();
  private readonly aimGoal = new T.Vector3();
  private lastTick = -1;
  private seed = 331;
  private readonly dustTint = new T.Color();
  private readonly chunkMaterials = cargoPaint.map(c => mat(c));
  private readonly anchor = new T.Vector3();

  private switching = false;

  private static async renderer(forceWebGL: boolean) {
    const renderer = new T.WebGPURenderer({ antialias: true, alpha: false, forceWebGL });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
    renderer.setSize(innerWidth, innerHeight);
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    await renderer.init();
    return renderer;
  }

  static async create(root: HTMLElement, course: Course) {
    const renderer = await View.renderer(new URLSearchParams(location.search).has('webgl'));
    const view = new View(renderer, course);
    await Promise.all(rosterIds.map(id => view.roster.load(id)));
    root.append(renderer.domElement);
    return view;
  }

  private constructor(private renderer: T.WebGPURenderer, course: Course) {
    const reportLoss = renderer.onDeviceLost.bind(renderer);
    renderer.onDeviceLost = info => {
      if (info.api === 'WebGPU') void this.useWebGL();
      else reportLoss(info);
    };
    this.scene.fog = new T.FogExp2('#d7a583', 0.0041);
    this.scene.add(new T.HemisphereLight('#d3dcef', '#91694c', 1.85));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048,2048);
    const shadow = this.sun.shadow.camera;
    shadow.left = shadow.bottom = -42;
    shadow.right = shadow.top = 42;
    shadow.near = 1; shadow.far = 150;
    shadow.updateProjectionMatrix();
    this.sun.shadow.normalBias = 0.22;
    this.sun.shadow.bias = -0.00015;
    this.scene.add(this.sun, this.sun.target);
    this.cargo = buildCourse(this.scene, course);
    this.sky = this.makeSky();
    this.scene.add(this.sky);
    const clouds = mx_noise_float(vec3(uv().mul(5.2),0.4));
    const radius = uv().sub(vec2(0.5)).length().add(clouds.mul(0.10));
    this.dustMaterial.opacityNode = float(1).sub(smoothstep(0.05,0.46,radius)).mul(0.56);
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  private async useWebGL() {
    if (this.switching) return;
    this.switching = true;
    const old = this.renderer;
    try {
      const replacement = await View.renderer(true);
      old.domElement.replaceWith(replacement.domElement);
      this.renderer = replacement;
      this.resize();
    } catch (error) {
      const status = document.getElementById('loading')!;
      status.textContent = 'The graphics device stopped.';
      status.hidden = false;
      console.error(error);
    } finally {
      void old.dispose().catch(console.warn);
      this.switching = false;
    }
  }

  private makeSky() {
    const material = new T.MeshBasicNodeMaterial({ side: T.BackSide, depthWrite: false, fog: false });
    const ray = positionLocal.normalize();
    const y = ray.y.max(0);
    const heading = vec3(sunDirection.x, sunDirection.y, sunDirection.z);
    const towards = ray.dot(heading).max(0);
    const glow = towards.pow(8.5);
    const solar = smoothstep(0.9988, 0.9995, towards).mul(3.4);
    const horizon = mix(color('#e7b588'),color('#f5b267'),glow);
    const blue = color('#648c9c');
    const base = mix(horizon,blue,smoothstep(0.04,0.77,y));
    const planar = ray.xz.div(y.add(0.22));
    const large = mx_noise_float(vec3(planar.mul(vec2(3.2,5.8)),0.4));
    const wisps = mx_noise_float(vec3(planar.mul(vec2(9.5,14)),1.0)).mul(0.25);
    const clouds = smoothstep(-0.03,0.33,large.add(wisps)).mul(smoothstep(0.03,0.24,y)).mul(float(1).sub(smoothstep(0.55,1,y)));
    const cloudColor = mix(color('#69657a'),color('#e2a27f'),glow.mul(0.8).add(smoothstep(0.18,0.5,large).mul(0.29)));
    material.colorNode = mix(base,cloudColor,clouds.mul(0.83))
      .add(color('#ffd39a').mul(glow.mul(0.26).add(solar)))
      .add(color('#ffd5a0').mul(exp(y.mul(-18)).mul(0.09)));
    const sky = new T.Mesh(new T.SphereGeometry(1100,40,20),material);
    sky.renderOrder=-100;
    return sky;
  }

  resize() {
    this.renderer.setSize(innerWidth,innerHeight);
  }

  event(e: GameEvent) {
    const rig = this.cameras.get(e.car);
    if (e.kind === 'crash' && rig) rig.kick = 1;
    if (e.kind === 'crash' || e.kind === 'break') {
      const n = e.kind === 'break' ? 22 : 34;
      for(let i=0; i<n; i++){
        const a = this.random()*Math.PI*2, power=2+this.random()*7.0;
        this.puff(e.x+Math.cos(a)*0.7,e.y*0.55+this.random()*0.8,e.z+Math.sin(a)*0.7,
          Math.cos(a)*power,1.2+this.random()*2.3,Math.sin(a)*power,0.68+this.random()*0.9,
          0.8+this.random()*1.3,i%3===0 ? '#61535a' : '#ac724b');
      }
    }
  }

  render(frame: Frame, dt: number, tiles: Tile[]) {
    const newFrame = this.lastTick !== frame.tick;
    const reset = this.lastTick > frame.tick;
    this.lastTick = frame.tick;
    for (const model of this.cars) if (model) model.group.visible = false;
    const poses: VehiclePose[] = [];
    frame.cars.forEach((car, i) => {
      if (!car.active) return;
      this.drawCar(car, i, newFrame, reset, dt);
      const model = this.cars[i]!.group;
      model.updateMatrix();
      const driver = frame.drivers[i];
      poses.push({ id: driver?.vehicle ?? rosterVehicle(i), matrix: model.matrix,
        paint: driver?.rgb ?? paints[i % paints.length]! });
    });
    this.roster.update(poses);
    frame.broken.forEach((broken,i) => { this.cargo[i]!.visible = !broken; });
    if (reset || frame.chunks.length < this.debris.size) {
      for (const mesh of this.debris.values()) this.scene.remove(mesh);
      this.debris.clear();
      this.specks.length=0;
    }
    frame.chunks.forEach((chunk,i) => {
      let mesh=this.debris.get(i);
      if (!mesh) {
        mesh=new T.Mesh(cube,this.chunkMaterials[chunk.kind]);
        mesh.castShadow=true;
        this.scene.add(mesh);
        this.debris.set(i,mesh);
      }
      mesh.position.set(chunk.x,chunk.y,chunk.z);
      mesh.scale.set(chunk.size,chunk.size*0.48,chunk.size*1.15);
      mesh.rotation.set(chunk.angle*0.6,chunk.angle,chunk.angle*0.85);
    });
    this.advanceDust(dt);
    for (const [car, rig] of this.cameras) {
      if (tiles.some(tile => tile.car === car)) continue;
      for (const tag of rig.tags) tag?.remove();
      this.cameras.delete(car);
    }
    if (this.switching) return;
    this.renderer.setScissorTest(true);
    try {
      for (const tile of tiles) this.drawTile(frame, tile, reset, dt);
    } catch (error) {
      if (!('isWebGPUBackend' in this.renderer.backend)) throw error;
      void this.useWebGL();
    } finally {
      this.renderer.setScissorTest(false);
    }
  }

  private drawTile(frame: Frame, tile: Tile, reset: boolean, dt: number) {
    const car = frame.cars[tile.car]!;
    let rig = this.cameras.get(tile.car);
    if (!rig) this.cameras.set(tile.car, rig = chaseCamera());
    const { camera, aim } = rig;
    const speed = Math.hypot(car.vx, car.vz);
    const yaw = car.yaw + (car.tumble > 0 ? rig.kick * 0.65 : 0);
    const turn = Math.atan2(Math.sin(yaw - rig.heading), Math.cos(yaw - rig.heading));
    rig.heading = rig.ready && !reset ? rig.heading + turn * (1 - Math.exp(-dt * 6)) : yaw;
    const dx = Math.sin(rig.heading), dz = Math.cos(rig.heading);
    const pos = this.cars[tile.car]!.group.position;
    const range = 8.5 + speed * 0.10 + (car.tumble > 0 ? 1.6 : 0);
    rig.age += dt * 18;
    this.eyeGoal.set(pos.x - dx * range + rig.kick * Math.cos(rig.age) * 0.24,
      Math.max(2, pos.y + 3.2 + speed * 0.037 + rig.kick * Math.sin(rig.age) * 0.2), pos.z - dz * range);
    this.aimGoal.set(pos.x + dx * (4.2 + speed * 0.046), pos.y + 0.8, pos.z + dz * (4.2 + speed * 0.046));
    if (!rig.ready || reset) {
      camera.position.copy(this.eyeGoal);
      aim.copy(this.aimGoal);
    }
    rig.ready = true;
    camera.position.lerp(this.eyeGoal, 1 - Math.exp(-dt * 9));
    aim.lerp(this.aimGoal, 1 - Math.exp(-dt * 11));
    camera.lookAt(aim);
    camera.aspect = tile.w / tile.h;
    camera.fov += (57 + speed * 0.17 + (car.flame ? 4 : 0) - camera.fov) * (1 - Math.exp(-dt * 3));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.sky.position.copy(camera.position);
    this.sun.target.position.set(Math.round(pos.x / 0.35) * 0.35, 0, Math.round(pos.z / 0.35) * 0.35);
    this.sun.position.copy(this.sun.target.position).addScaledVector(sunDirection, 85);
    rig.kick *= Math.exp(-dt * 3.8);
    this.drawDust(camera);
    this.drawTags(frame, tile, rig);
    // WebGPURenderer uses top-left coordinates on both its backends.
    this.renderer.setViewport(tile.x, tile.y, tile.w, tile.h);
    this.renderer.setScissor(tile.x, tile.y, tile.w, tile.h);
    this.renderer.render(this.scene, camera);
  }

  private drawCar(car: Car, i: number, newFrame: boolean, reset: boolean, dt: number) {
    let model = this.cars[i];
    if (!model) {
      const group=new T.Group();
      const flare=boostFlare(group);
      this.scene.add(group);
      model={group,flare};
      this.cars[i] = model;
      model.group.position.set(car.x, car.y, car.z);
    }
    model.group.visible = true;
    const { group,flare }=model;
    this.anchor.set(car.x,car.y,car.z);
    if (reset || this.lastTick===0 || group.position.distanceTo(this.anchor)>10) group.position.copy(this.anchor);
    else group.position.lerp(this.anchor,1-Math.exp(-dt*36));
    group.rotation.set(car.pitch,car.yaw,car.roll,'YXZ');
    flare.visible=car.flame;
    flare.scale.setScalar(0.85+0.22*Math.sin(this.lastTick*2.1));
    if (newFrame && car.grounded && Math.hypot(car.vx,car.vz)>8 && this.lastTick%4===0) {
      this.puff(car.x-Math.sin(car.yaw)*1.7,0.22,car.z-Math.cos(car.yaw)*1.7,-car.vx*0.08,0.45,-car.vz*0.08,0.75,0.58,
        car.x>7 && car.z>48 && car.z<111 ? '#ab7950' : '#a9927a');
    }
  }

  private drawTags(frame: Frame, tile: Tile, { camera, tags }: ReturnType<typeof chaseCamera>) {
    for (let i = 0; i < Math.max(frame.cars.length, tags.length); i++) {
      let tag = tags[i];
      if (!frame.cars[i]?.active || i === tile.car) {
        if (tag) tag.hidden = true;
        continue;
      }
      if (!tag) {
        tag = tags[i] = document.createElement('span');
        tag.className = 'rival';
        document.getElementById('hud')!.append(tag);
      }
      this.anchor.copy(this.cars[i]!.group.position).addScaledVector(T.Object3D.DEFAULT_UP, 1.84);
      const distance = this.anchor.distanceTo(camera.position);
      const { x, y, z } = this.anchor.project(camera);
      tag.hidden = z >= 1 || Math.abs(x) > 0.84 || Math.abs(y) > 0.8 || distance > 49;
      if (!tag.hidden) {
        tag.textContent = frame.names[i] ?? `Car ${i + 1}`;
        tag.style.transform = `translate(${tile.x + (x + 1) * tile.w / 2}px,${tile.y + (1 - y) * tile.h / 2}px) translate(-50%,-100%)`;
      }
    }
  }

  private random() {
    this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;
    return this.seed/2**32;
  }

  private puff(x:number,y:number,z:number,vx:number,vy:number,vz:number,life:number,size:number,tint:string) {
    this.specks.push({x,y,z,vx,vy,vz,age:0,life,size,shade:new T.Color(tint)});
  }

  private advanceDust(dt: number) {
    let keep=0;
    for (const p of this.specks) {
      p.age+=dt;
      if (p.age>=p.life) continue;
      p.x+=dt*p.vx; p.y+=dt*p.vy; p.z+=dt*p.vz;
      p.vx*=1-dt; p.vz*=1-dt; p.vy*=1-dt*0.77;
      this.specks[keep++]=p;
    }
    this.specks.length=keep;
  }

  private drawDust(camera: T.PerspectiveCamera) {
    const keep = this.specks.length;
    if (keep>(this.dustMesh?.instanceMatrix.count??0)) {
      if (this.dustMesh) { this.scene.remove(this.dustMesh); this.dustMesh.dispose(); }
      this.dustMesh=new T.InstancedMesh(this.particleQuad,this.dustMaterial,Math.max(32,keep*2));
      this.dustMesh.frustumCulled=false;
      this.scene.add(this.dustMesh);
    }
    const mesh=this.dustMesh;
    if (!mesh) return;
    mesh.count=keep;
    this.specks.forEach((p,i) => {
      const t=p.age/p.life;
      this.dummy.position.set(p.x,p.y,p.z);
      this.dummy.quaternion.copy(camera.quaternion);
      this.dummy.scale.setScalar(p.size*(0.55+t*1.8)*Math.min(1,(1-t)*5));
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i,this.dummy.matrix);
      mesh.setColorAt(i,this.dustTint.copy(p.shade));
    });
    mesh.instanceMatrix.needsUpdate=true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate=true;
  }
}
