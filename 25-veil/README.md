# 25 — Veil

A sheet of chiffon comes down a row of statues on the wind. It goes over Venus like a hood, slides off her,
flies on, veils Neptune, flies on; the eye goes with it, and the row never ends. Slow motion, a seamless
20 second loop, live in the browser (three.js WebGPU, the cloth in raw WGSL compute).

Two pages: the hall (`index.html`, `src/hall.ts`: an arcade over the sea, sun through the arches, a mirror of a
floor, three marble balls thrown up through the veil), and the first take, the veil alone in a studio
(`studio.html`, `src/studio.ts`). The panel is folded and the frame meter hidden; `?gui` opens both, `G` hides
and shows them, `?clean` leaves only the picture.

```sh
npm run dev            # or `portless`, for https://veil.localhost
node tools/bake.mjs    # Venus and Neptune, from day 7's scans (only when they change), into baked/
node tools/bake-face.mjs    # the face, from day 3's field
node tools/bake-start.mjs   # the state every lap starts from (after ANY change to cloth, wind or path)
node tools/pack.mjs    # baked/ packed into public/ as the pages read it (the bakes run it themselves)
node tools/shot.mjs out.png 1280x800 0.1 0.2 0.3   # stills at those moments of the loop, headless
URL="http://localhost:5325/?clean" DPR=2 node tools/film.mjs output/veil_x.mp4 1024x1024 30   # the loop as a film
node tools/wrap.mjs    # the page run live across a lap's end: the step there must be like its neighbours
node tools/time.mjs    # ms a frame, and each part of it (the hall: 10.2 at its most pixels, the sim 4.3 of that)
node tools/same.mjs    # a fingerprint of every bit of the cloth: a speed-up of the sim must leave it alone
node tools/loader.mjs out.png 960x540 0.3 0.5 0.7   # the loader alone, held at those moments of a pass
node tools/tail.mjs     # through a lap, how high the veil's rear, middle and front are
```

The tools take the hall; the studio with `URL=http://localhost:5325/studio.html`.

