# 27-burrow

## The ride (`index.html`)

Summer under the pylons: a cyclist in a baked cloth cloak rides through sunflower fields towards a
castle in the sky, in a 20 s seamless loop. How it works: `notes.html`. The other pages are listed
at the bottom left of every page; the creature alone is `studio.html`.

- Code: `src/castle/` (entry `src/castle/index.ts`). Assets: `public/castle/`, built from the
  originals in `castle-src/` by `tools/castle/compress_assets.sh`.
- Cloth: simulated in Blender (scene "ClothBake"), dumped to `output/castle-bake/frames`, packed by
  `tools/castle/pack_cloth.py` (run with Blender's Python: it needs numpy).
- Films (dev server only): `?size=1024&clean`, then `Shift+V` for SDR H.264 or `Shift+H` for HDR
  (HLG, 10-bit HEVC). One loop, rendered frame by frame into `output/`. Finished films are in
  `renders/`.
- The page fills the window (about 1080p worth of pixels) behind a CSS loader; only "how it works" is
  linked, the other pages list each other and the notes link the studio.
- The canvas is half float in extended range and an SDR | HDR switch sits at the top (`src/castle/rangeSwitch.ts`);
  always, since browsers don't reliably report HDR screens (Safari on XDR says no). `?hdr=0`: plain canvas, no switch.
- URL options: `?colors` (cloak colour panel, also `C`), `?q=mid|low`, `?hdr` / `?hdr=0`, `?size=WxH` (fixed canvas).
