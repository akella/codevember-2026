#!/bin/sh
# tools/strip.sh <out.png> '<SET json>' [n=6] [WxH=640x360]: n frames across the loop, tiled 3 wide
out=$1; set=$2; n=${3:-6}; size=${4:-640x360}
tmp=$(mktemp -d)
i=0; args=""; while [ $i -lt $n ]; do
  at=$(python3 -c "print(($i+0.5)/$n)")
  SET="$set" node "$(dirname $0)/shot.mjs" $tmp/$i.png $size $at | head -1
  args="$args -i $tmp/$i.png"; i=$((i+1))
done
cols=3; rows=$(( (n+cols-1)/cols ))
lay=$(python3 -c "w,h='$size'.split('x');print('|'.join(f'{(i%$cols)*int(w)}_{(i//$cols)*int(h)}' for i in range($n)))")
ffmpeg -loglevel error -y $args -filter_complex "xstack=inputs=$n:layout=$lay:fill=black" "$out"
rm -r $tmp
