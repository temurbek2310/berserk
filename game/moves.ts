import type { Key } from "./rig";

export interface Hit { t0: number; t1: number; reach: number; arc: number; dmg: number; push: number; poise: number }
export interface Move {
  keys: Key[]; dur: number; hit?: Hit; step?: [t0: number, t1: number, dist: number];
  /** Time after which the next action may interrupt this one. */
  cancel?: number; cost?: number; sound?: "swing" | "heavy"; soundAt?: number;
  /** Stop turning towards the target after this time, so attacks can be sidestepped. */
  track?: number;
}

// Weapon yaw runs from the right (negative) to the left (positive); pitch is up.
export const LIGHT: Move[] = [
  {
    dur: 0.62, cancel: 0.4, cost: 13, sound: "swing", soundAt: 0.12, step: [0.1, 0.3, 0.8],
    hit: { t0: 0.15, t1: 0.29, reach: 2.5, arc: 1.25, dmg: 17, push: 2, poise: 14 },
    keys: [[0, {}], [0.13, { wx: -0.3, wy: 0.34, wz: 0.02, yaw: -1.7, pit: 0.12, ty: -0.75, cy: 0.1 }, "out"],
      [0.29, { wx: 0.1, wy: 0.27, wz: 0.42, yaw: 1.15, pit: -0.12, ty: 0.65, tx: 0.2, cy: 0.16, st: -0.2 }, "snap"],
      [0.42, { wx: 0.16, wy: 0.27, wz: 0.36, yaw: 1.5, pit: -0.1, ty: 0.75, tx: 0.16, cy: 0.12, st: -0.2 }, "out"], [0.62, {}]],
  },
  {
    dur: 0.62, cancel: 0.4, cost: 13, sound: "swing", soundAt: 0.12, step: [0.1, 0.3, 0.8],
    hit: { t0: 0.15, t1: 0.29, reach: 2.5, arc: 1.25, dmg: 17, push: 2, poise: 14 },
    keys: [[0, { wx: 0.16, wy: 0.27, wz: 0.36, yaw: 1.5, ty: 0.75 }], [0.13, { wx: 0.18, wy: 0.4, wz: 0.24, yaw: 1.9, pit: 0.35, ty: 0.8, cy: 0.08 }, "out"],
      [0.29, { wx: -0.24, wy: 0.2, wz: 0.4, yaw: -1.2, pit: -0.15, ty: -0.6, tx: 0.2, cy: 0.16, st: 0.22 }, "snap"],
      [0.42, { wx: -0.28, wy: 0.2, wz: 0.32, yaw: -1.55, pit: -0.1, ty: -0.7, tx: 0.15, cy: 0.12, st: 0.22 }, "out"], [0.62, {}]],
  },
  {
    dur: 0.86, cancel: 0.62, cost: 18, sound: "heavy", soundAt: 0.18, step: [0.16, 0.38, 1.3],
    hit: { t0: 0.25, t1: 0.38, reach: 2.8, arc: 0.7, dmg: 29, push: 4, poise: 30 },
    keys: [[0, {}], [0.22, { wx: -0.12, wy: 0.68, wz: 0.1, yaw: 0.05, pit: 2.0, ty: -0.25, tx: -0.22, cy: -0.02 }, "out"],
      [0.37, { wx: -0.06, wy: 0.16, wz: 0.46, yaw: 0, pit: -0.42, ty: 0.12, tx: 0.52, cy: 0.24, st: 0.3 }, "in"],
      [0.58, { wx: -0.06, wy: 0.16, wz: 0.45, yaw: 0, pit: -0.45, ty: 0.12, tx: 0.5, cy: 0.23, st: 0.3 }], [0.86, {}]],
  },
];
/** Hold to charge: time is frozen at CHARGE_AT while the button is down. */
export const CHARGE_AT = 0.32;
export const HEAVY: Move = {
  dur: 1.05, cancel: 0.76, cost: 26, sound: "heavy", soundAt: 0.36, step: [0.34, 0.58, 1.7],
  hit: { t0: 0.39, t1: 0.58, reach: 2.9, arc: 1.7, dmg: 36, push: 6, poise: 48 },
  keys: [[0, {}], [0.3, { wx: -0.32, wy: 0.24, wz: -0.06, yaw: -2.15, pit: -0.1, ty: -1.0, tx: 0.16, cy: 0.22, st: 0.26 }, "out"],
    [0.57, { wx: 0.16, wy: 0.36, wz: 0.4, yaw: 1.7, pit: 0.12, ty: 1.0, tx: 0.18, cy: 0.14, st: -0.28 }, "snap"],
    [0.78, { wx: 0.18, wy: 0.36, wz: 0.34, yaw: 1.95, pit: 0.12, ty: 1.05, cy: 0.12, st: -0.28 }, "out"], [1.05, {}]],
};
export const DODGE: Key[] = [[0, {}], [0.12, { cy: 0.42, tx: 0.75, wx: -0.2, wy: 0.05, wz: 0.12, yaw: 0.2, pit: 0.1, st: 0.3 }, "out"], [0.34, { cy: 0.36, tx: 0.6, st: 0.25 }], [0.56, {}]];
export const HEAL: Key[] = [[0, {}], [0.3, { tx: -0.12, hx: -0.4, wx: -0.25, wy: 0.3, wz: 0.28, yaw: 0.9, pit: 1.2 }], [0.85, { tx: -0.16, hx: -0.5, wx: -0.22, wy: 0.34, wz: 0.26, yaw: 0.9, pit: 1.25 }], [1.15, {}]];
export const HURT: Key[] = [[0, {}], [0.09, { tx: -0.4, ty: 0.4, cy: 0.14, hx: 0.3 }, "out"], [0.42, {}]];
export const IGNITE: Key[] = [[0, {}], [0.25, { cy: 0.3, tx: 0.7, wx: -0.1, wy: 0.1, wz: 0.3, pit: -0.5 }, "out"], [0.45, { cy: -0.03, tx: -0.35, hx: -0.3, wx: -0.25, wy: 0.6, wz: 0.2, yaw: 0, pit: 1.35 }, "snap"], [0.75, {}]];

