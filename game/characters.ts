import * as THREE from "three/webgpu";
import { color, float, mix, normalView, positionWorld, smoothstep, time, uniform, vec3, vertexColor, mx_noise_float } from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { AMBER, TEAL, flameGeo, flameMaterial } from "./fx";
import type { Wick } from "./wick";
import { REST, Rig, mkPose, type Pose, type RigSpec } from "./rig";

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// ---------- geometry helpers: every part carries vertex colours so a limb is one draw call ----------
type Opt = { p?: [number, number, number]; r?: [number, number, number]; s?: [number, number, number]; c: number; rough?: number; seed?: number };

function part(g: THREE.BufferGeometry, o: Opt) {
  // Roughen while still indexed, so recomputed normals stay smooth across faces.
  let geo = g.clone();
  if (o.rough) {
    const a = geo.attributes.position, s = o.seed ?? 1;
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i), y = a.getY(i), z = a.getZ(i);
      const n = Math.sin(x * 23 + s) * Math.cos(y * 19 + s * 2) + Math.sin(z * 27 + y * 9 + s * 3);
      const l = Math.hypot(x, z) || 1;
      a.setXYZ(i, x + (x / l) * n * o.rough, y + n * o.rough * 0.4, z + (z / l) * n * o.rough);
    }
    geo.computeVertexNormals();
  }
  if (geo.index) geo = geo.toNonIndexed();
  geo.applyMatrix4(new THREE.Matrix4().compose(
    v3(...(o.p ?? [0, 0, 0])), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(o.r ?? [0, 0, 0]))), v3(...(o.s ?? [1, 1, 1])),
  ));
  const n = geo.attributes.position.count, c = new THREE.Color(o.c), arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const j = 0.9 + 0.2 * Math.abs(Math.sin(i * 12.9898) * 43.7 % 1);
    arr.set([c.r * j, c.g * j, c.b * j], i * 3);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  for (const k of Object.keys(geo.attributes)) if (!["position", "normal", "color"].includes(k)) geo.deleteAttribute(k);
  return geo;
}
const lathe = (pts: [number, number][], seg = 18) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
const cyl = (a: number, b: number, h: number, seg = 10) => new THREE.CylinderGeometry(a, b, h, seg, 3);
const ball = (r: number, w = 16, h = 12) => new THREE.SphereGeometry(r, w, h);
const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);

/** Tapered limb hanging from its joint along -Y. */
const limb = (len: number, a: number, b: number, c: number, rough = 0.004) => {
  const g = lathe([[0.001, 0.04], [a * 0.8, 0.02], [a * 1.08, -len * 0.25], [(a + b) / 2, -len * 0.6], [b, -len], [0.001, -len - 0.03]], 12);
  return part(g, { c, rough, seed: len * 40 });
};

function attach(to: THREE.Object3D, mat: THREE.Material, parts: THREE.BufferGeometry[]) {
  const g = mergeGeometries(parts);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  to.add(m);
  return m;
}

// ---------- materials ----------
export interface BodyMat { mat: THREE.MeshStandardNodeMaterial; flash: { value: number }; wax: { value: number }; heat: { value: number } }

/** `waxy` bodies glow from within; `wax` lets amber veins creep across cloth and steel. */
function bodyMaterial(waxy: number, rough = 0.72, metal = 0.1): BodyMat {
  const flash = uniform(0), wax = uniform(0), heat = uniform(0);
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const n = mx_noise_float(positionWorld.mul(7)).mul(0.5).add(0.5);
  const base = vertexColor().rgb;
  m.colorNode = base.mul(n.mul(0.5).add(0.72));
  m.roughnessNode = float(rough).sub(n.mul(0.22)).sub(waxy * 0.15);
  m.metalness = metal;
  const rim = float(1).sub(normalView.z.abs()).pow(2.4);
  const veins = smoothstep(0.09, 0, mx_noise_float(positionWorld.mul(5).add(vec3(0, time.mul(0.35), 0))).abs());
  m.emissiveNode = base.mul(color(0xff9a4a)).mul(rim.mul(0.55).add(0.05)).mul(waxy)
    .add(color(AMBER).mul(veins).mul(wax).mul(2.2))
    .add(mix(color(0xff5a18), color(0xffc070), n).mul(heat).mul(rim.mul(0.9).add(n.mul(n).mul(0.35)).add(0.06)))
    .add(color(0xffd9a0).mul(flash).mul(0.55));
  return { mat: m, flash, wax, heat };
}

const amberFlame = flameMaterial(AMBER, 0xfff0b8, 3.2, 0.09);
/** Instanced flames are already in world units, so they need a smaller sway. */
const fixedFlame = flameMaterial(AMBER, 0xfff0b8, 3.2, 0.018);
const tealFlame = flameMaterial(TEAL, 0xc8fff0, 2.2, 0.16);
export const flames = { amber: amberFlame, teal: tealFlame, fixed: fixedFlame };

