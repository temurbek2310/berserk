import * as THREE from "three/webgpu";
import { cameraPosition, color, float, mix, mx_noise_float, normalView, normalWorld, positionLocal, positionWorld, sin, smoothstep, texture as tex, time, uv, vec3, vec4 } from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { GATE_Z, POOL_Y, groundY, pathX, rng, sm } from "./terrain";

type R = () => number;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export interface Trunk { x: number; z: number; r: number }
export interface Forest { trunks: Trunk[]; /** Points where something can hang from a bough over the road. */ hooks: THREE.Vector3[] }

// ---------- geometry ----------
/** A bent tube with its own radius at every point; `shape` can push the wall in or out for ridges and roots. */
function tube(pts: THREE.Vector3[], rad: number[], seg: number, shape: (a: number, i: number) => number = () => 1) {
  const P: number[] = [], U: number[] = [], I: number[] = [], n = pts.length;
  const t = V(), side = V(), up = V(), last = V(1, 0, 0);
  let run = 0;
  for (let i = 0; i < n; i++) {
    t.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
    // Carry the previous frame along so the tube never twists on itself.
    side.copy(last).addScaledVector(t, -last.dot(t)).normalize();
    last.copy(side);
    up.crossVectors(t, side);
    if (i) run += pts[i].distanceTo(pts[i - 1]);
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2, r = rad[i] * shape(a, i);
      P.push(pts[i].x + (side.x * Math.cos(a) + up.x * Math.sin(a)) * r, pts[i].y + (side.y * Math.cos(a) + up.y * Math.sin(a)) * r, pts[i].z + (side.z * Math.cos(a) + up.z * Math.sin(a)) * r);
      U.push((j / seg) * Math.max(1, Math.round(rad[0] * 4)), run * 0.42);
      if (i < n - 1 && j < seg) { const k = i * (seg + 1) + j; I.push(k, k + 1, k + seg + 1, k + 1, k + seg + 2, k + seg + 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

/** A crooked limb: every step changes its mind a little about where it is going. */
function crooked(r: R, from: THREE.Vector3, dir: THREE.Vector3, len: number, n: number, bend: number, lift: number) {
  const out = [from.clone()], d = dir.clone().normalize(), p = from.clone();
  for (let i = 1; i <= n; i++) {
    d.add(V((r() - 0.5) * bend, (r() - 0.5) * bend + lift, (r() - 0.5) * bend)).normalize();
    out.push(p.addScaledVector(d, len / n).clone());
  }
  return out;
}
const taper = (n: number, a: number, b: number) => Array.from({ length: n }, (_, i) => a + (b - a) * (i / (n - 1)) ** 0.8);

/** Crossed sprays of leaves around a point, lit as if the crown were one soft ball. */
function spray(r: R, at: THREE.Vector3, crown: THREE.Vector3, size: number) {
  const g = new THREE.PlaneGeometry(size, size);
  g.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler((r() - 0.5) * 2.2, r() * 6.28, (r() - 0.5) * 2.2)));
  g.translate(at.x, at.y - size * 0.12, at.z);
  const p = g.attributes.position, n = g.attributes.normal, v = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).sub(crown).normalize();
    v.y += 0.35;
    v.normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

function ancientTree(seed: number, far: boolean) {
  const r = rng(seed), wood: THREE.BufferGeometry[] = [], leaf: THREE.BufferGeometry[] = [];
  const H = 11 + r() * 4, base = 0.5 + r() * 0.22, steps = far ? 6 : 13, lobes = 4 + Math.floor(r() * 3), ph = r() * 6;
  const lean = V((r() - 0.5) * 0.3, 1, (r() - 0.5) * 0.3), spine = crooked(r, V(0, -0.5, 0), lean, H, steps, far ? 0.3 : 0.24, 0.05);
  const rad = spine.map((_, i) => base * (1 - (i / steps) ** 1.15 * 0.84));
  wood.push(tube(spine, rad, far ? 6 : 15, far ? undefined : (a, i) => {
    const h = i / steps, twist = a + h * 2.6;
    const root = Math.max(0, Math.cos(twist * lobes + ph)) ** 2 * Math.exp(-h * 13) * 1.25;
    return 1 + root + Math.exp(-h * 16) * 0.35 + Math.sin(twist * 5 + ph) * 0.09 + Math.sin(twist * 9 + h * 14) * 0.05;
  }));
  if (!far) for (let i = 0; i < lobes + 2; i++) {
    // Roots climb out of the soil and dive back into it.
    const a = (i / (lobes + 2)) * 6.283 + r() * 0.6, l = 1.7 + r() * 1.9, pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6, b = a + Math.sin(t * 4 + i) * 0.28;
      pts.push(V(Math.cos(b) * (base * 0.7 + l * t), 0.62 * (1 - t) ** 2 + Math.sin(t * 7 + i) * 0.07 - t * 0.42, Math.sin(b) * (base * 0.7 + l * t)));
    }
    wood.push(tube(pts, taper(7, base * 0.42, 0.04), 6));
  }
  const crown = spine[steps].clone().setY(H * 0.8), tips: THREE.Vector3[] = [], n = far ? 5 : 9;
  for (let i = 0; i < n; i++) {
    const at = 0.44 + (i / n) * 0.54, k = Math.min(steps - 1, Math.floor(at * steps)), from = spine[k].clone().lerp(spine[k + 1], at * steps - k);
    const a = i * 2.4 + r() * 0.8, l = (4.6 - at * 2.2) * (0.8 + r() * 0.5), b = rad[k] * 0.52;
    const bough = crooked(r, from, V(Math.cos(a), 0.35 + r() * 0.5, Math.sin(a)), l, far ? 3 : 7, far ? 0.6 : 0.85, 0.02);
    wood.push(tube(bough, taper(bough.length, b, 0.035), far ? 4 : 6));
    tips.push(bough[bough.length - 1], bough[Math.floor(bough.length * 0.7)]);
    if (!far) for (let j = 0; j < 3; j++) {
      const q = bough[3 + j], c = a + (j % 2 ? 1 : -1) * (0.6 + r() * 0.7);
      const twig = crooked(r, q, V(Math.cos(c), (r() - 0.35) * 0.9, Math.sin(c)), l * (0.32 + r() * 0.2), 4, 0.9, -0.02);
      wood.push(tube(twig, taper(5, b * 0.42, 0.012), 4));
      tips.push(twig[4], twig[2]);
    }
  }
  for (const t of tips) for (let i = 0; i < (far ? 2 : 1); i++) {
    if (!far && r() < 0.16) continue; // leave gaps for the moon
    leaf.push(spray(r, t.clone().add(V(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(far ? 1.6 : 0.7)), crown, far ? 3.4 : 1.7 + r() * 0.8));
  }
  return { wood: mergeGeometries(wood), leaf: mergeGeometries(leaf) };
}

// ---------- drawn textures ----------
function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true, repeat = false) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function leafShape(g: CanvasRenderingContext2D, x: number, y: number, a: number, l: number, w: number, tone: number) {
  g.save();
  g.translate(x, y); g.rotate(a);
  g.fillStyle = `rgb(${tone},${tone},${tone})`;
  g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(l * 0.35, -w, l, 0); g.quadraticCurveTo(l * 0.35, w, 0, 0); g.fill();
  g.strokeStyle = `rgba(0,0,0,.35)`; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(0, 0); g.lineTo(l * 0.9, 0); g.stroke();
  g.restore();
}
function sprayTexture() {
  return canvas(512, 512, (g) => {
    const r = rng(21);
    g.strokeStyle = "rgb(60,60,60)"; g.lineCap = "round";
    for (let k = 0; k < 9; k++) {
      let x = 256, y = 256, a = (k / 9) * 6.283 + r() * 0.5;
      for (let i = 0; i < 9; i++) {
        const nx = x + Math.cos(a) * 25, ny = y + Math.sin(a) * 25;
        g.lineWidth = 6 - i * 0.55;
        g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
        for (const s of [-1, 1]) if (i && r() < 0.85) leafShape(g, nx, ny, a + s * (0.5 + r() * 0.7), 34 + r() * 26, 9 + r() * 6, 120 + r() * 135);
        x = nx; y = ny; a += (r() - 0.5) * 0.6;
      }
    }
  });
}
function fernTexture() {
  return canvas(128, 512, (g) => {
    const r = rng(8);
    g.strokeStyle = "rgb(90,90,90)"; g.lineWidth = 5;
    g.beginPath(); g.moveTo(64, 512); g.lineTo(64, 8); g.stroke();
    for (let i = 0; i < 30; i++) {
      const y = 480 - i * 16, l = 60 * Math.sin(Math.PI * Math.min(1, 0.16 + (i / 30) * 0.84)) ** 0.7 + 3;
      for (const s of [-1, 1]) leafShape(g, 64, y, s > 0 ? -0.45 : Math.PI + 0.45, l, 7, 150 + r() * 105);
    }
  });
}
/** Deep vertical cracks; the same strokes drive colour and relief. */
function barkTexture(bump: boolean) {
  return canvas(256, 512, (g) => {
    const r = rng(4);
    g.fillStyle = bump ? "#999" : "#b4b4b4"; g.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 230; i++) {
      const x0 = r() * 256, y0 = r() * 512, l = 60 + r() * 190, dark = r() < 0.62, w = 1.5 + r() * 6, k = r() * 6;
      g.strokeStyle = dark ? `rgba(0,0,0,${0.35 + r() * 0.5})` : `rgba(255,255,255,${0.08 + r() * 0.25})`;
      g.lineWidth = w;
      for (const dx of [-256, 0, 256]) for (const dy of [-512, 0, 512]) {
        g.beginPath();
        for (let t = 0; t <= 1.001; t += 0.125) g.lineTo(x0 + dx + Math.sin(t * 7 + k) * 7, y0 + dy + t * l);
        g.stroke();
      }
    }
  }, !bump, true);
}

