"use client";

import { useEffect, useRef, useState } from "react";
import { Game, type Settings, type Ui } from "@/game/game";
import { ENDINGS, INTRO, TAG_NOTE } from "@/game/story";

const DEFAULTS: Settings = { volume: 0.8, sens: 1, shake: true, light: false };
const KEY = "tallow-settings";

function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, shake: !matchMedia("(prefers-reduced-motion: reduce)").matches, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

const CONTROLS: [string, string, string][] = [
  ["Move", "W A S D", "Left stick"],
  ["Look", "Mouse", "Right stick"],
  ["Light attack", "Left click", "RB"],
  ["Heavy attack, hold to charge", "Right click", "RT"],
  ["Dodge", "Space", "B"],
  ["Sprint", "Shift", "L3"],
  ["Lock on", "Q", "R3"],
  ["Drink lamp oil", "R", "X"],
  ["Burn the wax", "F", "Y"],
  ["Interact", "E", "A"],
];

/** Shows pages of prose one at a time; click, Enter or Space moves on. */
function Pages({ pages, onDone, last }: { pages: string[]; onDone: () => void; last: string }) {
  const [i, setI] = useState(0);
  const next = () => (i < pages.length - 1 ? setI(i + 1) : onDone());
  return (
    <div className="screen black">
      <p key={i} className="prose">{pages[i]}</p>
      <div className="row">
        <button autoFocus key={`b${i}`} onClick={next}>{i < pages.length - 1 ? "Continue" : last}</button>
        {i < pages.length - 1 && <button className="quiet" onClick={onDone}>Skip</button>}
      </div>
    </div>
  );
}

function Options({ s, change }: { s: Settings; change: (s: Settings) => void }) {
  return (
    <div className="options">
      <label>Volume<input type="range" min={0} max={1} step={0.05} value={s.volume} onChange={(e) => change({ ...s, volume: +e.target.value })} /></label>
      <label>Look speed<input type="range" min={0.3} max={2.5} step={0.1} value={s.sens} onChange={(e) => change({ ...s, sens: +e.target.value })} /></label>
      <label>Camera shake<input type="checkbox" checked={s.shake} onChange={(e) => change({ ...s, shake: e.target.checked })} /></label>
      <label>Light graphics, 30 FPS<input type="checkbox" checked={s.light} onChange={(e) => change({ ...s, light: e.target.checked })} /></label>
    </div>
  );
}

function Controls({ pad }: { pad: boolean }) {
  return (
    <dl className="controls">
      {CONTROLS.map(([what, key, btn]) => <div key={what}><dt>{what}</dt><dd>{pad ? btn : key}</dd></div>)}
    </dl>
  );
}