function flame(to: THREE.Object3D, mat: THREE.Material, size: number, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(flameGeo, mat);
  m.scale.setScalar(size);
  m.position.set(x, y, z);
  to.add(m);
  return m;
}

/** A long skirt or apron whose hem trails behind movement and is pushed by the knees. */
class Skirt {
  mesh: THREE.Mesh;
  private base: Float32Array;
  private lag = new THREE.Vector3();
  private seg = 26;
  private rows = 9;
  constructor(parent: THREE.Object3D, mat: THREE.Material, private len: number, r0: number, r1: number, c: number, gap: number, private stiff = 7) {
    const g = new THREE.BufferGeometry(), P: number[] = [], C: number[] = [], I: number[] = [], col = new THREE.Color(c);
    for (let j = 0; j <= this.rows; j++) for (let i = 0; i <= this.seg; i++) {
      const t = j / this.rows, a = gap + (i / this.seg) * (Math.PI * 2 - gap * 2);
      const fold = 1 + Math.sin(a * 9) * 0.07 * t + Math.sin(a * 4 + 1) * 0.05 * t;
      const r = (r0 + (r1 - r0) * t ** 0.8) * fold, rag = t === 1 ? Math.sin(a * 13) * 0.05 * len : 0;
      P.push(Math.sin(a) * r, -t * len + rag, Math.cos(a) * r * 0.86);
      const s = 0.65 + 0.35 * fold - t * 0.25;
      C.push(col.r * s, col.g * s, col.b * s);
      if (i < this.seg && j < this.rows) {
        const k = j * (this.seg + 1) + i;
        I.push(k, k + this.seg + 1, k + 1, k + 1, k + this.seg + 1, k + this.seg + 2);
      }
    }
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
    g.setIndex(I);
    g.computeVertexNormals();
    this.base = new Float32Array(P);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
  }
  /** lx/lz: velocity in local space. */
  update(dt: number, t: number, lx: number, lz: number, gait: number, amt: number) {
    const k = 1 - Math.exp(-this.stiff * dt);
    this.lag.x += (-lx * 0.075 - this.lag.x) * k;
    this.lag.z += (-lz * 0.075 - this.lag.z) * k;
    const a = this.mesh.geometry.attributes.position as THREE.BufferAttribute, b = this.base, L = this.len;
    for (let i = 0; i < a.count; i++) {
      const x = b[i * 3], y = b[i * 3 + 1], z = b[i * 3 + 2], h = -y / L, h2 = h * h;
      const leg = Math.sin(gait + (x < 0 ? 0 : Math.PI)) * amt * 0.2 * L * h * Math.sign(z);
      const fl = Math.sin(t * 2.3 + x * 5 + y * 4) * 0.025 * L * h2 * (1 + amt);
      const push = Math.max(0, leg);
      a.setXYZ(i, x + this.lag.x * h2 * L + fl, y + (Math.abs(this.lag.z) + Math.abs(this.lag.x)) * h2 * 0.35 * L, z + this.lag.z * h2 * L + push * Math.sign(z) + fl);
    }
    a.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}

export interface Actor {
  rig: Rig; mats: BodyMat; base: Pose; height: number;
  skirt?: Skirt; tip: THREE.Object3D; mid: THREE.Object3D;
  flames: THREE.Object3D[]; extra?: (t: number, dt: number) => void;
}
const marker = (to: THREE.Object3D, x: number, y: number, z: number) => {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  to.add(o);
  return o;
};

function plainWick(to: THREE.Object3D) {
  const BRASS = 0xa8803c;
  const steel = bodyMaterial(0, 0.42, 0.85);
  const blade = new THREE.Shape();
  blade.moveTo(-0.03, 0); blade.lineTo(0.05, 0.02);
  blade.quadraticCurveTo(0.13, 0.3, 0.02, 0.72);
  blade.quadraticCurveTo(-0.015, 0.4, -0.035, 0.12); blade.lineTo(-0.03, 0);
  const bg = new THREE.ExtrudeGeometry(blade, { depth: 0.012, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.006, bevelSegments: 1, steps: 1 });
  attach(to, steel.mat, [
    part(cyl(0.017, 0.019, 1.75, 8), { c: 0x3a2a1e, r: [Math.PI / 2, 0, 0], p: [0, 0, 0.02] }),
    part(bg, { c: 0xb9c2c4, r: [Math.PI / 2, 0, Math.PI / 2], p: [0, 0.0, 1.08] }),
    part(new THREE.ConeGeometry(0.03, 0.14, 6), { c: 0x8a8f90, r: [-Math.PI / 2, 0, 0], p: [0, 0, -0.92] }),
    ...[0.86, 1.07].map((z) => part(new THREE.TorusGeometry(0.052, 0.009, 6, 12), { c: BRASS, p: [0, 0, z] })),
    ...[0, 1, 2, 3, 4].map((i) => part(cyl(0.005, 0.005, 0.21, 5), {
      c: BRASS, r: [Math.PI / 2, 0, 0], p: [Math.cos(i * 1.257) * 0.052, Math.sin(i * 1.257) * 0.052, 0.965],
    })),
  ]);
  return steel.heat;
}

// ---------- Ilse Corrow, last warden of Fort Carrow ----------
/** Without the modelled `wick`, she carries a plain one built from simple shapes. */
export function makeIlse(wick: Wick | null = null): Actor {
  const spec: RigSpec = {
    thigh: 0.44, shin: 0.43, hipW: 0.1, ankle: 0.08, shoulderY: 0.46, shoulderW: 0.19, upper: 0.29, fore: 0.28,
    headY: 0.6, leftGrip: 0.36, weapon: true, stride: 0.44,
  };
  const rig = new Rig(spec), M = bodyMaterial(0.1, 1.02, 0), m = M.mat;
  const OIL = 0x3d4a4a, DARK = 0x1c2224, BRASS = 0xa8803c, LINEN = 0x9a9482, SKIN = 0xc9b09c, BOOT = 0x241e1a;

  attach(rig.torso, m, [
    part(lathe([[0.001, -0.06], [0.15, -0.05], [0.142, 0.08], [0.165, 0.26], [0.18, 0.4], [0.12, 0.5], [0.06, 0.54], [0.001, 0.55]]), { c: OIL, s: [1, 1, 0.74], rough: 0.006 }),
    // short storm-mantle over the shoulders
    part(lathe([[0.07, 0.56], [0.13, 0.54], [0.19, 0.5], [0.238, 0.44], [0.262, 0.37], [0.28, 0.3], [0.292, 0.24], [0.298, 0.19]], 34), { c: 0x55625f, s: [1, 1, 0.8], rough: 0.012, seed: 4 }),
    part(new THREE.TorusGeometry(0.15, 0.022, 6, 22), { c: BOOT, r: [Math.PI / 2, 0, 0], p: [0, 0.02, 0], s: [1, 0.76, 1.6] }),
    part(box(0.07, 0.06, 0.02), { c: BRASS, p: [0, 0.02, 0.122] }),
    part(cyl(0.012, 0.012, 0.52, 6), { c: BOOT, p: [0.02, 0.22, 0.135], r: [0.05, 0, 0.75] }),
    // oil flasks on the belt
    ...[-0.13, 0.12].map((x) => part(cyl(0.028, 0.034, 0.1), { c: BRASS, p: [x, -0.04, 0.1] })),
    // a lamplighter's load: oil can, bedroll, wick coil and a dead lamp
    part(cyl(0.085, 0.095, 0.26, 14), { c: 0x7a5c2e, p: [-0.05, 0.2, -0.22] }),
    part(new THREE.ConeGeometry(0.085, 0.07, 14), { c: 0x7a5c2e, p: [-0.05, 0.365, -0.22] }),
    part(cyl(0.055, 0.055, 0.4, 12), { c: 0x6b5a44, p: [0, 0.03, -0.2], r: [0, 0, 1.57], rough: 0.006 }),
    part(new THREE.TorusGeometry(0.075, 0.02, 7, 16), { c: LINEN, p: [0.1, 0.2, -0.25], r: [0.1, 0.3, 0] }),
    part(cyl(0.035, 0.05, 0.1, 6), { c: BRASS, p: [0.2, -0.1, -0.12], r: [0, 0, 0.1] }),
    part(cyl(0.013, 0.013, 0.62, 6), { c: BOOT, p: [0, 0.3, -0.16], r: [0, 0, -0.7] }),
    // the garrison's lamp tags, worn at the throat
    ...[0, 1, 2, 3].map((i) => part(cyl(0.017, 0.017, 0.006, 8), { c: BRASS, p: [-0.045 + i * 0.03, 0.37 - Math.abs(i - 1.5) * -0.012, 0.225], r: [1.4, 0, 0] })),
  ]);
  attach(rig.head, m, [
    part(ball(0.095), { c: SKIN, s: [0.86, 1.14, 0.95], p: [0, 0.05, 0.012] }),
    part(new THREE.ConeGeometry(0.018, 0.045, 6), { c: SKIN, p: [0, 0.045, 0.106], r: [0.3, 0, 0] }),
    part(ball(0.013, 8, 6), { c: 0x14100e, p: [-0.031, 0.068, 0.091] }),
    part(ball(0.013, 8, 6), { c: 0x14100e, p: [0.031, 0.068, 0.091] }),
    part(box(0.04, 0.006, 0.01), { c: 0x6d4a42, p: [0, 0.0, 0.1] }),
    // cropped iron-grey hair, scarf, and a deep brimmed hood
    part(new THREE.SphereGeometry(0.103, 14, 8, 0, 6.3, 0, 1.15), { c: 0x6a6a66, p: [0, 0.062, -0.004], rough: 0.008 }),
    part(new THREE.TorusGeometry(0.075, 0.036, 8, 16), { c: LINEN, r: [Math.PI / 2 - 0.2, 0, 0], p: [0, -0.06, 0.012], rough: 0.006 }),
    part(new THREE.SphereGeometry(0.142, 20, 14, Math.PI * 0.79, Math.PI * 1.42), { c: DARK, p: [0, 0.055, -0.012], s: [0.92, 1.12, 1.08], rough: 0.004 }),
    part(new THREE.ConeGeometry(0.07, 0.17, 10), { c: DARK, p: [0, 0.075, -0.15], r: [-1.95, 0, 0] }),
  ]);
  for (const [a, side] of [[rig.armR, -1], [rig.armL, 1]] as const) {
    attach(a.a, m, [limb(0.29, 0.062, 0.048, OIL)]);
    attach(a.b, m, [
      limb(0.28, 0.05, 0.036, side < 0 ? BOOT : LINEN),
      part(cyl(0.056, 0.046, 0.14, 10), { c: side < 0 ? BRASS : BOOT, p: [0, -0.15, 0] }),
    ]);
    attach(a.tip, m, [part(ball(0.042, 10, 8), { c: BOOT, s: [0.9, 1.15, 1] })]);
  }
  for (const l of [rig.legR, rig.legL]) {
    attach(l.a, m, [limb(0.44, 0.085, 0.062, DARK)]);
    attach(l.b, m, [limb(0.43, 0.066, 0.05, BOOT), part(new THREE.TorusGeometry(0.064, 0.012, 6, 12), { c: BRASS, r: [1.57, 0, 0], p: [0, -0.07, 0] })]);
    attach(l.tip, m, [part(box(0.092, 0.075, 0.24), { c: BOOT, p: [0, -0.035, 0.055], rough: 0.004 })]);
  }
  const skirt = new Skirt(rig.torso, m, 0.74, 0.152, 0.36, OIL, 0.3);

  // The Wick: a warden's glaive with a caged lamp under the blade.
  const heat = wick ? wick.heat : plainWick(rig.weapon);
  if (wick) rig.weapon.add(wick.root);
  const lamp = marker(rig.weapon, 0, 0, wick ? wick.lamp : 0.965);
  const f = flame(lamp, tealFlame, wick ? 0.06 : 0.085, 0, wick ? -0.03 : -0.05, 0);

  const base = mkPose({ wx: -0.17, wy: 0.13, wz: 0.2, yaw: 0.62, pit: 0.42, ty: -0.28, st: 0.13 });
  return {
    rig, mats: M, base, height: 1.75, skirt, tip: marker(rig.weapon, 0, 0, wick ? wick.tip : 1.8), mid: marker(rig.weapon, 0, 0, wick ? wick.lamp : 1.0), flames: [f],
    extra: () => { heat.value = M.wax.value * 0.8; f.material = M.wax.value > 0.5 ? amberFlame : tealFlame; },
  };
}

const WAX = 0xd9c7a0, WAX2 = 0xb89f78, WICK = 0x1a1410, RAG = 0x34302c, IRON = 0x4c4a48;

function drips(n: number, r: number, y: number, len: number, seed: number) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 6.283 + seed, l = len * (0.4 + Math.abs(Math.sin(i * 7 + seed)) * 0.9);
    return part(new THREE.ConeGeometry(0.018 + l * 0.05, l, 6), { c: WAX, r: [Math.PI, 0, 0], p: [Math.cos(a) * r, y - l / 2, Math.sin(a) * r * 0.8] });
  });
}

