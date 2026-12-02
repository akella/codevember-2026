# 23-magma

A spiral garden in pixel art: a stone ramp winding down round an empty middle, a stream along it, palms, ferns and
blossom trees on its banks. Once every three turns a slug of lava comes down the stream, burns everything it passes,
and a turn behind it the green grows back; a fox runs ahead of it along the wall. The view pulls away and down for
ever, in a seamless 48 second loop. Drawn in three.js WebGPU (TSL) and turned into pixel art pixel by pixel: materials
write a palette ramp and a light value, not a colour; nine samples vote on each art pixel; dither lives on the
surfaces, fractal so it keeps its size as the spiral shrinks.

Published (the build's pages): **`index.html`**, the loop (`src/pixel-helix/`); **`notes.html`**, how it works
(written in `tools/notes/page.html`, built by `python3 tools/notes/build.py`, figures in `public/notes/`; the loader's pixel word is written into `index.html` by `python3 tools/loader.py`, and `?loader` keeps it up); and the takes on the way to it: **`descent.html`**,
folds descending a lava staircase, the five directions **`planet`**, **`folds`**, **`torus`**, **`star`**,
**`convection`**, and **`river`**, **`rafts`**, **`web`**, **`channel`** (the first take, below) and a few sketches.

    npx vite --port 5323
    # http://localhost:5323/?rec=1024  ->  Cmd+Shift+S records exactly one loop into output/ (mp4)

The Blender version of the helix (`helix.html`, Botaniq plants, and `blender/helix.py` for the Cycles stills) stays
local: Botaniq's licence covers renders, not shipping its meshes. The fox is "Low poly fox by PixelMannen (Animated)" by
tomkranis (Sketchfab, CC BY 4.0). After ink-studio (Shapeshift Labs) and Rune Skovbo Johansen's Dither3D.

## First take: the channel

A close-up of lava running down a rock channel, in WebGPU (raw, no three.js renderer), now `channel.html`.

`npm run dev` (or `npx vite --port 5323`), then `node tools/shot.mjs out.png 1080x1920` for a headless still
(`SET='{"gain":3}'` changes look values, `EYE=x,y,z,tx,ty,tz` the camera, `PROBE=1` prints depth/temperature/strain rows).

## How it is made (the papers)

- **Flow** (`src/sim.wgsl`): thin viscous layer on a heightfield, running down by its own weight (Kedadry & Cordonnier 2024
  depth-averaged lava), viscosity rising exponentially as it cools (Stony Brook 2017, Neyret). The step is forward-backward:
  pressure explicit, drag implicit, so a cold crust's huge drag can't blow it up.
- **Crust** (GPUSPH / VENUSS): a surface age per cell; crust thickness ~ sqrt(age) stiffens the flow by (thickness/depth)^2,
  so thin edges freeze into levees and the middle runs.
- **Cracks** (Neyret's two scales): two layers of voronoi plates in material coordinates carried with the surface and re-laid
  once a cycle, at the moment each is invisible (cross-faded). The strain of the carried coordinates widens the crack
  and tears the crust (age back toward 0), so hot lava shows where the surface is pulled apart.
- **Colour** (`makeLut` in `src/index.ts`): Planck through the CIE curves (Wyman 2013) into a table over 600-1800 K; heat across
  a crack falls off as a gaussian, so the glow's colour comes from the temperature, not a ramp. The rock is lit by a blurred
  map of what the lava gives out.

## Traps found

- The flux limiter (`lim` in `face`) silently caps the lava's speed at 0.4 dx/dt; at 0.25 the flow sat on the cap and rang.
- Carried fields (temperature, age, material coordinates) go noisy where lava moves several cells per advection: advect in
  steps of 6 ms, and warm up with the same step as the live loop (a larger warm-up step gives a different, cleaner look).
- Crust stiffness too high (gamma 150) makes the flow chaotic; shorter plate cycles (1.8 s) keep plates polygonal, longer ones
  shear into streaks.
