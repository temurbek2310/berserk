<h1 align="center">Tallow</h1>

<p align="center">An original dark fantasy action game that runs in the browser. Chapter One: The Last Watch.</p>

<p align="center"><b><a href="https://berserk-roan.vercel.app">Open the live site</a></b></p>

<p align="center"><a href="https://berserk-roan.vercel.app"><img src="docs/preview.jpg" width="100%" alt="Tallow title screen: a moonlit red forest beside dark water"></a></p>

Fort Carrow kept forty lamps burning in the red wood, so the dead could find their way out of it. On the longest night of the year, a stranger came asking to buy tallow. Three nights later, Ilse Corrow woke in the pit.

Every model, texture, animation, sound and piece of music is generated in code.

## Controls

Play with a keyboard and mouse or a gamepad. Headphones recommended.

| Action | Keyboard and mouse | Gamepad |
|---|---|---|
| Move | W A S D | Left stick |
| Look | Mouse | Right stick |
| Light attack | Left click | RB |
| Heavy attack, hold to charge | Right click | RT |
| Dodge | Space | B |
| Sprint | Shift | L3 |
| Lock on | Q | R3 |
| Drink lamp oil | R | X |
| Burn the wax | F | Y |
| Interact | E | A |

## Tech stack

Next.js 16, React 19, TypeScript and Three.js. It draws with WebGPU and falls back to WebGL 2.

## Run locally

```bash
git clone https://github.com/temurbek2310/berserk.git
cd berserk
npm install
npm run dev
```

Open http://localhost:3000. Set `NEXT_PUBLIC_PLAYTEST=1` to expose the running game as `window.tallow` for testing.

## Project structure

| Path | What it holds |
|---|---|
| `app/` | Page, menus and on-screen display |
| `game/game.ts` | Main loop, player, enemies, boss, camera and story triggers |
| `game/moves.ts` | Attack timing, damage and enemy stats. Start here for balance |
| `game/characters.ts`, `game/rig.ts` | Character models and animation |
| `game/world.ts` | Level, lighting, sky and collision |
| `game/audio.ts` | Music and sound effects |
| `game/story.ts` | All written text |