// ---------- Tallowman: a drowned soldier dipped until the face was gone ----------
export function makeTallowman(seed = 0): Actor {
  const rig = new Rig({ thigh: 0.43, shin: 0.44, hipW: 0.1, ankle: 0.07, shoulderY: 0.47, shoulderW: 0.2, upper: 0.33, fore: 0.36, headY: 0.56, headZ: 0.05, stride: 0.34 });
  const M = bodyMaterial(0.8, 0.5, 0), m = M.mat;
  attach(rig.torso, m, [
    part(lathe([[0.001, -0.08], [0.13, -0.05], [0.09, 0.08], [0.15, 0.26], [0.19, 0.42], [0.1, 0.52], [0.05, 0.56]]), { c: WAX2, s: [1, 1, 0.68], rough: 0.014, seed }),
    ...[0, 1, 2, 3].map((i) => part(new THREE.TorusGeometry(0.135 + i * 0.008, 0.013, 5, 16, 3.6), { c: WAX, r: [1.45, 0, -0.25], p: [0, 0.2 + i * 0.058, 0.012], s: [1, 0.72, 1] })),
    part(lathe([[0.16, -0.05], [0.18, -0.2], [0.16, -0.38]], 12), { c: RAG, s: [1, 1, 0.8], rough: 0.025, seed: seed + 2 }),
    part(new THREE.TorusGeometry(0.2, 0.03, 5, 14, 4), { c: RAG, r: [1.2, 0.4, seed], p: [0, 0.4, 0], s: [1, 0.75, 1] }),
    ...drips(9, 0.17, 0.42, 0.18, seed),
  ]);
  attach(rig.head, m, [
    // no face: the skull has slumped into a candle, lit at the crown
    part(lathe([[0.001, -0.12], [0.06, -0.1], [0.088, 0], [0.095, 0.08], [0.075, 0.16], [0.06, 0.235], [0.05, 0.25], [0.001, 0.225]], 16), { c: WAX, rough: 0.012, seed: seed + 5 }),
    part(ball(0.026, 8, 6), { c: 0x2a1c14, p: [-0.036, 0.05, 0.08], s: [1, 1.5, 0.6] }),
    part(ball(0.03, 8, 6), { c: 0x2a1c14, p: [0.04, 0.035, 0.078], s: [1, 1.9, 0.6] }),
    part(ball(0.026, 8, 6), { c: 0x2a1c14, p: [0.004, -0.045, 0.078], s: [1.1, 2.1, 0.6] }),
    part(cyl(0.007, 0.009, 0.08, 5), { c: WICK, p: [0, 0.265, 0] }),
    ...drips(8, 0.085, 0.1, 0.17, seed + 1),
  ]);
  const f = flame(rig.head, amberFlame, 0.11, 0, 0.27, 0);
  for (const a of [rig.armR, rig.armL]) {
    attach(a.a, m, [limb(0.33, 0.05, 0.036, WAX2, 0.009)]);
    attach(a.b, m, [limb(0.36, 0.04, 0.026, WAX, 0.007), ...drips(4, 0.03, -0.12, 0.15, seed)]);
    attach(a.tip, m, [0, 1, 2, 3].map((i) => part(new THREE.ConeGeometry(0.013, 0.17, 5), { c: WAX, r: [Math.PI, 0, (i - 1.5) * 0.16], p: [(i - 1.5) * 0.024, -0.08, 0] })));
  }
  for (const l of [rig.legR, rig.legL]) {
    attach(l.a, m, [limb(0.43, 0.068, 0.045, WAX2, 0.008)]);
    attach(l.b, m, [limb(0.44, 0.048, 0.034, WAX, 0.008)]);
    attach(l.tip, m, [part(ball(0.07, 10, 7), { c: WAX2, s: [0.9, 0.45, 1.6], p: [0, -0.045, 0.05], rough: 0.008 })]);
  }
  const base = mkPose({ tx: 0.34, hx: 0.05, hz: Math.sin(seed * 3) * 0.25, rx: -0.27, ry: -0.1, rz: 0.3, lx: 0.3, ly: 0.02, lz: 0.34, cy: 0.07, st: 0.07 });
  return { rig, mats: M, base, height: 1.75, tip: marker(rig.armR.tip, 0, -0.16, 0), mid: marker(rig.armR.tip, 0, 0, 0), flames: [f] };
}

