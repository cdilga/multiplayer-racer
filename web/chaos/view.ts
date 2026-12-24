import * as T from 'three/webgpu';
import { color, exp, float, mix, mx_noise_float, positionLocal, smoothstep, uv, vec2, vec3 } from 'three/tsl';
import { buildCourse } from './course';
import { Hazards } from './hazards';
import { Pieces } from './pieces';
import { Roster, rosterIds } from './vehicles';
import type { Car, Course, Frame, GameEvent, VehiclePart } from './types';

const sunDirection = new T.Vector3(-0.60, 0.20, 0.77).normalize();
const paints = ['#d73621', '#45a398', '#e8a738', '#627dd0'];
const one = new T.Vector3(1, 1, 1);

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
    aim: new T.Vector3(), heading: 0, kick: 0, age: 0, punch: 0, ready: false,
    tags: [] as HTMLSpanElement[],
  };
}

export class View {
  private readonly scene = new T.Scene();
  private readonly cameras = new Map<number, ReturnType<typeof chaseCamera>>();
  private readonly sky: T.Mesh;
  private readonly roster = new Roster(this.scene);
  private readonly sun = new T.DirectionalLight('#ffd39a', 3.45);
  private readonly cars: { group: T.Group; flare: T.Mesh; paint: T.Color; lean: number; yaw: number;
    swing: number; swinging: number; velocity: T.Vector3 }[] = [];
  private readonly pieces: Pieces;
  private readonly buildings: Course['buildings'];
  /** Look at the car from beside it, to inspect its springs. */
  side = false;
  private readonly hazards: Hazards;
  private readonly parts = new Map<string, VehiclePart[]>();
  private readonly loose = new Map<number, T.Matrix4>();
  private readonly sprung = new T.Matrix4();
  private readonly partMatrix = new T.Matrix4();
  private readonly turn = new T.Matrix4();
  private readonly scratch = new T.Vector3();
  private readonly quaternion = new T.Quaternion();
  private readonly tint = new T.Color();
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
    buildCourse(this.scene, course);
    this.pieces = new Pieces(this.scene, course.pieces);
    this.buildings = course.buildings;
    this.hazards = new Hazards(this.scene);
    for (const vehicle of course.vehicles) this.parts.set(vehicle.id, vehicle.parts);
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
    const hit = e.kind === 'crash' || e.kind === 'train' || e.kind === 'rider' || e.kind === 'willy';
    const weight = Math.min(1, e.power / 16);
    if (rig && (hit || e.kind === 'detach')) { rig.kick = Math.max(rig.kick, 0.4 + weight * 0.8); rig.punch = weight; }
    if (rig && (e.kind === 'air' || e.kind === 'flip' || e.kind === 'smash')) rig.kick = Math.max(rig.kick, weight * 0.55);
    if (e.by !== null && hit) {
      const theirs = this.cameras.get(e.by);
      if (theirs) theirs.kick = Math.max(theirs.kick, 0.45);
    }
    if (hit || e.kind === 'smash' || e.kind === 'air' || e.kind === 'flip') {
      const n = e.kind === 'smash' ? 14 + Math.min(30, e.power * 3) : 30;
      for(let i=0; i<n; i++){
        const a = this.random()*Math.PI*2, power=2+this.random()*7.0;
        this.puff(e.x+Math.cos(a)*0.7,e.y*0.55+this.random()*0.8,e.z+Math.sin(a)*0.7,
          Math.cos(a)*power,0.8+this.random()*2.3,Math.sin(a)*power,0.68+this.random()*0.9,
          0.7+this.random()*1.3,i%3===0 ? '#61535a' : '#ac724b');
      }
    }
  }

  render(frame: Frame, dt: number, tiles: Tile[]) {
    const newFrame = this.lastTick !== frame.tick;
    const reset = this.lastTick > frame.tick;
    this.lastTick = frame.tick;
    if (reset) {
      this.pieces.reset();
      this.loose.clear();
      this.specks.length=0;
    }
    if (newFrame) this.pieces.update(frame.moved);
    this.roster.begin();
    for (const model of this.cars) if (model) model.group.visible = false;
    frame.cars.forEach((car, i) => {
      if (car.active) this.drawCar(frame, car, i, newFrame, reset, dt);
    });
    this.drawLoose(frame);
    this.roster.end();
    this.hazards.update(frame, dt);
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
    const car = frame.cars[tile.car];
    if (!car) return;
    let rig = this.cameras.get(tile.car);
    if (!rig) this.cameras.set(tile.car, rig = chaseCamera());
    const { camera, aim } = rig;
    const speed = Math.hypot(car.vx, car.vz);
    // Follow where it's going, not where it points, so a slide or a spin shows the car's side.
    const travel = speed > 7 && car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw) > -speed * 0.3
      ? Math.atan2(car.vx, car.vz) : car.tumble > 0 || !car.grounded ? rig.heading : car.yaw;
    const turn = Math.atan2(Math.sin(travel - rig.heading), Math.cos(travel - rig.heading));
    rig.heading = rig.ready && !reset ? rig.heading + turn * (1 - Math.exp(-dt * 5)) : car.yaw;
    const dx = Math.sin(rig.heading), dz = Math.cos(rig.heading);
    const pos = this.cars[tile.car]!.group.position;
    rig.punch *= Math.exp(-dt * 1.4);
    const flying = !car.grounded && car.tumble === 0;
    const range = 8.0 + speed * 0.09 + (car.tumble > 0 ? 3.4 : 0) + (flying ? 1.8 : 0);
    const height = 3.0 + speed * 0.03 + (car.tumble > 0 ? 1.6 : 0) - (flying ? 1.1 : 0);
    rig.age += dt * 38;
    const shake = rig.kick * rig.kick;
    this.eyeGoal.set(pos.x - dx * range, Math.max(1.6, pos.y + height), pos.z - dz * range);
    this.eyeGoal.y = Math.max(this.eyeGoal.y, this.clearance(pos, this.eyeGoal));
    this.aimGoal.set(pos.x + dx * (3.6 + speed * 0.04), pos.y + 0.9, pos.z + dz * (3.6 + speed * 0.04));
    if (!rig.ready || reset || camera.position.distanceTo(this.eyeGoal) > 45) {
      camera.position.copy(this.eyeGoal);
      aim.copy(this.aimGoal);
    }
    rig.ready = true;
    camera.position.lerp(this.eyeGoal, 1 - Math.exp(-dt * 8));
    aim.lerp(this.aimGoal, 1 - Math.exp(-dt * 12));
    if (this.side) {
      camera.position.set(pos.x + dz * 7.5, pos.y + 1.1, pos.z - dx * 7.5);
      aim.set(pos.x, pos.y + 0.6, pos.z);
      camera.lookAt(aim);
    }
    this.scratch.copy(camera.position);
    camera.position.x += Math.cos(rig.age) * shake * 0.55;
    camera.position.y += Math.sin(rig.age * 1.3) * shake * 0.45;
    camera.lookAt(aim);
    camera.aspect = tile.w / tile.h;
    camera.fov += (57 + speed * 0.19 + (car.flame ? 6 : 0) - rig.punch * 14 - camera.fov) * (1 - Math.exp(-dt * 4));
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
    camera.position.copy(this.scratch);
  }

  private drawCar(frame: Frame, car: Car, i: number, newFrame: boolean, reset: boolean, dt: number) {
    let model = this.cars[i];
    if (!model) {
      const group=new T.Group();
      const flare=boostFlare(group);
      this.scene.add(group);
      model = this.cars[i] = { group, flare, paint: new T.Color(), lean: 0, yaw: car.yaw,
        swing: 0, swinging: 0, velocity: new T.Vector3() };
      model.group.position.set(car.x, car.y, car.z);
    }
    const driver = frame.drivers[i];
    if (driver) model.paint.setRGB(driver.rgb[0] / 255, driver.rgb[1] / 255, driver.rgb[2] / 255, T.SRGBColorSpace);
    else model.paint.set(paints[i % paints.length]!);
    model.group.visible = true;
    const { group,flare }=model;
    this.anchor.set(car.x,car.y,car.z);
    this.quaternion.set(...car.q);
    if (reset || group.position.distanceTo(this.anchor)>8) {
      group.position.copy(this.anchor);
      group.quaternion.copy(this.quaternion);
    } else {
      group.position.lerp(this.anchor,1-Math.exp(-dt*34));
      group.quaternion.slerp(this.quaternion,1-Math.exp(-dt*28));
    }
    group.updateMatrix();
    flare.visible=car.flame;
    flare.scale.setScalar(0.85+0.22*Math.sin(this.lastTick*2.1));

    // Loose panels swing on whatever the car is doing.
    const jolt = this.scratch.set(car.vx, car.vy, car.vz).sub(model.velocity).length();
    if (newFrame) { model.velocity.set(car.vx, car.vy, car.vz); model.swinging += jolt * 0.9; }
    model.swinging += (-model.swing * 60 - model.swinging * 3.5) * dt;
    model.swing += model.swinging * dt;

    const speed = Math.hypot(car.vx, car.vz);
    const spin = Math.atan2(Math.sin(car.yaw - model.yaw), Math.cos(car.yaw - model.yaw));
    model.yaw = car.yaw;
    const bike = car.wheels.length === 2;
    // The body leans on its springs further than the physics alone shows; bikes lay into the corner.
    const drop = car.wheels.map(w => w[0]);
    let pitch = 0, roll = 0;
    if (bike) {
      const want = car.grounded ? -Math.max(-0.65, Math.min(0.65, (spin / Math.max(dt, 0.008)) * speed / 28)) : 0;
      model.lean += (want - model.lean) * (1 - Math.exp(-dt * 7));
      roll = model.lean;
      pitch = (drop[0]! - drop[1]!) * 0.25;
    } else {
      pitch = ((drop[0]! + drop[1]!) - (drop[2]! + drop[3]!)) * 0.28;
      roll = ((drop[1]! + drop[3]!) - (drop[0]! + drop[2]!)) * 0.42;
    }
    const pivot = bike ? 0.15 : 0.55;
    this.sprung.copy(group.matrix)
      .multiply(this.turn.makeTranslation(0, pivot, 0))
      .multiply(this.turn.makeRotationFromEuler(new T.Euler(pitch, 0, roll)))
      .multiply(this.turn.makeTranslation(0, -pivot, 0));

    const parts = this.parts.get(car.vehicle) ?? [];
    let wheel = 0;
    parts.forEach((part, k) => {
      const isWheel = part.name.startsWith('wheel');
      const pose = isWheel ? car.wheels[wheel++] : undefined;
      const state = car.damage[k] ?? 0;
      if (state === 2) return;
      const [px, py, pz] = part.pivot;
      if (pose) {
        const [dy, turned, steer] = pose;
        this.partMatrix.copy(bike ? this.sprung : group.matrix)
          .multiply(this.turn.makeTranslation(px, py + dy, pz))
          .multiply(this.turn.makeRotationY(steer));
        if (state === 1) this.partMatrix.multiply(this.turn.makeRotationZ(Math.sin(turned) * 0.14));
        this.partMatrix.multiply(this.turn.makeRotationX(turned)).multiply(this.turn.makeTranslation(-px, -py, -pz));
      } else {
        this.partMatrix.copy(this.sprung);
        if (state === 1 && part.hinge) {
          const [axis, min, max] = part.hinge;
          const open = (Math.abs(max) > Math.abs(min) ? max : min) * Math.PI / 180;
          const angle = open * Math.max(0.06, Math.min(1, 0.4 + model.swing * 0.35));
          this.partMatrix.multiply(this.turn.makeTranslation(px, py, pz))
            .multiply(this.turn.makeRotationAxis(this.anchor.set(...axis), angle))
            .multiply(this.turn.makeTranslation(-px, -py, -pz));
        }
      }
      this.roster.draw(car.vehicle, part.name, this.partMatrix, model.paint);
    });

    if (!newFrame) return;
    const sideways = Math.abs(car.vx * Math.cos(car.yaw) - car.vz * Math.sin(car.yaw));
    if (car.grounded && speed > 6 && (this.lastTick % 4 === 0 || sideways > 5)) {
      const smoke = sideways > 5;
      this.puff(car.x-Math.sin(car.yaw)*1.7,0.22+car.y,car.z-Math.cos(car.yaw)*1.7,-car.vx*0.08,0.45,-car.vz*0.08,
        smoke ? 1.1 : 0.75, smoke ? 0.95 : 0.55, smoke ? '#d8cfc4' : '#b08a66');
    }
    if (car.damage.some((s, k) => s === 2 && parts[k]?.name === 'front') && this.lastTick % 6 === 0) {
      this.puff(car.x+Math.sin(car.yaw)*1.4,car.y+1,car.z+Math.cos(car.yaw)*1.4,0,1.8,0,1.3,0.6,'#3c3a3c');
    }
  }

  /** Parts that have come off keep their car's paint and lie where they fell. */
  private drawLoose(frame: Frame) {
    const rows = frame.moved;
    for (let i = 0; i < rows.length; i += 8) {
      const id = rows[i]!;
      if (!frame.spawned.some(s => s.id === id)) continue;
      let matrix = this.loose.get(id);
      if (!matrix) this.loose.set(id, matrix = new T.Matrix4());
      matrix.compose(this.scratch.set(rows[i + 1]!, rows[i + 2]!, rows[i + 3]!),
        this.quaternion.set(rows[i + 4]!, rows[i + 5]!, rows[i + 6]!, rows[i + 7]!), one);
    }
    for (const part of frame.spawned) {
      const matrix = this.loose.get(part.id);
      const model = this.cars[part.car];
      if (!matrix || !model) continue;
      const [x, y, z] = part.origin;
      this.tint.copy(model.paint);
      this.partMatrix.copy(matrix).multiply(this.turn.makeTranslation(-x, -y, -z));
      this.roster.draw(part.vehicle, part.part, this.partMatrix, this.tint);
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

  /** The height a camera needs to see over any building between it and its car. */
  private clearance(car: T.Vector3, eye: T.Vector3) {
    let need = 0;
    for (const [x, z, w, h, d] of this.buildings) {
      for (let t = 0.2; t <= 1; t += 0.2) {
        const px = car.x + (eye.x - car.x) * t, pz = car.z + (eye.z - car.z) * t;
        if (Math.abs(px - x) < w / 2 + 1 && Math.abs(pz - z) < d / 2 + 3.4) need = Math.max(need, h + 4.5);
      }
    }
    return need;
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
