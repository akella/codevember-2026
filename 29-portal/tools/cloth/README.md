# The raincoat's cloth bake

How `public/models/hoodie-cloth.bin` was made. The scripts read and write in `$HOOD` (default `work/`); Python with
numpy, scipy, trimesh, pymeshlab, pygltflib, safetensors; Blender only for the look renders.

1. Put the rigged Meshy model there as `hoodie_rigged.glb` (the same file as `public/models/hoodie.glb`).
2. `garment.py`, then `remesh.py 0.022`: the hoodie cut from his mesh (`seg.py` says what is hoodie), welded,
   remeshed to 2 cm -> `garment.npz`. Then `coat.py` grows it into the raincoat -> `coat.npz` (HEM, FLARE, SLEEVE,
   SPLIT, VENT in the environment).
3. `GARMENT=coat HANDS=0 collider.py`: his body as ellipsoids and capsules on his bones, inside the cloth everywhere,
   no hands (they are in the pockets) -> `collider.npz`.
4. With the page served: `node tools/bodybake.mjs $HOOD/body.bin -2 109.5 60` (his bones, from the page: two of its
   54 s loops, two seconds before and 1.5 after; with a 36 s loop it was `-2 73.5`).
5. `GARMENT=coat SCENE=coat_scene scene.py` -> `coat_scene.safetensors`, the body's motion and the cloth's start.
6. NeDO through nedo_bevy (https://github.com/nixonyh/nedo_bevy at 3328831, with `nedo_bevy.patch`: a `--hoodie`
   scene and longer runs): `NEDO_DENSITY=0.3 NEDO_TRI_KE=80 NEDO_TRI_KA=120 NEDO_EDGE_KE=0.01 two_layers --hoodie
   --iterations 10 --scene coat_scene.safetensors --frames 33400 --output coat_bake.safetensors` (300 steps a second of
   the body; about 8 min on an M1 Max).
7. `LOOP=54 BAKE=coat_bake KEEP="Sg['legs'] | Sg['faceonly']" pack.py 96 ../../public/models/hoodie-cloth.bin`: loop 2 kept,
   closed by a cross-fade, PCA; his own triangles kept (legs, the face in the hood).

`frames.py` + `lookpair.py` (Blender) draw the cloth and body at saved frames, to look at a bake; `posed.py` +
`lookposed.py` his own mesh posed by the page's bones beside the cloth (VIEWS picks the cameras).
