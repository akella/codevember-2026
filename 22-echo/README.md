# 22-echo

A man in a room of black marble and gold throws a glowing ball up and catches it; his reflection does the same, a
little late. He puts his palm on the glass and leaves just before the other palm comes, then throws the ball through
the glass. It hits his reflection in the back, and the reflection, still walking away, being late, stumbles and picks
it up, and it all goes on a room further, for ever. A seamless 34.5 second loop, every pixel traced in raw WebGPU.
He is a Meshy model made from one photo, rigged from its own surface, and acted from phone video (GVHMR), no mocap suit.

Published (the build's pages): **`index.html`**, the loop; **`notes.html`**, how it works, with the filmed take
beside the render and **`rig.html`**, the rig viewer from the rigging work, live (turn it, click him for the weights);
and the takes on the way to it: **`story.html`**, the same story told by capsules, **`mirrors.html`**, the ball
relayed through delayed mirrors, and **`dust.html`**, the first idea, a light echo in dust.

    npx vite --port 5322        # the tools expect this port (or `portless`, for https://echo.localhost)

The loop for X, the thumbnail and the gallery's cover (`output/` is not committed):

    npm run build && npx vite preview --port 5399 &
    URL=http://localhost:5399/ DPR=2 SET='{"detail":4,"samples":2}' node tools/film.mjs output/echo_x.mp4 1024x1024 30

(from a built copy, so nothing reloads the page while it is filmed; frame by frame, so it can run at a detail the
page never could live. `FROM`/`TO` film a part, and `DIR` resumes a film that stopped.)

While working, the page offers every `.glb` in the folder as a character (`?model=name`); the build ships only
`akella3.glb` (a small plugin in `vite.config.ts`), and the other models are not committed. `akella3.glb` is the Meshy
model cut to what the tracer reads and packed with meshopt, 0.7 MB from 3.2 (`tools/squeeze.mjs`; the colour is
drawn at 1024 anyway, and the normal and roughness maps were never read). The Mixamo clips in `motion/` are only for
acting it by hand (`performance` off) and are fetched only then; played as acted, the page loads 3 MB in all.

## How

`notes.html` says it at length, with pictures. In short:

- **The glass** in front is a window into the next room, which is this room a whole loop late; the glass behind is a
  loop early. Before the loop begins the room is the mirror image of itself 3.67 s before it ends, so the man through
  the glass is his own reflection, delayed, until the ball goes through. The six side mirrors carry delays of their
  own, staggered so the one behind him tosses after the one he watches.
- **The acting** is one 41 s take (`motion/GV Echo.fbx` and its `.events.json`: press, leave, toss, catch, throw,
  hit, the glance back), played as baked: no foot IK, no Mixamo layers. `src/person/act.ts` only places it so his
  palm meets the glass and the hit at the end lands where the take begins, and fades the small leftover out over the
  first seconds.
- **The tracer** (`src/person/person.wgsl`) is a Whitted chain through up to 12 glasses, the skinned mesh in a BVH,
  capsule shadows and AO from the bones, the ball as a soft sphere light with a floor bounce, misty palm prints that
  fade. 12 to 13 ms a frame on an M1 Max.

`tools/`: `film.mjs` (the film), `squeeze.mjs` (the model packed), `shot.mjs` (stills of moments), `profile.mjs` (frame cost by part), and checks of
the acting against the FBX: `slide.mjs` (foot slide), `fbxlean.mjs` and `lean.mjs` (trunk lean), `jerk.mjs`.