// ---------- Creeper: hands poured into one low, scuttling body ----------
export function makeCreeper(seed = 0): Actor {
  const rig = new Rig({ thigh: 0.2, shin: 0.2, hipW: 0.16, ankle: 0.03, shoulderY: 0.02, shoulderW: 0.2, upper: 0.26, fore: 0.3, headY: 0.06, headZ: 0.26, stride: 0.2 });
  const M = bodyMaterial(0.9, 0.45, 0), m = M.mat;
  attach(rig.torso, m, [
    part(ball(0.25, 18, 12), { c: WAX2, s: [1, 0.62, 1.25], rough: 0.02, seed }),
    ...Array.from({ length: 9 }, (_, i) => part(cyl(0.02, 0.028, 0.12 + (i % 3) * 0.05, 7), {
      c: WAX, p: [Math.sin(i * 2.4) * 0.15, 0.17, Math.cos(i * 2.4) * 0.19], r: [Math.cos(i * 2.4) * 0.4, 0, -Math.sin(i * 2.4) * 0.4],
    })),
  ]);
  attach(rig.head, m, [part(ball(0.1, 12, 9), { c: WAX, s: [1, 0.8, 1.2], rough: 0.012, seed }), part(ball(0.05, 10, 7), { c: 0x2a1c14, p: [0, -0.02, 0.1], s: [1.2, 0.8, 0.6] })]);
  const f = flame(rig.torso, amberFlame, 0.09, 0, 0.24, 0);
  const f2 = flame(rig.torso, amberFlame, 0.06, 0.12, 0.2, -0.12);
  for (const a of [rig.armR, rig.armL]) {
    attach(a.a, m, [limb(0.26, 0.04, 0.03, WAX2, 0.006)]);
    attach(a.b, m, [limb(0.3, 0.032, 0.02, WAX, 0.005)]);
    attach(a.tip, m, [0, 1, 2].map((i) => part(new THREE.ConeGeometry(0.014, 0.12, 5), { c: WAX, r: [Math.PI, 0, (i - 1) * 0.4], p: [(i - 1) * 0.03, -0.05, 0] })));
  }
  for (const l of [rig.legR, rig.legL]) {
    attach(l.a, m, [limb(0.2, 0.04, 0.03, WAX2)]);
    attach(l.b, m, [limb(0.2, 0.03, 0.018, WAX)]);
  }
  const base = mkPose({ tx: 0, cy: 0.08, rx: -0.38, ry: -0.3, rz: 0.3, lx: 0.38, ly: -0.3, lz: 0.3, st: 0.08 });
  return { rig, mats: M, base, height: 0.6, tip: marker(rig.head, 0, 0, 0.12), mid: marker(rig.head, 0, 0, 0), flames: [f, f2] };
}

