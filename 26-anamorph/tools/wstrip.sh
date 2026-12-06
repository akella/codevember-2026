#!/bin/sh
# tools/wstrip.sh <out.png> '<SET json>' "<t1 t2 ...>" [WxH=640x360]: whale page frames at those playheads, 3 wide
out=$1; set=$2; ts=$3; size=${4:-640x360}
tmp=$(mktemp -d); i=0; args=""
for at in $ts; do SET="$set" node "$(dirname $0)/wshot.mjs" $tmp/$i.png $size $at | tail -1; args="$args -i $tmp/$i.png"; i=$((i+1)); done
lay=$(python3 -c "w,h='$size'.split('x');print('|'.join(f'{(i%3)*int(w)}_{(i//3)*int(h)}' for i in range($i)))")
ffmpeg -loglevel error -y $args -filter_complex "xstack=inputs=$i:layout=$lay:fill=black" "$out"; rm -r $tmp
