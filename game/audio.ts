/**
 * Everything you hear is synthesised here; there are no audio files.
 * The score is original: a slow lament for the moor, and a 7-beat ritual for the Chandler.
 */
export type Mood = "none" | "moor" | "fight" | "boss" | "boss2" | "ending";

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

// Chords as MIDI notes, one per bar.
const MOOR = [[38, 45, 53], [34, 41, 50], [31, 43, 50], [33, 40, 52]];
const LAMENT: (number | 0)[] = [
  69, 0, 0, 65, 0, 64, 0, 0,  62, 0, 0, 0, 65, 0, 0, 0,
  67, 0, 0, 62, 0, 58, 0, 0,  61, 0, 0, 0, 0, 0, 0, 0,
];
const BOSS = [[38, 45, 50], [39, 46, 51], [36, 43, 51], [37, 44, 52]];
const RITUAL = [38, 38, 50, 38, 45, 38, 51];

export class GameAudio {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private music!: GainNode;
  private sfx!: GainNode;
  private verb!: ConvolverNode;
  private noise!: AudioBuffer;
  private mood: Mood = "none";
  private step = 0;
  private next = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  volume = 0.8;

  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const c = (this.ctx = new AudioContext());
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.connect(c.destination);
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(comp);
    this.music = c.createGain();
    this.music.gain.value = 0.55;
    this.music.connect(this.master);
    this.sfx = c.createGain();
    this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);

    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    const ir = c.createBuffer(2, c.sampleRate * 3.2, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3.2;
    }
    this.verb = c.createConvolver();
    this.verb.buffer = ir;
    const wet = c.createGain();
    wet.gain.value = 0.5;
    this.verb.connect(wet).connect(this.master);
    this.wind();
    this.next = c.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 60);
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }
  suspend() { void this.ctx?.suspend(); }
  resume() { void this.ctx?.resume(); }
  dispose() { if (this.timer) clearInterval(this.timer); void this.ctx?.close(); this.ctx = null; }

  setMood(m: Mood) {
    if (m === this.mood) return;
    const wasBoss = this.mood.startsWith("boss");
    this.mood = m;
    if (wasBoss !== m.startsWith("boss")) {
      this.step = 0;
      if (this.ctx) this.next = this.ctx.currentTime + 0.25;
    }
  }

  private wind() {
    const c = this.ctx!;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = "bandpass"; f.frequency.value = 320; f.Q.value = 1.6;
    const g = c.createGain();
    g.gain.value = 0.05;
    const lfo = c.createOscillator(), lg = c.createGain();
    lfo.frequency.value = 0.07; lg.gain.value = 170;
    lfo.connect(lg).connect(f.frequency);
    const l2 = c.createOscillator(), g2 = c.createGain();
    l2.frequency.value = 0.11; g2.gain.value = 0.025;
    l2.connect(g2).connect(g.gain);
    s.connect(f).connect(g).connect(this.master);
    s.start(); lfo.start(); l2.start();
  }

  private schedule() {
    const c = this.ctx;
    if (!c || c.state !== "running") return;
    // After a stall (hidden tab) skip ahead instead of playing a burst of old notes.
    if (this.next < c.currentTime - 0.3) this.next = c.currentTime + 0.05;
    while (this.next < c.currentTime + 0.25) {
      this.next += this.playStep(this.next);
      this.step++;
    }
  }

  private playStep(t: number): number {
    const m = this.mood, s = this.step;
    if (m === "none") return 0.3;
    if (m.startsWith("boss")) {
      const d = m === "boss2" ? 0.2 : 0.235;
      const beat = s % 14, bar = Math.floor(s / 14) % 4, ch = BOSS[bar];
      this.pluck(RITUAL[s % 7] + (bar === 3 ? 1 : 0), t, 0.32, 0.17);
      if (beat === 0) {
        this.choir(ch.map((n) => n + 12), t, d * 14, m === "boss2" ? 0.075 : 0.055);
        this.strings(ch[0], t, d * 14, 0.13);
      }
      if ([0, 3, 7, 10, 12].includes(beat)) this.drum(t, beat === 0 || beat === 7 ? 1 : 0.6);
      if (m === "boss2" && s % 2) this.tick(t, 0.05);
      if (beat === 0 && bar % 2 === 0) this.bell(ch[2] + 12, t, 0.09);
      return d;
    }
    const d = m === "fight" ? 0.3 : 0.44;
    const i = s % 32, bar = Math.floor(i / 8), ch = MOOR[bar];
    if (i % 8 === 0) ch.forEach((n, k) => this.strings(n, t + k * 0.05, d * 8.6, k ? 0.05 : 0.1));
    const note = LAMENT[i];
    if (note && (m === "ending" || Math.floor(s / 32) % 2 === 1)) {
      if (m === "fight") this.strings(note, t, d * 2.5, 0.05);
      else this.bell(note, t, m === "ending" ? 0.12 : 0.07);
    }
    if (m === "ending" && i % 8 === 0) this.choir(ch.map((n) => n + 12), t, d * 8, 0.05);
    if (m === "fight") {
      if (i % 8 === 0 || i % 8 === 3 || i % 8 === 6) this.drum(t, i % 8 ? 0.55 : 0.9);
      this.pluck(ch[0] + (i % 4 === 2 ? 12 : 0), t, 0.2, 0.1);
    }
    return d;
  }

  // ---- instruments ----
  private env(t: number, a: number, peak: number, d: number, out: AudioNode, wet = 0.6) {
    const c = this.ctx!, g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    g.connect(out);
    if (wet) { const w = c.createGain(); w.gain.value = wet; g.connect(w).connect(this.verb); }
    return g;
  }
  private osc(type: OscillatorType, f: number, t: number, d: number, to: AudioNode, det = 0) {
    const o = this.ctx!.createOscillator();
    o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = det;
    o.connect(to); o.start(t); o.stop(t + d + 0.05);
    return o;
  }
  private strings(n: number, t: number, d: number, v: number) {
    const f = this.ctx!.createBiquadFilter();
    f.type = "lowpass"; f.Q.value = 0.8;
    f.frequency.setValueAtTime(220, t);
    f.frequency.linearRampToValueAtTime(900, t + d * 0.45);
    f.frequency.linearRampToValueAtTime(240, t + d);
    f.connect(this.env(t, d * 0.3, v, d, this.music));
    this.osc("sawtooth", hz(n), t, d, f, -7);
    this.osc("sawtooth", hz(n), t, d, f, 6);
  }
  private choir(ns: number[], t: number, d: number, v: number) {
    const e = this.env(t, d * 0.25, v, d, this.music, 1);
    for (const [f, q] of [[480, 6], [900, 8], [2500, 9]]) {
      const b = this.ctx!.createBiquadFilter();
      b.type = "bandpass"; b.frequency.value = f; b.Q.value = q;
      b.connect(e);
      ns.forEach((n, i) => this.osc("sawtooth", hz(n), t, d, b, i * 9 - 8));
    }
  }
  private pluck(n: number, t: number, d: number, v: number) {
    const f = this.ctx!.createBiquadFilter();
    f.type = "lowpass"; f.Q.value = 4;
    f.frequency.setValueAtTime(1100, t);
    f.frequency.exponentialRampToValueAtTime(140, t + d);
    f.connect(this.env(t, 0.008, v, d, this.music, 0.25));
    this.osc("sawtooth", hz(n), t, d, f);
    this.osc("square", hz(n - 12), t, d, f, 5);
  }
  private bell(n: number, t: number, v: number, out: AudioNode = this.music) {
    [[1, 1], [2.76, 0.45], [5.4, 0.2], [0.5, 0.5]].forEach(([r, a], i) =>
      this.osc("sine", hz(n) * r, t, 3 - i * 0.6, this.env(t, 0.004, v * a, 3 - i * 0.6, out, 1)));
  }
  private drum(t: number, v: number) {
    const o = this.osc("sine", 120, t, 0.55, this.env(t, 0.004, v * 0.5, 0.55, this.music, 0.5));
    o.frequency.exponentialRampToValueAtTime(38, t + 0.16);
    this.burst(t, 0.09, 500, "lowpass", v * 0.22, this.music);
  }
  private tick(t: number, v: number) { this.burst(t, 0.05, 5200, "highpass", v, this.music); }
  private burst(t: number, d: number, f: number, type: BiquadFilterType, v: number, out: AudioNode, f2 = f, q = 0.8) {
    const c = this.ctx!, s = c.createBufferSource(), b = c.createBiquadFilter();
    s.buffer = this.noise;
    b.type = type; b.Q.value = q;
    b.frequency.setValueAtTime(f, t);
    b.frequency.exponentialRampToValueAtTime(f2, t + d);
    s.connect(b).connect(this.env(t, d * 0.12, v, d, out, 0.3));
    s.start(t, Math.random()); s.stop(t + d + 0.05);
  }

  // ---- effects ----
  play(name: "swing" | "heavy" | "hit" | "hurt" | "step" | "dodge" | "ignite" | "heal" | "bell" | "roar" | "slam" | "splash" | "die" | "gate" | "blow" | "tag", v = 1) {
    const c = this.ctx;
    if (!c || c.state !== "running") return;
    const t = c.currentTime, S = this.sfx, r = 0.9 + Math.random() * 0.2;
    const tone = (type: OscillatorType, a: number, b: number, d: number, g: number, wet = 0.3) =>
      this.osc(type, a * r, t, d, this.env(t, 0.006, g * v, d, S, wet)).frequency.exponentialRampToValueAtTime(b * r, t + d);
    switch (name) {
      case "swing": this.burst(t, 0.22, 500 * r, "bandpass", 0.5 * v, S, 1900, 1.4); break;
      case "heavy": this.burst(t, 0.4, 240 * r, "bandpass", 0.8 * v, S, 1300, 1.2); break;
      case "hit":
        tone("sine", 170, 45, 0.18, 0.8); this.burst(t, 0.13, 1500 * r, "lowpass", 0.8 * v, S, 260);
        tone("triangle", 1900, 900, 0.09, 0.12); break;
      case "hurt": tone("sawtooth", 190, 70, 0.3, 0.25); this.burst(t, 0.2, 700, "lowpass", 0.7 * v, S, 120); break;
      case "step": this.burst(t, 0.08, 420 * r, "lowpass", 0.16 * v, S, 130); break;
      case "dodge": this.burst(t, 0.28, 900, "bandpass", 0.3 * v, S, 260); break;
      case "ignite": this.burst(t, 0.9, 200, "bandpass", 1 * v, S, 2600, 0.7); tone("sawtooth", 55, 140, 0.8, 0.3, 0.8); break;
      case "heal": this.burst(t, 0.6, 1800, "bandpass", 0.16 * v, S, 500, 3); this.bell(74, t + 0.12, 0.12 * v, S); break;
      case "bell": this.bell(50, t, 0.4 * v, S); this.bell(57, t, 0.16 * v, S); break;
      case "tag": this.bell(81, t, 0.14 * v, S); this.bell(76, t + 0.18, 0.1 * v, S); break;
      case "roar":
        tone("sawtooth", 95, 42, 1.5, 0.45, 1); tone("sawtooth", 143, 60, 1.3, 0.25, 1);
        this.burst(t, 1.4, 900, "bandpass", 0.5 * v, S, 220, 2); break;
      case "slam": tone("sine", 90, 26, 0.7, 1.1); this.burst(t, 0.5, 900, "lowpass", 1 * v, S, 70); break;
      case "splash": this.burst(t, 0.35, 1100 * r, "lowpass", 0.5 * v, S, 180, 3); break;
      case "die": tone("sawtooth", 210, 48, 0.9, 0.18, 0.9); this.burst(t, 0.8, 1200, "lowpass", 0.4 * v, S, 100, 3); break;
      case "gate": this.burst(t, 1.8, 160, "bandpass", 0.9 * v, S, 90, 3); tone("sawtooth", 46, 36, 1.8, 0.3); break;
      case "blow": this.burst(t, 0.7, 2200, "bandpass", 0.35 * v, S, 400); break;
    }
  }
}