export default function GameView() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const [ui, setUi] = useState<Ui | null>(null);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<"" | "options" | "controls">("");
  const [settings, setSettings] = useState<Settings>(loadSettings);

  useEffect(() => {
    // Start on the next tick, so React's development double-mount never opens two GPU devices.
    let g: Game | null = null, el: HTMLCanvasElement | null = null;
    const id = setTimeout(() => {
      // A fresh canvas per mount: a GPU context cannot be taken over by a second renderer.
      const host = canvas.current!;
      el = host.cloneNode() as HTMLCanvasElement;
      host.after(el);
      host.hidden = true;
      g = new Game(el, setUi, loadSettings());
      game.current = g;
      g.init().catch((e: unknown) => {
        console.error(e);
        setError("This browser could not start 3D graphics. Turn on hardware acceleration, or try a current version of Chrome, Edge or Firefox.");
      });
    });
    return () => { clearTimeout(id); g?.dispose(); el?.remove(); game.current = null; };
  }, []);

  const change = (s: Settings) => {
    setSettings(s);
    game.current?.applySettings(s);
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage may be blocked */ }
  };
  const go = (f: (g: Game) => void) => { setPanel(""); if (game.current) f(game.current); };
  const p = ui?.phase ?? "loading";
  const hud = ui && (p === "play" || p === "dead" || p === "pause");

  return (
    <main className="game">
      <canvas ref={canvas} className="stage" />

      {hud && (
        <div className="hud">
          <div className="vitals">
            <div className="bar hp" role="meter" aria-label="Health" aria-valuemin={0} aria-valuemax={100} aria-valuenow={ui.hp}><i style={{ transform: `scaleX(${ui.hp / 100})` }} /></div>
            <div className="bar stam" role="meter" aria-label="Stamina" aria-valuemin={0} aria-valuemax={100} aria-valuenow={ui.stam}><i style={{ transform: `scaleX(${ui.stam / 100})` }} /></div>
            <div className={`bar wax ${ui.burning ? "lit" : ui.wax >= 40 ? "ready" : ""}`} role="meter" aria-label="Wax" aria-valuemin={0} aria-valuemax={100} aria-valuenow={ui.wax}><i style={{ transform: `scaleX(${ui.wax / 100})` }} /></div>
            <p className="hint">{ui.burning ? "Burning" : ui.wax >= 40 ? `${ui.pad ? "Y" : "F"} to burn` : ""}</p>
          </div>
          <div className="oil" aria-label={`${ui.oil} flasks of lamp oil`}>
            {[0, 1, 2].map((i) => <span key={i} className={i < ui.oil ? "full" : ""} />)}
            <b>{ui.pad ? "X" : "R"}</b>
          </div>
          {ui.lock && <span className="lock" />}
          {ui.banner && <h2 key={ui.banner} className="banner">{ui.banner}</h2>}
          {ui.boss !== null && (
            <div className="boss">
              <p>The Chandler</p>
              <div className="bar" role="meter" aria-label="The Chandler" aria-valuemin={0} aria-valuemax={ui.bossMax} aria-valuenow={ui.boss}><i style={{ transform: `scaleX(${ui.boss / ui.bossMax})` }} /></div>
            </div>
          )}
          {ui.card && <aside className="card"><h3>{ui.card.name}</h3><p>{ui.card.text}</p><small>{ui.tags} of 4 names</small></aside>}
          {ui.prompt && <p className="prompt"><b>{ui.pad ? "A" : "E"}</b>{ui.prompt}</p>}
          {ui.line && <p className="line" aria-live="polite"><b>{ui.line.who}</b>{ui.line.text}</p>}
          {p === "dead" && <h2 className="died">Your light is out</h2>}
        </div>
      )}

      {p === "loading" && !error && <div className="screen black"><p className="loading">Raising the moor</p></div>}
      {error && <div className="screen black"><p className="prose">{error}</p></div>}

      {ui && p === "title" && (
        <div className="screen title">
          <h1>Tallow</h1>
          <p className="sub">Chapter One: The Last Watch</p>
          {panel === "options" ? <Options s={settings} change={change} /> : panel === "controls" ? <Controls pad={ui.pad} /> : (
            <nav>
              {ui.canContinue && <button autoFocus onClick={() => go((g) => g.begin(true))}>Continue</button>}
              <button autoFocus={!ui.canContinue} onClick={() => go((g) => g.begin(false))}>New watch</button>
              <button onClick={() => setPanel("controls")}>Controls</button>
              <button onClick={() => setPanel("options")}>Settings</button>
            </nav>
          )}
          {panel && <button className="quiet" onClick={() => setPanel("")}>Back</button>}
          <p className="foot">Keyboard and mouse or gamepad. Best with headphones. {ui.backend}</p>
        </div>
      )}

      {p === "intro" && <Pages pages={INTRO} last="Wake" onDone={() => go((g) => g.play())} />}

      {ui && p === "pause" && (
        <div className="screen pause">
          <h2>Paused</h2>
          <div className="cols"><Options s={settings} change={change} /><Controls pad={ui.pad} /></div>
          <div className="row">
            <button autoFocus onClick={() => go((g) => g.play())}>Resume</button>
            <button className="quiet" onClick={() => go((g) => g.quit())}>Leave to title</button>
          </div>
          <p className="foot">{ui.backend}, {ui.fps} FPS</p>
        </div>
      )}

      {p === "choice" && (
        <div className="screen choice">
          <p className="prose">Thirty-nine candles are still burning along the wall. Every one of them has turned to look at her.</p>
          <div className="row">
            <button onClick={() => go((g) => g.choose("snuff"))}>Put them out</button>
            <button onClick={() => go((g) => g.choose("carry"))}>Carry the flame</button>
          </div>
        </div>
      )}

      {ui && p === "end" && ui.ending && (
        <Pages pages={[...ENDINGS[ui.ending], TAG_NOTE(ui.tags), "End of Chapter One."]} last="Return to title" onDone={() => go((g) => g.quit())} />
      )}
    </main>
  );
}