// ---------- Snuffer: the Chandler's steward, an iron bell for a head ----------
export function makeSnuffer(): Actor {
  const rig = new Rig({ thigh: 0.66, shin: 0.66, hipW: 0.15, ankle: 0.1, shoulderY: 0.72, shoulderW: 0.31, upper: 0.46, fore: 0.46, headY: 0.84, headZ: 0.04, leftGrip: 0.5, weapon: true, stride: 0.5 });
  const M = bodyMaterial(0.12, 0.62, 0.4), m = M.mat;
  attach(rig.torso, m, [
    part(lathe([[0.001, -0.1], [0.24, -0.08], [0.21, 0.12], [0.27, 0.42], [0.31, 0.64], [0.17, 0.8], [0.08, 0.86]]), { c: RAG, s: [1, 1, 0.75], rough: 0.012 }),
    part(lathe([[0.1, 0.88], [0.32, 0.78], [0.43, 0.6], [0.42, 0.5]], 20), { c: IRON, s: [1, 1, 0.8], rough: 0.01 }),
    ...Array.from({ length: 8 }, (_, i) => part(cyl(0.025, 0.03, 0.2 + (i % 3) * 0.09, 7), { c: WAX, p: [Math.cos(i * 0.785) * 0.36, 0.72, Math.sin(i * 0.785) * 0.28] })),
    part(box(0.34, 0.62, 0.03), { c: 0x5c4a38, p: [0, 0.16, 0.24], rough: 0.01 }),
  ]);
  attach(rig.head, m, [
    part(lathe([[0.25, -0.16], [0.215, -0.08], [0.18, 0.1], [0.14, 0.28], [0.06, 0.36], [0.001, 0.37]], 20), { c: 0x6a5a40, rough: 0.006 }),
    part(new THREE.TorusGeometry(0.248, 0.022, 6, 24), { c: 0x8a6a34, r: [1.57, 0, 0], p: [0, -0.155, 0] }),
    part(new THREE.TorusGeometry(0.05, 0.014, 6, 12), { c: IRON, p: [0, 0.41, 0] }),
  ]);
  const glow = flame(rig.head, amberFlame, 0.12, 0, -0.24, 0);
  for (const a of [rig.armR, rig.armL]) {
    attach(a.a, m, [limb(0.46, 0.1, 0.075, RAG, 0.008)]);
    attach(a.b, m, [limb(0.46, 0.08, 0.055, IRON, 0.006)]);
    attach(a.tip, m, [part(ball(0.07, 10, 8), { c: WAX2 })]);
  }
  for (const l of [rig.legR, rig.legL]) {
    attach(l.a, m, [limb(0.66, 0.13, 0.09, RAG)]);
    attach(l.b, m, [limb(0.66, 0.095, 0.07, IRON)]);
    attach(l.tip, m, [part(box(0.15, 0.11, 0.34), { c: IRON, p: [0, -0.05, 0.07] })]);
  }
  const skirt = new Skirt(rig.torso, m, 1.12, 0.24, 0.5, RAG, 0.2, 5);
  attach(rig.weapon, m, [
    part(cyl(0.028, 0.032, 2.5, 8), { c: 0x2e241c, r: [1.57, 0, 0], p: [0, 0, 0.25] }),
    part(lathe([[0.23, -0.17], [0.2, 0.02], [0.12, 0.2], [0.001, 0.25]], 14), { c: IRON, p: [0, -0.1, 1.55], rough: 0.008 }),
    part(new THREE.ConeGeometry(0.05, 0.42, 6), { c: 0x8a8580, r: [1.57, 0, 0], p: [0, 0.03, 1.78] }),
  ]);
  const base = mkPose({ wx: -0.26, wy: 0.24, wz: 0.32, yaw: 0.5, pit: 0.75, ty: -0.2, tx: 0.12, st: 0.18 });
  return { rig, mats: M, base, height: 2.55, skirt, tip: marker(rig.weapon, 0, 0, 1.95), mid: marker(rig.weapon, 0, 0, 1.2), flames: [glow] };
}

