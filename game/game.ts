import * as THREE from "three/webgpu";
import { color, float, mix, pass, screenUV, smoothstep, time, uniform, vec2, vec3, vec4, hash, screenCoordinate, screenSize, uv } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { GameAudio, type Mood } from "./audio";
import { flames, makeChandler, makeCreeper, makeIlse, makeSnuffer, makeTallowman, type Actor } from "./characters";
import { AMBER, Particles, TEAL, Trail, flameGeo } from "./fx";
import { Input } from "./input";
import { BOSS, CHARGE_AT, DODGE, FOES, HEAL, HEAVY, HURT, IGNITE, LIGHT, type BossMove, type FoeKind, type Move } from "./moves";
import { lerpPose, sampleClip, type Key, type Pose } from "./rig";
import { LINES, TAGS, type Line } from "./story";
import { loadWick } from "./wick";
import { ARENA, World, YARD_END, groundY } from "./world";

export type Phase = "loading" | "title" | "intro" | "play" | "pause" | "dead" | "choice" | "end";
export interface Ui {
  phase: Phase; hp: number; stam: number; wax: number; burning: boolean; oil: number; tags: number;
  boss: number | null; bossMax: number; prompt: string; line: Line | null; banner: string; card: { name: string; text: string } | null;
  pad: boolean; backend: string; canContinue: boolean; ending: "snuff" | "carry" | null; lock: boolean; fps: number;
}
export interface Settings { volume: number; sens: number; shake: boolean; light: boolean }

const { clamp, damp, lerp } = THREE.MathUtils;
const SAVE = "tallow-save";
const BOSS_HP = 820;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const turn = (from: number, to: number, max: number) => from + clamp(wrap(to - from), -max, max);

/** Anything with a body: position, facing, and one clip playing over a base stance. */
class Body {
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  hp = 1;
  clip: Key[] | null = null;
  t = 0;
  private blend = 1;
  private from: Pose;
  private goal: Pose;
  flash = 0;
  melt = 0;
  scale = 1;
  constructor(public a: Actor, scene: THREE.Scene, public radius: number) {
    this.from = { ...a.base };
    this.goal = { ...a.base };
    scene.add(a.rig.root);
  }
  play(clip: Key[] | null) {
    this.clip = clip;
    this.t = 0;
    this.blend = 0;
    Object.assign(this.from, this.a.rig.pose);
  }
  animate(dt: number, now: number, stance: Pose, sprint = 0) {
    const { a } = this, r = a.rig, sp = Math.hypot(this.vel.x, this.vel.z);
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const lx = this.vel.x * c - this.vel.z * s, lz = this.vel.x * s + this.vel.z * c;
    const stride = (r.spec.stride ?? 0.42) * this.scale, amt = this.clip ? 0 : clamp(sp / (stride * 5), 0, 1);
    if (this.clip) sampleClip(this.goal, this.clip, this.t, a.base);
    else {
      Object.assign(this.goal, stance);
      this.goal.cy += Math.sin(now * 1.7 + this.radius * 40) * 0.012 * r.hipH;
      this.goal.wy += Math.sin(now * 1.7) * 0.008;
      this.goal.tx += amt * (0.08 + sprint * 0.22);
    }
    this.blend = Math.min(1, this.blend + dt / (this.clip ? 0.07 : 0.16));
    lerpPose(r.pose, this.from, this.goal, this.blend);
    r.gait += (sp * dt * 1.55) / Math.max(0.12, stride * (1 + sprint * 0.35));
    const l = sp || 1;
    r.solve(lx / l, lz / l, amt * (1 + sprint * 0.35));
    r.root.position.copy(this.pos);
    r.root.rotation.y = this.yaw;
    const m = this.melt;
    r.root.scale.set(this.scale * (1 + m * 0.5), this.scale * (1 - m * 0.93), this.scale * (1 + m * 0.5));
    a.skirt?.update(dt, now, lx / this.scale, lz / this.scale, r.gait, amt);
    a.extra?.(now, dt);
    this.flash = Math.max(0, this.flash - dt * 7);
    a.mats.flash.value = this.flash;
  }
}

class Foe extends Body {
  state: "idle" | "chase" | "attack" | "stagger" | "dead" = "idle";
  move: Move | null = null;
  struck = false;
  sounded = false;
  cool = 0.5 + Math.random();
  poise = 0;
  side = Math.random() < 0.5 ? 1 : -1;
  constructor(a: Actor, scene: THREE.Scene, public kind: FoeKind, public home: THREE.Vector3, public zone: number, public wake: number) {
    super(a, scene, FOES[kind].radius);
    this.hp = FOES[kind].hp;
    this.pos.copy(home);
  }
}

interface Glob { mesh: THREE.Mesh; p: THREE.Vector3; v: THREE.Vector3 }
interface Pool { mesh: THREE.Mesh; life: number; r: number }
interface Ring { mesh: THREE.Mesh; r: number; hit: boolean; at: THREE.Vector3; max: number }

export class Game {
  private renderer: THREE.WebGPURenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(58, 1, 0.1, 420);
  private pipeline!: THREE.RenderPipeline;
  private bloomStrength = uniform(0.55);
  private hurtFx = uniform(0);
  private burnFx = uniform(0);
  private fade = uniform(0);
  private fadeTo = 1;
  /** Render scale; drops a step whenever the frame rate stays low. */
  private detail = 1;
  private slow = 0;
  input: Input;
  audio = new GameAudio();
  private world!: World;
  private fx!: Particles;
  private trail!: Trail;
  private lamp = new THREE.PointLight(TEAL, 5, 12, 1.25);

  private me!: Body;
  private foes: Foe[] = [];
  private boss!: Body & { state: "hidden" | "wait" | "idle" | "attack" | "dead"; move?: BossMove; struck: boolean; cool: number; phase: number; last?: BossMove; step: number };
  private globs: Glob[] = [];
  private pools: Pool[] = [];
  private rings: Ring[] = [];
  private marks: { mesh: THREE.Mesh; t: number; dur: number }[] = [];

  private state: "move" | "attack" | "dodge" | "heal" | "hurt" | "ignite" | "dead" = "move";
  private move: Move | null = null;
  private combo = 0;
  private charge = 0;
  private struck = new Set<Body>();
  private queued: "light" | "heavy" | "dodge" | null = null;
  private queueT = 0;
  private stam = 100;
  private stamWait = 0;
  private wax = 0;
  private burning = false;
  private oil = 3;
  private dodgeDir = new THREE.Vector3();
  private stepAcc = 0;
  private sounded = false;
  private target: Body | null = null;

  private yaw = Math.PI;
  private pitch = 0.16;
  private dist = 4.4;
  private shake = 0;
  private stop = 0;
  private now = 0;
  private cine: { t: number; dur: number; kind: "boss" | "kill" } | null = null;
  private said = new Set<string>();
  private lines: Line[] = [];
  private lineT = 0;
  private bannerT = 0;
  private cardT = 0;
  private deadT = 0;
  private endT = -1;
  private checkpoint = 0;
  private cleared = false;
  private last = 0;
  private frames = 0;
  private frameT = 0;
  private disposed = false;

  ui: Ui = {
    phase: "loading", hp: 100, stam: 100, wax: 0, burning: false, oil: 3, tags: 0, boss: null, bossMax: BOSS_HP, prompt: "", line: null,
    banner: "", card: null, pad: false, backend: "", canContinue: false, ending: null, lock: false, fps: 0,
  };

  constructor(private canvas: HTMLCanvasElement, private onUi: (u: Ui) => void, public settings: Settings) {
    this.renderer = new THREE.WebGPURenderer({ canvas, antialias: true });
    this.input = new Input(canvas);
  }

