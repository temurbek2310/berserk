import * as THREE from "three/webgpu";
import { color, float, mix, mx_noise_float, normalMap, normalView, positionWorld, smoothstep, texture, time, uniform, vec3 } from "three/tsl";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { AMBER } from "./fx";

/** The Wick, modelled in Blender: +Z runs from grip to blade tip and the edge faces down. */
export interface Wick {
  root: THREE.Group; heat: { value: number };
  /** Distances along the weapon from the right hand, in metres. */
  lamp: number; tip: number;
}

/** The model's origin is the middle of the main grip; the right hand holds the rear one. */
const REAR_GRIP = 0.53;

export async function loadWick(url = "/models/wick.glb"): Promise<Wick> {
  const { scene } = await new GLTFLoader().loadAsync(url);
  const body = scene.getObjectByName("WICK_GAME") as THREE.Mesh, glass = scene.getObjectByName("WICK_GAME_glass") as THREE.Mesh;
  const src = body.material as THREE.MeshStandardMaterial, heat = uniform(0);
  for (const t of [src.map, src.normalMap, src.roughnessMap]) if (t) t.anisotropy = 4;

  const m = new THREE.MeshStandardNodeMaterial();
  const albedo = texture(src.map!), orm = texture(src.roughnessMap!);
  const ao = orm.r.mul(0.7).add(0.3);
  // The moor is dark and has no reflections to feed bare metal, so metal is eased back to stay readable.
  m.colorNode = albedo.rgb.mul(ao).mul(orm.b.mul(0.5).add(1));
  m.metalnessNode = orm.b.mul(0.62);
  m.roughnessNode = orm.g;
  m.normalNode = normalMap(texture(src.normalMap!));
  // While burning, heat creeps through the steel in veins and gathers at the rim.
  const n = mx_noise_float(positionWorld.mul(7)).mul(0.5).add(0.5), rim = float(1).sub(normalView.z.abs()).pow(2.4);
  const veins = smoothstep(0.09, 0, mx_noise_float(positionWorld.mul(9).add(vec3(0, time.mul(0.35), 0))).abs());
  m.emissiveNode = mix(color(0xff5a18), color(0xffc070), n).mul(rim.mul(0.9).add(0.06)).add(color(AMBER).mul(veins).mul(0.8)).mul(heat);
  body.material = m;
  body.castShadow = true;

  const g = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, roughness: 0.08, metalness: 0 });
  g.colorNode = color(0x9fe0d6);
  g.opacityNode = rim.mul(0.45).add(0.07);
  glass.material = g;
  glass.renderOrder = 1;

  const root = new THREE.Group();
  for (const o of [body, glass]) {
    o.position.set(0, 0, 0);
    o.rotation.set(0, 0, 0);
    root.add(o);
  }
  // Blender's up is the weapon's length: lay it along +Z, then roll the edge to face the ground.
  root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2)
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
  root.position.z = REAR_GRIP;
  return { root, heat, lamp: REAR_GRIP + 0.615, tip: REAR_GRIP + 1.18 };
}
