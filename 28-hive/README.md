# 28-hive

A walk down a tunnel of flesh that never ends, in an exact 20 second loop: tendons from wall to wall, sacs
hanging from the roof and lying in clutches, windows of skin with something lit behind them, ribs round the
walls, shallow water underfoot, and a pulse of light and swelling that runs down it.

Three pages draw it, in the order they were made (2026-12-10: renamed, so that the day opens on the last):

- `first.html` (`src/*`): raw WebGPU, no meshes, every ray marched from the eye. The look as first kept; not
  changed since. It was `index.html`, and is called that in what follows up to "The same with three.js".
- `hybrid.html` (`src/hybrid/`): the same with a hull of triangles to start the march, no library.
- `index.html` (`src/three/`): the hybrid page with the triangles given to three.js; it was `three.html`. The
  day's front page, with `notes.html` ("how it works") behind it. The tools below open it unless given `URL`.

What follows describes the first page's files:

- `src/build.ts`: the place, as lists (air, strands, sacs, windows, lights), from a seed; repeats every 32 m
- `src/bake.wgsl`: the lists into a 192×128×448 volume of distances (flesh; the skins' middle surface and bounds; swell)
- `src/light.wgsl`: the light of every sac and window into four coarse volumes (one per quarter of the pulse), with
  soft shadows, and what seeps on through the air; mixed into one every frame
- `src/march.wgsl`: the picture: rays through both, skins seen through, haze, mirror water
- `src/post.wgsl`: glow, film curve, grain

`npm run dev` (port 5328). `?seed=4` another hive; `?rays=700000` fewer rays; the panel has the rest.

    node tools/shot.mjs out.png 1280x800 0.35     # a still, headless, at a place in the loop (SET='{"fog":0.03}')
    node tools/time.mjs 1280x800 0.1,0.6          # what a frame costs the card there

## hybrid.html: triangles to start the march

`index.html` is the look as kept. `hybrid.html` (`src/hybrid/`, a whole copy of the sources, so that work there
cannot change the kept page) is where it goes on: the same picture, with a hull of triangles drawn first.

- `src/hybrid/shell.ts`: after the bake the volume is read back and a hull is made by surface nets, the surface
  "a little way outside the flesh and the skins": outside the furthest the pulse can swell them and the wrinkles
  push them, and a cell fatter for skins (thinner than a cell, they fall between cell middles). About 660,000
  triangles for a length of tunnel, 350 ms.
- `src/hybrid/shell.wgsl`: the hull is drawn only for how far off it is in each pixel (the stretch ahead of the
  eye). A pixel whose nearest face is a back one, or with no hull, gets 0: its ray is marched from the eye as
  before. So a gap in the hull costs time, never a hole.
- `src/hybrid/march.wgsl`: up to the hull a ray gathers only haze, in strides (`hazeStep`); the march proper
  begins a centimetre short of it.

`node tools/hull.mjs [WxH] [playheads] check|steps|time`: that nothing is met before the hull (bad must be 0),
steps a pixel, and frame times turn about (`SETS='[{"hull":0},{"hull":1}]'`; `hull: 2` draws it unused, `dbg: 1`
no shading, `dbg: 2` no reflection).

Measured at 1024×1024 on the Mac with nothing else running: 16.5–18.6 ms without the hull, 12–13.5 ms with it.
Steps a pixel: 35 feeling for the surface before, 9 after (and 21 strides of haze at `hazeStep` 1, 11 at 2). With
the hull the shading is half of what is left (5.7 ms with it off).

### The shading, for less (`lean`)

`lean` 0 is the shading as kept; 1 takes the relief's slope from three looks to one side and the middle one the
shading makes anyway (instead of four and one), reads the noise once, and skips what is finer than a pixel; 2
takes the slope only across the surface (two looks), which is smoother, a slightly different look. Turn about at
1024×1024: no hull 20–23 ms, hull 15–18, lean 1 about 0.2 less, lean 2 about 0.6 less. So the shading (about
6 ms of the 15: `dbg: 16` turns the flesh's off) has no one dear thing in it. Without each in turn: the relief's
slope 1.5–2 ms, the wet highlights 2 (the lights' list 1, the two shadows 1), how shut in 0.6, skins 0.5, the
sheen 0.3. `dbg` 10–17 in `march.wgsl` are those switches.

### The haze, once for the picture (`hazeVol`)

Up to its hull a ray only gathers haze, and haze is smooth: so it is gathered once a frame into a small volume in
the view (`fn hazes` in `march.wgsl`: a column for every 8 × 8 pixels, 73 slices that lengthen with distance as
the march's strides did; light sent to the eye so far, and how much air), and a ray looks it up once at its hull's
distance. Columns count nothing inside flesh or inside a sac. Against per-ray strides at `hazeStep` 1 the picture
is the same to 54–55 dB (strides at 2, the setting before, were 50–54), for about 1 ms less.

Where a frame goes now (1024×1024, quiet machine, about 11 ms): 1.8 with no march at all (`dbg: 20`: light mix,
hull, haze volume, bloom), about 3 the march's steps (9 a pixel: 6 for a ray that meets flesh, about 42 for the
8% that go through a skin), about 6 the flesh's shading, 0.5 the skins'.

### What each cell can see (`sight`)

The wet highlights asked, for every pixel, "is anything between here and that sac", by marching there (twelve
steps, for the two brightest of about 22 lights walked through). The light's bake finds that out for every cell
and every light anyway. Now it is kept: `fn sight` in `light.wgsl`, a bit a light in every cell of the light's
volume (rgba32uint, 128 lights, 35 ms; it goes with the place, so it is made with the bake and not with the
light). A pixel reads the eight cells round it, tries only the lights some of them can see, and blends the
eight answers for its two brightest (`fn wet` in `march.wgsl`). `sight: 0` is the old way.

Turn about at 1024×1024: 1.3–2.4 ms less. The picture: against the old way marched to the very end (`dbg: 21`)
it is the same to 67 dB, and the old twelve steps were only 57 dB from that: where twelve steps did not reach,
the old way let a highlight through flesh. So a few faint highlights of the kept page are gone, and they were
leaks.

### The relief's slope from the noise's own slopes (`lean: 3`): tried, no gain

The relief's normal is the dearest part of the flesh's shading: the relief is made four times over (here and
three looks ahead) to find which way it leans. But the relief is sums of one noise, so the noise's own slopes
were kept beside it (`slopeVolumes` in `index.ts`: three 64³ volumes with coarser copies) and the relief's
slope taken from one making by the chain rule (`reliefSlope` in `march.wgsl`); for the fibres, turned out of
the strand's frame by how the grain volume changes round the place. A ridge's crest needs its turn spread over
a pixel (`ridge`), or it is a jagged line.

The picture is as near the first shading as `lean: 1` is (28–33 dB against it; 25–29 for `lean: 1`). The time,
in a real Chrome window, 1912×1378 drawn, turn about, a quiet machine:

| | ms a frame, at four places |
|---|---|
| as the kept page (`hull 0, lean 0, sight 0`) | 23.6 20.7 22.9 20.5 |
| `lean: 1` | 15.8 13.9 14.9 14.8 |
| `lean: 3` | 15.7 13.5 14.6 14.3 |
| `lean: 1` with no relief normal at all (`dbg: 12`), the most there is to win | 13.1 11.5 12.4 11.9 |

0.1 to 0.5 ms of the 2.7 there were to win. Why: the eight reads of the slopes cost 1.9 ms by themselves
(`dbg: 23` makes them free), as much as the fifteen looks ahead they replace, for those fall in cells the first
look has already fetched and the slopes are other memory. As 16 bit floats they cost more still; which copy is
read makes no difference (`dbg: 22`). So it stays on the switch and `lean: 1` stays the page's.

In the same window, running free on a 120 Hz screen: 40–43 pictures a second as the kept page, a steady 60 and
over as it is now (a picture every 16.2 ms, where it was every 25).

(The window is 1912×1378 but the march is never more than 1.1 million rays, `?rays=`: these are figures for
1.1 million rays, as the headless ones at 1024×1024 are, and the two agree.)

### Where a frame goes now (`__hive.burst`)

`time` waits for the card after every frame, which costs a few ms itself and lets the card's clock drop.
`burst(t, n)` sends n frames one after another and waits once: what the card does kept busy, as when the page
runs. In a real Chrome window, 1.1 million rays, at four places of the walk:

| | ms |
|---|---|
| a frame | 14.7, 13.6, 14.0, 13.5 |
| as the kept page | 22.2, –, 21.4, – |
| the water: its mirror march, what is under it, and the shading of both (`dbg: 2` is without) | 4.2, 3.3, 3.3, 5.5 |
| the flesh's shading (`dbg: 16`) | 7.1 (relief normal 2.3–3.0, highlights 1.3–2.2, occlusion 0.5–0.9) |
| the march with no shading (`dbg: 1`) | 6.7–7.2 with the rest of the frame |
| the rest: light mix, hull, haze volume, glow (`dbg: 20`) | 1.2 |

Half the rays (`res: 0.72`): 9.2. A quarter: 5.2–6.2.

### The water in its own small picture (`wetHalf`, `wetDown`, `wetPlain`)

The water was the dearest single thing: every pixel that showed it sent a mirrored ray (to 90 steps, from the
water itself, no hull to start from) and one under the surface, and shaded what both met. Now:

- `fsWater` (`march.wgsl`) draws what **still** water would mirror, and what is under it, at half the size
  before the picture, only where a ray comes to the water (it looks first, from the hull, by the flesh alone).
- The picture puts the ripples in. A ripple turns the mirrored ray; what that ray meets is somewhere else in
  the small picture, where its image in the water is seen from the eye (`wetSeen`), found from how far off the
  small picture says the mirrored thing is, looked up twice. So the ripples are as sharp as the picture and
  only what they mirror is small. (Drawing the rippled mirror itself small made blobs of it.) The ripple's own
  shine, the Fresnel part, is still worked out for every pixel.
- The mirrored rays start from a hull too: the same hull drawn turned over in the water's face
  (`vsMirror`, `shell.wgsl`), only above the water and only the faces that look out. A mirrored ray often
  starts inside the hull (shallow water), so it marches as before until it is out of it by the hull's own rule
  and then leaps to where the hull is next gone into (`leap`), gathering the haze in long strides: 13–23 steps
  a ray where it was 30–61.
- Where the small picture has no answer the picture works its own out as before: under 0.1% of it.

In a real Chrome window, 1.1 million rays, quiet, ms a frame at four places:

| | 0.1 | 0.35 | 0.6 | 0.85 |
|---|---|---|---|---|
| no water at all (`dbg: 2`) | 11.3 | 10.1 | 11.1 | 7.9 |
| water in the picture (`wetHalf: 0`) | 15.6 | 13.8 | 14.6 | 13.4 |
| its own picture, half size | 13.5 | 12.9 | 13.4 | 10.4 |
| the same, mirrored flesh shaded plain (`wetPlain: 1`) | 13.4 | 12.1 | 12.8 | – |
| quarter size (`wetDown: 4`) | 12.8 (12.2) | 12.0 | 12.8 | 9.3 |

So the water is 2.2–2.8 ms where it was 3.5–5.5. Less than a quarter of the rays should have given: on this
card the cost of these long rays goes about as the square root of how many there are (one pixel in four worked
out in place: half the time; one in sixteen: a third), whether they are thinned in place or drawn small. Plain
shading takes the small glints off the water and quarter size makes it soft, so neither is on.

`wetHalf` 2–13 and `dbg` 25–33 switch parts of it off or count them (see `march.wgsl`).

### Skins crossed in one stride (`skinLeap`)

A ray through a sac or a window took 41 steps where the others take 5. Counted (`dbg: 34`): 5 coming to the
skin, 19 inside the skin, 11 inside the sac, 7 beyond. The 19 were a crawl: 3 cm of skin, and then until the
ray was "a little way clear of it" (two pixels' width and 4 mm, which far off is more than the skin), a
centimetre at a time, with nothing there to find. Now the skin is crossed in one stride: it is as thick as it
is, and the shading has just said how squarely the ray meets it, so the way through and clear is about
(2 × skinTh + 3 eps + 4 mm) / facing; no further than the flesh allows; and the small steps after it are as
wide as a pixel and a half. 19 steps became 6.6. The same rays cross the same number of skins (`dbg: 35`), the
shading points are where they were, and the picture is 60–67 dB from before: a few specks.

In a real Chrome window, 1.1 million rays, ms a frame at four places:

| | 0.1 | 0.35 | 0.6 | 0.85 |
|---|---|---|---|---|
| as the kept page | 22.5 | 20.7 | 21.9 | 19.1 |
| before the water's own picture | 15.7 | 13.9 | 14.4 | 13.4 |
| before this | 13.9 | 12.6 | 13.1 | 10.9 |
| now | 12.6 | 11.8 | 12.3 | 10.5 |

Not done: the 11 steps inside a sac and the 7 beyond it. They are honest sphere tracing (wall to wall of a
round room), and the only sure way to cut them is to know where the far wall is before marching: the skins'
hull drawn by itself in layers (first way in, second way in), and the flesh's hull by itself for what is
behind. Longer steps clear of the relief (0.95 of the distance for 0.8) saved a twentieth of the steps and
moved the picture to 40 dB: dropped.

### The flesh's shading, part by part (`strip`)

`strip` is a sum of bits that leave parts of the shading out (`fn off` in `march.wgsl`), so they can be timed
alone and one after another: a part that reads what another has already fetched looks cheap alone. Real Chrome,
1.1 million rays, no water (`wetHalf: 0`, `dbg: 2`), ms at two places; a frame is 11.2 and 11.5, and 5.0 and 5.1
with all of the shading out.

| part | reads | out alone | out after those above it |
|---|---|---|---|
| lights mirrored in the wet (1) | 8 cells' answers, ~5 lights tried | 2.7, 2.8 | 2.1, 2.6 |
| … of which going through the lights (2) | | 1.1, 1.4 | |
| the air's glow mirrored (4) | 2 of the light, 0.6 and 1.8 m off | 0.25, 0 | 0.5, 0.6 |
| the sinew's sheen (128) | 4 of the grain | 0.1, 0.1 | 0.1, 0.1 |
| the relief made three times more, for its lean (8) | up to 18 | 2.0, 2.2 | 2.0, 1.6 |
| the lean of the flesh under it (16) | 4 of the distances | 0.3, 0.2 | 0.2, 0.3 |
| how shut in (32) | 4 of the distances, to 65 cm off | 0.8, 0.9 | 0.5, 0.5 |
| light through thin flesh (64) | 1 distance, 1 light | 0.1, 0.3 | 0.15, 0.15 |
| the light on it (512) | 1 | 0.05, 0.05 | 0.2, 0.1 |
| the relief here, for colour and height (256) | up to 6 | | 0.4, 0.45 |

Counted (`dbg: 36, 37`): flesh is 75–88% of the picture; 51–65% of the picture is on a strand, 2–6% wholly on
one; a highlight is found in 12–21% of the picture and a second in 1–5%, though every flesh pixel fetches its
eight cells and tries 3–6 lights. Feeling for the relief on the way (1024) costs nothing that can be measured
alone.

### One look before the eight (`sightOne`)

Every flesh pixel read eight cells of the visibility bake to learn which lights to try, and four in five then
found no highlight. Two more notes are baked per cell (`light.wgsl`, `wide`): the lights that it or any of the
seven after it see, and the lights that all eight see. A pixel reads the first note and tries those lights; if
one shows, it reads the second; only if a showing light is not in it, which is on the edge of a shadow, does it
read the eight to blend. The picture is the same to the bit (stills at four places), and the eight are read by
8–10% of pixels for 88–94%.

Real Chrome, turn about, ms a frame at 0.1, 0.35, 0.6, 0.85:

| | | | | |
|---|---|---|---|---|
| the eight for every pixel (0) | 13.74 | 12.63 | 13.64 | 11.37 |
| one look, then the eight (1) | 13.44 | 12.59 | 13.07 | 10.98 |
| one look, the eight on shadow edges (2, kept) | 13.16 | 12.29 | 12.94 | 10.86 |
| the eight never read (3, wrong: a floor) | 12.92 | 12.07 | 12.69 | 10.70 |
| no highlights at all | 10.94 | 10.70 | 10.68 | 9.53 |

(The machine was in use, so all of these are some 0.6 above the tables before; the differences are what to read.)
0.35 to 0.7 ms, of the 0.8 to 1.1 hoped for. What was learnt on the way: it is not the memory (one fixed cell
read by every pixel is no faster than each pixel's own), and not the number of reads (one for eight, in every
pixel, gave 0.2); it is work that some pixels do and their neighbours do not. One pixel in five reading the
eight cost 0.5 ms, more than every pixel reading one. What is left, 1.2 to 2 ms, is the one look and trying
four or five lights where one in twenty-five shows.

The counters behind `dbg: 34–37` are compiled in only when the page is opened with `?count`.

The controls are in folders now: the place, light, flesh, skins, air and water, picture; then `quality`, open,
with what is given up for speed (`res`, `stepK`, `hazeStep`, `hazeVol`, `lean`, `wetHalf`, `wetDown`,
`wetPlain`); `shortcuts (same picture)` (`hull`, `sight`, `sightOne`, `skinLeap`); and `timing` (`strip`).

### The far looks of "how shut in" from a small copy (`aoFar`)

How shut in a place is, is four looks at the distances along its normal: 4, 12, 30 and 65 cm off. The two far
ones are read from a copy of the distances a quarter the size each way (`light.wgsl`, `small`; 1.4 MB for
88). The picture is 53–59 dB from before, which at sixteen times the difference is a faint tint on the big
strands. With the 12 cm look from the copy too (`aoFar: 2`) it is 45–51 dB and no faster, so not that.

Real Chrome, turn about, ms a frame at 0.1, 0.35, 0.6, 0.85:

| | | | | |
|---|---|---|---|---|
| all four from the full volume (0) | 13.28 | 12.02 | 12.97 | 10.84 |
| the far two from the copy (1, kept) | 12.98 | 12.03 | 12.68 | 10.66 |
| the far three from the copy (2) | 13.03 | 11.96 | 12.74 | 10.70 |
| the far two not made (3, wrong: a floor) | 12.78 | 11.76 | 12.44 | 10.39 |
| not shut in at all | 12.20 | 11.30 | 11.94 | 9.94 |

0 to 0.3 ms. A look costs about as much from 1.4 MB as from 88: half of what the far two cost is still there.
All four are 0.7 to 1.1 ms, and the two near ones, right beside distances already fetched, are 0.45 to 0.6 of
it. What would save more is fewer looks, not nearer or smaller ones.

### The four looks written out, or two (`aoLooks`)

The four looks of "how shut in" were made in a loop with a way out of it and a choice inside. Written out one
after another (`aoLooks: 4`, kept) they are the same picture to the bit and 0.5 to 0.7 ms less: the loop cost
about as much as what was in it. Two looks for the four (`aoLooks: 2`: 6 and 45 cm off, weighed 1.6 and 0.8,
the nearest to the four's picture of a dozen fits) are 51 to 56 dB from it and 0.25 to 0.35 ms less again.

Real Chrome, nine rounds turn about, ms a frame at 0.1, 0.35, 0.6, 0.85:

| | | | | |
|---|---|---|---|---|
| four in the loop (5) | 13.35 | 12.38 | 13.25 | 11.09 |
| four written out (4, kept) | 12.67 | 11.88 | 12.59 | 10.51 |
| two (2) | 12.36 | 11.59 | 12.24 | 10.26 |

Tried with it and dropped: the air's glow mirrored in the wet from one look for two (1.5 m off): 31 to 33 dB,
seen on the sacs' rims and round the windows, and no faster. The lights tried a word at a time and not in a
loop of four: the same picture, no faster.

### The shader made for the settings, and the flesh shaded after the march

Two things that change no sum and took 5 ms off a 13 ms frame.

**The shader as set.** `march.wgsl` had 37 looks at the debug code, 14 at the timing switches and some 40 at
settings that choose a way (`lean`, `sightOne`, `aoLooks`, `wetHalf`…). None of them changes from pixel to
pixel, but to the compiler each was a live branch in the hottest code. `index.ts` (`buildFast`) now makes the
shader a second time with those written in as the numbers they are, and the tunnel's own numbers (box, period,
furthest ray) with them; the ways not taken are gone and the sums with known numbers are done. The first one is
drawn until the second is built, after a switch is moved, and with `state.general`; the ones built are kept, so
going back to one is free. The picture is the same to 85 dB and better (the compiler orders some sums
otherwise). `state.bake`: 0 none, 1 the switches, 2 the place's numbers too. Every setting written in, colours
and strengths as well, was slower than the switches alone, and is not done. Under this shader the loop of four
looks costs no more than the four written out.

**The flesh shaded after the march** (`late`). A ray that ends on flesh was shaded there, in the middle of the
march's loop. Now the march only says that it ended on flesh, where, and how much of it shows, and whoever sent
the ray shades it afterwards (`fn lit`): the eye's rays (1), and the water's two as well (2, kept). The same
sums in another place: the picture is the same to the bit.

Real Chrome, 1.1 million rays, seven rounds turn about, ms a frame at 0.1, 0.35, 0.6, 0.85:

| | | | | |
|---|---|---|---|---|
| the general shader, flesh shaded in the loop, four looks of "how shut in" | 13.10 | 12.71 | 13.64 | 11.27 |
| the shader as set (and two looks) | 9.73 | 9.53 | 9.74 | 8.72 |
| and the eye's rays' flesh shaded after | 7.71 | 8.23 | 7.97 | 7.25 |
| and the water's (now) | 7.31 | 7.77 | 7.56 | 6.84 |
| with the relief's lean from two looks (`lean: 2`, another picture) | 7.11 | 7.41 | 7.02 | 6.58 |

Where the flesh's shading goes under the shader as set (before `late`; a frame 9.9 and 9.4 at 0.1 and 0.6):
lights mirrored 1.7 and 1.5, the relief's three looks 1.6 and 1.5, the relief here 0.5, the glow mirrored 0.4,
the sheen 0.2, how shut in 0.2, light through 0.15, the rest under 0.1; all of it 4.9, and 5.0 without any.

**Tried for the relief and thrown away: its lean from the pixels beside.** Each pixel has worked out the relief
where its ray met the flesh, and the card gives the difference from the pixel beside it for nothing (`dpdx`,
`dpdy`), which is the slope two ways of three; one look more for the third, for three. It was 1.75 ms quicker,
but that was the shading having moved out of the loop to do it, which `late` does by itself; and the card gives
one difference to each pair of pixels, so the wet wrinkles came out as combs and blocks. The baked slopes
(`lean: 3`) are no quicker under the shader as set either.

### What lives in the sacs (`grubs`), and motes in the air (`motes`)

Two things for the look, not for speed; both leave the loop exact.

**A grub in every sac.** Curled low in it under the light: five places along its back round a bow that tightens
and slackens twice a loop, with a start each time the wave of light has just gone through its sac; it turns once
a loop, nods and bobs. All in whole turns of the loop (`march.wgsl`, `fn grubOf`); which way it lies is the one
number the scene keeps for it (`build.ts`, the last of a sac's eight).

It was first put in the march as a body for the ray to meet. That was found (painted black it showed) and
changed nothing in the picture: a sac's glow is its *skin's* shading, added where the ray crosses the skin, and
what lies further along the ray comes through at a half, a quarter, an eighth. So it is drawn as what is seen of
such a thing: its shadow on the skin, as of a hand on a lampshade. Where the ray, on from the skin, goes by the
grub, the skin's glow and all the ray gathers behind it are dimmed, to deep red and not to grey, sharp where
the grub is near the skin and soft where it is far (`fn grubShade`, a soft shadow of eight steps). The shadow
it throws from the sac's own light was tried with it: it dimmed half of every sac, and the yellow went.

Worked out in the loop, where the skin is crossed, it cost 0.2 to 0.9 ms; so it is done as the flesh is
(`late`): the march keeps how far along the skin was met and what it had gathered before, starts its sum again
from the skin's glow, and the shadow is put on all of that after (`fn settle`), and only where the ray goes near
where the grub can be. Which sac it is was a search through the list of them, for every pixel that crosses any
sac's skin; now the bake writes the sac's number into the volume (the skins' bound, which for a sac was a plain
-1: now -1 less its number over 64), so it is read where the skin is met. Keeping fewer numbers through the
march (four, for ten) changed nothing. `grubs: 0` is the still shape in the bake, as it was, which was never
seen.

**Motes** (`motes.wgsl`). Specks adrift, drawn after the march as small squares added to the picture, so the
bloom takes them. A mote takes its light from the volume the haze reads, and of that mostly the part that
comes from somewhere (the length of the volume's direction), most of all looking toward the light through it,
as dust in a sunbeam: so they come up round the sacs and in the windows' beams and are all but gone in the red
between (`moteDim` for how much they show there). Each goes round a closed way of whole turns of the loop, and
glints. Nearer than a few metres they are out of focus, soft rounds, dimmer for being wider; never less than a
pixel, and dimmer for that too. Hidden by what is in front by the hull's own picture, which is there already:
how far the nearest thing may be in each pixel. They are not mirrored in the water.

The first take lit them by all the light there is: a field of stars, pink where the light is only the red of
the walls. 24,000 in a length of the tunnel.

In a Chrome window, 13 rounds turn-about, ms (the machine quiet for once, so the levels are the table's above):

| | 0.1 | 0.35 | 0.6 | 0.85 |
|---|---|---|---|---|
| neither | 7.52 | 7.79 | 7.59 | 6.99 |
| motes | 7.57 | 7.74 | 7.54 | 7.01 |
| motes and grubs (now) | 7.96 | 8.12 | 7.78 | 6.91 |

The motes are in the noise; the grubs are 0.25 to 0.4 ms. What is left of that is not known: their spines
could be worked out once a frame in the page and sent as a list (no sines in the shader), which is untried.
The motes are left out of a picture that is a measurement (`dbg`): over the hull's check they counted as holes.

### The triangles alone ("triangles only", in the timing folder; `?dbg=40`)

A look at what is rasterised before any ray is sent: the hull, as clay under a lamp at the eye. The hull's pass
keeps only how far off each pixel's triangle is, so the view makes that a place again and takes the facet's lean
from the pixels beside it; flat over a triangle, so the triangles show, with a dark line where one thing ends in
front of another. A debug picture like the others: in the shader made for the settings it is `if (false)`
while unticked. The scene's own light on it was tried: all one red, neither shapes nor facets.

### Drips (`drips`)

A bead swells under every hanging sac and at thirty places on the roof (wherever there is open water below),
lets go, falls, and rings go out on the water. Each place drips two, three or four times a loop, so the loop is
exact; they are asked for last in `build.ts`, so the place is the same with them or without. Neither part is
the march's business (`drips.wgsl`):

- **the rings**: every ring that is out is drawn, from above, into a map of the whole water (1024 x 2048, the
  slope two ways, added where rings cross; three copies a tunnel's length apart for the seam). The water's
  shading reads it with one look (`fn waterN`), and lets go of it where a pixel on the water is as long as a
  ring is wide. Going through the drips for every pixel of water was never tried: it is the kind of small loop
  in hot code that has cost here every time.
- **the drops**: a streak added to the picture after the march, with the motes: as long as the drop goes while
  a shutter is open, the lights' own colour by the light of where it is, hidden by the hull's picture.

The map is the seventeenth picture the march's shader reads, and sixteen is all WebGPU promises. So seventeen
is asked for where the card allows it (this one allows 48); where it does not, the two lines are taken out of
the shader and the water has no rings, the drops still fall.

In a Chrome window, 13 rounds turn-about, ms (the machine busy again; the difference is the thing):

| | 0.1 | 0.35 | 0.6 | 0.85 |
|---|---|---|---|---|
| without | 8.37 | 8.47 | 8.25 | 7.36 |
| with drips | 8.36 | 8.54 | 8.27 | 7.52 |

No splash where a drop lands, and the drops are not mirrored in the water.

### The same with three.js: `index.html` (was `three.html`)

A third page, the hybrid one with three.js in it; `hybrid.html` is left as it is, the one with no library in
the drawing. `src/three/index.ts` is its script with the triangles taken out, `src/three/stage.ts` is what
three.js does. The shaders, the place and the hull's mesh are the hybrid page's own files, read from
`src/hybrid/`: nothing is written twice.

three.js's `WebGPURenderer` is given the page's own device (`new WebGPURenderer({ canvas, device })`), so its
passes and the raw ones are on one card's queue, each sent when it is made:

1. raw: the light's mix, the rings' map, the haze;
2. three.js: the hull, as 16 pieces of two metres in seven copies along the tunnel, into a picture of how far
   it is (`frontFacing ? distance : 0`, red float), and the same turned over in the water's face (a group with
   `scale.y = -1`);
3. raw: the water's march and the march, reading those pictures;
4. three.js: the motes and the drops over the march's picture, as node materials (TSL) with a `vertexNode`;
5. raw: bloom and the grade, to the page.

What the two share are three.js's own: two render targets for the hull, one for the picture, a
`Storage3DTexture` for the light. The raw passes are given the card's texture behind each
(`renderer.backend.get(texture).texture`, after `initRenderTarget` / `initTexture`); that is not a public way
in, and is the one place the page leans on how three.js is built inside. The canvas is three.js's to set up
(`backend.getContext()`).

One `PerspectiveCamera` is the eye of both. The march makes its rays from where the eye is and its three axes,
which are the first three columns of `camera.matrixWorld`; so the walk only sets the camera, and with "free
look" `OrbitControls` has it instead. Let go, the eye is kept in the tunnel's first length (it and what it
turns about are moved a period), above the water, and out of the flesh: the hull's own field, kept coarse, is
asked whether a place is in the air, and a move into the flesh is not made. Motes and drops are then spread
about the eye, not ahead of it.

"show" in the view folder (`?view=`): `picture`; `study`, the hull alone, each facet in the colour of the way
it faces (`normalFlat`, from the screen derivatives of the place, so no normals are stored) with its edges
over it, or in clay; `split`, the two side by side, the line where the pointer is. `?free`, `?clay`,
`?wire=0.8`, `?at=0.3`. "three.js inspector" (`?inspector`) is three.js's own panel, fetched when asked for;
its GPU column cannot see the raw passes, and their time is put on the three.js render that comes after (it
shows 6.6 ms against "motes and drops", which is the march).

Checked: the picture without motes and drops is the hybrid page's (57 dB between stills; the two hulls'
pictures, 53 to 56 dB); the hull check (`__hive.check`, `dbg` 4) finds no pixel that meets something before
its hull, on the walk and from three free places; culling the hull's pieces by their boxes gives the same two
pictures as drawing all of them (1.5 to 2.0 of 4.6 million triangles drawn).

In a Chrome window, the two pages in frames side by side, 1280 x 800, 13 rounds turn-about, ms a frame:

| | 0.1 | 0.35 | 0.6 | 0.85 |
|---|---|---|---|---|
| hybrid | 6.76 | 6.45 | 7.21 | 6.33 |
| three | 6.73 | 6.38 | 7.10 | 6.23 |

The same, to the tenth it can be read to. The page's own thread spends 0.2 ms a frame in it. `study` alone is
2.8 ms a frame, `split` about 9. What it costs is the download. All the script a page fetches, from the built
site: 1,025 kB (289 kB gzip) against the hybrid page's 191 kB (63 kB); the Inspector is another 175 kB (40 kB)
when asked for. (872 kB and 37 kB are the two pages' own chunks alone, without the 153 kB they share: the
shaders with the place's builder, and the settings panel.)

The walk's eye turns a little toward the pointer ("look about with the pointer": up to 22 degrees to a side,
13 up or down, eased; not in the split view, where the pointer moves the line, and not with `?clean`, so
stills and films are of the walk as it is). The day's versions are one pill at the top of the page (`src/three/nav.ts`:
the walk, the split view, the hybrid page as "63 kB", the one shown lit), with "how it works" at its end, as the
switch at the top of the burrow's page is; under 640 px wide it sits at the bottom, clear of the panel. `h`
hides it.

**Wet drops and a splash** (2026-12-11, from the lab below, where they are described): the drops of this page
are beads of liquid now, not bright lines (`wet`, 1; 0 for the streaks they were), and where one lands there
are beads thrown up, a jet and the lip of a crown (`splash`, 1; 0 for none). Only here: the hybrid and the
first page keep the streaks and have no splash. Changing the place from the panel (seed, tendons…) no longer
frees the sacs' and drips' lists while the picture still holds them ("used in submit while destroyed").

**The loader**: over the page while the place is grown and lit, only the word *hiving*. It is there twice:
in dark flesh, with drops that swell under its letters and fall (the word and the drops are blurred and cut
off at half, an SVG filter, so they run together where they touch), and over that in light, behind a mask
that opens from the left as far as the start has got (growing, the hull, what sees what, lighting). The lit
letters beat one after another on the tunnel's beat (3.33 s, six a loop), and the glow behind breathes with
it. All CSS in `index.html`, with one custom property the script sets; it fades over the first picture and
is removed. Not there with `?clean` or in a page a tool drives (`?loader` keeps it); "this needs WebGPU" is
the only thing it ever says in words.

Not the same as the hybrid page: the motes are in other places (another hash), and one inside the flesh is
hidden only by the hull's picture, not looked up in the volume; the drops and their rings are in the same
places. The pass timer (`__hive.passes`) has no figure for the hull.

### How it works: `notes.html`

A page for a reader: the place as lists, the volume, the skins, the hull, where the rays start, the light, the
picture in layers, air and water, glow, the frame's cost step by step, and the three.js page. Its pictures are
in `public/notes/` and are taken from `index.html` by `node tools/notes.mjs` (the dev server up; `node
tools/notes.mjs plan,light` for some of them): stills of the views and debug pictures, and diagrams drawn in
the page from what is read back from the card (cuts through the baked volume, the light's volume, the hull's
picture of distances, steps a ray). `clip.mp4` is `output/hive-take2.mp4` at 512. Linked from `index.html`
("how it works"), and its own way back is there; `first.html` and `hybrid.html` are left without a link to it.

### For publishing

`output/hive_x.mp4` (1024, 30 fps, one loop of 600 frames: `hive-take3.mp4` under its name, taken with the
wet drops from the built page: `URL=http://localhost:5329/ node tools/film.mjs output/hive-take3.mp4`),
`output/hive_thumbnail_2048.jpg` and `public/cover.jpg` (720, the gallery's tile), both of the walk at 0.1:

    DPR=2 QUERY="rays=4196000" FRAMES=80 node tools/shot.mjs thumb.png 1024x1024 0.1

## lab.html: an experiment beside the kept page

`lab.html` (`src/lab/`: its own `index.ts`, `stage.ts`, `build.ts`, `bake.wgsl`, `march.wgsl`; the rest still
from `src/hybrid/`) is a copy of the three.js page with five things tried on it. The kept pages are not
touched by it, and nothing links to it. Its panel opens with "the lab: new here", and one tick there, "all of
it (off: as it was)", puts all five off and on; each also has its own numbers (`?folds=0`, `?webs=0`,
`?veinRelief=0`, `?splash=0`, `?pulseGlow=0&pulseBulge=0` in the address).

- **Folds** (`folds`, `foldSize`, `foldWay`, `foldBend`): the loose wrinkles of the bare wall, which read as
  hammered wax close up, are stripes bent by noise here, `|sin(π s)|`: rings round the tunnel like a gullet
  (`foldWay` 0) or folds along it (1), with a finer set between them close up.
- **Vein relief** (`veinRelief`): the veins of the sacs and windows stand out of the skin; the normal is
  turned by the veins' own height at three places.
- **Webs** (`webs`, `webGlow`, `webDense`): three-cornered skins with a free side drawn in, between a tendon
  and the wall it comes out of, in the fork of a root, and between two tendons that all but touch. Chosen
  with numbers of their own, so the place is the same with or without them. Two things had to be right. A web
  must hang in air: of six places on it at least four must be clear of the wall and of every strand, or it is
  buried in the flesh it hangs between and no ray meets it (the first 70 were). And a web is a plane, with a
  whole side under 0, where a sac's surface is over 0 all round it: next to each other in the volume the two
  made a skin that is not there (up to 2,100 pixels wrong in the hull check). So behind a web the number turns
  back up 8 cm off, and no web is made within 0.75 m of a sac or 0.5 m of a window. 34 are made at seed 3.
- **Splash** (`splash`): where a drop meets the water, one bead thrown back up and a crown of eight outwards,
  on their own ballistic ways, harder for a longer fall; sprites as the drops are.
- **Wet** (`wet`, 0 as they were to 1): the drops and the splash read as sparks, being one bright line of the
  lamp's colour each. Wet, a bead is the dull colour of the liquid with one small point of light in its head,
  rounder (a shutter of 1/110 s, not 1/50), bigger, thinning away behind; and where it lands the things that
  stay joined are drawn: a jet out of the middle, thick at its foot, that rises and sinks back, and the lip
  of the crown, a beaded ring lying level that opens and fades. The jet and the lip are many pixels wide, so
  they take a twentieth of the drops' gain, which is set for what is a pixel wide.
- **A pulse along the strands** (`pulseGlow`, `pulseBulge`, `pulseLen`, `pulseSharp`): the tunnel's beat run
  down every free strand as a band of light and a swelling, by how far along the strand a place is (for a
  hanging cord counted from its sac, so the band arrives as the sac lights). Only on a strand's own face
  (the grain's weight to the 24th), and only where there is air again 0.3 m behind it, or cords sunk in the
  wall smear it over the wall.

Checked: the hull check gives 0 wrong pixels at nine places of the walk with all of it on; the loop closes
(first against last frame 51 dB, one frame on 21 dB). Cost in a Chrome window of 956×689, median of nine
bursts at four places, ms a frame: the kept page 8.2 / 8.2 / 7.8 / 7.1, the lab with all off 8.4 / 8.5 / 8.3
/ 7.3, with all on 9.2 / 9.1 / 8.7 / 8.0. With all off it is the kept picture but for the hanging cords'
grain, which is counted from the other end.

The pulse alone costs nothing that can be measured: the lab with it 8.69 / 8.70 / 8.60 / 7.63 ms, with the
light only 8.72 / 8.73 / 8.61 / 7.64, without it 8.71 / 8.75 / 8.54 / 7.65 (eleven bursts each, turn about).
It is about 25 lines of the shader, four settings, and one more number handed to the strand maker.