export const FOES = {
  tallow: {
    hp: 58, speed: 2.1, radius: 0.36, poise: 22, range: 1.9, dmg: 0,
    moves: [
      { // raking overhand
        dur: 1.35, track: 0.45, step: [0.5, 0.72, 0.9], sound: "swing", soundAt: 0.52,
        hit: { t0: 0.55, t1: 0.72, reach: 1.7, arc: 0.85, dmg: 15, push: 3, poise: 0 },
        keys: [[0, {}], [0.48, { rx: -0.34, ry: 0.86, rz: -0.1, ty: -0.6, tx: -0.05, cy: 0.02 }, "out"], [0.7, { rx: 0.12, ry: -0.05, rz: 0.55, ty: 0.65, tx: 0.62, cy: 0.18, st: -0.25 }, "in"], [0.95, { rx: 0.1, ry: -0.1, rz: 0.5, ty: 0.6, tx: 0.58, cy: 0.18, st: -0.25 }], [1.35, {}]],
      },
      { // two-handed lunge
        dur: 1.6, track: 0.6, step: [0.66, 0.95, 2.6], sound: "heavy", soundAt: 0.64,
        hit: { t0: 0.68, t1: 0.95, reach: 1.5, arc: 0.7, dmg: 20, push: 4, poise: 0 },
        keys: [[0, {}], [0.6, { rx: -0.35, ry: 0.35, rz: -0.25, lx: 0.35, ly: 0.35, lz: -0.25, tx: 0.05, cy: 0.24, hx: -0.3 }, "out"], [0.84, { rx: -0.12, ry: 0.35, rz: 0.66, lx: 0.12, ly: 0.35, lz: 0.66, tx: 0.72, cy: 0.2, st: 0.35 }, "in"], [1.15, { rx: -0.12, ry: 0.2, rz: 0.6, lx: 0.12, ly: 0.2, lz: 0.6, tx: 0.75, cy: 0.26, st: 0.35 }], [1.6, {}]],
      },
    ] as Move[],
  },
  creeper: {
    hp: 26, speed: 4, radius: 0.32, poise: 8, range: 2.9, dmg: 0,
    moves: [{
      dur: 1.15, track: 0.42, step: [0.44, 0.74, 3], sound: "swing", soundAt: 0.42,
      hit: { t0: 0.46, t1: 0.74, reach: 1, arc: 0.9, dmg: 11, push: 2, poise: 0 },
      keys: [[0, {}], [0.4, { cy: 0.18, tx: 0.25, rz: -0.05, lz: -0.05 }, "out"], [0.56, { cy: -0.38, tx: -0.35, rx: -0.2, ry: 0.12, rz: 0.5, lx: 0.2, ly: 0.12, lz: 0.5 }, "snap"], [0.78, { cy: 0.12, tx: 0.2 }], [1.15, {}]],
    }] as Move[],
  },
  snuffer: {
    hp: 190, speed: 1.65, radius: 0.55, poise: 75, range: 3.2, dmg: 0,
    moves: [
      {
        dur: 2.1, track: 0.75, step: [0.78, 1.08, 1.2], sound: "heavy", soundAt: 0.8,
        hit: { t0: 0.85, t1: 1.08, reach: 3.3, arc: 1.45, dmg: 26, push: 7, poise: 0 },
        keys: [[0, {}], [0.75, { wx: -0.42, wy: 0.42, wz: -0.05, yaw: -2, pit: 0.05, ty: -0.95, cy: 0.14 }, "out"], [1.06, { wx: 0.16, wy: 0.3, wz: 0.6, yaw: 1.3, pit: -0.15, ty: 0.8, tx: 0.25, cy: 0.2, st: -0.3 }, "in"], [1.45, { wx: 0.18, wy: 0.3, wz: 0.55, yaw: 1.5, pit: -0.15, ty: 0.85, cy: 0.18, st: -0.3 }], [2.1, {}]],
      },
      {
        dur: 2.3, track: 0.85, step: [0.85, 1.12, 1.3], sound: "heavy", soundAt: 0.9,
        hit: { t0: 1.0, t1: 1.15, reach: 3.5, arc: 0.5, dmg: 34, push: 5, poise: 0 },
        keys: [[0, {}], [0.88, { wx: -0.15, wy: 1.05, wz: 0.12, yaw: 0, pit: 2.05, tx: -0.25, cy: -0.05 }, "out"], [1.12, { wx: -0.1, wy: 0.2, wz: 0.7, yaw: 0, pit: -0.4, tx: 0.6, cy: 0.34, st: 0.4 }, "in"], [1.6, { wx: -0.1, wy: 0.2, wz: 0.7, yaw: 0, pit: -0.42, tx: 0.6, cy: 0.34, st: 0.4 }], [2.3, {}]],
      },
    ] as Move[],
  },
};
export type FoeKind = keyof typeof FOES;

