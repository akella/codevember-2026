#!/usr/bin/env bash
# Build the compressed web assets in public/castle/ from the full-quality originals in
# castle-src/ (kept out of the build). Re-run after replacing any original.
# Needs: cwebp, magick (ImageMagick), node (+ the meshoptimizer package from node_modules). The cloth bake is packed separately
# (tools/pack_cloth.py, already gzip + delta encoded).
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC=castle-src
OUT=public/castle
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT/road"

# textures inside the GLBs
node -e '
const fs=require("fs"),[f,o]=process.argv.slice(1),b=fs.readFileSync(f),jl=b.readUInt32LE(12),j=JSON.parse(b.subarray(20,20+jl)),
bin=b.subarray(28+jl),v=j.bufferViews[j.images[0].bufferView];fs.writeFileSync(o,bin.subarray(v.byteOffset??0,(v.byteOffset??0)+v.byteLength));' \
  "$SRC/rider.glb" "$TMP/rider.png"
node -e '
const fs=require("fs"),[f,o]=process.argv.slice(1),b=fs.readFileSync(f),jl=b.readUInt32LE(12),j=JSON.parse(b.subarray(20,20+jl)),
bin=b.subarray(28+jl),v=j.bufferViews[j.images[0].bufferView];fs.writeFileSync(o,bin.subarray(v.byteOffset??0,(v.byteOffset??0)+v.byteLength));' \
  "$SRC/sunflower.glb" "$TMP/sunflower.png"
# rider: small on screen → 1024 JPEG; no normal map, so tangents are dead weight
magick "$TMP/rider.png" -resize 1024x1024 -quality 90 "$TMP/rider.jpg"
node tools/castle/glb_retex.mjs "$SRC/rider.glb" "$TMP/rider_retex.glb" "$TMP/rider.jpg" --drop TANGENT
node tools/castle/glb_meshopt.mjs "$TMP/rider_retex.glb" "$OUT/rider.glb" # mesh data 2 → 0.6 MB
# sunflower: cut-out petals need alpha → WebP, lossless alpha
cwebp -quiet -q 88 -alpha_q 100 "$TMP/sunflower.png" -o "$TMP/sunflower.webp"
node tools/castle/glb_retex.mjs "$SRC/sunflower.glb" "$OUT/sunflower.glb" "$TMP/sunflower.webp"

# atlases and mattes (alpha kept lossless)
for f in clouds_atlas island_matte flowers_atlas cypress_albedo; do
  cwebp -quiet -q 90 -alpha_q 100 "$SRC/$f.png" -o "$OUT/$f.webp"
done
cwebp -quiet -lossless -z 9 "$SRC/cypress_normal.png" -o "$OUT/cypress_normal.webp"

# road scans (Poly Haven, CC0)
# 1024: even in the lowest camera pass (0.5 m over the road) 2048 is indistinguishable
for f in diffuse dry_diffuse height dry_height normal dry_normal; do magick "$SRC/road/$f.jpg" -resize 1024x1024 -quality 100 "$TMP/road_$f.png"; done
for f in diffuse dry_diffuse; do cwebp -quiet -q 86 "$TMP/road_$f.png" -o "$OUT/road/$f.webp"; done
for f in normal dry_normal; do cwebp -quiet -q 90 -sharp_yuv "$TMP/road_$f.png" -o "$OUT/road/$f.webp"; done
for f in height dry_height; do cwebp -quiet -q 90 "$TMP/road_$f.png" -o "$OUT/road/$f.webp"; done

du -sh "$OUT"
