import * as THREE from "three/webgpu";
import { bumpMap, color, float, mix, mx_fractal_noise_float, mx_noise_float, normalWorld, positionWorld, positionWorldDirection, sin, smoothstep, texture as sample, time, uv, vec2, vec3, vertexColor } from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { candleSoldierGeometry, flames, waxMaterial } from "./characters";
import { flameGeo } from "./fx";
import { buildForest, type Forest } from "./forest";
import { GATE_Z, POOL_Y, groundY, pathX, rng, sm } from "./terrain";

export { GATE_Z, groundY, pathX };

export const ARENA = { x: 0, z: -176, r: 21 };
export const YARD_END = -106, HALL_END = -146;

interface Box { x0: number; x1: number; z0: number; z1: number; on: boolean; tall: boolean }
interface Circle { x: number; z: number; r: number }
export interface Brazier { pos: THREE.Vector3; lit: boolean; flame: THREE.Mesh; name: string }

function texture(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, srgb = true) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  draw(c.getContext("2d")!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Draws matching colour and height maps for coursed stone. */
function masonry(rows: number, cols: number, tint: [number, number, number], seed: number, wob: number) {
  const draw = (bump: boolean) => (g: CanvasRenderingContext2D, s: number) => {
    const r = rng(seed), h = s / rows;
    g.fillStyle = bump ? "#000" : `rgb(${tint.map((v) => v * 0.28).join()})`;
    g.fillRect(0, 0, s, s);
    for (let j = 0; j < rows; j++) {
      const off = (j % 2) * 0.5 * (s / cols);
      for (let i = -1; i < cols + 1; i++) {
        const w = s / cols, x = i * w + off, b = 0.62 + r() * 0.42, pad = 2 + r() * wob;
        const col = bump ? Array(3).fill(120 + b * 100) : tint.map((v) => v * b);
        for (const dx of [0, s, -s]) {
          g.fillStyle = `rgb(${col.map(Math.round).join()})`;
          g.beginPath();
          g.roundRect(x + pad + dx, j * h + pad, w - pad * 2, h - pad * 2, 5 + wob);
          g.fill();
        }
      }
    }
    for (let i = 0; i < 9000; i++) {
      const v = r();
      g.fillStyle = v > 0.5 ? `rgba(255,255,255,${0.05 * r()})` : `rgba(0,0,0,${0.24 * r()})`;
      const q = 1 + r() * 3.4;
      g.fillRect(r() * s, r() * s, q, q);
    }
  };
  return { map: texture(512, draw(false)), bumpMap: texture(512, draw(true), false) };
}

/** Air colour changes with the story: cold in the wood, warmer the nearer the Chandler is. */
const HAZE = { wood: 0x17404f, fort: 0x1c3038, arena: 0x33201a };

/** Packed earth: pebbles, grit and cracks. The same strokes drive colour and relief. */
function earth(bump: boolean) {
  return texture(1024, (g, s) => {
    const r = rng(33);
    g.fillStyle = bump ? "#666" : "#8c8c8c";
    g.fillRect(0, 0, s, s);
    const blob = (x: number, y: number, q: number, a: number, k: number, fill: string) => {
      g.fillStyle = fill;
      for (const dx of [0, s, -s]) for (const dy of [0, s, -s]) {
        if (x + dx < -q || x + dx > s + q || y + dy < -q || y + dy > s + q) continue;
        g.beginPath(); g.ellipse(x + dx, y + dy, q, q * k, a, 0, 6.283); g.fill();
      }
    };
    for (let i = 0; i < 15000; i++) { const v = r(); blob(r() * s, r() * s, 0.8 + r() * 2.6, r() * 3, 0.6 + r() * 0.4, v > 0.5 ? `rgba(255,255,255,${0.1 + r() * 0.25})` : `rgba(0,0,0,${0.15 + r() * 0.4})`); }
    for (let i = 0; i < 900; i++) {
      const x = r() * s, y = r() * s, q = 3 + r() * r() * 17, a = r() * 3, k = 0.6 + r() * 0.35, v = Math.round(110 + r() * 125);
      blob(x + 1.5, y + 2.5, q * 1.14, a, k, "rgba(0,0,0,.6)");
      blob(x, y, q, a, k, `rgb(${v},${v},${v})`);
      blob(x - q * 0.2, y - q * 0.2, q * 0.6, a, k, "rgba(255,255,255,.14)");
    }
  }, !bump);
}

export class World {
  boxes: Box[] = [];
  circles: Circle[] = [];
  braziers: Brazier[] = [];
  tags: { pos: THREE.Vector3; mesh: THREE.Object3D; taken: boolean }[] = [];
  yardGate!: { mesh: THREE.Object3D; box: Box; open: number };
  bossDoor!: { mesh: THREE.Object3D; box: Box };
  soldiersFlame!: THREE.InstancedMesh;
  moon: THREE.DirectionalLight;
  private pool: THREE.PointLight[] = [];
  private fires: { p: THREE.Vector3; power: number; on: () => boolean }[] = [];
  private stone: THREE.BufferGeometry[] = [];
  private slab: THREE.BufferGeometry[] = [];
  private wood: THREE.BufferGeometry[] = [];
  private iron: THREE.BufferGeometry[] = [];
  private wax: THREE.BufferGeometry[] = [];
  private flameAt: { p: THREE.Vector3; s: number }[] = [];
  private r = rng(77);
  private seen = new THREE.Vector3();
  private forest!: Forest;
  private haze = new THREE.Color();

  constructor(private scene: THREE.Scene, high: boolean) {
    scene.fog = new THREE.FogExp2(HAZE.wood, 0.015);
    this.sky();
    scene.add(new THREE.HemisphereLight(0x6fa6c4, 0x2a2418, 1.25));
    this.moon = new THREE.DirectionalLight(0xb4dcf4, 3.3);
    this.moon.castShadow = high;
    this.moon.shadow.mapSize.set(2048, 2048);
    const c = this.moon.shadow.camera;
    c.left = c.bottom = -22; c.right = c.top = 22; c.near = 1; c.far = 90;
    this.moon.shadow.bias = -0.0006;
    this.moon.shadow.normalBias = 0.05;
    scene.add(this.moon, this.moon.target);
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xff8a3a, 0, 17, 1.7);
      this.pool.push(l);
      scene.add(l);
    }
    this.ground();
    this.water();
    this.woods(high);
    this.fort();
    this.hall();
    this.arena();
    this.mist();
    this.flush();
  }

  // ---- building blocks ----
  private box(list: THREE.BufferGeometry[], x: number, y: number, z: number, w: number, h: number, d: number, o: { ry?: number; rx?: number; rz?: number; solid?: boolean; tile?: number } = {}) {
    const g = new THREE.BoxGeometry(w, h, d), t = o.tile ?? 0.3, u = g.attributes.uv as THREE.BufferAttribute;
    const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) u.setXY(f * 4 + i, u.getX(f * 4 + i) * dims[f][0] * t + x * 0.13, u.getY(f * 4 + i) * dims[f][1] * t);
    this.put(list, g, x, y + h / 2, z, o.rx, o.ry, o.rz);
    if (o.solid) return this.solid(x - w / 2, x + w / 2, z - d / 2, z + d / 2);
  }
  private put(list: THREE.BufferGeometry[], g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    const n = g.index ? g.toNonIndexed() : g;
    n.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
    for (const k of Object.keys(n.attributes)) if (!["position", "normal", "uv"].includes(k)) n.deleteAttribute(k);
    list.push(n);
  }
  private solid(x0: number, x1: number, z0: number, z1: number, tall = true) {
    const b = { x0, x1, z0, z1, on: true, tall };
    this.boxes.push(b);
    return b;
  }
  private cyl(list: THREE.BufferGeometry[], x: number, y: number, z: number, a: number, b: number, h: number, seg = 10, solid = false) {
    this.put(list, new THREE.CylinderGeometry(a, b, h, seg), x, y + h / 2, z);
    if (solid) this.circles.push({ x, z, r: Math.max(a, b) });
  }
  private candle(x: number, y: number, z: number, h: number, r = 0.05) {
    this.put(this.wax, new THREE.CylinderGeometry(r * 0.8, r, h, 7), x, y + h / 2, z);
    this.flameAt.push({ p: new THREE.Vector3(x, y + h, z), s: 0.09 + r * 0.5 });
  }
  private cluster(x: number, y: number, z: number, n: number, spread: number) {
    for (let i = 0; i < n; i++) {
      const a = this.r() * 6.28, d = Math.sqrt(this.r()) * spread;
      this.candle(x + Math.cos(a) * d, y, z + Math.sin(a) * d, 0.1 + this.r() * 0.45, 0.035 + this.r() * 0.05);
    }
  }
  private light(x: number, y: number, z: number, power = 26, on = () => true) {
    this.fires.push({ p: new THREE.Vector3(x, y, z), power, on });
  }

  private flush() {
    const std = (o: THREE.MeshStandardNodeMaterialParameters) => new THREE.MeshStandardNodeMaterial(o);
    const grime = mx_noise_float(positionWorld.mul(0.55)).mul(0.5).add(0.5);
    const stoneTex = masonry(8, 4, [126, 132, 130], 5, 3);
    const stone = std({ ...stoneTex, bumpScale: 5, roughness: 0.9 });
    // Damp creeps up from the ground and salt gathers on ledges.
    const damp = smoothstep(2.6, 0, positionWorld.y).mul(0.55).add(grime.mul(0.3));
    stone.colorNode = mix(vec3(1), vec3(0.3, 0.36, 0.34), damp).add(vec3(0.35).mul(smoothstep(0.6, 0.95, normalWorld.y)).mul(grime)).mul(color(0x8d9694))
      .mul(mx_noise_float(positionWorld.mul(3)).mul(0.25).add(0.85));
    stone.roughnessNode = float(0.95).sub(damp.mul(0.45));
    const slab = std({ roughness: 0.92 });
    const lichen = smoothstep(0.1, 0.45, mx_noise_float(positionWorld.mul(4)));
    slab.colorNode = mix(color(0x4a5350), color(0x7d8068), lichen).mul(mx_noise_float(positionWorld.mul(14)).mul(0.3).add(0.8)).mul(smoothstep(-0.8, 0.8, positionWorld.y).mul(0.6).add(0.4));
    const wood = std({ roughness: 0.88 });
    wood.colorNode = mix(color(0x1d1712), color(0x4b3b2c), mx_noise_float(positionWorld.mul(vec3(9, 1.2, 9))).mul(0.5).add(0.5));
    const iron = std({ metalness: 0.75, roughness: 0.55 });
    iron.colorNode = mix(color(0x2b2c2e), color(0x5a3a26), smoothstep(0.1, 0.6, mx_noise_float(positionWorld.mul(4))));
    const wax = std({ roughness: 0.5 });
    wax.colorNode = color(0xcdb88f);
    wax.emissiveNode = color(0xff8c3c).mul(0.12);
    for (const [l, m] of [[this.stone, stone], [this.slab, slab], [this.wood, wood], [this.iron, iron], [this.wax, wax]] as const) {
      // Split by distance along the level so off-screen areas can be culled.
      const chunks = new Map<number, THREE.BufferGeometry[]>();
      for (const g of l) {
        g.computeBoundingSphere();
        const k = Math.floor(g.boundingSphere!.center.z / 36);
        chunks.set(k, [...(chunks.get(k) ?? []), g]);
      }
      for (const gs of chunks.values()) {
        const mesh = new THREE.Mesh(mergeGeometries(gs), m);
        mesh.castShadow = l !== this.wax;
        mesh.receiveShadow = true;
        this.scene.add(mesh);
      }
    }
    const f = new THREE.InstancedMesh(flameGeo, flames.fixed, this.flameAt.length), mx = new THREE.Matrix4();
    this.flameAt.forEach(({ p, s }, i) => f.setMatrixAt(i, mx.makeScale(s, s, s).setPosition(p)));
    f.frustumCulled = false;
    this.scene.add(f);
  }

  // ---- sky and terrain ----
  private sky() {
    const d = positionWorldDirection, up = d.y.max(0);
    const p = d.xz.div(up.add(0.16)).mul(1.1).add(vec2(time.mul(0.006), time.mul(0.003)));
    const cloud = smoothstep(-0.15, 0.7, mx_fractal_noise_float(p, 4));
    const moonDir = vec3(-0.42, 0.42, -0.8).normalize(), md = d.dot(moonDir);
    const base = mix(color(0x1f5468), color(0x070c1e), smoothstep(0, 0.6, up));
    const halo = md.max(0).pow(14).mul(0.32);
    const disc = smoothstep(0.9976, 0.998, md).mul(cloud.mul(0.6).oneMinus());
    this.scene.backgroundNode = base.add(color(0x4a7f96).mul(cloud).mul(halo.mul(3).add(0.22)))
      .add(color(0x8fd0ea).mul(halo)).add(color(0xe6f2ee).mul(disc).mul(1.6))
      // a sick amber glow above the fort's chimneys
      .add(color(0xff7a2a).mul(vec3(0, 0.05, -1).normalize().dot(d).max(0).pow(22)).mul(0.22));

    const w = 64, h = 32, data = new Float32Array(w * h * 4);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const y = 1 - (2 * j) / h, m = Math.exp(-((i - 20) ** 2 + (j - 11) ** 2) / 5) * 5, k = Math.max(0, y);
      data.set([0.05 + k * 0.05 + m * 0.7, 0.075 + k * 0.07 + m * 0.9, 0.09 + k * 0.1 + m, 1], (j * w + i) * 4);
    }
    const env = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
    env.mapping = THREE.EquirectangularReflectionMapping;
    env.magFilter = env.minFilter = THREE.LinearFilter;
    env.needsUpdate = true;
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.75;
  }

  private ground() {
    const g = new THREE.PlaneGeometry(150, 130, 190, 164);
    g.rotateX(-Math.PI / 2).translate(0, 0, -10);
    const a = g.attributes.position as THREE.BufferAttribute, c = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i), z = a.getZ(i);
      a.setY(i, groundY(x, z) - (z < GATE_Z + 1 ? 0.12 : 0));
      c[i * 3] = 1 - sm(Math.abs(x - pathX(z)) + Math.sin(z * 1.3 + x) * 0.5, 1.6, 4.4);
    }
    g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    g.computeVertexNormals();
    const m = new THREE.MeshStandardNodeMaterial();
    const n = mx_fractal_noise_float(positionWorld.xz.mul(0.8), 3).mul(0.5).add(0.5), fine = mx_noise_float(positionWorld.xz.mul(7)).mul(0.5).add(0.5);
    const mud = mix(color(0x1a1512), color(0x2f4a22), smoothstep(0.35, 0.7, n)), path = mix(color(0x2e2622), color(0x64584e), fine);
    m.colorNode = mix(mud, path, vertexColor().r.mul(fine.mul(0.6).add(0.4))).mul(fine.mul(0.3).add(0.8)).mul(sample(earth(false), positionWorld.xz.mul(0.34)).r.mul(1.9).add(0.05));
    m.normalNode = bumpMap(sample(earth(true), positionWorld.xz.mul(0.34)), float(5));
    m.roughnessNode = float(1).sub(smoothstep(0.42, 0.2, n).mul(0.5));
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    const slabs = masonry(6, 6, [104, 108, 104], 11, 6);
    slabs.map.repeat.set(12, 36); slabs.bumpMap.repeat.set(12, 36);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(52, 145), new THREE.MeshStandardNodeMaterial({ ...slabs, bumpScale: 6 }));
    const fm = floor.material as THREE.MeshStandardNodeMaterial, wet = smoothstep(0.05, 0.5, mx_fractal_noise_float(positionWorld.xz.mul(0.22), 3));
    fm.colorNode = mix(color(0x9b9e98), color(0x50585a), wet);
    fm.roughnessNode = mix(float(0.92), float(0.22), wet);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, GATE_Z + 2 - 72.5);
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  private water() {
    const m = new THREE.MeshStandardNodeMaterial({ color: 0x04090c, metalness: 0.35 });
    const p = positionWorld.xz, t = time.mul(0.35);
    const w = mx_noise_float(vec3(p.mul(1.4), t)).mul(0.5).add(mx_noise_float(vec3(p.mul(5), t.mul(2))).mul(0.2));
    m.roughnessNode = float(0.09).add(w.abs().mul(0.25));
    m.emissiveNode = color(0x2c7a90).mul(smoothstep(0.24, 0.4, w)).mul(0.4);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(420, 260), m);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(0, POOL_Y, 69);
    this.scene.add(mesh);
  }

  private woods(high: boolean) {
    const r = this.r;
    this.forest = buildForest(this.scene, high);
    for (const t of this.forest.trunks) this.circles.push(t);
    // Someone has hung lights from the Leaning Gate.
    for (const h of this.forest.hooks) {
      const y = h.y - 1.5 - r() * 0.8;
      this.cyl(this.iron, h.x, y + 0.3, h.z, 0.01, 0.01, h.y - y - 0.3, 4);
      this.put(this.iron, new THREE.ConeGeometry(0.2, 0.16, 6), h.x, y + 0.34, h.z);
      for (let i = 0; i < 6; i++) this.cyl(this.iron, h.x + Math.cos(i * 1.047) * 0.14, y - 0.04, h.z + Math.sin(i * 1.047) * 0.14, 0.01, 0.01, 0.32, 4);
      this.cyl(this.iron, h.x, y - 0.08, h.z, 0.16, 0.12, 0.05, 6);
      this.candle(h.x, y - 0.03, h.z, 0.12, 0.05);
    }
    this.light(pathX(-49), 3.6, -48, 34);
    for (const s of [-1, 1]) this.cluster(pathX(-49) + s * 4.3, groundY(pathX(-49) + s * 4.3, -48.4), -48.4, 13, 0.7);

    // The forty lamps of Carrow, all of them out.
    for (let i = 0; i < 9; i++) {
      const z = 4 - i * 7, s = i % 2 ? 1 : -1, x = pathX(z) + s * 3.7, y = groundY(x, z), lean = (r() - 0.5) * 0.24;
      this.put(this.iron, new THREE.CylinderGeometry(0.05, 0.08, 3.4, 7), x, y + 1.6, z, 0, 0, lean);
      this.box(this.iron, x - s * 0.35, y + 3.15, z, 0.8, 0.06, 0.06);
      this.put(this.iron, new THREE.CylinderGeometry(0.17, 0.12, 0.36, 6, 1, true), x - s * 0.68, y + 2.85, z);
      this.put(this.iron, new THREE.ConeGeometry(0.22, 0.16, 6), x - s * 0.68, y + 3.1, z);
      this.circles.push({ x, z, r: 0.18 });
    }
    for (let i = 0; i < 34; i++) {
      const z = 8 - r() * 62, s = r() < 0.5 ? -1 : 1, x = pathX(z) + s * (4.6 + r() * 11), y = groundY(x, z);
      if (this.forest.trunks.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + 0.7)) continue;
      if (i % 3) this.headstone(x, y - 0.25, z, 0.5 + r() * 0.2, 0.85 + r() * 0.6, { ry: r() - 0.5, rz: (r() - 0.5) * 0.5, rx: (r() - 0.5) * 0.3 });
      else this.tree(x, y - 0.2, z, 2.6 + r() * 2.4);
      if (Math.abs(x - pathX(z)) < 7.5) this.circles.push({ x, z, r: 0.35 });
    }
    this.cart(pathX(-24) + 2.6, -24, 0.5);
    this.cart(pathX(-45) - 3, -45, -0.9);
    this.cluster(pathX(-24) + 1.2, groundY(1, -24), -22.6, 7, 0.5);
    this.light(pathX(-24) + 1.2, 1, -22.4, 13);
    this.brazier(pathX(-1) - 2, -1, "The Mass Grave");
    this.tag(pathX(-36) + 3.4, -36);
  }

  private headstone(x: number, y: number, z: number, w: number, h: number, o: { rx: number; ry: number; rz: number }) {
    const s = new THREE.Shape(), k = w / 2;
    s.moveTo(-k, 0); s.lineTo(k, 0); s.lineTo(k, h - k); s.absarc(0, h - k, k, 0, Math.PI, false); s.lineTo(-k, 0);
    this.put(this.slab, new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2, curveSegments: 8 }), x, y, z, o.rx, o.ry, o.rz);
  }
  private tree(x: number, y: number, z: number, h: number) {
    const r = this.r, up = new THREE.Vector3(0, 1, 0);
    const grow = (p: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, n: number) => {
      const e = p.clone().addScaledVector(dir, len), g = new THREE.CylinderGeometry(rad * 0.62, rad, len, 6);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
      this.put(this.wood, g, (p.x + e.x) / 2, (p.y + e.y) / 2, (p.z + e.z) / 2);
      if (n) for (let i = 0; i < 2 + (r() > 0.6 ? 1 : 0); i++)
        grow(e, dir.clone().add(new THREE.Vector3(r() - 0.35, r() * 0.5 - 0.1, r() - 0.5).multiplyScalar(1.25)).normalize(), len * (0.55 + r() * 0.25), rad * 0.6, n - 1);
    };
    grow(new THREE.Vector3(x, y, z), new THREE.Vector3(r() * 0.3, 1, r() * 0.3 - 0.15).normalize(), h * 0.42, 0.13 + h * 0.02, 4);
  }
  private cart(x: number, z: number, ry: number) {
    const y = groundY(x, z), c = Math.cos(ry), s = Math.sin(ry), at = (dx: number, dz: number) => [x + dx * c + dz * s, z - dx * s + dz * c] as const;
    this.box(this.wood, x, y + 0.5, z, 1.5, 0.12, 2.6, { ry, rz: 0.2 });
    for (const dx of [-0.72, 0.72]) { const [a, b] = at(dx, 0); this.box(this.wood, a, y + 0.6 + dx * 0.2, b, 0.08, 0.5, 2.6, { ry, rz: 0.2 }); }
    for (const dx of [-0.95, 0.95]) { const [a, b] = at(dx, 0.4); this.put(this.wood, new THREE.TorusGeometry(0.5, 0.06, 6, 18), a, y + 0.5, b, 0, ry + 1.57, 0); }
    this.circles.push({ x, z, r: 1.25 });
  }

  private brazier(x: number, z: number, name: string) {
    const y = groundY(x, z);
    this.cyl(this.iron, x, y, z, 0.07, 0.2, 0.9, 7);
    this.put(this.iron, new THREE.CylinderGeometry(0.46, 0.2, 0.36, 9, 1, true), x, y + 1.02, z);
    this.put(this.iron, new THREE.TorusGeometry(0.46, 0.035, 6, 18), x, y + 1.2, z, 1.57);
    this.circles.push({ x, z, r: 0.5 });
    const f = new THREE.Mesh(flameGeo, flames.teal), b: Brazier = { pos: new THREE.Vector3(x, y + 1, z), lit: false, flame: f, name };
    f.scale.setScalar(0.55);
    f.position.copy(b.pos);
    f.visible = false;
    this.scene.add(f);
    this.braziers.push(b);
  }
  private tag(x: number, z: number, y = groundY(x, z)) {
    const g = new THREE.Group(), m = new THREE.MeshStandardNodeMaterial({ color: 0xd8a850, metalness: 0.9, roughness: 0.3 });
    m.emissiveNode = color(0x3fe0c8).mul(sin(time.mul(2.4)).mul(0.25).add(0.5));
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.025, 14).rotateX(1.57), m));
    this.cyl(this.wood, x, y, z, 0.035, 0.05, 1.15, 6);
    g.position.set(x, y + 1.28, z);
    this.scene.add(g);
    this.tags.push({ pos: g.position, mesh: g, taken: false });
  }

  // ---- Fort Carrow ----
  private wallRun(x: number, z: number, w: number, d: number, h: number) {
    this.box(this.stone, x, 0, z, w, h, d, { solid: true });
    const along = w > d, n = Math.floor((along ? w : d) / 1.8);
    for (let i = 0; i < n; i++) {
      if (this.r() < 0.16) continue;
      const o = (i + 0.5) * 1.8 - (n * 1.8) / 2;
      this.box(this.stone, x + (along ? o : 0), h, z + (along ? 0 : o), along ? 1 : d, 0.8 + this.r() * 0.3, along ? d : 1);
    }
  }
  private fort() {
    const G = GATE_Z;
    for (const s of [-1, 1]) {
      this.wallRun(s * 14.5, G, 21, 2.4, 8.5);
      // The curtain wall runs on into the fog, stepping down as it is lost among the trees.
      for (let i = 0; i < 4; i++) this.box(this.stone, s * (31 + i * 13), -1.5, G - 1 - i * 2, 14, 9 - i * 1.6, 2.6);
      this.cyl(this.stone, s * 38, -1.5, G - 2, 2.6, 3.1, 11.5, 14);
      this.cyl(this.stone, s * 5.4, 0, G + 0.4, 2.5, 3, 13, 14);
      this.solid(s * 5.4 - 2.6, s * 5.4 + 2.6, G - 2, G + 3);
      this.put(this.stone, new THREE.ConeGeometry(3.1, 4.5, 14), s * 5.4, 15.2, G + 0.4);
      this.wallRun(s * 23, (G + YARD_END) / 2, 2, G - YARD_END, 9);
      for (let i = 0; i < 4; i++) this.box(this.stone, s * 21.4, 0, G - 6 - i * 10, 1.8, 7, 1.5, { solid: true });
      this.light(s * 3, 3, G + 3.4, 24);
      this.cluster(s * 2.75, 0, G + 3.6, 12, 0.7);
    }
    this.box(this.stone, 0, 6, G, 9, 5, 2.6);
    for (let i = -3; i <= 3; i++) this.box(this.iron, i * 0.75, 4.5 + Math.abs(i) * 0.1, G + 0.6, 0.12, 2, 0.12);
    this.box(this.iron, 0, 5.2, G + 0.6, 5.6, 0.14, 0.14);

    // Dipping racks: the yard has become a chandlery.
    for (const [x, z, ry] of [[-11, -78, 0.15], [10.5, -83, -0.2], [-10, -93, 0], [12, -97, 0.25]] as const) this.rack(x, z, ry);
    this.cyl(this.stone, 0, 0, -86, 1.7, 1.85, 0.95, 18);
    this.circles.push({ x: 0, z: -86, r: 1.95 });
    this.put(this.wax, new THREE.CylinderGeometry(1.4, 1.4, 0.08, 18), 0, 0.96, -86);
    this.cluster(0, 1, -86, 16, 1.1);
    this.light(0, 2.4, -86, 38);
    for (let i = 0; i < 16; i++) {
      const s = i % 2 ? 1 : -1, x = s * (17.5 + this.r() * 2.2), z = -69 - i * 2.2;
      this.cyl(this.wood, x, 0, z, 0.42, 0.38, 1.05, 11, true);
    }
    for (const [x, z] of [[-18.5, -84], [18.5, -76], [16, -103], [-16, -103]]) { this.cluster(x, 0, z, 14, 1); this.light(x, 1.6, z, 20); }
    this.brazier(-3.6, -70, "Carrow Yard");
    this.tag(-15.5, -99, 0);
    this.tag(16.5, -72, 0);

    // The inner wall and its gate, opened when the yard is quiet.
    for (const s of [-1, 1]) this.wallRun(s * 13.5, YARD_END, 20, 2.4, 11);
    this.box(this.stone, 0, 6, YARD_END, 7.4, 6, 2.6);
    const gate = new THREE.Group(), gs: THREE.BufferGeometry[] = [];
    for (let i = -4; i <= 4; i++) this.box(gs, i * 0.78, 0, 0, 0.13, 6, 0.13);
    for (let j = 0; j < 5; j++) this.box(gs, 0, 0.7 + j * 1.25, 0, 7, 0.12, 0.1);
    const gm = new THREE.Mesh(mergeGeometries(gs), new THREE.MeshStandardNodeMaterial({ color: 0x3a3634, metalness: 0.8, roughness: 0.5 }));
    gm.castShadow = true;
    gate.add(gm);
    gate.position.set(0, 0, YARD_END);
    this.scene.add(gate);
    this.yardGate = { mesh: gate, box: this.solid(-3.6, 3.6, YARD_END - 0.5, YARD_END + 0.5, false), open: 0 };
  }
  private rack(x: number, z: number, ry: number) {
    const c = Math.cos(ry), s = Math.sin(ry);
    for (const dx of [-2.4, 2.4]) {
      this.cyl(this.wood, x + dx * c, 0, z - dx * s, 0.09, 0.12, 3.5, 7);
      this.circles.push({ x: x + dx * c, z: z - dx * s, r: 0.3 });
    }
    this.box(this.wood, x, 3.4, z, 5.4, 0.16, 0.2, { ry });
    // man-long tapers, hung to cool
    for (let i = 0; i < 6; i++) {
      const dx = -1.9 + i * 0.76, px = x + dx * c, pz = z - dx * s, l = 1.3 + this.r() * 0.5;
      this.cyl(this.iron, px, 3.4 - 0.5, pz, 0.012, 0.012, 0.5, 4);
      const g = new THREE.LatheGeometry([[0.001, 0], [0.2, 0.05], [0.18, 0.5], [0.23, 0.95], [0.12, 1.2], [0.13, 1.38], [0.02, 1.5]].map(([a, b]) => new THREE.Vector2(a, b)), 9);
      g.scale(1, l / 1.5, 0.8);
      this.put(this.wax, g, px, 2.95 - l, pz, 0, this.r() * 6);
    }
  }

  private hall() {
    const z0 = YARD_END, z1 = HALL_END, mid = (z0 + z1) / 2;
    for (const s of [-1, 1]) {
      this.box(this.stone, s * 11, 0, mid, 1.8, 11, z0 - z1, { solid: true });
      for (let i = 0; i < 6; i++) {
        const z = z0 - 5 - i * 6;
        this.cyl(this.stone, s * 5.8, 0, z, 0.55, 0.62, 8.5, 10, true);
        this.box(this.stone, s * 5.8, 0, z, 1.6, 0.5, 1.6);
        this.box(this.stone, s * 5.8, 8.2, z, 1.6, 0.6, 1.6);
        this.box(this.wood, s * 2.9, 9.1, z, 6.4, 0.4, 0.45, { rz: s * -0.28 });
        if (i % 2 === (s > 0 ? 0 : 1)) { this.cluster(s * 5, 0, z + 1.1, 9, 0.6); this.light(s * 4.6, 1.4, z + 1, 17); }
      }
    }
    for (let i = 0; i < 26; i++) {
      const x = (this.r() - 0.5) * 9, z = z0 - 4 - this.r() * 32, y = 4 + this.r() * 3;
      this.cyl(this.iron, x, y + 0.5, z, 0.01, 0.01, 9 - y, 4);
      this.candle(x, y, z, 0.6, 0.075);
    }
    this.brazier(0, HALL_END + 5, "The Dipping Hall");
    this.tag(-8.4, -128, 0);
    for (const s of [-1, 1]) this.box(this.stone, s * 8, 0, z1, 8.4, 11, 2, { solid: true });
    this.box(this.stone, 0, 6.5, z1, 8, 4.5, 2);
    const curtain = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false });
    const n = mx_fractal_noise_float(vec3(uv().mul(vec2(5, 2.4)).add(vec2(0, time.mul(0.35))), time.mul(0.15)), 3);
    curtain.colorNode = mix(color(0x7a2a08), color(0xffb050), smoothstep(-0.2, 0.6, n)).mul(1.3);
    curtain.opacityNode = smoothstep(-0.5, 0.5, n).mul(0.75).add(0.15);
    const door = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 6.6), curtain);
    door.position.set(0, 3.3, z1);
    door.visible = false;
    this.scene.add(door);
    this.bossDoor = { mesh: door, box: this.solid(-4, 4, z1 - 0.4, z1 + 0.4, false) };
    this.bossDoor.box.on = false;
  }

  private arena() {
    const { x, z, r } = ARENA;
    // The Vat Floor: a round chapter-house with the garrison lined along its wall.
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * 6.283, px = x + Math.sin(a) * (r + 3), pz = z + Math.cos(a) * (r + 3);
      if (Math.cos(a) > 0.95) continue;
      this.box(this.stone, px, 0, pz, 6.2, 12 + (i % 3), 1.6, { ry: a });
      if (i % 2) this.box(this.stone, px - Math.sin(a) * 1.2, 0, pz - Math.cos(a) * 1.2, 1.1, 13, 1.1, { ry: a });
    }
    for (const s of [-1, 1]) this.box(this.stone, s * 7.4, 0, z + r + 5, 7, 12, 7);
    const geo = [1, 2, 3].map(candleSoldierGeometry), mat = waxMaterial(), d = new THREE.Object3D(), spots: THREE.Vector3[] = [];
    const per = 14, sets = geo.map((g) => { const m = new THREE.InstancedMesh(g, mat, per); m.castShadow = true; m.count = 0; m.frustumCulled = false; this.scene.add(m); return m; });
    for (let i = 0; i < 40; i++) {
      const a = 0.42 + (i / 39) * (6.283 - 0.84), rr = r + 0.9 + (i % 2) * 0.55;
      d.position.set(x + Math.sin(a) * rr, 0, z + Math.cos(a) * rr);
      d.rotation.y = a + Math.PI;
      const s = 0.94 + this.r() * 0.14;
      d.scale.setScalar(s);
      d.updateMatrix();
      const m = sets[i % 3];
      m.setMatrixAt(m.count++, d.matrix);
      spots.push(d.position.clone().setY(1.82 * s));
    }
    this.soldiersFlame = new THREE.InstancedMesh(flameGeo, flames.fixed, spots.length);
    const mx = new THREE.Matrix4();
    spots.forEach((p, i) => this.soldiersFlame.setMatrixAt(i, mx.makeScale(0.19, 0.19, 0.19).setPosition(p)));
    this.soldiersFlame.frustumCulled = false;
    this.scene.add(this.soldiersFlame);
    const lit = () => this.soldiersFlame.visible;
    for (let i = 0; i < 6; i++) { const a = 0.7 + i * 0.98; this.light(x + Math.sin(a) * (r - 2), 3.2, z + Math.cos(a) * (r - 2), 105, lit); }

    const molten = new THREE.MeshStandardNodeMaterial({ roughness: 0.2 });
    const n = mx_fractal_noise_float(vec3(positionWorld.xz.mul(0.9), time.mul(0.18)), 3);
    molten.colorNode = color(0x7a4a1c);
    molten.emissiveNode = mix(color(0x7a2404), color(0xffa040), smoothstep(-0.1, 0.55, n)).mul(1.5);
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.4, r + 0.35, 80), molten);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.025, z);
    this.scene.add(ring);
  }

  private mist() {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const p = positionWorld.xz.mul(0.13).add(vec2(time.mul(0.05), time.mul(0.02)));
    const e = uv().sub(0.5).length().mul(2);
    m.colorNode = color(0x4d93a8);
    m.opacityNode = smoothstep(-0.1, 0.75, mx_fractal_noise_float(vec3(p, positionWorld.y), 3)).mul(smoothstep(1, 0.3, e)).mul(0.13);
    m.fog = false;
    for (let i = 0; i < 6; i++) {
      const q = new THREE.Mesh(new THREE.PlaneGeometry(64, 64), m);
      q.rotation.x = -Math.PI / 2;
      q.position.set(0, 0.12 + (i % 3) * 0.2, 4 - Math.floor(i / 3) * 44);
      this.scene.add(q);
    }
  }

  // ---- queries ----
  /** Pushes a body out of walls and keeps it near the road. */
  collide(p: THREE.Vector3, r: number) {
    for (const b of this.boxes) {
      if (!b.on || p.x < b.x0 - r || p.x > b.x1 + r || p.z < b.z0 - r || p.z > b.z1 + r) continue;
      const l = p.x - (b.x0 - r), R = b.x1 + r - p.x, n = p.z - (b.z0 - r), f = b.z1 + r - p.z, m = Math.min(l, R, n, f);
      if (m === l) p.x = b.x0 - r; else if (m === R) p.x = b.x1 + r; else if (m === n) p.z = b.z0 - r; else p.z = b.z1 + r;
    }
    for (const c of this.circles) {
      const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), m = c.r + r;
      if (d < m && d > 1e-4) { p.x = c.x + (dx / d) * m; p.z = c.z + (dz / d) * m; }
    }
    if (p.z > GATE_Z + 3) {
      const c = pathX(p.z), w = THREE.MathUtils.lerp(2.6, 8, sm(p.z, GATE_Z + 2, GATE_Z + 10));
      p.x = THREE.MathUtils.clamp(p.x, c - w, c + w);
      p.z = Math.min(p.z, 7);
    } else if (p.z < HALL_END - 1) {
      const dx = p.x - ARENA.x, dz = p.z - ARENA.z, d = Math.hypot(dx, dz), m = ARENA.r - 0.5 - r;
      // The short passage between hall and arena is narrower than the circle.
      if (p.z > ARENA.z + ARENA.r - 1.5) p.x = THREE.MathUtils.clamp(p.x, -3.6 + r, 3.6 - r);
      else if (d > m && !(Math.abs(p.x) < 3.6 && dz > 0)) { p.x = ARENA.x + (dx / d) * m; p.z = ARENA.z + (dz / d) * m; }
    }
  }
  /** Longest unobstructed camera distance from `from` along `dir`. */
  clear(from: THREE.Vector3, dir: THREE.Vector3, max: number) {
    for (let d = 0.4; d < max; d += 0.2) {
      const x = from.x + dir.x * d, y = from.y + dir.y * d, z = from.z + dir.z * d;
      if (y < groundY(x, z) + 0.25) return Math.max(0.8, d - 0.2);
      if (z < HALL_END - 4 && Math.hypot(x - ARENA.x, z - ARENA.z) > ARENA.r + 1.4 && Math.abs(x) > 3.4) return Math.max(0.8, d - 0.2);
      if (z > GATE_Z && y < 6) for (const t of this.forest.trunks) if (Math.hypot(x - t.x, z - t.z) < t.r + 0.2 && t.r > 0.6) return Math.max(0.8, d - 0.2);
      if (y < 8.5) for (const b of this.boxes) if (b.on && b.tall && x > b.x0 - 0.25 && x < b.x1 + 0.25 && z > b.z0 - 0.25 && z < b.z1 + 0.25) return Math.max(0.8, d - 0.2);
    }
    return max;
  }

  update(dt: number, t: number, focus: THREE.Vector3) {
    this.moon.target.position.copy(focus);
    this.moon.position.copy(focus).add(this.seen.set(-17, 25, -26));
    // Four real lights serve every fire in the level: the nearest ones win.
    const near = this.fires.filter((f) => f.on()).map((f) => ({ f, d: f.p.distanceToSquared(focus) })).sort((a, b) => a.d - b.d);
    this.pool.forEach((l, i) => {
      const n = near[i];
      const want = n && n.d < 900 ? n.f.power * (0.88 + Math.sin(t * 9 + i * 2) * 0.06 + Math.sin(t * 23 + i) * 0.05) : 0;
      if (n && l.position.distanceToSquared(n.f.p) > 0.01) {
        l.intensity -= l.intensity * Math.min(1, dt * 10);
        if (l.intensity < 1.5) l.position.copy(n.f.p);
      } else l.intensity += (want - l.intensity) * Math.min(1, dt * 6);
    });
    for (const b of this.braziers) b.flame.visible = b.lit;
    for (const g of this.tags) { g.mesh.visible = !g.taken; g.mesh.rotation.y = t * 1.2; }
    this.yardGate.mesh.position.y += (this.yardGate.open * 5.6 - this.yardGate.mesh.position.y) * Math.min(1, dt * 1.3);
    this.yardGate.box.on = this.yardGate.open === 0;
    this.bossDoor.mesh.visible = this.bossDoor.box.on;
    const fog = this.scene.fog as THREE.FogExp2, want = focus.z < HALL_END ? 0.01 : focus.z < GATE_Z ? 0.013 : 0.015;
    fog.color.lerp(this.haze.set(focus.z < HALL_END ? HAZE.arena : focus.z < GATE_Z ? HAZE.fort : HAZE.wood), Math.min(1, dt));
    fog.density += (want - fog.density) * Math.min(1, dt);
  }
}
