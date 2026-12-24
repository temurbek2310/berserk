import { MathUtils } from "three/webgpu";

export const GATE_Z = -64;
export const sm = MathUtils.smoothstep;

/** Small seeded generator so the wood looks the same every visit. */
export function rng(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Centre line of the road as it winds towards the fort. */
export const pathX = (z: number) => Math.sin(z * 0.085) * 5 * sm(z, -60, -42) * (1 - sm(z, -8, 4));

/** Height of the pools that fill the hollows. */
export const POOL_Y = -0.3;

/** A flat road between banks that roll up into mounds and down into flooded hollows. */
export function groundY(x: number, z: number) {
  if (z < GATE_Z + 3) return 0;
  const edge = sm(Math.abs(x - pathX(z)), 5, 13) * sm(z, GATE_Z + 3, GATE_Z + 9);
  const roll = Math.sin(x * 0.31 + z * 0.23) * 0.5 + Math.sin(x * 0.17 - z * 0.29 + 1.7) * 0.5;
  return Math.sin(x * 0.7) * Math.cos(z * 0.55) * 0.07 * (1 - edge) + edge * (0.5 + roll * 1.3);
}
