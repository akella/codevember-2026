# 26 — Anamorph

A man walks to the right for ever along flights of stairs and bridges that stand apart in the clouds. The eye
sways slowly from side to side, and only at the two ends of its sway do the next two pieces line up; he steps
across there. A seamless 35.5 second loop, live in the browser (three.js WebGPU, TSL): the stone is triangles,
the clouds are real volumes ray marched every frame, drifting on a wind that goes round the stone, their light
solved every frame in compute. Two lights, dusk and day, at the top of the page.

How it was made, and what was tried to make the march fast, is on the page itself: `notes.html`.

## Pages

- `index.html` (`src/meet/`): the frieze. `?light=day`, `?gui` (the panel and a frame meter; `G` hides and shows
  them), `?govern=0` (no lowering of the picture to hold the pace), `?live=0` (still clouds, baked light),
  `?loader` (keeps the cover up), `?ui` (keeps the buttons in a page driven by a tool).
- `notes.html`: how it works.
- `whale.html` (`src/whale/`, `?gui` for its panel): the one that didn't make it. A city whose towers are a whale from one place only,
  a car driving through it, and the sea it comes to.
- `ascent.html`, `flights.html` (`src/ascent/`, `src/flights/`): the takes the frieze grew from: one impossible
  stair loop in the same clouds, and a ring of four flights that turns.
- `stairs.html`, `climb.html`, `column.html`, `diamond.html` (`src/stairs/`): stairs in the sky that join by the
  eye's turning.
- `city.html` (`src/index.ts`, `src/city.wgsl`): the first sketch, a ray-traced city seen through a bent field of rays.
- `cloud.html`, `solids.html`, `gallery.html` (`src/shapes/`): sketches of things that are a shape from one place only.
- `car.html`, `reefs.html`: test pages for parts of the whale page (not built).

## Tools

```sh
npm run dev                      # http://localhost:5326, or `portless` for https://anamorph.localhost
node tools/load.mjs              # when each stage of the page's start is reached
node tools/shot.mjs out.png 1000x1000 0.41          # a still at that moment of the lap, headless
JOB=anamorph_x DPR=2 SCALE=1024 PRE=40 CRF=16 node tools/afilm.mjs http://localhost:5326/ output/anamorph_x.mp4 1024x1024 1064 30   # the lap as a film
node tools/same.mjs              # the picture against a reference, in decibels (RUN=120: in motion)
node tools/profile.mjs           # ms a frame, by handing the card a burst of frames
node tools/govern.mjs            # the frame-pace governor put through changes of load
node tools/count.mjs             # what a ray of the clouds' march does, counted
```

## Credits

- The cloud shapes (`public/clouds/*.vol`) are packed from JangaFX's free CloudPack VDBs, CC0.
- The walking man is the author's own figure (`public/models/akella3.glb`); his walk is a Mixamo clip.
- The whale page uses two Sketchfab models under CC-BY-4.0, credited on the page as it shows them:
  - `public/models/whale.glb`: "whale 3d model" by JUDE_ARTZZ_STUDIO, https://sketchfab.com/3d-models/whale-3d-model-e2353562fcfb42948941287f475c3afe
  - `public/models/orca.glb`: "Killer Whale" by Abner Wu, https://sketchfab.com/3d-models/killer-whale-63b680d7e58f463a9868ed7bf163094a
- The mackerel (`public/models/saba.glb`) is the saba from Fish Kit, CC0 1.0.
- The whale page's facades (`public/facades/`) were generated with Kling.
- `diamond.html` builds the figure of an impossible staircase photographed by Erik Johansson (four flights that
  close into a diamond), with its own stone, sky and walker.
