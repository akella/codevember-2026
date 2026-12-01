#!/bin/sh
# node tools/shot.mjs for the particle page
URL=http://localhost:5323/particles.html exec node "$(dirname "$0")/shot.mjs" "$@"