  async init() {
    const [wick] = await Promise.all([
      loadWick().catch((e) => { console.warn("The Wick's model did not load; using the plain one.", e); return null; }),
      this.renderer.init(),
    ]);
    if (this.disposed) return;
    const R = this.renderer;
    R.toneMapping = THREE.ACESFilmicToneMapping;
    R.toneMappingExposure = 1.45;
    R.shadowMap.enabled = true;
    R.shadowMap.type = THREE.PCFShadowMap;
    this.world = new World(this.scene, true);
    this.fx = new Particles(this.scene, 1100);
    this.trail = new Trail(this.scene);
    this.scene.add(this.lamp);
    this.me = new Body(makeIlse(wick), this.scene, 0.34);
    this.boss = Object.assign(new Body(makeChandler(), this.scene, 1.15), { state: "hidden" as const, struck: false, cool: 1, phase: 1, step: 0 });
    this.spawnFoes(0);

    const sp = pass(this.scene, this.cam), tex = sp.getTextureNode("output");
    const glow = bloom(tex, 1, 0.3, 1);
    const d = screenUV.sub(0.5).length();
    const vig = smoothstep(1.05, 0.4, d);
    const grain = hash(screenCoordinate.x.add(screenCoordinate.y.mul(1913)).add(time.mul(60).floor().mul(77))).sub(0.5).mul(0.014);
    // Sharpen: push each pixel away from the average of its neighbours.
    const px = vec2(1).div(screenSize), at = (x: number, y: number) => tex.sample(screenUV.add(px.mul(vec2(x, y)))).rgb;
    const soft = at(1, 0).add(at(-1, 0)).add(at(0, 1)).add(at(0, -1)).mul(0.25);
    let c = tex.rgb.add(tex.rgb.sub(soft).mul(0.55).clamp(-0.1, 0.1)).max(0).add(glow.rgb.mul(this.bloomStrength));
    // Cold shadows, warm lights; hurt and burning bleed in from the edges.
    const l = c.dot(vec3(0.3, 0.59, 0.11));
    c = c.mul(mix(vec3(0.86, 1.0, 1.08), vec3(1.05, 1, 0.94), smoothstep(0, 0.5, l)));
    // Richer colour, deeper blacks, brighter lights.
    c = mix(vec3(l), c, 1.28).max(0).mul(smoothstep(0, 0.3, l).mul(0.45).add(0.75));
    c = c.mul(vig.mul(0.45).add(0.55));
    c = c.add(color(0xff5a10).mul(smoothstep(0.32, 0.85, d)).mul(this.burnFx).mul(float(0.55)));
    c = mix(c, c.mul(vec3(1.3, 0.35, 0.25)), this.hurtFx.mul(smoothstep(0.1, 0.7, d)));
    this.pipeline = new THREE.RenderPipeline(R);
    this.pipeline.outputNode = vec4(c.add(grain.mul(l.add(0.12))).max(0).mul(this.fade), 1);

    this.ui.backend = (R.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? "WebGPU" : "WebGL 2";
    this.applySettings(this.settings);
    this.resize();
    addEventListener("resize", this.resize);
    document.addEventListener("pointerlockchange", this.onLock);
    document.addEventListener("visibilitychange", this.onHide);
    this.place(0);
    this.set({ phase: "title", canContinue: !!localStorage.getItem(SAVE) });
    if (process.env.NEXT_PUBLIC_PLAYTEST) (window as unknown as { tallow: Game }).tallow = this;
    await R.setAnimationLoop(this.loop);
  }

  dispose() {
    this.disposed = true;
    void this.renderer.setAnimationLoop(null);
    removeEventListener("resize", this.resize);
    document.removeEventListener("pointerlockchange", this.onLock);
    document.removeEventListener("visibilitychange", this.onHide);
    this.input.dispose();
    this.audio.dispose();
    if (this.ui.phase !== "loading") this.renderer.dispose();
  }

  private set(p: Partial<Ui>) {
    let dirty = false;
    for (const k of Object.keys(p) as (keyof Ui)[]) if (this.ui[k] !== p[k]) { dirty = true; break; }
    if (!dirty) return;
    this.ui = { ...this.ui, ...p };
    this.onUi(this.ui);
  }
  private resize = () => {
    const w = innerWidth, h = innerHeight;
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
    this.renderer.setPixelRatio((this.settings.light ? 0.85 : Math.min(devicePixelRatio, 2)) * this.detail);
    this.renderer.setSize(w, h, false);
  };
  /** Sharp by default, but smoothness wins if the graphics card cannot keep up. */
  private adapt() {
    this.slow = this.ui.fps < (this.settings.light ? 24 : 42) && !document.hidden ? this.slow + 1 : 0;
    if (this.slow < 3 || this.detail < 0.65) return;
    this.slow = 0;
    this.detail -= 0.15;
    this.resize();
  }
  private onLock = () => {
    if (!document.pointerLockElement && this.ui.phase === "play" && !this.ui.pad) this.pause();
  };
  private onHide = () => { if (document.hidden) this.pause(); };
  applySettings(s: Settings) {
    this.settings = s;
    this.audio.setVolume(s.volume);
    if (this.world) {
      this.world.moon.castShadow = !s.light;
      this.bloomStrength.value = s.light ? 0.35 : 0.55;
      this.resize();
    }
  }

  // ---- flow ----
  begin(cont: boolean) {
    this.audio.start();
    let cp = 0, cleared = false, taken: number[] = [];
    if (cont) try {
      const s = JSON.parse(localStorage.getItem(SAVE) ?? "{}");
      cp = clamp(Math.floor(+s.cp || 0), 0, 2); cleared = !!s.cleared; taken = Array.isArray(s.tags) ? s.tags : [];
    } catch { /* a damaged save just starts the chapter over */ }
    this.said.clear();
    this.lines = [];
    this.cleared = cleared;
    this.world.tags.forEach((g, i) => { g.taken = taken.includes(i); });
    this.world.yardGate.open = cleared ? 1 : 0;
    this.world.soldiersFlame.visible = true;
    this.world.braziers.forEach((b, i) => { b.lit = i <= cp && (cont || i === 0); });
    this.checkpoint = cp;
    this.endT = -1;
    this.set({ ending: null, tags: taken.length, line: null, card: null, banner: "" });
    if (cont) this.play(true);
    else { this.set({ phase: "intro" }); this.audio.setMood("moor"); }
  }
  /** Leaves the title or intro and hands over control. */
  play(fresh = false) {
    if (fresh || this.ui.phase === "intro") {
      this.respawn();
      this.fade.value = 0;
      if (!this.checkpoint) this.say("wake", 1.4);
    }
    this.set({ phase: "play" });
    this.input.enabled = true;
    this.input.reset();
    if (!this.ui.pad) this.input.capture();
    this.audio.resume();
  }
  pause() {
    if (this.ui.phase !== "play") return;
    this.input.enabled = false;
    this.input.reset();
    this.set({ phase: "pause" });
    this.audio.suspend();
    if (document.pointerLockElement) document.exitPointerLock();
  }
  quit() {
    this.input.enabled = false;
    this.audio.resume();
    this.audio.setMood("none");
    this.lines = [];
    this.boss.state = "hidden";
    this.place(0);
    this.set({ phase: "title", boss: null, line: null, prompt: "", canContinue: !!localStorage.getItem(SAVE) });
  }
  choose(e: "snuff" | "carry") {
    this.world.soldiersFlame.visible = e === "carry";
    this.audio.play(e === "snuff" ? "blow" : "ignite");
    this.wax = e === "carry" ? 100 : 0;
    this.me.a.mats.wax.value = e === "carry" ? 1 : 0;
    try { localStorage.removeItem(SAVE); } catch { /* storage may be blocked */ }
    this.set({ phase: "end", ending: e, prompt: "" });
  }
  private save() {
    try {
      localStorage.setItem(SAVE, JSON.stringify({ cp: this.checkpoint, cleared: this.cleared, tags: this.world.tags.flatMap((g, i) => (g.taken ? [i] : [])) }));
    } catch { /* storage may be blocked */ }
  }
  private place(cp: number) {
    const b = this.world.braziers[cp].pos;
    this.me.pos.set(b.x + (cp === 2 ? 1.6 : 1.4), 0, b.z + (cp ? 1.4 : 1.8));
    this.me.pos.y = groundY(this.me.pos.x, this.me.pos.z);
    this.me.vel.set(0, 0, 0);
    this.me.yaw = this.yaw = Math.PI;
    this.pitch = 0.14;
  }
  private respawn() {
    this.place(this.checkpoint);
    Object.assign(this, { state: "move", move: null, queued: null, stam: 100, wax: this.said.has("curse") ? 40 : 0, burning: false, oil: 3, target: null, cine: null, deadT: 0, shake: 0, stop: 0 });
    this.me.hp = 100;
    this.me.melt = 0;
    this.me.play(null);
    this.spawnFoes(this.checkpoint);
    const B = this.boss;
    B.state = "hidden"; B.hp = BOSS_HP; B.phase = 1; B.melt = 0; B.cool = 1; B.move = undefined;
    B.play(null);
    B.a.mats.heat.value = 0;
    B.a.flames.forEach((f) => { f.visible = true; });
    B.pos.set(ARENA.x, 0, ARENA.z - 5);
    B.yaw = 0;
    this.world.bossDoor.box.on = false;
    this.clearHazards();
    this.fadeTo = 1;
    this.audio.setMood("moor");
    this.set({ boss: null, hp: 100, stam: 100 });
  }
  private spawnFoes(cp: number) {
    for (const f of this.foes) this.scene.remove(f.a.rig.root);
    this.foes = [];
    const add = (kind: FoeKind, x: number, z: number, zone: number, wake = 11) => {
      if (zone < cp || (zone === 1 && this.cleared)) return;
      const seed = this.foes.length + 1, a = kind === "tallow" ? makeTallowman(seed) : kind === "creeper" ? makeCreeper(seed) : makeSnuffer();
      const f = new Foe(a, this.scene, kind, new THREE.Vector3(x, groundY(x, z), z), zone, wake);
      f.scale = kind === "tallow" ? 0.95 + (seed % 4) * 0.05 : 1;
      f.yaw = Math.random() * 6;
      this.foes.push(f);
    };
    // the forest road
    add("tallow", 1.2, -17, 0, 9); add("tallow", 3.6, -31, 0); add("tallow", 0.4, -34, 0); add("creeper", -2, -36, 0, 13);
    add("creeper", -3, -47, 0, 14); add("creeper", -1, -49, 0, 14); add("tallow", 0.6, -53, 0, 12);
    // Carrow yard
    add("tallow", -6, -82, 1, 15); add("tallow", 6, -84, 1, 15); add("creeper", 13, -90, 1, 18); add("creeper", -14, -88, 1, 18);
    add("tallow", 3, -96, 1, 16); add("snuffer", -3, -99, 1, 17);
    // the dipping hall
    add("tallow", 2.5, -115, 1.5, 10); add("creeper", -3, -121, 1.5, 12); add("creeper", 3, -124, 1.5, 12); add("snuffer", 0, -132, 1.5, 13);
  }
  private say(key: string, delay = 0) {
    if (this.said.has(key)) return;
    this.said.add(key);
    this.lines = [...LINES[key]];
    this.lineT = delay;
  }
  private banner(text: string) { this.bannerT = 3.6; this.set({ banner: text }); }

  // ---- combat ----
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private chest = (b: Body) => this.v.copy(b.pos).setY(b.pos.y + b.a.height * 0.6 * b.scale);

  private strike(b: Body, base: number, push: number, poise: number) {
    const dmg = base * (this.burning ? 1.5 : 1) * (0.92 + Math.random() * 0.16);
    const at = this.chest(b).clone(), dir = this.w.copy(b.pos).sub(this.me.pos).setY(0).normalize();
    const big = base > 25;
    b.hp -= dmg;
    b.flash = 1;
    this.stop = big ? 0.1 : 0.055;
    this.shake = Math.max(this.shake, big ? 0.5 : 0.24);
    this.audio.play("hit", big ? 1.2 : 0.9);
    at.addScaledVector(dir, -b.radius);
    if (b === this.boss) at.y = this.me.pos.y + 1.5;
    this.fx.emit(at, { n: big ? 26 : 15, color: 0xe8cf9a, speed: 5.5, dir, up: 1.4, size: 0.07, grav: 13, life: 0.7, power: 0.9 });
    this.fx.emit(at, { n: big ? 18 : 9, color: this.burning ? AMBER : TEAL, speed: 6, dir, size: 0.05, life: 0.35, power: 5, stretch: 1.6 });
    if (!this.burning) this.wax = Math.min(100, this.wax + dmg * 0.36);
    if (this.wax >= 40) this.say("curse", 0.8);
    if (b instanceof Foe) {
      b.vel.addScaledVector(dir, push * (b.kind === "snuffer" ? 0.25 : 1));
      if (b.state === "idle") b.state = "chase";
      b.poise += poise * (this.burning ? 1.5 : 1);
      if (b.hp <= 0) this.kill(b);
      else if (b.poise >= FOES[b.kind].poise) {
        b.poise = 0; b.state = "stagger"; b.move = null; b.cool = 0.9;
        b.play(HURT.map(([t, p, e]) => [t * 1.6, p, e]));
      }
    } else if (b.hp <= 0) this.killBoss();
  }
  private kill(f: Foe) {
    f.state = "dead"; f.move = null; f.clip = null;
    f.a.flames.forEach((x) => { x.visible = false; });
    this.audio.play("die", f.kind === "creeper" ? 0.6 : 1);
    this.fx.emit(this.chest(f), { n: 26, color: 0xd8bd88, speed: 3.4, up: 2, size: 0.1, grav: 11, life: 1, spread: 0.3, power: 0.7 });
    this.fx.emit(this.chest(f), { n: 12, color: AMBER, speed: 0.6, up: 1.8, size: 0.05, life: 1.6, spread: 0.3, power: 4 });
    if (this.target === f) this.target = this.pick(9);
  }
  private wound(dmg: number, from: THREE.Vector3, push: number, dot = false) {
    if (this.me.hp <= 0 || this.boss.state === "dead" || this.cine) return;
    if (!dot && ((this.state === "dodge" && this.me.t < 0.4) || (this.state === "hurt" && this.me.t < 0.45))) return;
    this.me.hp -= dmg;
    this.hurtFx.value = Math.max(this.hurtFx.value, dot ? 0.4 : 1);
    if (!dot) {
      this.me.flash = 0.6;
      this.shake = 0.7;
      this.stop = 0.07;
      this.audio.play("hurt");
      this.wax = this.burning ? this.wax : Math.min(100, this.wax + dmg * 0.5);
      this.fx.emit(this.chest(this.me), { n: 16, color: 0x8a1c10, speed: 4, up: 1.5, size: 0.06, grav: 12, power: 1.2 });
      this.w.copy(this.me.pos).sub(from).setY(0).normalize();
      this.me.vel.copy(this.w).multiplyScalar(push);
      this.state = "hurt"; this.move = null; this.queued = null;
      this.me.play(HURT);
    }
    if (this.me.hp <= 0) {
      this.me.hp = 0; this.state = "dead"; this.burning = false; this.deadT = 0; this.target = null;
      this.me.play([[0, {}], [0.7, { cy: 0.5, tx: 0.7, hx: 0.5, st: 0.25 }, "out"], [1.5, { cy: 0.72, tx: 1.25, hx: 0.6, wy: 0, wz: 0.4, pit: -0.4, st: 0.3 }]]);
      this.audio.play("bell");
      this.lines = [];
      this.set({ phase: "dead", line: null, prompt: "" });
      this.input.enabled = false;
    }
  }
  private inArc(a: Body, b: Body, reach: number, arc: number) {
    const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d = Math.hypot(dx, dz) - b.radius;
    return d < reach && (d < a.radius * 0.6 || Math.abs(wrap(Math.atan2(dx, dz) - a.yaw)) < arc);
  }
  private alive(): Body[] {
    const l: Body[] = this.foes.filter((f) => f.state !== "dead");
    if (this.boss.state === "idle" || this.boss.state === "attack") l.push(this.boss);
    return l;
  }
  /** Best lock-on candidate: near, and close to where the camera is looking. */
  private pick(range: number): Body | null {
    let best: Body | null = null, score = 1e9;
    for (const b of this.alive()) {
      const dx = b.pos.x - this.me.pos.x, dz = b.pos.z - this.me.pos.z, d = Math.hypot(dx, dz);
      if (d > (b === this.boss ? 40 : range)) continue;
      const s = d + Math.abs(wrap(Math.atan2(dx, dz) - this.yaw)) * 5;
      if (s < score) { score = s; best = b; }
    }
    return best;
  }

  // ---- the player ----
  private tryStart(q: "light" | "heavy" | "dodge", dir: THREE.Vector3) {
    if (this.stam < 4) return false;
    const m = this.me, prev = this.state;
    if (q === "dodge") {
      this.state = "dodge"; this.move = null; this.combo = 0;
      this.stam -= 21; this.stamWait = 0.55;
      if (dir.lengthSq() > 0.05) this.dodgeDir.copy(dir).normalize();
      else this.dodgeDir.set(-Math.sin(m.yaw), 0, -Math.cos(m.yaw));
      if (dir.lengthSq() > 0.05 && !this.target) m.yaw = Math.atan2(dir.x, dir.z);
      m.play(DODGE);
      this.audio.play("dodge");
      return true;
    }
    this.combo = q === "light" ? (prev === "attack" && this.move && LIGHT.includes(this.move) ? (this.combo + 1) % 3 : 0) : 0;
    this.move = q === "light" ? LIGHT[this.combo] : HEAVY;
    this.state = "attack"; this.charge = 0; this.sounded = false;
    this.struck.clear();
    this.stam -= this.move.cost!; this.stamWait = 0.6;
    // Turn into the swing: the lock target, else a near foe ahead, else the stick.
    const aim = this.target ?? this.alive().filter((b) => b.pos.distanceTo(m.pos) < 3.6 + b.radius && Math.abs(wrap(Math.atan2(b.pos.x - m.pos.x, b.pos.z - m.pos.z) - (dir.lengthSq() > 0.05 ? Math.atan2(dir.x, dir.z) : m.yaw))) < 1.1)
      .sort((a, b) => a.pos.distanceTo(m.pos) - b.pos.distanceTo(m.pos))[0];
    if (aim) m.yaw = Math.atan2(aim.pos.x - m.pos.x, aim.pos.z - m.pos.z);
    else if (dir.lengthSq() > 0.05) m.yaw = Math.atan2(dir.x, dir.z);
    m.play(this.move.keys);
    return true;
  }

  private player(dt: number) {
    const m = this.me, I = this.input, mv = I.move();
    const fwd = this.v.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const dir = this.w.set(fwd.x * mv.y - fwd.z * mv.x, 0, fwd.z * mv.y + fwd.x * mv.x).clone();
    m.t += dt;
    if (this.state === "dead" || this.cine) { m.vel.multiplyScalar(Math.exp(-8 * dt)); return; }

    for (const q of ["light", "heavy", "dodge"] as const) if (I.hit(q)) { this.queued = q; this.queueT = 0.38; }
    this.queueT -= dt;
    if (this.queueT < 0) this.queued = null;
    if (I.hit("lock")) this.target = this.target ? null : this.pick(17);
    if (this.target && (this.target.hp <= 0 || this.target.pos.distanceTo(m.pos) > 26)) this.target = null;

    const free = this.state === "move" || (this.state === "attack" && m.t > (this.move?.cancel ?? 0)) || (this.state === "dodge" && m.t > 0.42) || (this.state === "hurt" && m.t > 0.3);
    if (free && this.queued) { if (this.tryStart(this.queued, dir)) this.queued = null; }
    else if (this.queued === "dodge" && this.state === "attack" && m.t < 0.12 && this.tryStart("dodge", dir)) this.queued = null;

    if (free && this.state !== "attack" && I.hit("heal") && this.oil > 0 && m.hp < 100) {
      this.state = "heal"; this.sounded = false; m.play(HEAL);
    }
    if (free && I.hit("burn")) {
      if (this.burning) this.burning = false;
      else if (this.wax >= 40) {
        this.state = "ignite"; this.sounded = false; m.play(IGNITE);
      }
    }

    let speed = 0;
    if (this.state === "move") {
      const sprint = I.isHeld("sprint") && mv.y !== 0 && this.stam > 1 && dir.lengthSq() > 0.1;
      speed = dir.length() * (sprint ? 6.4 : this.target ? 3.5 : 4.3) * (this.burning ? 1.1 : 1);
      if (sprint) { this.stam -= 13 * dt; this.stamWait = 0.35; }
      const face = this.target && !sprint ? Math.atan2(this.target.pos.x - m.pos.x, this.target.pos.z - m.pos.z) : dir.lengthSq() > 0.02 ? Math.atan2(dir.x, dir.z) : m.yaw;
      m.yaw = turn(m.yaw, face, 11 * dt);
      const k = 1 - Math.exp(-12 * dt);
      if (dir.lengthSq() > 0) dir.normalize();
      m.vel.x += (dir.x * speed - m.vel.x) * k;
      m.vel.z += (dir.z * speed - m.vel.z) * k;
      this.stepAcc += speed * dt;
      if (this.stepAcc > (sprint ? 1.7 : 1.25)) { this.stepAcc = 0; this.audio.play("step", sprint ? 1.6 : 1); }
      m.animate(dt, this.now, m.a.base, sprint ? 1 : 0);
    } else {
      if (this.state === "attack" && this.move) {
        const mo = this.move;
        if (mo === HEAVY && m.t >= CHARGE_AT && this.charge < 0.9 && I.isHeld("heavy") && !this.sounded) {
          m.t = CHARGE_AT;
          this.charge += dt;
          if (Math.random() < 0.6) this.fx.emit(m.a.mid.getWorldPosition(new THREE.Vector3()), { n: 1, color: this.burning ? AMBER : TEAL, speed: 0.8, up: 0.8, size: 0.06, life: 0.5, power: 4 });
        }
        if (!this.sounded && m.t > mo.soundAt!) { this.sounded = true; this.audio.play(mo.sound!); }
        const st = mo.step!, on = m.t > st[0] && m.t < st[1] ? st[2] / (st[1] - st[0]) : 0;
        // Do not slide through whatever is being hit.
        const blocked = this.alive().some((b) => this.inArc(m, b, 0.75, 0.8));
        m.vel.set(Math.sin(m.yaw), 0, Math.cos(m.yaw)).multiplyScalar(blocked ? 0 : on);
        const h = mo.hit!;
        if (m.t > h.t0 && m.t < h.t1) for (const b of this.alive()) if (!this.struck.has(b) && this.inArc(m, b, h.reach, h.arc)) {
          this.struck.add(b);
          this.strike(b, h.dmg * (1 + this.charge * 0.9), h.push, h.poise * (1 + this.charge));
        }
        if (m.t > mo.dur) this.idle();
      } else if (this.state === "dodge") {
        const k = m.t < 0.42 ? 8.6 * (1 - (m.t / 0.42) ** 2 * 0.75) : 0;
        m.vel.copy(this.dodgeDir).multiplyScalar(k);
        if (m.t > 0.52) this.idle();
      } else if (this.state === "heal") {
        m.vel.multiplyScalar(Math.exp(-10 * dt));
        if (!this.sounded && m.t > 0.6) {
          this.sounded = true; this.oil--; m.hp = Math.min(100, m.hp + 48);
          this.audio.play("heal");
          this.fx.emit(this.chest(m), { n: 26, color: TEAL, speed: 0.8, up: 1.6, size: 0.06, life: 1, spread: 0.35, power: 3 });
        }
        if (m.t > 1.1) this.idle();
      } else if (this.state === "ignite") {
        m.vel.set(0, 0, 0);
        if (!this.sounded && m.t > 0.42) {
          this.sounded = true; this.burning = true; this.shake = 0.6;
          this.audio.play("ignite");
          this.fx.emit(this.chest(m), { n: 70, color: AMBER, speed: 6, up: 1, size: 0.11, life: 0.7, power: 5 });
          for (const b of this.alive()) if (b.pos.distanceTo(m.pos) < 3.4 + b.radius) this.strike(b, 14, 7, 40);
        }
        if (m.t > 0.72) this.idle();
      } else if (this.state === "hurt") {
        m.vel.multiplyScalar(Math.exp(-7 * dt));
        if (m.t > 0.42) this.idle();
      }
    }

    this.stamWait -= dt;
    if (this.stamWait <= 0) this.stam += 42 * dt;
    this.stam = clamp(this.stam, 0, 100);
    if (this.burning) {
      this.wax -= 7.5 * dt;
      // The flame feeds on her, but never quite takes the last of it.
      m.hp = Math.max(1, m.hp - 1.6 * dt);
      if (this.wax <= 0) { this.wax = 0; this.burning = false; this.audio.play("blow"); }
      if (Math.random() < dt * 34) this.fx.emit(this.chest(m), { n: 1, color: AMBER, speed: 0.6, up: 1.7, size: 0.07, life: 0.8, spread: 0.3, power: 4 });
    }
  }
  private idle() { this.state = "move"; this.move = null; this.me.play(null); }

  // ---- the dead ----
  private foe(f: Foe, dt: number) {
    const D = FOES[f.kind], p = this.me.pos, dx = p.x - f.pos.x, dz = p.z - f.pos.z, d = Math.hypot(dx, dz), to = Math.atan2(dx, dz);
    f.t += dt;
    if (f.state === "dead") {
      f.vel.multiplyScalar(Math.exp(-5 * dt));
      f.melt = Math.min(1, f.melt + dt * 1.5);
      f.a.mats.heat.value = Math.max(0, 0.4 - f.melt * 0.4);
      f.animate(dt, this.now, f.a.base);
      return;
    }
    f.poise = Math.max(0, f.poise - dt * 7);
    f.cool -= dt;
    let vx = 0, vz = 0;
    if (f.state === "idle") {
      if (d < f.wake && this.ui.phase === "play") {
        f.state = "chase";
        for (const o of this.foes) if (o.state === "idle" && o.zone === f.zone && o.pos.distanceTo(f.pos) < 5) o.state = "chase";
        if (f.kind === "snuffer") this.audio.play("bell", 0.8);
        this.say("firstDead", 0.2);
      }
    } else if (f.state === "chase") {
      f.yaw = turn(f.yaw, to, (f.kind === "snuffer" ? 2.4 : 4.5) * dt);
      const busy = this.foes.filter((o) => o.state === "attack").length;
      if (d < D.range + 0.2 && f.cool <= 0 && busy < 2 && this.state !== "dead" && Math.abs(wrap(to - f.yaw)) < 0.6) {
        f.state = "attack"; f.struck = f.sounded = false;
        f.move = D.moves[D.moves.length > 1 && (d > 1.6 ? Math.random() < 0.6 : Math.random() < 0.3) ? 1 : 0];
        f.play(f.move.keys);
      } else {
        // Close in, or circle just out of reach while waiting for a turn.
        const want = f.cool > 0 || busy >= 2 ? D.range + 0.9 : D.range * 0.7, k = clamp((d - want) * 1.5, -0.5, 1), side = Math.abs(d - want) < 1.2 ? 0.45 * f.side : 0;
        const s = D.speed * (this.boss.phase === 2 && f.zone > 3 ? 1.2 : 1);
        vx = ((dx / d) * k - (dz / d) * side) * s;
        vz = ((dz / d) * k + (dx / d) * side) * s;
        for (const o of this.foes) if (o !== f && o.state !== "dead") {
          const ox = f.pos.x - o.pos.x, oz = f.pos.z - o.pos.z, od = Math.hypot(ox, oz) || 1;
          if (od < 1.2) { vx += (ox / od) * (1.2 - od) * 3; vz += (oz / od) * (1.2 - od) * 3; }
        }
      }
    } else if (f.state === "attack" && f.move) {
      const mo = f.move, h = mo.hit!, st = mo.step!;
      if (f.t < mo.track!) f.yaw = turn(f.yaw, to, 5 * dt);
      if (!f.sounded && f.t > mo.soundAt!) { f.sounded = true; this.audio.play(mo.sound!, 0.8); }
      if (f.t > st[0] && f.t < st[1] && d > f.radius + 0.65) {
        const s = st[2] / (st[1] - st[0]);
        vx = Math.sin(f.yaw) * s; vz = Math.cos(f.yaw) * s;
      }
      if (!f.struck && f.t > h.t0 && f.t < h.t1 && this.inArc(f, this.me, h.reach, h.arc)) { f.struck = true; this.wound(h.dmg, f.pos, h.push); }
      if (f.t > mo.dur) { f.state = "chase"; f.move = null; f.cool = 0.7 + Math.random() * 1.5; f.side *= -1; f.play(null); }
    } else if (f.state === "stagger" && f.t > 0.7) { f.state = "chase"; f.play(null); }
    const k = 1 - Math.exp(-(f.state === "attack" ? 20 : 7) * dt);
    f.vel.x += (vx - f.vel.x) * k;
    f.vel.z += (vz - f.vel.z) * k;
    this.advance(f, dt);
    f.animate(dt, this.now, f.a.base);
  }
  private advance(b: Body, dt: number) {
    b.pos.x += b.vel.x * dt;
    b.pos.z += b.vel.z * dt;
    this.world.collide(b.pos, b.radius);
    b.pos.y = damp(b.pos.y, groundY(b.pos.x, b.pos.z), 18, dt);
  }

  // ---- the Chandler ----
  private bossTick(dt: number) {
    const B = this.boss, p = this.me.pos;
    B.a.rig.root.visible = B.pos.distanceTo(p) < 75;
    if (B.state === "hidden") {
      if (this.ui.phase === "play" && p.z < ARENA.z + ARENA.r - 4) {
        B.state = "wait";
        this.world.bossDoor.box.on = true;
        this.cine = { t: 0, dur: 5.2, kind: "boss" };
        this.audio.setMood("none");
        this.said.delete("boss");
        this.target = null;
      }
      B.t += dt;
      B.vel.set(0, 0, 0);
      // Kneeling at work, back turned.
      B.animate(dt, this.now, { ...B.a.base, cy: 1.15, tx: 0.85, hx: 0.3, pit: -0.1, wy: 0, ly: -0.3 });
      B.a.rig.root.rotation.y = B.yaw = Math.PI;
      return;
    }
    B.t += dt;
    if (B.state === "wait") {
      const c = this.cine;
      if (c) {
        const k = clamp((c.t - 1.4) / 1.6, 0, 1);
        B.yaw = Math.PI * (1 - k * k * (3 - 2 * k));
        const s = 1 - k;
        B.vel.set(0, 0, 0);
        B.animate(dt, this.now, { ...B.a.base, cy: lerp(B.a.base.cy, 1.15, s) - (c.t > 3.2 ? 0.3 : 0), tx: lerp(B.a.base.tx, 0.85, s) - (c.t > 3.2 ? 0.45 : 0), hx: c.t > 3.2 ? -0.3 : 0.2, lx: c.t > 3.2 ? 1.9 : 0.95, ly: c.t > 3.2 ? 1.2 : 0 });
        if (c.t > 0.8) this.say("boss");
        if (c.t > 3.25 && !B.struck) { B.struck = true; this.audio.play("roar"); this.shake = 0.9; this.set({ boss: B.hp }); this.banner("The Chandler"); this.audio.setMood("boss"); }
      } else { B.state = "idle"; B.struck = false; B.cool = 0.6; }
      return;
    }
    if (B.state === "dead") {
      B.melt = clamp((B.t - 1.6) / 4, 0, 0.92);
      B.vel.set(0, 0, 0);
      B.a.mats.heat.value = Math.max(0, 1.2 - B.t * 0.3);
      if (Math.random() < 0.5) this.fx.emit(this.chest(B), { n: 2, color: AMBER, speed: 1.5, up: 2.4, size: 0.12, life: 1.6, spread: 1.2, power: 4 });
      B.animate(dt, this.now, B.a.base);
      return;
    }
    const dx = p.x - B.pos.x, dz = p.z - B.pos.z, d = Math.hypot(dx, dz), to = Math.atan2(dx, dz), fast = B.phase === 2 ? 1.16 : 1;
    if (B.phase === 1 && B.hp < BOSS_HP * 0.52 && B.state === "idle") {
      B.phase = 2;
      this.say("phase2");
      this.audio.setMood("boss2");
      this.audio.play("roar");
      this.start("rings");
      this.shake = 1;
      for (const s of [-1, 1]) this.summon(s * 9);
    }
    B.a.mats.heat.value = damp(B.a.mats.heat.value, B.move === "rings" ? 1 : B.phase === 2 ? 0.28 : 0, 3, dt);
    let vx = 0, vz = 0;
    if (B.state === "idle") {
      B.cool -= dt;
      B.yaw = turn(B.yaw, to, 2.1 * fast * dt);
      if (d > 4.4) { const s = 2.5 * fast; vx = (dx / d) * s; vz = (dz / d) * s; }
      if (B.cool <= 0 && this.state !== "dead") {
        const opt: BossMove[] = d > 9 ? (B.phase === 2 ? ["rush", "rush", "fling"] : ["fling", "rush"]) : d > 5.4 ? ["slam", "fling", "sweep"] : ["sweep", "claw", "slam", "claw"];
        if (B.phase === 2 && d < 12) opt.push("rings");
        const list = opt.filter((o) => o !== B.last);
        this.start(list[Math.floor(Math.random() * list.length)]);
      }
    } else if (B.move) {
      const mo = BOSS[B.move], h = mo.hit, st = mo.step;
      B.t += dt * (fast - 1);
      if (B.t < mo.track!) B.yaw = turn(B.yaw, to, 2.6 * dt);
      if (mo.soundAt && !this.bossSound && B.t > mo.soundAt) { this.bossSound = true; this.audio.play(mo.sound!, 1.3); }
      if (st && B.t > st[0] && B.t < st[1] && (d > 2.6 || B.move === "rush")) { const s = st[2] / (st[1] - st[0]); vx = Math.sin(B.yaw) * s; vz = Math.cos(B.yaw) * s; }
      if (h && !B.struck && B.t > h.t0 && B.t < h.t1 && this.inArc(B, this.me, h.reach, h.arc)) { B.struck = true; this.wound(h.dmg, B.pos, h.push); }
      this.bossEvents(B.move, d, to);
      if (B.t > mo.dur) {
        const chain = B.move === "sweep" && d < 7 && Math.random() < (B.phase === 2 ? 0.75 : 0.35);
        B.last = B.move;
        if (chain) this.start("back");
        else { B.state = "idle"; B.move = undefined; B.cool = (B.phase === 2 ? 0.35 : 0.8) + Math.random() * 0.7; B.play(null); }
      }
    }
    const k = 1 - Math.exp(-(B.state === "attack" ? 14 : 4) * dt);
    B.vel.x += (vx - B.vel.x) * k;
    B.vel.z += (vz - B.vel.z) * k;
    this.advance(B, dt);
    B.animate(dt, this.now, B.a.base);
  }
  private bossSound = false;
  private start(m: BossMove) {
    const B = this.boss;
    B.state = "attack"; B.move = m; B.struck = false; B.step = 0; this.bossSound = false;
    B.play(BOSS[m].keys);
    if (m === "slam") this.mark(this.ahead(5.2), 2.9, 1.25);
  }
  private ahead(d: number) {
    const B = this.boss;
    return new THREE.Vector3(B.pos.x + Math.sin(B.yaw) * d, 0.04, B.pos.z + Math.cos(B.yaw) * d);
  }
  private bossEvents(m: BossMove, d: number, to: number) {
    const B = this.boss;
    if (m === "slam") {
      const last = this.marks[this.marks.length - 1];
      if (B.step === 0 && last) last.mesh.position.copy(this.ahead(5.2));
      if (B.step === 0 && B.t > 1.27) {
        B.step = 1;
        const c = this.ahead(5.2);
        this.audio.play("slam"); this.shake = 1.1;
        this.fx.emit(c, { n: 60, color: 0xffa040, speed: 8, up: 4, size: 0.13, grav: 14, life: 0.9, spread: 0.8, power: 3 });
        if (c.distanceTo(this.me.pos) < 3.1) this.wound(34, c, 9);
        this.pool(c, 2.1, B.phase === 2 ? 7 : 4);
        if (B.phase === 2) this.ring(c, 13);
      }
    } else if (m === "fling" && B.step === 0 && B.t > 0.95) {
      B.step = 1;
      const from = B.a.tip.getWorldPosition(new THREE.Vector3()), n = B.phase === 2 ? 7 : 5, T = 1.05;
      for (let i = 0; i < n; i++) {
        const lead = i === 0 ? 0 : 1.2 + Math.random() * 3.4, a = Math.random() * 6.28;
        const end = this.me.pos.clone().addScaledVector(this.me.vel, i === 1 ? 0.6 : 0.15).add(this.w.set(Math.cos(a) * lead, 0, Math.sin(a) * lead));
        const time = T + i * 0.07, v = end.clone().sub(from).divideScalar(time);
        v.y = (0 - from.y + 9 * time * time) / time;
        const mesh = new THREE.Mesh(this.globGeo, this.globMat);
        mesh.castShadow = false;
        this.scene.add(mesh);
        this.globs.push({ mesh, p: from.clone(), v });
        this.mark(end.setY(0.04), 1.25, time);
      }
      this.audio.play("splash");
    } else if (m === "rings") {
      if (B.step < 3 && B.t > 1.2 + B.step * 0.85) {
        B.step++;
        this.ring(B.pos, 24);
        this.audio.play("ignite"); this.shake = 0.7;
      }
    } else if (m === "rush" && B.t > 0.8 && B.t < 1.4) {
      this.fx.emit(B.pos, { n: 3, color: AMBER, speed: 2, up: 1.5, size: 0.14, life: 0.7, spread: 1, power: 3 });
      if (B.phase === 2 && B.t > 0.9 + B.step * 0.17 && B.step < 3) { B.step++; this.pool(B.pos.clone().setY(0.04), 1.3, 5); }
    }
    void d; void to;
  }
  private summon(dx: number) {
    const x = ARENA.x + dx, z = ARENA.z + 8, f = new Foe(makeTallowman(this.foes.length + 9), this.scene, "tallow", new THREE.Vector3(x, 0, z), 4, 40);
    f.hp = 40; f.cool = 2.5;
    this.foes.push(f);
    this.fx.emit(new THREE.Vector3(x, 0.8, z), { n: 40, color: AMBER, speed: 3, up: 2, size: 0.1, life: 1, power: 4 });
  }
  private killBoss() {
    const B = this.boss;
    B.state = "dead"; B.move = undefined; B.hp = 0;
    B.play([[0, {}], [0.6, { tx: -0.35, hx: -0.5, lx: 1.7, ly: 1.7, wx: -1.4, wy: 1.2, pit: 0.9 }, "out"], [2, { cy: 1.3, tx: 0.9, hx: 0.4, ly: -0.4, wy: 0, pit: -0.3 }]]);
    this.stop = 0.22; this.shake = 1.4;
    this.audio.play("roar"); this.audio.play("slam");
    this.audio.setMood("none");
    this.cine = { t: 0, dur: 6.5, kind: "kill" };
    this.target = null; this.burning = false;
    this.clearHazards();
    for (const f of this.foes) if (f.state !== "dead") this.kill(f);
    this.said.delete("bossDead");
    this.say("bossDead", 1.4);
    this.endT = 0;
    this.set({ boss: null });
  }

  // ---- hazards ----
  private globGeo = new THREE.SphereGeometry(0.24, 10, 8);
  private globMat = new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(0xffa040).multiplyScalar(2.4) });
  private poolMat = (() => {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const e = uv().sub(0.5).length().mul(2);
    m.colorNode = color(0xff7a20).mul(smoothstep(0.2, 1, e).mul(1.6).add(0.55));
    m.opacityNode = smoothstep(1, 0.85, e).mul(0.85);
    return m;
  })();
  private markMat = (() => {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const e = uv().sub(0.5).length().mul(2);
    m.colorNode = color(0xff5a18).mul(1.6);
    m.opacityNode = smoothstep(1, 0.96, e).mul(smoothstep(0.82, 0.95, e).add(0.16));
    return m;
  })();
  private flat(mat: THREE.Material, at: THREE.Vector3, r: number) {
    const m = new THREE.Mesh(this.planeGeo, mat);
    m.position.set(at.x, 0.045, at.z);
    m.scale.setScalar(r * 2);
    this.scene.add(m);
    return m;
  }
  private planeGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private ringGeo = (() => { const g = new THREE.TorusGeometry(1, 0.02, 5, 90); g.rotateX(Math.PI / 2); return g; })();
  private pool(at: THREE.Vector3, r: number, life: number) { this.pools.push({ mesh: this.flat(this.poolMat, at, r), life, r }); }
  private mark(at: THREE.Vector3, r: number, dur: number) { this.marks.push({ mesh: this.flat(this.markMat, at, r), t: 0, dur }); }
  private ring(at: THREE.Vector3, max: number) {
    const g = new THREE.Group() as unknown as THREE.Mesh;
    g.add(new THREE.Mesh(this.ringGeo, this.globMat));
    for (let i = 0; i < 44; i++) {
      const f = new THREE.Mesh(flameGeo, flames.amber), a = (i / 44) * 6.283;
      f.position.set(Math.cos(a), 0, Math.sin(a));
      g.add(f);
    }
    g.position.set(at.x, 0.05, at.z);
    this.scene.add(g);
    this.rings.push({ mesh: g, r: 1.2, hit: false, at: g.position, max });
  }
  private clearHazards() {
    for (const l of [this.globs, this.pools, this.rings, this.marks]) { for (const h of l) this.scene.remove(h.mesh); l.length = 0; }
  }
  private hazards(dt: number) {
    const p = this.me.pos;
    const cull = <T extends { mesh: THREE.Object3D }>(l: T[], dead: (x: T) => boolean) => {
      for (let i = l.length - 1; i >= 0; i--) if (dead(l[i])) { this.scene.remove(l[i].mesh); l.splice(i, 1); }
    };
    cull(this.marks, (m) => (m.t += dt) > m.dur);
    cull(this.globs, (g) => {
      g.v.y -= 18 * dt;
      g.p.addScaledVector(g.v, dt);
      g.mesh.position.copy(g.p);
      if (Math.random() < 0.4) this.fx.emit(g.p, { n: 1, color: AMBER, speed: 0.4, size: 0.1, life: 0.4, power: 3 });
      if (g.p.y > 0.1) return false;
      this.audio.play("splash", 0.7);
      this.fx.emit(g.p, { n: 14, color: 0xffa040, speed: 4, up: 2.5, size: 0.09, grav: 13, life: 0.6, power: 3 });
      if (Math.hypot(g.p.x - p.x, g.p.z - p.z) < 1.3) this.wound(16, g.p, 4);
      this.pool(g.p, 1.15, 4.5);
      return true;
    });
    cull(this.pools, (q) => {
      q.life -= dt;
      q.mesh.scale.setScalar(q.r * 2 * clamp(q.life * 2, 0, 1));
      if (this.state !== "dodge" && Math.hypot(q.mesh.position.x - p.x, q.mesh.position.z - p.z) < q.r * 0.9) this.wound(13 * dt, q.mesh.position, 0, true);
      return q.life <= 0;
    });
    cull(this.rings, (r) => {
      r.r += dt * 8.5;
      r.mesh.scale.set(r.r, 1, r.r);
      const s = 0.42;
      r.mesh.children.forEach((c, i) => { if (i) c.scale.set(s / r.r, s, s / r.r); });
      const d = Math.hypot(r.at.x - p.x, r.at.z - p.z);
      if (!r.hit && Math.abs(d - r.r) < 0.4) {
        // Dodging through counts as clearing the ring.
        if (this.state === "dodge" && this.me.t < 0.45) r.hit = true;
        else { r.hit = true; this.wound(21, r.at, 5); }
      }
      return r.r > r.max;
    });
  }

  // ---- story, interaction, camera ----
  private narrative(dt: number) {
    const p = this.me.pos, W = this.world, I = this.input;
    if (this.lineT > 0) this.lineT -= dt;
    else if (this.lines.length) {
      const l = this.lines.shift()!;
      this.lineT = 1.5 + l.text.length * 0.052;
      this.set({ line: l });
    } else this.set({ line: null });
    if (this.bannerT > 0 && (this.bannerT -= dt) <= 0) this.set({ banner: "" });
    if (this.cardT > 0 && (this.cardT -= dt) <= 0) this.set({ card: null });
    if (this.ui.phase !== "play") return;

    if (p.z < -68) this.say("yard", 0.4);
    if (p.z < YARD_END - 3) this.say("hall", 0.3);
    if (!this.cleared && p.z < -68 && !this.foes.some((f) => f.zone === 1 && f.state !== "dead")) {
      this.cleared = true; W.yardGate.open = 1;
      this.audio.play("gate"); this.shake = 0.4;
      this.say("yardClear", 0.6);
      this.save();
    }
    const inFight = this.foes.some((f) => (f.state === "chase" || f.state === "attack") && f.pos.distanceTo(p) < 20);
    if (this.boss.state === "hidden") this.audio.setMood((inFight ? "fight" : "moor") as Mood);

    let prompt = "";
    const b = W.braziers.findIndex((x) => Math.hypot(x.pos.x - p.x, x.pos.z - p.z) < 1.9), g = W.tags.findIndex((x) => !x.taken && Math.hypot(x.pos.x - p.x, x.pos.z - p.z) < 1.9);
    if (this.endT >= 0 && !this.cine) prompt = "";
    else if (g >= 0) {
      prompt = "Take the lamp tag";
      if (I.hit("interact")) {
        W.tags[g].taken = true;
        const n = W.tags.filter((x) => x.taken).length;
        this.audio.play("tag");
        this.cardT = 8;
        this.fx.emit(W.tags[g].pos, { n: 24, color: TEAL, speed: 1, up: 1, size: 0.05, life: 1.2, power: 3 });
        this.set({ card: TAGS[g], tags: n });
        this.save();
      }
    } else if (b >= 0 && !inFight) {
      const rest = this.checkpoint === b && this.me.hp > 99 && this.oil === 3;
      if (!rest || !W.braziers[b].lit) {
        prompt = W.braziers[b].lit ? "Rest at the lamp" : "Light the lamp";
        if (I.hit("interact")) {
          if (!W.braziers[b].lit) this.banner(W.braziers[b].name);
          W.braziers[b].lit = true;
          this.checkpoint = Math.max(this.checkpoint, b);
          this.me.hp = 100; this.oil = 3;
          this.audio.play("bell");
          this.fx.emit(W.braziers[b].pos, { n: 40, color: TEAL, speed: 1.6, up: 2.2, size: 0.08, life: 1.2, power: 4 });
          this.save();
        }
      }
    }
    this.set({ prompt });
  }

  private look = new THREE.Vector3();
  private want = new THREE.Vector3();
  private camera(dt: number) {
    const c = this.cam, p = this.me.pos, B = this.boss;
    if (this.ui.phase === "title" || this.ui.phase === "intro") {
      const t = this.now * 0.05;
      c.position.set(Math.sin(t) * 2.2 + 1.2, 1.9 + Math.sin(t * 1.7) * 0.25, -6 + Math.cos(t) * 1.5);
      c.lookAt(this.look.set(-0.6, 5.2, -64));
      return;
    }
    if (this.cine) {
      this.cine.t += dt;
      const { t, dur, kind } = this.cine;
      if (kind === "boss") {
        const k = clamp(t / dur, 0, 1);
        this.want.set(ARENA.x + lerp(5.5, 2.6, k), lerp(1, 2.1, k), B.pos.z + lerp(8, 8.8, k));
        this.look.set(B.pos.x, lerp(2.6, 3.7, clamp(t - 1.4, 0, 1)), B.pos.z);
      } else {
        const a = 0.6 + t * 0.13;
        this.want.set(B.pos.x + Math.sin(a) * 8, 2.4, B.pos.z + Math.cos(a) * 8);
        this.look.set(B.pos.x, lerp(3, 1, clamp(t / 5, 0, 1)), B.pos.z);
      }
      c.position.copy(this.want);
      c.lookAt(this.look);
      if (t > dur) { this.cine = null; this.yaw = Math.atan2(B.pos.x - p.x, B.pos.z - p.z); }
    } else {
      const s = this.settings.sens;
      this.yaw -= this.input.lookX * s;
      this.pitch = clamp(this.pitch + this.input.lookY * s, -0.35, 1.1);
      if (this.target) {
        const dx = this.target.pos.x - p.x, dz = this.target.pos.z - p.z, d = Math.hypot(dx, dz);
        this.yaw += wrap(Math.atan2(dx, dz) - this.yaw) * (1 - Math.exp(-7 * dt));
        this.pitch = damp(this.pitch, this.target === B ? clamp(0.02 + d * 0.004, 0, 0.12) : 0.2, 4, dt);
      }
      const near = B.state === "idle" || B.state === "attack", far = near ? 6 : 4.3;
      this.look.set(p.x, p.y + (near ? 1.75 : 1.5), p.z);
      const back = this.want.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
      const room = this.world.clear(this.look, back, far);
      this.dist = room < this.dist ? room : damp(this.dist, room, 4, dt);
      // Offset to the right shoulder so Ilse never hides what is ahead.
      const off = 0.42 * clamp(this.dist / 4, 0, 1);
      c.position.copy(this.look).addScaledVector(back, this.dist);
      c.position.x -= Math.cos(this.yaw) * off;
      c.position.z += Math.sin(this.yaw) * off;
      this.look.addScaledVector(back, -3);
      this.look.x -= Math.cos(this.yaw) * off;
      this.look.z += Math.sin(this.yaw) * off;
      if (near && this.target === B) this.look.y += 0.75;
      c.lookAt(this.look);
    }
    this.shake = Math.max(0, this.shake - dt * 2.4);
    if (this.settings.shake && this.shake > 0) {
      const k = this.shake * this.shake * 0.13, n = this.now * 47;
      c.position.x += Math.sin(n) * k; c.position.y += Math.sin(n * 1.31 + 1) * k;
      c.rotation.z += Math.sin(n * 0.9 + 2) * k * 0.25;
    }
  }

  // ---- frame ----
  step(raw: number) {
    const ph = this.ui.phase;
    if (ph === "pause" || ph === "loading") return;
    this.input.poll(raw);
    if (this.input.usingPad !== this.ui.pad) this.set({ pad: this.input.usingPad });
    if (ph === "play" && this.input.hit("pause")) { this.pause(); this.input.endFrame(); return; }
    // Hit-stop: the world nearly freezes for a few frames on impact.
    this.stop -= raw;
    const dt = this.stop > 0 ? raw * 0.06 : raw;
    this.now += dt;
    const m = this.me, live = ph === "play" || ph === "dead";
    if (live) {
      this.player(dt);
      this.advance(m, dt);
      if (this.boss.state !== "hidden" && this.boss.state !== "dead") {
        const dx = m.pos.x - this.boss.pos.x, dz = m.pos.z - this.boss.pos.z, d = Math.hypot(dx, dz), r = 1.35;
        if (d < r && d > 0.01) { m.pos.x = this.boss.pos.x + (dx / d) * r; m.pos.z = this.boss.pos.z + (dz / d) * r; }
      }
      for (const f of this.foes) if (f.pos.distanceTo(m.pos) < 48) this.foe(f, dt); else f.a.rig.root.visible = false;
      for (const f of this.foes) f.a.rig.root.visible = f.pos.distanceTo(m.pos) < 48 && f.melt < 1;
      this.bossTick(dt);
      this.hazards(dt);
    }
    if (!live || this.state !== "move" || this.cine) m.animate(dt, this.now, m.a.base);
    if (ph === "title" || ph === "intro") m.a.rig.root.visible = false;
    else m.a.rig.root.visible = !(this.cine?.kind === "boss") && (this.cine !== null || this.dist > 1.1);
    m.a.rig.root.updateMatrixWorld(true);

    const h = this.move?.hit;
    if (this.state === "attack" && h && m.t > h.t0 - 0.05 && m.t < h.t1 + 0.04)
      this.trail.push(m.a.mid.getWorldPosition(new THREE.Vector3()), m.a.tip.getWorldPosition(new THREE.Vector3()));
    this.trail.update(dt, this.burning ? AMBER : 0x9fe8dc, this.burning ? 2.6 : 1.1);
    m.a.mats.wax.value = damp(m.a.mats.wax.value, this.burning || this.ui.ending === "carry" ? 1 : (this.wax / 100) * 0.35, 5, dt);
    m.a.mid.getWorldPosition(this.lamp.position);
    this.lamp.color.set(this.burning ? AMBER : TEAL);
    this.lamp.intensity = m.a.rig.root.visible ? (this.burning ? 20 : 3.2) + Math.sin(this.now * 13) * 0.8 : 0;

    if (Math.random() < raw * 38) {
      this.v.set(this.cam.position.x + (Math.random() - 0.5) * 18, this.cam.position.y + Math.random() * 5 - 0.5, this.cam.position.z + (Math.random() - 0.5) * 18);
      const hot = this.cam.position.z < -66;
      this.fx.emit(this.v, { n: 1, color: hot && Math.random() < 0.5 ? AMBER : 0x8fe0c0, speed: 0.4, up: hot ? 0.35 : -0.25, size: 0.022, life: 4, drag: 0.1, power: hot ? 3 : 0.8 });
    }
    this.narrative(dt);
    this.camera(raw);
    this.world.update(raw, this.now, ph === "title" || ph === "intro" ? this.look.set(0, 0, -10) : m.pos);
    this.fx.update(dt, this.cam);

    if (ph === "dead") {
      this.deadT += raw;
      if (this.deadT > 2.6) this.fadeTo = 0;
      if (this.deadT > 4) { this.respawn(); this.fade.value = 0; this.set({ phase: "play" }); this.input.enabled = true; this.input.reset(); }
    }
    if (this.endT >= 0 && ph === "play") {
      this.endT += raw;
      if (this.endT > 12) {
        this.audio.setMood("ending");
        this.input.enabled = false; this.input.reset();
        this.set({ phase: "choice", prompt: "" });
        if (document.pointerLockElement) document.exitPointerLock();
      }
    }
    this.fade.value = damp(this.fade.value, this.fadeTo, 2.4, raw);
    this.hurtFx.value = damp(this.hurtFx.value, m.hp < 28 && live ? 0.35 : 0, 4, raw);
    this.burnFx.value = damp(this.burnFx.value, this.burning ? 1 : 0, 5, raw);
    this.set({
      hp: Math.ceil(m.hp), stam: Math.round(this.stam), wax: Math.round(this.wax), burning: this.burning, oil: this.oil, lock: !!this.target,
      boss: this.boss.state === "idle" || this.boss.state === "attack" ? Math.max(0, Math.round(this.boss.hp)) : this.ui.boss,
    });
    this.input.endFrame();
  }
  render() { this.pipeline.render(); }
  private loop = (ms: number) => {
    // Light mode is capped at 30 FPS.
    if (this.settings.light && ms - this.last < 31) return;
    const raw = Math.min(0.05, (ms - this.last) / 1000 || 0.016);
    this.last = ms;
    this.frames++;
    this.frameT += raw;
    if (this.frameT > 1) { this.set({ fps: Math.round(this.frames / this.frameT) }); this.adapt(); this.frames = this.frameT = 0; }
    this.step(raw);
    this.render();
  };
}