export type BossMove = "sweep" | "back" | "slam" | "claw" | "fling" | "rings" | "rush";
export const BOSS: Record<BossMove, Move> = {
  sweep: {
    dur: 2.3, track: 0.8, step: [0.85, 1.2, 1.6], sound: "heavy", soundAt: 0.9,
    hit: { t0: 0.94, t1: 1.22, reach: 6, arc: 1.5, dmg: 27, push: 9, poise: 0 },
    keys: [[0, {}], [0.85, { wx: -1.3, wy: 0.9, wz: 0.1, yaw: -2, pit: -0.1, ty: -0.8, tx: 0.35 }, "out"], [1.2, { wx: 0.2, wy: 0.35, wz: 1.35, yaw: 1.2, pit: -0.35, ty: 0.75, tx: 0.62, cy: 0.6 }, "in"], [1.6, { wx: 0.35, wy: 0.4, wz: 1.2, yaw: 1.5, pit: -0.3, ty: 0.85, tx: 0.58, cy: 0.55 }, "out"], [2.3, {}]],
  },
  back: {
    dur: 1.9, track: 0.4, step: [0.4, 0.8, 1.4], sound: "heavy", soundAt: 0.42,
    hit: { t0: 0.46, t1: 0.74, reach: 6, arc: 1.5, dmg: 24, push: 9, poise: 0 },
    keys: [[0, { wx: 0.35, wy: 0.4, wz: 1.2, yaw: 1.5, pit: -0.3, ty: 0.85, tx: 0.58, cy: 0.55 }], [0.38, { wx: 0.4, wy: 0.6, wz: 1, yaw: 1.9, pit: -0.15, ty: 1, tx: 0.5, cy: 0.4 }, "out"], [0.74, { wx: -1.2, wy: 0.4, wz: 0.9, yaw: -1.4, pit: -0.35, ty: -0.7, tx: 0.6, cy: 0.6 }, "in"], [1.15, { wx: -1.3, wy: 0.5, wz: 0.7, yaw: -1.6, pit: -0.3, ty: -0.75, tx: 0.5, cy: 0.5 }], [1.9, {}]],
  },
  slam: {
    dur: 2.7, track: 1, step: [0.9, 1.25, 1.2], sound: "heavy", soundAt: 1.05,
    keys: [[0, {}], [1.05, { wx: -0.6, wy: 2.1, wz: 0.3, yaw: 0.1, pit: 2, tx: -0.15, cy: 0, hx: 0.3 }, "out"], [1.3, { wx: -0.4, wy: 0.25, wz: 1.4, yaw: 0.1, pit: -0.45, tx: 0.72, cy: 0.75 }, "in"], [1.95, { wx: -0.4, wy: 0.25, wz: 1.4, yaw: 0.1, pit: -0.45, tx: 0.72, cy: 0.75 }], [2.7, {}]],
  },
  claw: {
    dur: 1.45, track: 0.45, step: [0.45, 0.75, 1.7], sound: "swing", soundAt: 0.48,
    hit: { t0: 0.52, t1: 0.75, reach: 4, arc: 1, dmg: 20, push: 6, poise: 0 },
    keys: [[0, {}], [0.48, { lx: 1.6, ly: 1.9, lz: 0.1, ty: 0.6, tx: 0.3 }, "out"], [0.74, { lx: -0.5, ly: -0.1, lz: 2.1, ty: -0.6, tx: 0.7, cy: 0.7 }, "in"], [0.98, { lx: -0.7, ly: 0, lz: 1.8, ty: -0.65, tx: 0.65, cy: 0.65 }], [1.45, {}]],
  },
  fling: {
    dur: 2.1, track: 1, sound: "heavy", soundAt: 0.8,
    keys: [[0, {}], [0.75, { wx: -1.1, wy: 1.2, wz: -0.2, yaw: -1.2, pit: 1.3, ty: -0.7, tx: 0.1 }, "out"], [1.05, { wx: -0.4, wy: 1.4, wz: 1.3, yaw: 0.4, pit: 0.5, ty: 0.5, tx: 0.5 }, "in"], [1.4, { wx: -0.4, wy: 1.3, wz: 1.3, yaw: 0.6, pit: 0.4, ty: 0.55, tx: 0.5 }], [2.1, {}]],
  },
  rings: {
    dur: 4.1, track: 0.3,
    keys: [[0, {}], [0.8, { cy: 0.95, tx: 0.95, lx: 1.1, ly: -0.2, lz: 1.1, wx: -0.9, wy: 0.2, pit: 0.2 }], [1.2, { cy: 0, tx: -0.1, hx: -0.4, lx: 1.9, ly: 2, lz: 0.4, wx: -1.4, wy: 1.7, wz: 0.4, yaw: -0.9, pit: 1.1 }, "snap"], [3.4, { cy: 0.05, tx: -0.05, hx: -0.4, lx: 1.9, ly: 2, lz: 0.4, wx: -1.4, wy: 1.7, wz: 0.4, yaw: -0.9, pit: 1.1 }], [4.1, {}]],
  },
  rush: {
    dur: 2.2, track: 0.75, step: [0.8, 1.35, 9], sound: "heavy", soundAt: 0.8,
    hit: { t0: 0.82, t1: 1.38, reach: 3.2, arc: 1.2, dmg: 28, push: 10, poise: 0 },
    keys: [[0, {}], [0.75, { cy: 0.9, tx: 0.6, wx: -1.2, wy: 0.5, wz: -0.1, yaw: -1.9, pit: 0, ty: -0.6, lz: 0.2 }, "out"], [1.3, { cy: 0.55, tx: 0.85, wx: 0.1, wy: 0.4, wz: 1.4, yaw: 1.1, pit: -0.3, ty: 0.6, lx: 0.5, lz: 1.9 }, "in"], [1.6, { cy: 0.6, tx: 0.8, wx: 0.2, wy: 0.4, wz: 1.3, yaw: 1.3, pit: -0.3, ty: 0.6 }], [2.2, {}]],
  },
};
