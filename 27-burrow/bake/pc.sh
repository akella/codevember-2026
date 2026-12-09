#!/bin/sh
# A creature's bake on the render PC, driven from the Mac. SUBJECT=puff (default), roller, strider, highwalker, drifter, driftling or pom.
#   ./pc.sh push      scripts and fibres to ~/renders/xp_$SUBJECT (add "packed" to send the Mac's packed views too)
#   ./pc.sh start     starts pc_queue.ps1 there as a scheduled task (it outlives the ssh session)
#   ./pc.sh status    the queue's log, the last line of training, the card
#   ./pc.sh pull      model.pt back into data/${SUBJECT}_run, then export_puff.py -> ../public/$SUBJECT
set -e
cd "$(dirname "$0")"
PC=akell@akella-pc
SUBJECT=${SUBJECT:-fluff}
DIR=renders/burrow_$SUBJECT
case "$1" in
  push)
    ssh $PC "New-Item -ItemType Directory -Force \$HOME\\$DIR\\data | Out-Null"
    scp cocoon.py render.py exr.py pack.py train.py train_hero.py fluff.py mochi.py render_puff.py pc_queue.ps1 $PC:$DIR/
    scp data/$SUBJECT.npz $PC:$DIR/data/
    if [ "$2" = packed ]; then
      ssh $PC "New-Item -ItemType Directory -Force \$HOME\\$DIR\\data\\${SUBJECT}_pack | Out-Null"
      scp data/${SUBJECT}_pack/????.npz $PC:$DIR/data/${SUBJECT}_pack/
    fi ;;
  start)
    ssh $PC "schtasks /Create /TN burrow_$SUBJECT /SC ONCE /ST 23:59 /F /TR \"powershell -NoProfile -ExecutionPolicy Bypass -File \$HOME\\$DIR\\pc_queue.ps1 -subject $SUBJECT ${VIEWS:+-views $VIEWS}\"; schtasks /Run /TN burrow_$SUBJECT" ;;
  status)
    ssh $PC "Set-Location \$HOME\\$DIR; Get-Content pipe.txt -Tail 6; if (Test-Path train.txt) { Get-Content train.txt -Tail 2 }; (Get-ChildItem data/$SUBJECT/*.exr -ErrorAction SilentlyContinue).Count; nvidia-smi --query-gpu=utilization.gpu,memory.used --format=csv,noheader" ;;
  pull)
    mkdir -p data/${SUBJECT}_run
    scp $PC:$DIR/data/${SUBJECT}_run/model.pt data/${SUBJECT}_run/model.pt
    SUBJECT=$SUBJECT uv run export_puff.py ;;
  *) sed -n 2,6p "$0" ;;
esac