`?row=venus,face,neptune` picks the statues (any of venus, neptune, face, in any order, up to three; the lap is
10 s a statue; the face is day 3's, a piece of a colossus). `c` puts where the eye is on the clipboard, as the numbers of `look` in the page's source. `?n=400` a finer
veil (it then makes its own start, less good than a baked one), `?layers=`, `?pixels=`, `?fresh`, `?loader` (keeps
the loader up, to look at).

**While it loads** (`src/loader.css`, `src/loader.ts`, the marks in each page): the word "veiling" and a sheer
cloth going over it, fast, slow over the word, fast, as the veil passes a statue. Three masked sheets, their
folds fanning from where the front edge is held. Only transforms and opacity move: those the browser animates
off the main thread, so it goes on while the shaders are built. It goes once the card has drawn the first frame;
with no WebGPU it says so and the cloth lies still.

## How it works

**The cloth** (`src/veil.wgsl`, `src/sim.ts`; grown from day 18's) is 320 x 240 particles, position based
(XPBD): 7 substeps a frame, two Gauss-Seidel sweeps over stretch, shear and bend springs coloured so no dispatch
touches a particle twice. It keeps off itself (a counting-sort spatial hash, neighbour lists every 4 substeps) and
off the statues, each a field of signed distances in a 3D texture (`tools/bake.mjs` measures it to the
triangles themselves near the surface, 8 mm cells). The air pushes on the cloth's face as the square of the
speed it meets it with: a steady wind going the veil's way, and gusts, a handful of travelling shear waves.

**What moves it.** Three places on its front edge are pinched and led along the row (`src/show.ts`), over the
statues' heads, lower on the eye's side: so the veil is drawn over each like a hood and never goes round one to
be caught. The guides are faster than the wind between statues (the veil streams back from them) and slower
than it passing one (the wind blows the veil forward over the statue). And the whole sheet is borne along
faintly, each particle on a slack damped spring to its place in a flat sheet trailing the front edge: without
that it twists into a rope or sails off over the statues.

**The loop.** The row repeats every two statues, and one lap of it is the loop: guides, gusts and camera all
repeat with the lap. The cloth does not: it is chaos, and two laps from the same start end 30 to 90 cm apart.
So every lap the sim is put back into one kept state (`public/start.bin`), and over the last second of a lap
each particle is drawn to its place in that state, by a damped spring whose rate is 4 / (time left): faint at
first, and at the end the cloth is the start (0.02 mm rms, and moving as it moves). Every lap is the same lap,
so the film of one repeats exactly. The start is a lap flown with no statues, so it is the shape the open air
gives the veil.

**Seeing through it** (`src/studio.ts`, and the hall the same). The veil is drawn four times, each time only what lies behind the
layer before (depth peeling; each layer keeps its colour and how near it is), and the layers are laid over the
statues back to front. A layer hides more the more it is turned from the eye (1 - (1 - a)^(1/cos)), and its hem
most.

**The light** (`src/light.ts`). A deep opacity map from the key light (from day 17): how far the first cloth is
along each ray, and in eight layers behind it how much cloth the ray has passed, so every fold is lit by what is
left after the folds in front of it, a little warmer each time. The statues never move and have a plain shadow
map each, drawn once and repeated with the row, read with a spread that widens with the distance to what casts
the shadow (soft, like a big light's). The floor is the backdrop itself, darkened only by shadows.

## The hall

The same veil and row (`src/run.ts`), in a long gallery (`src/hall.ts`): an arcade behind the statues with a low
sun beyond it, a polished marble floor, dust in the air.
`c` (or "keep this view" under eye) keeps where the eye is: in this browser, so the page opens with it from then
on, and on the clipboard as the numbers of `look`, to make it the page's own. `v` goes back to it, "forget it"
to the page's own, `?eye0` opens with the page's own whatever is kept. What is kept is where the eye is from the
veil (it rides along with it), so it holds at any moment of the lap.

Venus here stands facing the veil as it comes (a quarter turn from the studio's; the cloth collides with her as
turned, so its flight differs from the studio's from her on).

And passing her the veil's rear is let go (`show.release`, `cloth.lee`, `cloth.heavy`; `?release=0` to see it
without). Left to itself the rear rose there, from 1.3 m to 2 m: the guides slow down over a statue, the wind
from behind overtakes the cloth and lifts it, and the sheet went over her head and no lower. Now, from before
the guides reach her until the rear has passed, the sheet's rear half (the very end most) loses the wind (it is
in her lee), the hold that bears it along, and falls half as fast again. It comes down her front to her knees
and the front edge drags it up and off over her head. The kernel with this in it is a different text, and any
change to the kernel's text changes the flight's last bits and so in time the flight: so it is built in only
for a page that asks (`cloth.letGo`), and the studio's flight is the same to the bit.

- **The arcade** is real geometry (a wall with arched holes, plinths, imposts), but its shadow is not a map:
  whether the sun reaches a place is worked out from where the ray to the sun crosses the wall's two faces
  (`sunAt`). One arch to a statue, placed so the sun through it falls on the statue.
- **The floor** mirrors: the solid things and two layers of veil are drawn again at half size by an eye turned
  over under the floor, and the floor reads that image at its own pixel. Polished stone mirrors little looked at
  from above and nearly all at a glance. Its slabs are each cut from elsewhere in one baked square of marble, so
  veins stop at the joints. (That eye turns faces inside out: no material here asks which way a face looks.)
- **The air**: along each line of sight, 16 steps through the hall asking `sunAt`, and only where that says yes
  the veil's and statues' maps; out of doors is summed in one go. Half size. Dust throws light onwards, so shafts
  are brightest looked up towards the sun. Only a little of the sunlit air out of doors is counted
  (`outsideSun`): all of it puts the arches far past white, and nothing drawn half clear over that shows.
- **The round window**: the pier beside the gap with no balls has one, 1.6 m across and 4.6 m up (`ARC.eye`;
  `?eyes=all` every pier, `?eyes=none`). A pier's middle lines up with the middle of the gap between two statues,
  so its beam crosses the veil's way there. It is one more shape in `sunAt`; the wall is thick and the sun
  slanting, so what gets through is where two circles overlap, a leaf, not a disc. In the air it is too thin
  for the 16 steps: there it is summed exactly (a line of sight meets the beam at two roots of a quadratic),
  three looks along it for what the veil cuts out. It has its own strength in the dust (`beam`) and on the veil
  (`beamOnVeil`): in flight the sheet lies about 10 degrees off the sun's rays and would hardly show it.
- **Out of doors** is a blue sky, paler along the horizon (`outside`, `zenith`): a white veil against white light
  cannot be seen, against blue it can. (The floor mirrors it, so its shade is bluer with it.) The floor ends half
  a metre beyond the arcade (`ledge`): through an arch there is sky down to the threshold, and under the horizon
  the sea far below, in haze (`below`). It used to run on to the horizon, a white sunlit plain filling the lower
  half of every arch.
- **The veil** is lit from behind. What comes through a layer is the layer's colour of light (`through`), to the
  power of how slantwise it was crossed, and the key's map counts layers the same way: so light through three
  folds is the colour cubed, darker and more saturated (Beer-Lambert, not Fresnel). Where the cloth is pulled
  taut its weave opens: the sim publishes how long its springs are over their rest length (the sweeps leave a
  spring under pull a little long), and taut cloth hides less. Out of the sun it takes the light from all round
  on both its sides (`back`), so in a pier's shade it is a white cloth, lighter than the wall, not smoke.
- **Past white** (`tone`, `bendFrom`, `whiteAt`): a quarter to a half of the picture is brighter than white before
  it is fitted to the screen (sunlit stone is 1 to 2.5). Khronos' neutral curve, which this page had, is a
  straight line to 0.76 and squeezes all the rest into what is left, so the sunlit parts came out a few shades
  apart: a statue's lit side, the veil over a head, veins in the sun's stripes on the floor, all gone flat. The
  page's own curve ("soft") is neutral's shape (a line, then a hyperbola, on the brightest channel so hues hold)
  bending from 0.4 and reaching white at 4.5. Pixels within 15 shades of white: 21 to 46% before, 5 to 10% now.
  AgX was grey and flat here, ACES washed the sky out; both, and neutral, are still under `tone` to compare.
- **The marble**: from just under the surface, seven steps towards the sun through the statue's distance field,
  counting those inside: that is how much stone the sun crossed to get there. What arrived at the far side, less
  what the stone took (blue first), glows through thin parts and softens every edge of shade. And its folds and
  hollows lose the light from all round (`crease`): five steps out along the normal, asking the field how far
  the nearest stone is from each; in the open that is the step itself, in a fold less. A statue never moves and
  the sun is fixed, so both are worked out once, at the vertices, when the page loads (`bakeStone`, `bakeShut`
  in `src/run.ts`; the stone again if the sun is moved), and the picture reads them off the mesh: it was twelve
  looks into the field at every pixel, 0.7 ms a frame (`?off=baked` to see that they are the same).

- **The balls** (`balls` in `src/show.ts`): three holes in a line across the veil's way, half way from the first
  statue to the second, and a marble ball thrown straight up out of each as the veil goes over, about a second
  apart; each meets the cloth near the top of its throw and falls back into its hole. They are solid to the
  cloth and go their own way whatever it does, so the lap still closes. Only this gap has them: the other is
  where a lap begins and ends, and the veil must be alone there. Their shadows are worked out (a ray against
  three spheres), and so is what their polish mirrors: the arcade, the bright outdoors through it, the floor's
  stripes.

10.2 ms a frame at the most pixels the page draws (6.5 million; `?pixels=`), of the 16.7 there are: the cloth 4.3
whatever the picture's size (springs, 168 dispatches; the lists of who is near whom; the statues), the picture
the rest (the air 1.9, the solid things 1.7, the veil's four layers 1.5, the finish 1.5, the mirror and the
light's maps 0.5 each). What was slow on the way: the air read the light's maps at every step (158 ms; now only
in sunlit air inside the hall), MaterialX noise for the marble per pixel (10 ms; now drawn once), the statues'
own shading per pixel (0.7 ms; now at the vertices, once).

## What ships

The statues' meshes and fields and the veil's start are packed (`src/packed.js`, `tools/pack.mjs`): the same
numbers to the bit, 30 MB brought to 10 (the hall loads 7 of them). A field of distances is smooth, so each
value is kept as its difference from what its neighbours along x and y foretell; a mesh's triangles name
vertices near the last one named; then the bytes are sorted by weight and gzipped, and the page unzips them with
`DecompressionStream`. `tools/same.mjs` gives the same fingerprints before and after. `public/cover.jpg` is the
gallery's tile; the film and the thumbnail are in `output/` (not kept in git).