// ---------- the wood ----------
export function buildForest(scene: THREE.Scene, high: boolean): Forest {
  const r = rng(1312), trunks: Trunk[] = [], hooks: THREE.Vector3[] = [], o = new THREE.Object3D();
  const std = (p: THREE.MeshStandardNodeMaterialParameters) => new THREE.MeshStandardNodeMaterial(p);

  /** Instances grouped by distance along the road, so whatever is behind the camera is skipped. */
  const scatter = (g: THREE.BufferGeometry, m: THREE.Material, at: THREE.Matrix4[], cast = false, band = 26) => {
    const groups = new Map<number, THREE.Matrix4[]>();
    for (const a of at) { const k = Math.floor(a.elements[14] / band); groups.set(k, [...(groups.get(k) ?? []), a]); }
    for (const list of groups.values()) {
      const mesh = new THREE.InstancedMesh(g, m, list.length);
      list.forEach((a, i) => mesh.setMatrixAt(i, a));
      mesh.castShadow = cast; mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      scene.add(mesh);
    }
  };
  const place = (x: number, y: number, z: number, s: number, rx = 0, ry = r() * 6.28, rz = 0, sy = s) => {
    o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.scale.set(s, sy, s); o.updateMatrix();
    return o.matrix.clone();
  };

  // Bark is near-black and wet; moss takes the upper side of everything.
  const bark = std({ map: barkTexture(false), bumpMap: barkTexture(true), bumpScale: 7, side: THREE.DoubleSide });
  const patch = mx_noise_float(positionWorld.mul(1.6)).mul(0.5).add(0.5);
  const moss = smoothstep(0.25, 0.85, normalWorld.y.mul(0.75).add(patch.mul(0.65)).add(smoothstep(3.2, 0, positionWorld.y).mul(0.22)));
  const grain = tex(bark.map!).r;
  bark.colorNode = mix(mix(color(0x2a2129), color(0x6e5a58), patch), color(0x3f7a34), moss.mul(0.85)).mul(grain.mul(1.25).add(0.12));
  bark.roughnessNode = mix(float(0.62), float(0.98), moss);

  // Blood-red leaves with the moon coming through them.
  const leaves = std({ side: THREE.DoubleSide, alphaTest: 0.42, roughness: 0.7 });
  const spr = tex(sprayTexture()), hue = mx_noise_float(positionWorld.mul(0.11)).mul(0.9).add(0.5).clamp(0, 1), speck = mx_noise_float(positionWorld.mul(1.9)).mul(0.5).add(0.5);
  const red = mix(mix(color(0x6d0a1e), color(0xc2182a), speck), color(0xe0561e), smoothstep(0.62, 1, hue).mul(0.8));
  leaves.colorNode = vec4(red.mul(spr.r.mul(1.1)), spr.a);
  leaves.emissiveNode = red.mul(spr.r).mul(0.16);
  const sway = sin(time.mul(1.1).add(positionLocal.x.mul(0.6)).add(positionLocal.z.mul(0.4))).mul(0.07).add(sin(time.mul(2.9).add(positionLocal.y.mul(2))).mul(0.025));
  leaves.positionNode = positionLocal.add(vec3(sway, sway.mul(0.5), sway.mul(0.7)));

  // Great trees line the road close enough for their boughs to meet above it.
  const near = [11, 29, 47, 63, 90].map((s) => ancientTree(s, false)), nearAt: THREE.Matrix4[][] = near.map(() => []);
  const free = (x: number, z: number, gap: number) => trunks.every((t) => Math.hypot(t.x - x, t.z - z) > gap);
  const add = (x: number, z: number, s: number) => {
    nearAt[Math.floor(r() * near.length)].push(place(x, groundY(x, z) - 0.1, z, s, (r() - 0.5) * 0.08, r() * 6.28, (r() - 0.5) * 0.08, s * (0.9 + r() * 0.25)));
    trunks.push({ x, z, r: 0.85 * s });
  };
  for (let z = 15; z > -57; z -= 5.4) for (const s of [-1, 1]) {
    const q = z + (r() - 0.5) * 3 + s * 1.3;
    if (q < -57) continue;
    add(pathX(q) + s * (7.7 + r() * 1.8), q, 0.95 + r() * 0.3);
  }
  for (let i = 0, made = 0; i < 900 && made < (high ? 66 : 30); i++) {
    const z = 20 - r() * 77, x = pathX(z) + (r() < 0.5 ? -1 : 1) * (12 + r() * 19);
    if (!free(x, z, 3.7)) continue;
    add(x, z, 0.9 + r() * 0.55); made++;
  }
  near.forEach((t, i) => { scatter(t.wood, bark, nearAt[i], true); scatter(t.leaf, leaves, nearAt[i], true); });

  // Beyond them, simple giants stand in the haze and look over the walls of the fort.
  const far = [5, 17, 38].map((s) => ancientTree(s, true)), farAt: THREE.Matrix4[][] = far.map(() => []);
  for (let i = 0; i < (high ? 230 : 120); i++) {
    const behind = r() < 0.12, z = behind ? 26 + r() * 22 : 24 - r() * 225, s = r() < 0.5 ? -1 : 1;
    const x = behind ? (r() - 0.5) * 90 : s * (z < GATE_Z + 6 ? 32 + r() * 34 : 33 + r() * 34);
    farAt[i % far.length].push(place(x, groundY(x, z) - 0.4, z, 1.15 + r() * 0.75));
  }
  far.forEach((t, i) => { scatter(t.wood, bark, farAt[i], false, 60); scatter(t.leaf, leaves, farAt[i], false, 60); });

  // The Leaning Gate: two old trees that grew into each other over the road.
  const gz = -49, gx = pathX(gz), arch: THREE.BufferGeometry[] = [], archLeaf: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const x0 = gx + s * 6.4, pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      pts.push(V(x0 - s * (t ** 1.7 * 8.6) + Math.sin(t * 9 + s) * 0.3, groundY(x0, gz) - 0.4 + Math.sin(t * 1.75) * 8.4, gz + s * 0.55 * Math.cos(t * 5) + Math.sin(t * 7) * 0.3));
    }
    arch.push(tube(pts, pts.map((_, i) => 1.05 - (i / 16) ** 1.3 * 0.99), 16, (a, i) => {
      const h = i / 16, w = a + h * 5;
      return 1 + Math.max(0, Math.cos(w * 5)) ** 2 * Math.exp(-h * 12) * 1.1 + Math.sin(w * 4) * 0.12 + Math.sin(w * 9) * 0.05;
    }));
    for (let i = 5; i < 16; i += 2) {
      const b = crooked(r, pts[i], V(s * (0.6 - i * 0.05), 0.9, r() - 0.5), 2.6 + r() * 1.8, 6, 0.8, 0.02);
      arch.push(tube(b, taper(7, 0.26, 0.03), 6));
      for (const p of [b[3], b[5], b[6]]) archLeaf.push(spray(r, p, V(gx, 6, gz), 2.1));
    }
    hooks.push(pts[11].clone(), pts[8].clone());
    trunks.push({ x: x0, z: gz, r: 1.5 });
  }
  const am = new THREE.Mesh(mergeGeometries(arch), bark), al = new THREE.Mesh(mergeGeometries(archLeaf), leaves);
  for (const m of [am, al]) { m.castShadow = m.receiveShadow = true; scene.add(m); }

  // ---- the floor ----
  const off = (max: number, min: number, pw = 1.5) => { const z = 15 - r() * 73; return [pathX(z) + (r() < 0.5 ? -1 : 1) * (min + r() ** pw * max), z] as const; };
  const dry = (x: number, z: number) => groundY(x, z) > POOL_Y + 0.05;

  const blade = new THREE.PlaneGeometry(0.03, 1, 1, 3).translate(0, 0.5, 0), ba = blade.attributes.position;
  for (let i = 0; i < ba.count; i++) { const y = ba.getY(i); ba.setXYZ(i, ba.getX(i) * (1.05 - y), y, y * y * 0.35); }
  const grass = std({ side: THREE.DoubleSide, roughness: 0.75 }), gh = uv().y;
  grass.positionNode = positionLocal.add(vec3(sin(time.mul(1.4).add(positionLocal.x.mul(0.5)).add(positionLocal.z.mul(0.3))).mul(0.09).mul(gh.mul(gh)), 0, 0));
  grass.colorNode = mix(color(0x0b1a10), mix(color(0x3f8a3c), color(0x79a83e), patch), gh.mul(gh));
  const ga: THREE.Matrix4[] = [];
  for (let i = 0; i < (high ? 17000 : 5000); i++) {
    const [x, z] = off(18, 2.4, 1.6);
    if (!dry(x, z)) continue;
    ga.push(place(x, groundY(x, z) - 0.03, z, 1 + r() * 0.8, (r() - 0.5) * 0.5, r() * 6.28, (r() - 0.5) * 0.5, 0.16 + r() * 0.3 + sm(Math.abs(x - pathX(z)), 3, 8) * 0.22));
  }
  scatter(blade, grass, ga);

  const frond = new THREE.PlaneGeometry(0.34, 1.15, 1, 5).translate(0, 0.575, 0), fa = frond.attributes.position;
  for (let i = 0; i < fa.count; i++) { const t = fa.getY(i) / 1.15; fa.setXYZ(i, fa.getX(i), Math.sin(t * 2.1) * 0.62, t * 0.95); }
  frond.computeVertexNormals();
  const fern = mergeGeometries(Array.from({ length: 9 }, (_, i) => frond.clone().rotateX(-0.12 * (i % 3)).rotateY(i * 0.698 + (i % 2) * 0.2)));
  const fm = std({ side: THREE.DoubleSide, alphaTest: 0.4, roughness: 0.65 }), ft = tex(fernTexture());
  const green = mix(color(0x1d6b4a), color(0x6fae3a), patch);
  fm.colorNode = vec4(green.mul(ft.r).mul(uv().y.mul(0.8).add(0.35)), ft.a);
  fm.emissiveNode = green.mul(ft.r).mul(0.05);
  const fe: THREE.Matrix4[] = [];
  for (let i = 0; i < (high ? 620 : 260); i++) {
    const [x, z] = off(17, 3.7);
    if (dry(x, z)) fe.push(place(x, groundY(x, z) - 0.04, z, 0.6 + r() * 0.85));
  }
  scatter(fern, fm, fe);

  // Leaves have been falling here for a very long time.
  const one = new THREE.BufferGeometry();
  one.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, -0.07, 0.03, 0.012, -0.025, 0.027, 0.014, 0.02, 0, 0.004, 0.08, -0.027, 0.014, 0.02, -0.03, 0.012, -0.025], 3));
  one.setIndex([0, 5, 1, 5, 4, 1, 1, 4, 2, 4, 3, 2]);
  one.computeVertexNormals();
  const fall = std({ side: THREE.DoubleSide, roughness: 0.8 }), pick = mx_noise_float(positionWorld.mul(5)).mul(0.5).add(0.5);
  fall.colorNode = mix(color(0x5a0c18), color(0xc8421c), pick);
  const la: THREE.Matrix4[] = [];
  for (let i = 0; i < (high ? 11000 : 3500); i++) {
    const [x, z] = off(13, 0, 1.1), y = Math.max(groundY(x, z), POOL_Y);
    la.push(place(x, y + 0.02 + r() * 0.02, z, 0.55 + r() * 0.6, (r() - 0.5) * 0.7, r() * 6.28, (r() - 0.5) * 0.7));
  }
  scatter(one, fall, la);

  const rock = new THREE.IcosahedronGeometry(0.7, 4), ra = rock.attributes.position, rv = V();
  for (let i = 0; i < ra.count; i++) {
    rv.fromBufferAttribute(ra, i);
    const k = 1 + Math.sin(rv.x * 5 + 1) * 0.1 + Math.sin(rv.y * 6 + rv.z * 4) * 0.1 + Math.sin(rv.z * 11 + rv.x * 7) * 0.035;
    ra.setXYZ(i, rv.x * k * 1.25, rv.y * k * 0.75, rv.z * k);
  }
  rock.computeVertexNormals();
  const rm = std({ flatShading: true }), chip = mx_noise_float(positionWorld.mul(9)).mul(0.5).add(0.5);
  rm.colorNode = mix(mix(color(0x20262b), color(0x59646c), chip), mix(color(0x142a14), color(0x3c6a30), chip), smoothstep(0.75, 0.95, normalWorld.y.mul(0.55).add(patch.mul(0.35)).add(chip.mul(0.35))));
  rm.roughnessNode = mix(float(0.55), float(0.95), chip);
  const ro: THREE.Matrix4[] = [];
  for (let i = 0; i < 95; i++) {
    const [x, z] = off(19, 4.4), s = 0.35 + r() * r() * 1.7;
    if (z < -56) continue;
    ro.push(place(x, groundY(x, z) + s * 0.05, z, s, r() * 0.5, r() * 6.28, r() * 0.5));
    if (Math.abs(x - pathX(z)) < 9 && s > 0.5) trunks.push({ x, z, r: s * 0.7 });
  }
  scatter(rock, rm, ro, true);

  // Pale mushrooms glow at the feet of the trees: the wood's own cold lamps.
  const cap = new THREE.LatheGeometry([[0.001, 0.2], [0.055, 0.185], [0.1, 0.13], [0.115, 0.09], [0.08, 0.1], [0.02, 0.11]].map(([a, b]) => new THREE.Vector2(a, b)), 12);
  const stem = new THREE.LatheGeometry([[0.022, 0], [0.014, 0.06], [0.018, 0.12]].map(([a, b]) => new THREE.Vector2(a, b)), 7);
  const mm = std({ side: THREE.DoubleSide, roughness: 0.4 });
  const pulse = sin(time.mul(0.9).add(positionWorld.x.mul(0.8)).add(positionWorld.z)).mul(0.25).add(0.85);
  mm.colorNode = color(0x3f8f8c);
  mm.emissiveNode = mix(color(0x0c5a66), color(0x35f0cf), smoothstep(-0.2, 0.7, normalWorld.y.negate())).mul(pulse).mul(0.75);
  const mu: THREE.Matrix4[] = [];
  for (const t of trunks) {
    if (Math.abs(t.x - pathX(t.z)) > 17 || r() < 0.35) continue;
    const c = r() * 6.28, n = 4 + Math.floor(r() * 8);
    for (let i = 0; i < n; i++) {
      const a = c + (r() - 0.5) * 1.7, d = t.r * (1.15 + r() * 0.8), x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d;
      if (dry(x, z)) mu.push(place(x, groundY(x, z) - 0.01, z, 0.4 + r() * r() * 1.1, (r() - 0.5) * 0.4, r() * 6.28, (r() - 0.5) * 0.4));
    }
  }
  scatter(mergeGeometries([cap, stem]), mm, mu);

  // Moonlight falls through the gaps in long blades.
  const beam = new THREE.CylinderGeometry(0.55, 1.5, 24, 20, 1, true).translate(0, 12, 0);
  const bm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  bm.fog = false;
  const dist = positionWorld.sub(cameraPosition).length();
  bm.colorNode = color(0x8fd4f0);
  bm.opacityNode = normalView.z.abs().pow(2.2).mul(smoothstep(0, 0.25, uv().y)).mul(smoothstep(1, 0.55, uv().y))
    .mul(mx_noise_float(positionWorld.mul(vec3(0.5, 0.12, 0.5)).add(vec3(time.mul(0.06), 0, 0))).mul(0.5).add(0.6))
    .mul(smoothstep(4, 14, dist)).mul(smoothstep(60, 25, dist)).mul(0.1);
  const tilt = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), V(-17, 25, -26).normalize());
  for (let i = 0; i < 11; i++) {
    const z = 2 - i * 5.6, x = pathX(z) + (i % 2 ? 1 : -1) * (1.5 + r() * 4.5), m = new THREE.Mesh(beam, bm);
    m.position.set(x, groundY(x, z) - 0.6, z);
    m.quaternion.copy(tilt);
    m.scale.set(0.6 + r() * 0.8, 1, 0.6 + r() * 0.8);
    scene.add(m);
  }
  return { trunks, hooks };
}
