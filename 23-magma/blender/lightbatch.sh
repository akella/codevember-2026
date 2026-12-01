#!/bin/bash
# Light study: render the hyperreal preset with each variant's overrides (small split renders), blend them all with
# one grade, then a labelled contact sheet.
#   blender/lightbatch.sh <outdir> <W> <spp> 'name|{"sunRel":160}' 'name2|{...}' ...
# GRADE='{...}' (splitmix grade dict) is applied to every variant.
cd "$(dirname "$0")/.."
BL=/Applications/Blender.app/Contents/MacOS/Blender
OUT=$1; W=$2; SPP=$3; shift 3
mkdir -p "$OUT"
PRE=$(cat blender/helix-real.look.json)
G=${GRADE:-'{"mix":[0.15,1.0,18,32,1.5,20,0.3]}'}
for v in "$@"; do
  name=${v%%|*}; ov=${v#*|}; ov=${ov#\{}; ov=${ov%\}}
  t0=$(date +%s)
  LOOK="{${PRE}${ov:+, $ov}}" $BL -b --factory-startup -P blender/helix.py -- "$OUT/$name.png" $W $W $SPP > "$OUT/$name.log" 2>&1
  GRADES="[$G]" $BL -b --factory-startup --python blender/splitmix.py -- "$OUT/$name" "$OUT/$name.png" >> "$OUT/$name.log" 2>&1
  echo "$name $(( $(date +%s) - t0 ))s"
done
montage -label "%t" -fill white -pointsize 16 -background "#111" "$OUT"/*.png -tile 4x -geometry 480x480+3+3 "$OUT/sheet.jpg"
echo sheet "$OUT/sheet.jpg"
