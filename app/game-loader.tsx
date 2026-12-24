"use client";

import dynamic from "next/dynamic";

// The game needs WebGPU/WebGL and Web Audio, so it only ever runs in the browser.
const GameView = dynamic(() => import("./game-view"), {
  ssr: false,
  loading: () => <div className="screen"><p className="loading">Raising the moor</p></div>,
});

export default function GameLoader() {
  return <GameView />;
}
