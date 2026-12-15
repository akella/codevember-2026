#!/bin/sh
# tools/strip.sh <name> [shots] [every] [size]: a contact sheet of the walk, `shots` frames `every` steps apart
S=/private/tmp/claude-501/s/169610623305/scratchpad
n=${2:-12}; e=${3:-12}; size=${4:-640x400}
rm -f $S/$1-*.png
SHOTS=$n node tools/shot.mjs $S/$1.png $size $e | tail -2
ffmpeg -loglevel error -y -start_number 0 -i $S/$1-%d.png -vf tile=4x$(( (n+3)/4 )) $S/$1-sheet.png && echo $S/$1-sheet.png
