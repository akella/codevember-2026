# 29-portal

A girl in a red dress runs with a kite over hills of yellow flowers under a slate storm sky, dark bushes and
cypresses on the slopes. In every hollow lies a small pond she runs across, each step leaving rings, and in the
middle of each pond stands an old door, open; through it is the other time of day. She runs through and the eye
follows her through the opening, from the evening into the night, where the flowers have gone blue and fireflies
are out and the low sun pours through the door behind her as a shaft over the water; at the next pond she runs back
into the evening and the loop closes. The whole picture is laid on in brush strokes. An exact 30 second loop.
Three.js WebGPU and TSL.

The day has more pages, each a take on the prompt; this README goes through all of them:

- `index.html`: the painted pond (this one)
- `pond.html`: the same run in the first, plainer look, warm sunset and long grass
- `doors.html`: the first walk of the day, through blue fog among doors standing and floating, lit rooms behind them
- `tv.html`, `noir.html`, `vast.html`: that walk with old television sets, darker, then giant
- `drawn.html`, `meadow.html`, `sketch.html`: a drawn world and a solid one joined by a frame

`npm run dev` (port 5329).

## index.html: the painted pond

The same scene as `pond.html` (below), the same file (`src/pond.ts`), in another look: `index.html` sets
`window.PORTAL_STYLE = "paint"` before the module loads (`pond.html?style=paint` is the same page). Every colour
that differs goes through `pc(pond, paint)`, so the plain take stays as it was. The look came from a still in an
anime style and from Kling redraws of our own frames; the old grass was too simple, the yellow flowers better, and
the picture was to keep crisp shapes but be painted.

- **Flowers.** Each flowering blade carries a head at its tip: a five-cornered blob turned to the eye, its edge
  lobed, in the same instanced mesh as the blades (its corners are extra vertices of the blade, flagged). Whether a
  blade flowers is its own random number against a drift of patch noise, so the near field and the far one agree,
  and the heads are cut into four flat tones by the light, like paint. At night they go teal, gold where the
  door's light falls. Heads make the frame faster, not slower: the grass is bound by its pixels, and every opaque
  head hides blade pixels behind it (`?heads=0`: 19 ms against 9.5).
- **Bushes and cypresses**, instanced: lumpy merged balls and deformed cylinders, placed from a seed over one
  stretch of ground and repeated with it, kept off the ponds and her way, shaded in three cut tones. Far ones take a
  haze of their own, half as strong and toward slate, so they stay dark against the sky rather than paling into it.
- **The storm.** Masses of fbm cloud on a plane overhead, painted into the evening sky's panorama (baked once, so
  they cost nothing a frame), thin enough that the evening still reads as day beside the night.
- **The brush.** A pass over the finished picture, an anisotropic Kuwahara filter (Kyprianidis et al.): a structure
  tensor (Sobel, then a Gaussian blur) gives each place the way the strokes go; the colour is the smoothest of
  four sectors of an ellipse laid along it, with polynomial weights; noise along the stroke gives it bristles and a
  grain gives the paper. It runs at half size, and a joint bilateral upsample brings it back: each full pixel takes
  its four half-size neighbours weighted by how near the unpainted colour there is to its own, so edges stay sharp.
  25 ms became about 7 at 3008×1600 at a pixel ratio of 2, the budget of a 120 Hz screen.

`?brush=` the stroke size (0 off), `?stretch=` how long strokes stretch along edges, `?sectors=8`, `?heads=0`.

