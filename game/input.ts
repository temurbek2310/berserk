export type Action =
  | "light" | "heavy" | "dodge" | "lock" | "heal" | "interact" | "burn" | "sprint" | "pause";

const KEYS: Record<string, Action> = {
  Space: "dodge", KeyQ: "lock", KeyR: "heal", KeyE: "interact", KeyF: "burn",
  ShiftLeft: "sprint", ShiftRight: "sprint", KeyJ: "light", KeyK: "heavy", KeyP: "pause",
};
// Standard gamepad mapping: index -> action
const PAD: Record<number, Action> = {
  0: "interact", 1: "dodge", 2: "heal", 3: "burn", 5: "light", 7: "heavy", 9: "pause", 10: "sprint", 11: "lock",
};

/** Keyboard, mouse and gamepad folded into one set of held / just-pressed actions. */
export class Input {
  private keys = new Set<string>();
  private held = new Set<Action>();
  private pressed = new Set<Action>();
  private padHeld = new Set<Action>();
  private stick = { x: 0, y: 0 };
  lookX = 0;
  lookY = 0;
  enabled = false;
  usingPad = false;
  private abort = new AbortController();

  constructor(private canvas: HTMLElement) {
    const o = { signal: this.abort.signal };
    addEventListener("keydown", (e) => {
      if (!this.enabled) return;
      if (["Space", "ArrowUp", "ArrowDown", "Tab"].includes(e.code)) e.preventDefault();
      this.usingPad = false;
      if (e.repeat) return;
      this.keys.add(e.code);
      const a = KEYS[e.code];
      if (a) this.down(a);
    }, o);
    addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
      const a = KEYS[e.code];
      if (a) this.held.delete(a);
    }, o);
    canvas.addEventListener("mousedown", (e) => {
      if (!this.enabled) return;
      this.usingPad = false;
      if (document.pointerLockElement !== canvas) this.capture();
      this.down(e.button === 0 ? "light" : e.button === 2 ? "heavy" : "lock");
    }, o);
    addEventListener("mouseup", (e) => {
      this.held.delete(e.button === 0 ? "light" : e.button === 2 ? "heavy" : "lock");
    }, o);
    addEventListener("mousemove", (e) => {
      if (!this.enabled || document.pointerLockElement !== canvas) return;
      this.lookX += e.movementX * 0.0022;
      this.lookY += e.movementY * 0.0022;
    }, o);
    canvas.addEventListener("contextmenu", (e) => e.preventDefault(), o);
    addEventListener("blur", () => this.reset(), o);
  }

  capture() {
    // Older browsers return undefined; newer ones reject if the user just pressed Escape.
    const p = this.canvas.requestPointerLock?.() as Promise<void> | undefined;
    p?.catch?.(() => {});
  }

  private down(a: Action) {
    this.held.add(a);
    this.pressed.add(a);
  }

  reset() {
    this.keys.clear();
    this.held.clear();
    this.pressed.clear();
    this.padHeld.clear();
    this.lookX = this.lookY = 0;
  }

  poll(dt: number) {
    this.stick.x = this.stick.y = 0;
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === "standard");
    if (!pad) return;
    const dz = (v: number) => (Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);
    this.stick.x = dz(pad.axes[0]);
    this.stick.y = -dz(pad.axes[1]);
    const lx = dz(pad.axes[2]), ly = dz(pad.axes[3]);
    this.lookX += lx * Math.abs(lx) * 3.4 * dt;
    this.lookY += ly * Math.abs(ly) * 2.2 * dt;
    if (this.stick.x || this.stick.y || lx || ly) this.usingPad = true;
    for (const [i, a] of Object.entries(PAD)) {
      const on = pad.buttons[+i]?.pressed;
      if (on && !this.padHeld.has(a)) {
        this.padHeld.add(a);
        this.pressed.add(a);
        this.usingPad = true;
      } else if (!on) this.padHeld.delete(a);
    }
  }

  move() {
    const k = (...c: string[]) => (c.some((x) => this.keys.has(x)) ? 1 : 0);
    let x = k("KeyD", "ArrowRight") - k("KeyA", "ArrowLeft") + this.stick.x;
    let y = k("KeyW", "ArrowUp") - k("KeyS", "ArrowDown") + this.stick.y;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    return { x, y };
  }

  isHeld(a: Action) { return this.held.has(a) || this.padHeld.has(a); }
  hit(a: Action) { return this.pressed.has(a); }
  /** Call once per simulated frame, after everything has read the input. */
  endFrame() { this.pressed.clear(); this.lookX = this.lookY = 0; }
  dispose() { this.abort.abort(); }
}
