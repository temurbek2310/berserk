import * as THREE from "three/webgpu";

/**
 * Poses are flat bags of numbers in "torso space" (origin at the hips, +Z forward, -X the right side).
 * Hands and feet are IK targets, so animation is authored as "where the weapon goes".
 */
export const REST = {
  cy: 0.04, tx: 0.08, ty: 0, tz: 0, hx: 0, hy: 0, hz: 0,
  rx: -0.28, ry: 0.02, rz: 0.12, lx: 0.28, ly: 0.02, lz: 0.12,
  wx: -0.2, wy: 0.12, wz: 0.16, yaw: 0.5, pit: 0.5, rol: 0,
  st: 0.1,
};
export type Pose = typeof REST;
export type Key = [t: number, pose: Partial<Pose>, ease?: "in" | "out" | "snap"];
const NAMES = Object.keys(REST) as (keyof Pose)[];

export const mkPose = (p: Partial<Pose>, base: Pose = REST): Pose => ({ ...base, ...p });

export function lerpPose(out: Pose, a: Pose, b: Pose, k: number) {
  for (const n of NAMES) out[n] = a[n] + (b[n] - a[n]) * k;
  return out;
}

export function sampleClip(out: Pose, keys: Key[], t: number, base: Pose): Pose {
  let i = 0;
  while (i < keys.length - 1 && t > keys[i + 1][0]) i++;
  const a = keys[i], b = keys[Math.min(i + 1, keys.length - 1)];
  let k = b[0] > a[0] ? THREE.MathUtils.clamp((t - a[0]) / (b[0] - a[0]), 0, 1) : 1;
  k = b[2] === "in" ? k * k * k : b[2] === "out" ? 1 - (1 - k) ** 3 : b[2] === "snap" ? k ** 1.6 : k * k * (3 - 2 * k);
  for (const n of NAMES) {
    const va = a[1][n] ?? base[n], vb = b[1][n] ?? base[n];
    out[n] = va + (vb - va) * k;
  }
  return out;
}

export interface RigSpec {
  thigh: number; shin: number; hipW: number; ankle: number;
  shoulderY: number; shoulderW: number; upper: number; fore: number;
  headY: number; headZ?: number;
  /** Where along the weapon the left hand grips; null leaves the left hand free. */
  leftGrip?: number | null;
  weapon?: boolean;
  stride?: number;
}

class Limb {
  a = new THREE.Group();
  b = new THREE.Group();
  tip = new THREE.Group();
  constructor(parent: THREE.Object3D, x: number, y: number, public la: number, public lb: number, private sign: number) {
    this.a.position.set(x, y, 0);
    this.b.position.y = -la;
    this.tip.position.y = -lb;
    this.a.add(this.b);
    this.b.add(this.tip);
    parent.add(this.a);
  }
  private static v = new THREE.Vector3();
  private static t = new THREE.Vector3();
  /** Two-bone IK. Elbows fold forward (sign -1), knees fold back (sign +1). */
  reach(target: THREE.Vector3) {
    const { v, t } = Limb, A = this.la, B = this.lb;
    t.copy(target).sub(this.a.position);
    const d = THREE.MathUtils.clamp(t.length(), Math.abs(A - B) + 0.02, (A + B) * 0.998);
    const phi = Math.acos(THREE.MathUtils.clamp((d * d - A * A - B * B) / (2 * A * B), -1, 1));
    this.b.rotation.x = this.sign * phi;
    v.set(0, -A - B * Math.cos(phi), -this.sign * B * Math.sin(phi)).normalize();
    this.a.quaternion.setFromUnitVectors(v, t.normalize());
  }
}

export class Rig {
  root = new THREE.Group();
  body = new THREE.Group();
  torso = new THREE.Group();
  head = new THREE.Group();
  weapon = new THREE.Group();
  armR: Limb; armL: Limb; legR: Limb; legL: Limb;
  pose: Pose = { ...REST };
  hipH: number;
  gait = 0;
  private tmp = new THREE.Vector3();

  constructor(public spec: RigSpec) {
    this.hipH = spec.thigh + spec.shin + spec.ankle - 0.015;
    this.root.add(this.body);
    this.body.add(this.torso);
    this.torso.add(this.head, this.weapon);
    this.torso.rotation.order = "YXZ";
    this.weapon.rotation.order = "YXZ";
    this.head.position.set(0, spec.headY, spec.headZ ?? 0);
    this.armR = new Limb(this.torso, -spec.shoulderW, spec.shoulderY, spec.upper, spec.fore, -1);
    this.armL = new Limb(this.torso, spec.shoulderW, spec.shoulderY, spec.upper, spec.fore, -1);
    this.legR = new Limb(this.body, -spec.hipW, 0, spec.thigh, spec.shin, 1);
    this.legL = new Limb(this.body, spec.hipW, 0, spec.thigh, spec.shin, 1);
  }

  /** mx/mz: movement in the character's own frame; amt 0..1 how strongly it is walking. */
  solve(mx: number, mz: number, amt: number) {
    const p = this.pose, s = this.spec, t = this.tmp, stride = (s.stride ?? 0.42) * amt;
    const bob = Math.abs(Math.sin(this.gait)) * 0.045 * amt * this.hipH;
    this.body.position.y = this.hipH - p.cy - bob;
    this.torso.rotation.set(p.tx, p.ty + Math.sin(this.gait) * 0.09 * amt, p.tz);
    this.head.rotation.set(p.hx - p.tx * 0.6, p.hy - p.ty * 0.55, p.hz);

    for (const [leg, off, side] of [[this.legR, 0, -1], [this.legL, Math.PI, 1]] as const) {
      const sw = Math.sin(this.gait + off), lift = Math.max(0, Math.cos(this.gait + off));
      t.set(
        side * s.hipW * 1.15 + mx * sw * stride,
        -this.body.position.y + s.ankle + lift * 0.2 * amt * this.hipH,
        mz * sw * stride + side * p.st,
      );
      leg.reach(t);
      // Keep the sole level by undoing the knee and most of the hip pitch.
      leg.tip.rotation.x = -leg.b.rotation.x - leg.a.rotation.x + lift * 0.4 * amt;
    }

    if (s.weapon) {
      this.weapon.position.set(p.wx, p.wy, p.wz);
      this.weapon.rotation.set(-p.pit, p.yaw, p.rol);
      this.weapon.updateMatrix();
      this.armR.reach(t.set(0, 0, 0).applyMatrix4(this.weapon.matrix));
      if (s.leftGrip != null) this.armL.reach(t.set(0, 0, s.leftGrip).applyMatrix4(this.weapon.matrix));
      else this.armL.reach(t.set(p.lx, p.ly, p.lz));
    } else {
      const sw = Math.sin(this.gait) * 0.12 * amt;
      this.armR.reach(t.set(p.rx, p.ry, p.rz - sw));
      this.armL.reach(t.set(p.lx, p.ly, p.lz + sw));
    }
  }
}