The loader, CSS only in `index.html`: the word, lit from the left as the start goes on, over an old door standing in
a pond on a hill of flowers. The door swings open on the other time of day, the eye goes up to it and through, and
as the opening fills the screen the two times have changed places (fireflies come out of the night's door into the
evening, the evening's light pours out of its door over the night). One animated number is the eye's way to the
door: it scales the door and cuts the other world, which is never scaled, to the door's opening, so the view
through the door always lines up with the screen and the swap at the end is unseen. `?loader` keeps it in stills.

## pond.html: evening and night, through a door in a pond

A girl runs with a kite over hills of long grass. In every hollow lies a small pond she runs across, each step
leaving rings, and in the middle of each pond stands an old door, open; through it is the other time of day. She
runs through and the eye follows her through the opening, into the other time; behind them the door now holds the
time they left. Two ponds a loop (30 s): the evening, then the night, and the second door brings her out into the
first frame. Egrets cross the evening sky, seeds of dandelion drift through it, fireflies come out in the night.

- **Two times of day in one scene.** Every material works out its colour in the evening and in the night; which one
  a pixel shows is the time the eye is in, turned over once for each door opening the line from the eye to the
  thing goes through. Every door so shows the opposite of what is round it, with no second picture drawn. The eye
  goes from one side of a door to the other only through the middle of its opening (checked at start-up), so at
  the moment it does the opening fills the picture and nothing jumps. She is in one time only and is not drawn
  where she is seen in the other. Where a pixel shows no night, its night colour (the door's glow in the air, the
  sun's shaft) is not worked out at all.
- **The water** is a mirror (three's `reflector`, the scene drawn again upside down at 0.42 of the size) bent by
  rings that are a closed form of her footfalls (their places and times come from the run cycle) and by small
  ripples; lights are drawn out into paths by reading the mirror a few times up and down. Light on it is glitter:
  a ripple shines where it turns the door's opening, or the sun, to the eye.
- **The light from the door.** The sun is low and nearly ahead of her, so in the night it shines through each door
  back along her way. A point is in it if the line from the point to the sun goes through the opening; the beam is
  a box in the right coordinates, so the lit part of any line of sight is found exactly: a shaft in the air, a bar
  of light over the water and the bank, her shadow in it, fireflies that turn to motes of gold.
- **Her** body is a model made for the day (a Kling picture of our own design in a T, made a model and rigged with
  Meshy). Her skirt, hair and the kite's tail are simulated at start-up over one pond's run, in the wind she runs
  against (`src/pondgirl.ts`); her hands keep the skirt inside of them, so they press it rather than sink in. In
  the night a low moon behind her edges her hair.
- **The run** was filmed: GVHMR fitted a body to short stock clips of girls running with kites,
  `tools/smpl2bvh.py` turned that into a BVH with the runner kept on her line, `tools/cycle.py` cut a cycle that
  closes, and `tools/gait.py` made it what the page reads, feet found on the ground or the water. Her right arm is
  the filmed one, holding the string low at her side.
- **The kite** is a 14×14 sail shaped every frame: a belly in each half that breathes with the gusts and goes slack
  when she pulls it low through a door, the spar bowed back, the spine flexing, a ripple running along the trailing
  edges; it leans into its own motion across the sky, and drifts wide to her right for the shot that looks up at it.
- **The eye** is 18 timed places round the loop joined by a cubic, then smoothed round the loop, held behind her
  through each door. The shots are made for 16:9; in a narrower window (a square film, a phone) the lens opens part
  of the way back to that width and the eye turns toward her when she nears an edge (`?fit=0` keeps the plain
  lens). Both are functions of the loop's time, so the loop stays exact.
- **The egrets** are day 12's, posed from one baked wing beat; three fly and four are copies of them.
- **Speed.** What a blade needs to know of its hill (how it faces the sun, whether a hill hides the sun) is kept in
  a small picture: worked out per blade it was 20 ms of a 27 ms frame. The evening sky is baked to a panorama, the
  pixels are capped at 6.5 million (`?pixels=`), and the model was slimmed (`tools/slim_glb.py`, 3.2 MB to 0.9).
  A mean of about 6 ms a frame at 3008×1600 at a pixel ratio of 2 (M1 Max).

`?gait=kite-a|kite-c|elated|neutral|quick` the run; `?arm=video|reach` the string hand; `?roll=` how much of her
head's lean to either side is kept (0.33: runners hold the head level; the capture bent her neck left); `?kiteWide=`;
`?fist=`, `?loose=` how her hands curl; `?hair=soft|moon|natural`; `?clouds=soft|toon|high`; `?far=1` doors far
off; `?egrets=full`; `?sun=` the sun's bearing in radians; `?secs=` the loop; `?mirror=`; `?liveSky`; `?gpu`
pass timings; `?orbit` the eye by hand; `?clean` no panel.

    node tools/film.mjs output/portal_x.mp4 1024x1024 30   # the loop as a film, frame by frame (DPR=2, FRAMES=dir)
    node tools/budget.mjs 3008x1600 0.1,0.6,0.88            # what each part costs there (DPR=2, QUERY=)
    node tools/clip.mjs out 0.2 0.3 30                      # frames of a stretch of the loop

### By others

- The runs `run-elated`, `run-neutral` and `run-quick` (`public/motion/`) are cut from Elated, Neutral and
  RaisedRightArm of 100STYLE (Ian Mason, https://www.ianxmason.com/100style/, CC BY 4.0); `run-kite-a` and
  `run-kite-c` are fitted from stock footage.
- The girl (`public/models/girl.glb`) and the hooded man's first model were made with Meshy (https://www.meshy.ai)
  from pictures made with Kling.
- The walker of `doors.html` (`public/models/akella3.glb`) is a scan of me: it is here only so the pages run and
  is not to be reused (see the root README). His walk, `standard-walk.fbx`, is from Mixamo.

## doors.html: the first walk, among doors in fog

A walk through blue fog over a wet stone floor, among doors standing on it and floating in the air at every
height, many of them open on warm lit rooms whose light pours out into the fog and runs down the wet floor, more
of them coming out of it as you go, doors all the way up into the fog; a man walking ahead of us who stops and
looks up as a door over him opens, then walks on; doors swinging open or shut as we come, their light coming and
going in the fog and on the floor; shafts of light out of the doorways, cut by the doors in their way; a fine
drizzle seen only in the light, brightest in the shafts, rings on the puddles. An exact 36 second
loop (everything repeats every 48 m; the wisps, ripples, rings and drops move whole tiles of themselves a loop; he
walks 48 m a loop on average, catching up after his stop).
Three.js WebGPU: the doors are meshes, the light and the mist are TSL compute.

- `src/plan.ts`: the place from a seed: doors scattered round the walk (a clear lane along it), turned more or
  less toward the walker, their frames, casings and leaves with bevelled panels as triangles (in six chunks along
  z, four copies a period apart); the rooms' quads; the wood as a quarter-metre grid; the lights
- `src/light.ts`: the fog's density (big patches, drifting wisps, thicker at the ground); the bake (once, ~0.1 s): every lit doorway an exact rectangle by its solid
  angle, shadowed through cloud and wood, cold glows deep in the cloud, the sky from eight ways, kept as amount +
  direction (L1) with octave multiple scattering; the froxels (every frame, 192×112×128, ~0.9 ms): each column
  walked from the eye and integrated front to back
- the floor's own light map (in the bake, 10 cm cells): each doorway's light on a level floor exactly (its
  projected solid angle, summed over its edges), shadowed to four points across the opening
- the reflections: every door is drawn a second time, turned over under the floor (scale y −1, lit where it
  really is), at half size; a second froxel grid walks the same columns on past the floor with the fog read at
  the point turned back up, which is the fog along the reflected ray. The floor writes how much it reflects
  (Fresnel, more on standing water), how blurred, and its ripple's nudge into a second target; the picture adds
  the reflection sharp on the puddles and blurred long up and down on the stone between
- the swinging doors (`plan.ts` picks them, `story.ts`/`doors.ts` time them): each leaf turns about its hinge in
  the vertex shader; its light is baked apart at full open into one of four slots (doors of a slot 23 m apart, so
  no cell is lit by two), with a coarse grid saying which door each place belongs to, and scaled every frame by
  how open the door is: no re-bake. The bake writes five volumes, so the page asks for 8 storage textures a stage
- the shafts: 40% of the lit rooms have a lamp (high in a room, low and wider at the end of a corridor or at a
  door at the back); the light of it that gets out through the opening is a beam with edges, the open leaf cut
  out of it (a swinging leaf at its angle now, so a beam opens out of a slit), faded by the fog on the way out.
  Each beam has a 32×32 shadow tile baked with the rest (rays from the lamp through the opening, walked through
  the wood grid), so doors in front of it cut it. Every 2 m cell lists the eight beams that can reach it,
  strongest first. The fog gets them in a pass of its own over every froxel (in the columns' walk it cost 6 ms,
  apart ~0.7 ms; then up to six points in a deep slice, as it is deep in 35 cm, or a thin beam far off comes out
  dashed, and none nearer the eye than `shaftNear`, where a shaft only floods the picture: ~1.8 ms); the floor, he and the drops read the same beams directly. `haze` is how much of the doorways'
  broad glow the fog keeps beside them
- `src/story.ts`: his walk: speed through the loop (stop, then a little faster than us), how still, how far up he
  looks; the door over him and when it opens
- `src/walker.ts`: the user's scan (`public/models/akella3.glb`) walking the Mixamo clip, from day 26; standing
  is his rest for legs and back, his walk's hanging arms for the arms
- the drizzle: 22k streaks in a 24 m box fixed to the world round the eye, falling 16 m six times a loop, lit
  from the light volume and far more from the shafts (forward scattering), in their own pass that reads the scene's depth and the fog
- `src/doors.ts`: materials (doors lit from the baked volume; rooms interior mapped behind each doorway, so they
  exist only through it; the floor's slabs and puddles), the fog laid over the picture by depth, bloom, the walk,
  the panel (`debug` 1–3 shows the reflection's mask, sharp | blurred, the floor's own colour)
- `src/noise.ts`: one 64³ repeating volume: value noise and puffs

`?seed=4` another place; the panel has the rest. The tools below draw http://localhost:5329/ (now the painted
pond) unless told otherwise: give them `URL=http://localhost:5329/doors.html` for this walk.

    node tools/shot.mjs out.png 1280x800 0.35     # a still, headless (SET='{"mist":0.03}')
    node tools/sheet.mjs out.png 640x400 9        # stills along the loop on one sheet
    node tools/time.mjs 1280x800 0.1,0.6          # what a frame costs the card there
    node tools/parts.mjs 1280x800                 # the same with froxels / mirror froxels / the picture left out
    node tools/diff.mjs a.png b.png               # how different two stills are (shoot 0 and 0.99999 for the seam)

About 3.5–6 ms a frame at 1280×800 headless on the M-series card with the shafts (~1.8 ms of it), timed while
other work shared the card.

## tv.html: the TV take

The same walk, fog, floor, drizzle and man, but old television sets instead of doors: about 520 of them hanging
in the fog on cables that go up out of sight (to hubs high up, which go on up), at every height and a few stacked
on the floor, most of them on, showing bits of the other days' loops through a tube's glass. Nearly grey, darker,
with more glow. The big set over the man where he stops is off until he looks up; then it comes on as an old
tube does (a dot, a line, the picture opening out of it), and goes off again once we are well past.

- `src/tvplan.ts`: the sets from a seed (cases of six-sided pieces: the front's bars, a bevel in to the glass lit
  by the screen, the box and the tapering tube behind, knobs, rabbit ears on some), the screens as bulging grids,
  the cables as polylines (hanging from the top of each set, power leads across to a neighbour, hanging free or
  lying on the floor, kept out of the lane at head height), the solid parts and the lights (every screen that is
  on, a rectangle on its glass) for light.ts, which is unchanged but for one thing: a beam can follow its slot's
  level each frame. The grids it shares with plan.ts (`solidGrid`, `dynGrid`, `beamGrid`) are in plan.ts.
- the channels: the loop is nine stretches of 4 s; a table says what each set shows on each (one of 21 clips, snow,
  the bars of no signal, a blank glow, or nothing), each set's stretches starting at its own moment, a burst of
  snow at each change. The clips are in one picture, `public/tv/atlas.jpg` (4 s of each day at 10 frames a second,
  160×120, made by `tools/atlas.sh`; the days are in `public/tv/clips.txt`), so a frame is a function of the
  loop's time and the loop stays exact
- the tube (in the screen's shader): the picture bowed under the glass, its corners rounded and dim, red and blue
  a little apart, lines and the grille only where they are bigger than a pixel, a band rolling up, a tracking
  fault now and then, a little blurred
- their light: baked as the doors' was, each screen as bright as its pictures are on average; the big set and up
  to 12 near the lane take a slot of their own, so their light in the fog and on the floor goes up and down with
  the frame they show (each frame's brightness measured from the atlas at load)
- the cables are ribbons turned to the eye in the vertex shader, never thinner than `cablePx`, with a glint from
  where the screens' light comes; free ends and long spans sway (whole swings a loop)
- the grade: `mono` toward grey, `contrast` round a middle grey, a film grain

About 4.5–7 ms a frame at 1280×800 headless, the same as the doors.

## noir.html: the TV take, noir

`tv.html` kept as it is; `src/noir.ts` is a copy with its own look, and `tvplan.ts` takes a `noir` option (the TV
page passes none, so it draws exactly as before). Darker: fewer sets on (55%), almost no broad glow kept in the fog
(`haze` 0.22, little sky or cold light), so the light is only round the working sets, in cones out of their
screens (the beams of light.ts, a third of the sets on, the lamp 3.2 half widths behind the glass: `coneBack`,
`coneSoft`). The high sets turn further off the walker's way and tip down (`turn`, `tilt`), so the cones are seen
from the side and come down on the wet floor. The rain is a fine drizzle: 220k drops as streaks a pixel wide (line segments, 10 cm, ~4.4 m/s: `falls`,
`rainLen`) in a 40 m box round the eye, none nearer than 2.5–6 m (`rainFrom`, `rainTo`), lit almost only by the
cones and most where a cone shines toward the eye through it (`rainG`, forward scattering), so it shows in front of
the screens. Each drop's light is found once at its middle in the vertex stage and a drop out of the light is
folded to nothing, so the dark ones cost no pixels (~1 ms for all of them). The leads hang in true
catenaries (`catenary()` in tvplan.ts: points even along the length, solved by halving): across to a set up to
7 m off, deep or shallow, in loops off a set's own back, down to the floor some way off and on along it; and
260 swags strung between sets. Same cost as the TV page, 5–6 ms at 1280×800.

## vast.html: the noir take, vast

`noir.html` kept as it is; `src/vast.ts` is a copy, and `tvplan.ts` takes a `vast` option besides the `noir` one
(noir draws exactly as before). Made after a critique of the noir frame: the man smaller, one dominant set, the
cables organised, the foreground not black, the sets in clusters with empty space between.
- grey | colour: a switch at the top (or `c`; `?colour` starts in colour, for films too: `?clean` leaves the switch
  out). Colour sets `mono` 0 and the screens' `screenSat` 1: the warm light, the cold fog, the other days in their
  own colours. The cones stay one colour: the light carries only how bright a picture is.
- We walk further behind him: at the closest he is 7 m ahead, not 4.2 (`lead`; the same walk shifted on).
- The giant: a set 7 m across, 10 m up over the lane 7 m past where he stops, turned back down the lane to him and
  to us (`giantW`, `giantY`, `giantAhead`, `giantSide`). On all the time; it changes channel as the loop comes round
  and on the stretch he looks up at it, the picture folding to a line and opening on the next (`giantClip`: hive,
  day 28, then `heroClip`). Its light in the fog and its cone are turned down (`giantLight` 0.12, `giantBeam` 0.25), or a screen
  that size floods the fog white.
- 16 clusters of 10–15 sets, at least 9 m apart (`clusters`, `perMin`, `perMax`, `sep`), a third of them heaps on the
  floor, stacked one to three high; each cluster faces one way, give or take.
- The cables like nerves: each cluster's sets hang from a hub over it and their leads gather to it too. Each hub is
  wired on in bundles of two or three to the nearest hub nearer the giant, or to the giant once close, and across to
  one more. On the floor, lines run from every cluster to a spot beside the giant (`floorLines`).
- The floor: wetter and smoother, and the reflection stronger (`mirror` 3, `puddles` 0.95, `rough` 0.22), so the
  clusters and the man show in it.
- Thinner fog (0.05), so clusters far off still read.
- Then, on the user's word (rain too much, too dark, cables through sets, better at ~35 clusters): 34 clusters,
  each growing wider when it cannot fit its sets (~13 a cluster, ~440 sets). The drops lit by the giant's wide cone
  only at 8% (`rainGiant`; the beam callback in light.ts now also gets the beam's index), little of the broad glow
  (`rainNear` 0.006), less from the cones (`drizzleShaft` 5, `rainG` 0.7, `drizzle` 0.6), none nearer than 5–11 m.
  Exposure 1.5. No cable goes through a set: every cable is sampled every 10 cm against the sets' solid boxes
  (bucketed in 2 m columns) and hung again with another sag, or dropped. It may be inside only the one box it is
  plugged into, within 0.6 m of the plug, and never again once out: so not a lead off a tube's back swinging
  forward through its own screen, nor a trunk to the giant's back from in front of it (those go into its top, and
  only from a hub above it). Hubs are placed after all the sets, clear of them. A brute-force check (every 5 cm
  against every screen) finds none on four seeds.
4–7 ms at 1280×800.
- The cones carry the pictures, as a projector's beam through smoke does. Once a frame a small compute pass works
  out every cone's picture into a 16 x 12 tile (the clip's frame against its own mean brightness, so a cone's light
  on the whole stays as it was; snow and the bars give nearly even light: their grains are far finer than a cone and change thirty times a second,
  so in coarse grains they blinked harshly; now only a slow soft swell is left, `noiseLight`). Light.ts's beams take an
  optional `beamTint` hook (given where the ray crossed the screen, and the beam's index; the set is in b5.x of a TV
  beam), so the fog, the floor's pools, him and every raindrop read the tile: the giant throws rays shaped by its
  picture, the cones break into streaks, the floor under a heap shows the image (`project`, `projectK`; a power over
  1 brightens the cones too). Pages that pass no hook build exactly the same shaders.
- Pulses run along the cables to the giant, as along nerves. Every cable of the tree has at each point its distance to
  the giant along the cables (the hubs worked out from the giant outward, so a hub's parent has its distance first;
  floor lines go to the giant through its drop cables). A crest is at every whole step of distance / `spacing` +
  `waves` x time, with a `tail` of glow behind it, the ribbon a little wider in it; which crests are lit goes by
  the crest's number and the cluster (`nerveShare`), so some die at a hub. All in step, and sixteen a loop, they
  read as a strobe; now every cable keeps its own time, even beside another of its cluster (a crest stops at a hub
  and another sets out): its own whole count of crests a loop (`waves` on the
  whole, `waveSpread` how far it strays, so they run at different speeds) and its own start, from a small table
  made on the CPU, so the loop closes and the giant's beat (`beat`) is told from the same table as the cables:
  it beats when a lit crest of a cable that ends at it gets there.
- The glow: the cable web was lost in the dark between the cones. The fog's light, scattered again, now fills the
  place dimly, and the dark cables stand out against it, as wires do against lit haze. Every frame (light.ts,
  `glow: true`; noir does not ask for it and is unchanged), what each 2 m of the place scatters (the baked light,
  the sets' and the beams', eight points a cell so that a narrow beam is not missed) is blurred wide along x, y and
  z (z round, as the place is), an exponential of `glowReach` metres, which is how light spreads through a thin
  medium; the fog carries it (`glow`) and the wet cables catch it, most at their edges (`cableGlow`). About 0.3 ms.
  Radiance cascades were considered: they gather light from far and near in every direction, with occlusion, for
  surfaces; this light is soft, has nothing to cast sharp shadows by, and the direct light is already exact, so a
  blurred volume gives the same at a fraction of the cost.
- Him, hooded: a man in a long hooded raincoat, hands in its pockets, his face lost in the hood. The man was made
  with Meshy (an image, then image to 3D with meshy-6-lite in a T pose, rigged there with Mixamo's bone names), so
  the walk the scan walks fits him; `?him=scan` walks the scan instead. His arms are bent by IK so the wrists rest at
  the pockets in front of his thighs (`pocketX/Y/Z`), swaying a little with the step (further out, at his hips'
  sides, the long sleeves hung beside him with nothing in them; his hands are kept, in case a cuff shows one); his head hangs a little (`headDown`); he keeps 60% of
  the clip's rise and fall (`bob`) and his swing knee bends less (past `kneeFrom` degrees only `kneeKeep` of it: 77
  degrees became 64, the foot lifts 11 cm, not 16). `?swing` gives him back the clip's arms.
  He strolls. The Mixamo walk at the 36 s loop read as a power walk: to cover 48 m a loop and still stop to look up
  he had to walk 1.5 m/s, 136 steps a minute. So vast's loop is 54 s (`?secs=`; the other pages keep 36; his path
  in metres does not depend on it, only the pace, and the rain is counted to fall as fast), and the walk is
  HandsInPockets from 100STYLE (Ian Mason, https://www.ianxmason.com/100style/, CC BY 4.0: motion capture of one
  actor in a hundred styles). `tools/cycle.py` cuts the straightest left-touchdown-to-touchdown cycle from the take,
  turns it to +z, closes it (each joint's leftover turn and the hips' drift spread over the cycle) and writes it as
  a BVH with Mixamo's bone names (`public/motion/*.bvh`; four other styles there too, `?walk=Neutral` etc.,
  `?walk=mixamo` for the old one); the walker reads BVH as well as FBX. That actor steps short, so his steps are
  lengthened by leg IK (`stride` 1.2: each ankle's way forward and back stretched about its middle, the cycles a
  period counted from the longer step, so planted feet do not slide), and the passing foot's 11 cm arc out to the
  side is kept only a quarter (`footSide`). 1.0 m/s walking, about 107 steps a minute. The actor's own set of the
  upper back, collars, neck and head (a shrug, the head pushed forward) is taken off: those bones keep only their
  motion through the step, turned about what they hold on average over the cycle, and stand as he rests, the collars
  let down 15° (`posture` 0, `droop`). With the actor's shrug the simulated coat came out square at the shoulders,
  the hood pulled tight and the cuffs flared.
  The coat is cloth, simulated offline with NeDO (NVIDIA's Neural Deformable Optimizer: a learned solver of implicit
  Euler cloth, 300 steps a second; run on the Mac's GPU through nedo_bevy, a Rust/wgpu port). It was grown from the
  hoodie Meshy gave him, which fits him and has a real hood: cut from his mesh, welded and remeshed; the waist that
  the hoodie's rib pulled in eased out; the hem carried down to mid-calf with a little flare and the sleeves on past
  the wrist, in rings from their open edges; remeshed to 2 cm (5,332 points); a split cut up the front to the waist
  and a vent up the back. (A coat asked of Meshy comes as one shell with the body: a tube round both legs, no inside,
  no opening.) He becomes a body of ellipsoids and capsules on his bones, inside the coat everywhere; no hands, they
  are in the pockets. `tools/bodybake.mjs` reads his bones from this page, 60 times a second for two loops and two
  seconds before (`LOOP=54` for `pack.py`), in a frame moving on at the loop's mean pace (the same physics, smaller numbers); the coat starts
  in the T and falls onto him as his arms come down. Kept is the second loop, its start cross-faded into what came
  after it so it closes; stored relative to his root and squeezed by PCA (`models/hoodie-cloth.bin`: a mean shape,
  96 shapes in half floats, 96 weights a frame); a compute pass rebuilds it each frame where he is, another finds its
  normals. Shaded as wet rubberised cloth: the beams glint on the folds that face them and the lit haze (the glow
  volume) is mirrored at grazing angles (`coatWet`, `coatGlint`, `coatSharp`), so the folds read against the light.
  His own mesh keeps only his legs and the shadowed face inside the hood. `?nocloth` draws him without it; `cloth`
  is its grey. The two passes cost nothing measurable when they run beside the page's other compute passes;
  dispatched alone right after posing him, either one cost 1.3 ms a frame. `tools/clip.mjs` films a stretch of the
  loop frame by frame; `tools/cloth/` has the bake, step by step. NeDO's released weights were trained on
  AMASS/SMPL-derived motion, which is for noncommercial use, as this repository is.
`tools/time.mjs` takes OFF='{"rain":true}' to time the frame with parts off. Time it with nothing else drawing on the
card: with the page open in a browser too, noir measured 18–24 ms instead of 5–6.

## drawn.html: two worlds, one drawn and one solid

Another direction: a frame standing on a tiled floor joins two worlds, one in pencil on paper and one solid (clay
foxes on glazed tiles under a sun). Seen past the frame a thing is in the eye's own world; seen through the
opening, in the other. Fourteen small foxes walk a long loop through the opening and back: one that goes through
is seen to change at the plane, drawn on this side of it and solid on that. The eye goes through the opening twice in an exact 24 second loop:
from far off in the pencil world it comes down beside the foxes walking toward the frame, goes through over their
shoulders, round the far end of their way and out, looking back at the frame from the solid side with the drawing
in its window; then the same from there. `?orbit` gives the eye to the hand: it changes world when it goes through the opening, and
not when it goes round the frame.
- One scene, drawn once. Every pixel asks whether the way from the eye to it crosses the frame's plane inside the
  opening (`through`), and is in the eye's world or the other accordingly (`worldOf`); everything is in
  both worlds, so the frame is a window that changes the style of what is seen through it, as in the a-ha video.
  The loop's eye only ever crosses the plane through the opening, so its world is its side of the plane.
  (`?sheets` is the first version: a fox only in the world of its side of the plane, the rest of it discarded and
  the cut shown flat. Truer to two separate worlds, but an eye that goes round the frame comes to a side of a
  world with no foxes in it: the user lost them in `?orbit`.)
- The foxes are made here (`critter.ts`): round cones joined smoothly into one field, meshed once by surface nets,
  each vertex bound to the two parts nearest; a trot worked out per part (two-bone legs to planted paws) and kept
  as a small table of turns and shifts over one cycle. A vertex is turned by its parts at the fox's phase and laid
  along the way, so a fox bends with the turn. 2.5 strides between neighbours and 12 places moved on a loop, so
  everything is back where it was.
- Both worlds read the same light: the sun's soft shadow and how open a place is, marched through distances. The
  frame and balls are formulas; the foxes' cones go to the card each frame and a compute pass fills a volume of
  distances round their way (256×36×104, 2 cm). Away from the foxes' box a ray takes long steps. (With `?sheets` a
  shadow ray that goes through the opening goes on in the other world, where other foxes are, and where the foxes
  are not in a ray's world it steps no further than to the plane: `sdScene` returns both the distance and the safe
  step, so the plane itself casts nothing.)
- The pencil: that light as a tone, the tone as strokes fixed to the thing (to the fox's rest shape, so they walk
  with it). Strokes stay `spacing` px apart at any distance (every other one fades as they crowd), are as wide as
  the tone is dark, stray by noise and are lifted here and there; a second set across them where it is darker; the
  lights are left as paper. The hand redraws `boil` times a second. Outlines come from a post pass: where the
  depth bends or the normal turns (kept beside the colour: normal, and whether the pixel is drawn), looked for a
  little off the pixel so the line strays, twice (a firm line and a looser, fainter one), pressed harder here than
  there.
- The solid: the sun, the sky and the floor's light, the foxes' colour on what is near them, clay that is a little
  uneven and lets some light through at the edge of its shade, and a glazed floor that mirrors what stands on it:
  a ray marched through the same distances and lit where it lands, each tile a hair off level so the mirror breaks
  at the joints. Through the opening the mirror ray too goes on into the drawing.
- `?no=sun,ao,mirror,hatch,outline,aa` leaves parts out, to time them. About 2.5 ms at 1280×800 and 4 ms at
  3456×2234 on the M1 Max (the least of several timings: with something else drawing on the card the same frame
  measured up to 30 ms). In a post pass `cameraNear`/`cameraFar` are the quad's
  camera: the outline's depth read nothing until the scene camera's were passed as uniforms.

## meadow.html: a painted world and an inked one

A weathered gate on a hill of long grass and flowers under cumulus, with a sea beyond, one great tree behind it,
a girl in a red dress standing past it with the wind in her hair and skirt, and egrets and two scarlet macaws
flying a long loop through it. The place is drawn in two styles: painted, as a frame of hand-painted
animation, and inked, as a manga page (paper, black line, dot tone). The gate holds a pane of glass that is a
window from one into the other: whatever is seen through the glass is in the other style.

The eye stays in the inked world and sees the painted one through the glass. In the 46 second loop it makes one
whole turn round the gate (the tree in colour through the glass from the front, the sea from the back, and at
each post the thing in the opening sliding out of it into ink); then, in front of it, the glass cracks from one
point and bursts. The shards hang in the air, each still a window with a piece of the painted world in it, and
the empty gate shows only ink; the eye goes through it among them, towards the tree, and comes back round the
uphill post to watch the shards drawn home and the cracks close.

The look was chosen from small Kling images first (a meadow frame, then the same frame redrawn as manga and with
the gate showing the other style), then built:

- **Two styles at once:** the scene is drawn once and every material writes both: its painted colour to the
  picture and its inked value (0 black to 1 paper) to a second sheet. A third sheet holds, for the contours,
  whether a pixel is a thing, which part, how far, and a mark for the glass.
- **The glass:** `src/meadowglass.ts`. The pane is cut into about forty shards along rays from the struck point
  and uneven cracks across them. They are drawn after everything else, with the depth test on and a blend that
  turns the mark over (`1 - what is there`), so the mark is set wherever glass is in front of what was drawn,
  and two shards one behind the other cancel. (The two sheets have to be told to blend as the picture does,
  `setBlendMode` on the pass's MRT: three leaves every target but the first unblended, and the glass then wipes
  the ink behind it.) The last pass shows the other style where the mark is set. At
  rest the shards tile the opening, which is the whole window; in the air each is a small one. Where a shard
  is at a time is worked out from the time alone: out along one way and back, a whole number of turns, so the
  loop closes exactly. Shards that would come near the eye's way are sent to hang further off; the page counts
  how many times the eye goes through glass (it changes world each time) and says so in the console.
- **Grass:** 740,000 blades on a jittered grid, placed, bent and blown in the vertex stage from the instance
  index alone (no per-blade data). Painted: five flat greens by a value from height up the blade, patches of the
  hill, the wind's swell and shade. Inked: blades are paper; a tuft here and there is black, and in shade nearly
  all are.
- **Flowers:** poppies and buttercups in drifts and daisies anywhere, placed the same way: a stalk that leans with
  the grass and a head turned to the eye. Inked, a head is a ring.
- **The tree:** `src/meadowtree.ts`. A crown of clumps spread over a flattened ball, limbs grown to them (nearest
  clump first, each from the nearest wood, as thick as what it carries), and about 20,000 dabs of leaf that turn
  to face the eye. Each dab is one flat tone, worked out when the tree is grown: how it faces the sun, whether
  another clump is between it and the sun, how deep in the crown it sits. Inked, the light dabs are paper, the
  turn a dot tone and the underside black with a leaf left white here and there; contours fall between clumps.
- **Sky:** `src/meadowsky.ts`, day 12's baked cumulus taken round the whole horizon. One panorama holds, for two
  layers, how far inside the cloud a direction is and how lit; paint thresholds it into three tones, ink draws
  its zero line as the contour and puts a dot tone where the light is low.
- **Egrets:** day 12's birds of separate feathers (`src/egret/`), given a second set of colours (greys) for the
  inked sheet. A bird half through the glass is cut at it by the depth test.
- **Macaws:** `src/egret/macaw.ts`, the egret reshaped in code: short neck, big head with a bare white face and
  a hooked bill, short dark legs, a long graded tail, on the egret's wings and flight. Each feather carries a
  colour class (red, the yellow band of the coverts, the blue flight feathers and outer tail) beside its tip
  mark, and the cel has a `dye` for them; inked, red is a dot tone, yellow paper and blue black.
- **The girl:** `src/meadowgirl.ts`. Her body is a rigged model (`public/models/girl.glb`: a Kling picture of
  our own design in a T, made a model and rigged by Meshy, Mixamo's bone names). She stands and moves only a
  little: weight from foot to foot, breath, her head after the birds; every bone's turn is given in her own
  axes from the rest pose, and two-bone IK keeps her feet where they stand. Her skirt and her long hair are not
  in the model. The skirt is a cone of cloth (13 rings of 48) cut wider than it can hang, pinned at the waist;
  the hair is 32 locks of 12 points rooted round the back of the head and drawn as ribbons with a ridge, their
  faces carried down each lock without twisting. Both are simulated when the page starts (about 2 s): small
  steps (XPBD, six a frame), against capsules that ride her bones and are sized from the vertices each bone
  holds, in the meadow's own wind (the grass's swell and ripple at her place, and quicker flurries that travel
  with it; air presses on cloth by what meets it face on). A few seconds past one loop are simulated and the
  overlap cross-faded, so the loop closes; a frame is then only a blend of two stored ones. Painted, she is two
  flat tones by the sun and the meadow's shadows; inked, skin and blouse are paper, the dress a dot tone, the
  hair black with hairlines of paper where the sun is on it. The grass is trodden where she stands, and she
  casts a shadow on it.
- **Shadows:** the gate's by ray against its three boxes, the tree's against its clumps and trunk (with flecks of
  sun let through), the birds' as ellipses under them; per blade.
- **Contours:** the last pass, from the third sheet.

`?orbit` hands the eye over (it changes world going through glass), `?clean` hides the panel, `?secs=` sets the
loop's length, `?girlX=` `?girlZ=` where she stands, `?wind=` the wind on her (m/s). About 11 ms a frame headless
at 1280 by 800 before she and the macaws were added.

## sketch.html: the vast take, with a drawn world

vast.html with two door frames standing on the lane (12 m and 39 m into the 48 m of the loop). Past the first
the hall is a pencil drawing on paper; the second leads back. The eye follows him through both, and from either
side the other world is seen through the frames.

- **Which world a pixel is in:** worked out in the last pass, nothing drawn twice. The pixel's place in the hall
  is rebuilt from its depth, and the straight line from the eye to it is tested against the door openings (two
  doors, four copies of the period): an odd number of openings crossed is the other world. The frame's own
  pixels take the eye's world. The eye's world comes from which side of the nearest door it is on.
- **The pencil:** the look was taken from Kling's redraws of three frames of vast.html as pencil sketches, then
  tuned beside them. What stands (sets, cables, him, the frames) is black whatever light is on it, greyer with
  distance, a fill scribbled one way with slivers of paper left in it, and lit glass is bare paper; the floor is
  mostly paper; the fog behind is shaded only in its darker reaches, with soft strokes nearly all one way.
  Outlines come from breaks in depth (the second difference of 1/z) and steps in tone, drawn twice, a firm
  line and a looser one read from slightly different places, heavier on what is near.
- **Each frame drawn by hand:** twelve drawings a second, a whole number of them in the loop. Every drawing has
  its own number: where the hand reads the scene from (the line wobbles), where strokes break and how hard they
  press. The big bends of the hatching stay nearly the same from one drawing to the next, so it boils without
  swimming; the paper's tooth never moves.

`?all` draws everything, `?doorA=` `?doorB=` move the doors, `?holds=` sets the drawings a second; the panel has
a folder for the drawing. About 5.5 ms a frame headless at 1280 by 800.
