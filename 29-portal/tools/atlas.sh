#!/bin/bash
# The TVs' channels: 4 s of 21 other days' loops, 10 frames a second, cropped to 4:3 and cut down to 160 x 120,
# tiled 25 across (row by row from the top left) into one picture: public/tv/atlas.jpg (clip c, frame f is tile
# c*40+f). The list it was made from goes beside it as clips.txt.
set -e
cd "$(dirname "$0")/.."
D=..
CLIPS=(
  "$D/05-moss/output/moss-loop-1024-final.mp4"
  "$D/06-orrery/output/orrery-1024.mp4"
  "$D/07-hollow/output/tunnel-loop-1024.mp4"
  "$D/10-caustic/output/tunnel-loop-twitter.mp4"
  "$D/08-tesseract/roll-orbit-1024.mp4"
  "$D/09-membrane/output/crowd-1024.mp4"
  "$D/12-feather/output/feather-loop-1024-hq.mp4"
  "$D/13-labyrinth/output/stairs-loop-twitter-1024.mp4"
  "$D/14-tension/output/tension-waltz-1024.mp4"
  "$D/16-spore/output/spore_x.mp4"
  "$D/17-kelp/output/kelp_x.mp4"
  "$D/18-pendulum/output/pendulum_x.mp4"
  "$D/19-erosion/output/erosion_x.mp4"
  "$D/20-cocoon/output/cocoon_x.mp4"
  "$D/21-bolt/output/bolt_x.mp4"
  "$D/22-echo/output/echo_x.mp4"
  "$D/23-magma/output/magma_x.mp4"
  "$D/24-nest/output/canopy_x.mp4"
  "$D/25-veil/output/veil_x.mp4"
  "$D/26-anamorph/output/anamorph_x.mp4"
  "$D/28-hive/output/hive_x.mp4"
)
TMP=$(mktemp -d)
: > public/tv/clips.txt
i=0
for f in "${CLIPS[@]}"; do
  dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f")
  ss=$(echo "$dur * 0.3" | bc -l)
  ffmpeg -v error -ss "$ss" -i "$f" -t 4 -vf "fps=10,crop=iw:iw*3/4,scale=160:120:flags=area" -frames:v 40 -start_number $((i * 40)) "$TMP/%04d.png"
  n=$(ls "$TMP" | wc -l)
  echo "$i $(basename "$f") from ${ss}s ($n frames so far)"
  echo "$f" >> public/tv/clips.txt
  i=$((i + 1))
done
ffmpeg -v error -y -framerate 1 -i "$TMP/%04d.png" -vf "tile=25x34" -frames:v 1 -q:v 3 public/tv/atlas.jpg
rm -rf "$TMP"
ls -la public/tv
