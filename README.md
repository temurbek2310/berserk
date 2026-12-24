# Tallow

An original dark fantasy action game for the browser. Chapter One: The Last Watch.

Built with Next.js and Three.js (WebGPU, falling back to WebGL 2). Every model, texture, animation, sound and piece of music is generated in code.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Where things are

- `app/`: page shell, menus and HUD
- `game/game.ts`: main loop, player, enemies, boss, camera, story triggers
- `game/moves.ts`: attack timing, damage and enemy stats (start here for balance)
- `game/characters.ts`, `game/rig.ts`: character models and animation
- `game/world.ts`: level, lighting, sky, collision
- `game/audio.ts`: score and sound effects
- `game/story.ts`: all written text

Set `NEXT_PUBLIC_PLAYTEST=1` to expose the running game as `window.tallow` for testing.
