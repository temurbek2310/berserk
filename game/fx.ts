import * as THREE from "three/webgpu";
import { color, float, mix, normalView, positionLocal, sin, smoothstep, time, uv, vec3 } from "three/tsl";

export const AMBER = 0xff8a2a;
export const TEAL = 0x3fe0c8;

/** Teardrop flame; shape and flicker live in the shader so thousands can be instanced. */
export const flameGeo = (() => {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    pts.push(new THREE.Vector2(Math.sin(Math.PI * Math.min(1, t ** 0.62)) * 0.5 * (1 - t * 0.35) + 0.001, t * 2));
  }
  return new THREE.LatheGeometry(pts, 14);
})();

export function flameMaterial(hex: number, core: number, power = 3, amp = 0.05) {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const h = uv().y;
  const ph = positionLocal.x.mul(3.1).add(positionLocal.z.mul(2.3));
  // Waves climb the flame, and the tip licks hardest. `amp` is in local units.
  const lick = sin(h.mul(9).sub(time.mul(13)).add(ph)).mul(0.6).add(sin(h.mul(17).sub(time.mul(21)).add(ph.mul(1.7)).add(uv().x.mul(12.57))).mul(0.4));
  m.positionNode = positionLocal.add(vec3(lick.mul(h).mul(amp), 0, lick.mul(-0.6).mul(h).mul(amp)));
  m.colorNode = mix(color(core), color(hex), smoothstep(0.05, 0.65, h)).mul(power);
  const tongues = smoothstep(-0.9, 0.5, sin(h.mul(7).sub(time.mul(9)).add(uv().x.mul(18.85)).add(ph))).mul(h).add(float(1).sub(h));
  m.opacityNode = normalView.z.abs().pow(1.7).mul(float(1).sub(h.pow(1.8))).mul(tongues).mul(0.85);
  return m;
}

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; grav: number; drag: number; r: number; g: number; b: number; stretch: number }

export interface Burst {
  n: number; color: number; speed?: number; up?: number; size?: number; life?: number; grav?: number;
  spread?: number; drag?: number; dir?: THREE.Vector3; power?: number; stretch?: number;
}

/** Pooled billboards for sparks, wax, embers and drifting salt-ash. */
export class Particles {
  mesh: THREE.InstancedMesh;
  private list: P[] = [];
  private c = new THREE.Color();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private v = new THREE.Vector3();

  constructor(scene: THREE.Scene, private max: number) {
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const d = uv().sub(0.5).length().mul(2);
    mat.opacityNode = smoothstep(1, 0.15, d);
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, max);
    this.mesh.setColorAt(0, this.c.set(0xffffff));
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
  }

  emit(at: THREE.Vector3, o: Burst) {
    this.c.set(o.color).multiplyScalar(o.power ?? 2);
    const sp = o.speed ?? 3, sprd = o.spread ?? 0.1;
    for (let i = 0; i < o.n && this.list.length < this.max; i++) {
      this.v.randomDirection().multiplyScalar(sp * (0.35 + Math.random() * 0.8));
      if (o.dir) this.v.multiplyScalar(0.55).addScaledVector(o.dir, sp * (0.4 + Math.random()));
      const life = (o.life ?? 0.6) * (0.6 + Math.random() * 0.7);
      this.list.push({
        x: at.x + (Math.random() - 0.5) * sprd * 2, y: at.y + (Math.random() - 0.5) * sprd, z: at.z + (Math.random() - 0.5) * sprd * 2,
        vx: this.v.x, vy: this.v.y + (o.up ?? 0), vz: this.v.z, life, max: life,
        size: (o.size ?? 0.06) * (0.6 + Math.random() * 0.8), grav: o.grav ?? 0, drag: o.drag ?? 1.5,
        r: this.c.r, g: this.c.g, b: this.c.b, stretch: o.stretch ?? 1,
      });
    }
  }

  update(dt: number, cam: THREE.Camera) {
    const L = this.list;
    this.q.copy(cam.quaternion);
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i];
      p.life -= dt;
      if (p.life <= 0) { L[i] = L[L.length - 1]; L.pop(); continue; }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vz *= k; p.vy = p.vy * k - p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.03 && p.grav > 0) { p.y = 0.03; p.vy *= -0.2; p.vx *= 0.5; p.vz *= 0.5; }
    }
    for (let i = 0; i < L.length; i++) {
      const p = L[i], f = Math.min(1, (p.life / p.max) * 2);
      const sz = p.size * (0.5 + 0.5 * f);
      this.m.compose(this.v.set(p.x, p.y, p.z), this.q, this.s.set(sz, sz * p.stretch, sz));
      this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, this.c.setRGB(p.r * f, p.g * f, p.b * f));
    }
    this.mesh.count = L.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  clear() { this.list.length = 0; }
}

/** Glowing ribbon that follows the blade during a swing. */
export class Trail {
  mesh: THREE.Mesh;
  private pts: { a: THREE.Vector3; b: THREE.Vector3; age: number }[] = [];
  private pos: THREE.BufferAttribute;
  private col: THREE.BufferAttribute;
  private c = new THREE.Color();
  constructor(scene: THREE.Scene, private n = 26) {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 6), 3);
    this.col = new THREE.BufferAttribute(new Float32Array(n * 6), 3);
    g.setAttribute("position", this.pos);
    g.setAttribute("color", this.col);
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicNodeMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    }));
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  push(a: THREE.Vector3, b: THREE.Vector3) {
    this.pts.unshift({ a: a.clone(), b: b.clone(), age: 0 });
    if (this.pts.length > this.n) this.pts.pop();
  }
  update(dt: number, hex: number, power: number) {
    for (const p of this.pts) p.age += dt;
    while (this.pts.length && this.pts[this.pts.length - 1].age > 0.17) this.pts.pop();
    this.mesh.visible = this.pts.length > 1;
    if (!this.mesh.visible) return;
    this.c.set(hex);
    for (let i = 0; i < this.n; i++) {
      const p = this.pts[Math.min(i, this.pts.length - 1)];
      const f = i < this.pts.length ? Math.max(0, 1 - p.age / 0.17) ** 2 * power : 0;
      this.pos.setXYZ(i * 2, p.a.x, p.a.y, p.a.z);
      this.pos.setXYZ(i * 2 + 1, p.b.x, p.b.y, p.b.z);
      this.col.setXYZ(i * 2, this.c.r * f * 0.12, this.c.g * f * 0.12, this.c.b * f * 0.12);
      this.col.setXYZ(i * 2 + 1, this.c.r * f, this.c.g * f, this.c.b * f);
    }
    this.pos.needsUpdate = this.col.needsUpdate = true;
  }
}
