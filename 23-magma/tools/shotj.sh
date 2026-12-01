#!/bin/sh
# node tools/shot.mjs for the junction page: URL=http://localhost:5323/junction.html
URL=http://localhost:5323/junction.html exec node "$(dirname "$0")/shot.mjs" "$@"