// ---------- The Chandler ----------
export function makeChandler(): Actor & { wheel: THREE.Group } {
  const rig = new Rig({ thigh: 1.05, shin: 1.15, hipW: 0.36, ankle: 0.15, shoulderY: 1.55, shoulderW: 0.72, upper: 1.15, fore: 1.35, headY: 1.72, headZ: 0.42, leftGrip: null, weapon: true, stride: 0.8 });
  const M = bodyMaterial(0.45, 0.55, 0.1), m = M.mat;
  const APRON = 0x4d3a2a, FLESH = 0xc2ab88;
  attach(rig.torso, m, [
    part(lathe([[0.001, -0.25], [0.5, -0.2], [0.44, 0.2], [0.56, 0.75], [0.72, 1.3], [0.5, 1.65], [0.2, 1.8]], 24), { c: FLESH, s: [1, 1, 0.78], rough: 0.03 }),
    // vertebrae standing proud of the hunched back
    ...Array.from({ length: 8 }, (_, i) => part(new THREE.ConeGeometry(0.09, 0.24, 6), { c: WAX, p: [0, 0.1 + i * 0.2, -0.42 - Math.sin(i * 0.42) * 0.16], r: [-1.5, 0, 0] })),
    part(lathe([[0.46, 1.62], [0.72, 1.42], [0.86, 1.18]], 22), { c: RAG, s: [1, 1, 0.8], rough: 0.04 }),
    part(new THREE.CylinderGeometry(0.62, 0.66, 1.25, 16, 3, true, -0.75, 1.5), { c: APRON, p: [0, 0.55, 0.02], rough: 0.02 }),
    ...drips(16, 0.72, 1.3, 0.55, 3),
    ...[-1, 1].map((s) => part(cyl(0.05, 0.05, 1.2, 6), { c: IRON, p: [s * 0.3, 1.25, -0.55], r: [0.5, 0, s * 0.18] })),
  ]);
  const skirt = new Skirt(rig.torso, m, 1.75, 0.5, 0.86, APRON, 0.35, 4);
  attach(rig.head, m, [
    // a smooth poured mask, three thumb-holes, a drowned bishop's crown of tapers
    part(lathe([[0.001, -0.46], [0.13, -0.42], [0.24, -0.15], [0.27, 0.12], [0.22, 0.34], [0.001, 0.42]], 20), { c: WAX, s: [0.92, 1, 0.85], rough: 0.012 }),
    part(ball(0.06, 10, 8), { c: 0x120a06, p: [-0.1, 0.09, 0.195], s: [1, 1.5, 0.7] }),
    part(ball(0.06, 10, 8), { c: 0x120a06, p: [0.1, 0.09, 0.195], s: [1, 1.5, 0.7] }),
    part(ball(0.055, 10, 8), { c: 0x120a06, p: [0, -0.17, 0.195], s: [0.9, 2, 0.7] }),
    ...drips(12, 0.22, -0.1, 0.42, 1),
    ...Array.from({ length: 9 }, (_, i) => part(cyl(0.03, 0.036, 0.3 + (i % 2) * 0.16, 8), { c: WAX, p: [Math.cos(i * 0.698) * 0.21, 0.42 + (i % 2) * 0.08, Math.sin(i * 0.698) * 0.18] })),
  ]);
  const fl: THREE.Object3D[] = [];
  for (let i = 0; i < 9; i++) fl.push(flame(rig.head, amberFlame, 0.13, Math.cos(i * 0.698) * 0.21, 0.58 + (i % 2) * 0.16, Math.sin(i * 0.698) * 0.18));
  for (const x of [-0.1, 0.1]) fl.push(flame(rig.head, amberFlame, 0.055, x, 0.04, 0.2));
  for (const a of [rig.armR, rig.armL]) {
    attach(a.a, m, [limb(1.15, 0.17, 0.12, FLESH, 0.015), ...drips(6, 0.13, -0.3, 0.4, 2)]);
    attach(a.b, m, [limb(1.35, 0.13, 0.075, WAX, 0.014), ...drips(6, 0.09, -0.4, 0.5, 5)]);
    attach(a.tip, m, [0, 1, 2, 3, 4].map((i) => part(new THREE.ConeGeometry(0.045, 0.62, 6), { c: WAX2, r: [Math.PI, 0, (i - 2) * 0.2], p: [(i - 2) * 0.075, -0.26, 0] })));
  }
  for (const l of [rig.legR, rig.legL]) {
    attach(l.a, m, [limb(1.05, 0.2, 0.14, RAG)]);
    attach(l.b, m, [limb(1.15, 0.14, 0.09, FLESH, 0.012)]);
    attach(l.tip, m, [part(ball(0.2, 10, 8), { c: FLESH, s: [0.9, 0.5, 1.8], p: [0, -0.07, 0.14] })]);
  }
  // dipping wheel carried on the back, hung with unfinished candles
  const wheel = new THREE.Group();
  wheel.position.set(0, 1.75, -0.95);
  wheel.rotation.x = 0.12;
  rig.torso.add(wheel);
  const W: THREE.BufferGeometry[] = [
    part(new THREE.TorusGeometry(1.35, 0.055, 6, 40), { c: IRON }), part(new THREE.TorusGeometry(0.8, 0.035, 6, 30), { c: IRON }),
    part(cyl(0.12, 0.12, 0.3), { c: IRON, r: [1.57, 0, 0] }),
  ];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 6.283;
    W.push(part(cyl(0.028, 0.028, 1.35, 5), { c: IRON, p: [Math.cos(a) * 0.68, Math.sin(a) * 0.68, 0], r: [0, 0, a + 1.57] }));
    W.push(part(cyl(0.05, 0.075, 0.5, 8), { c: WAX, p: [Math.cos(a) * 1.62, Math.sin(a) * 1.62, 0], r: [0, 0, a - 1.57], rough: 0.008 }));
    fl.push(flame(wheel, amberFlame, 0.16, Math.cos(a) * 1.86, Math.sin(a) * 1.86, 0));
  }
  attach(wheel, m, W);
  // the ladle
  attach(rig.weapon, m, [
    part(cyl(0.05, 0.06, 3.4, 8), { c: 0x2e241c, r: [1.57, 0, 0], p: [0, 0, 0.9] }),
    part(lathe([[0.001, -0.34], [0.26, -0.28], [0.42, 0], [0.44, 0.05], [0.38, 0.02], [0.2, -0.2]], 18), { c: IRON, p: [0, -0.05, 2.85], rough: 0.008 }),
    part(ball(0.36, 14, 6), { c: 0xffa54a, s: [1, 0.12, 1], p: [0, -0.05, 2.85] }),
  ]);
  const base = mkPose({
    tx: 0.42, hx: 0.12, cy: 0.35, wx: -0.95, wy: 0.35, wz: 0.8, yaw: 0.25, pit: 0.55, lx: 0.95, ly: 0.2, lz: 0.95, st: 0.3,
  }, REST);
  return {
    rig, mats: M, base, height: 4.6, skirt, wheel, tip: marker(rig.weapon, 0, 0, 3.1), mid: marker(rig.weapon, 0, 0, 1.8), flames: fl,
    extra: (_t, dt) => { wheel.rotation.z += dt * (0.12 + M.heat.value * 5); },
  };
}

/** A garrison soldier, finished: stands along the arena wall, burning. */
export function candleSoldierGeometry(seed: number) {
  return mergeGeometries([
    part(lathe([[0.34, 0], [0.3, 0.1], [0.2, 0.5], [0.19, 0.95], [0.23, 1.3], [0.13, 1.48], [0.1, 1.55], [0.11, 1.68], [0.07, 1.82], [0.001, 1.8]], 14), { c: WAX, s: [1, 1, 0.8], rough: 0.02, seed }),
    ...[-1, 1].map((s) => part(cyl(0.045, 0.05, 0.6, 7), { c: WAX2, p: [s * 0.12, 1.02, 0.15], r: [0.5, 0, s * -0.55], rough: 0.01 })),
    ...drips(10, 0.2, 1.3, 0.4, seed),
  ]);
}
export const waxMaterial = () => bodyMaterial(0.7, 0.5, 0).mat;
