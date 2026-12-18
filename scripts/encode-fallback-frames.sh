#!/bin/bash
# Round 10 (workstream M): the phone scrub's decoded-canvas source (src/ui/fallbackDecoder.ts), from a frame capture
# (scripts/capture-flight.mjs; round 10 recorded at --fps 48 --seconds 90 --query grain=0, the round 9 look).
#   bash scripts/encode-fallback-frames.sh [frames-dir=.asset-cache/flight48] [fps=48]
# H.264 High@4.0 (hardware decode on every iPhone with WebCodecs, i.e. iOS 16.4+), 960x600 like the <video> fallback,
# no B-frames (decode order = display order), a keyframe every 12 frames (0.25 s at 48 fps: a backward step into the
# previous GOP decodes at most 12 frames), then cut into segment files of 96 frames (2 s) by build-fallback-frames.mjs.
# The <video> fallback (flight.mp4 / .webm), GIF, poster and stills are NOT touched here (encode-fallback.sh): the
# reduced-motion static story uses them on every device.
set -euo pipefail
F=${1:-.asset-cache/flight48}
FPS=${2:-48}
CRF=${CRF:-33}
TMP=$(mktemp -d)
ffmpeg -loglevel error -y -framerate $FPS -i $F/%05d.jpg -vf scale=960:600:flags=lanczos -c:v libx264 -profile:v high -level 4.0 -preset veryslow -crf $CRF -g 12 -keyint_min 12 -sc_threshold 0 -bf 0 -pix_fmt yuv420p -movflags +faststart -an $TMP/frames.mp4
node scripts/build-fallback-frames.mjs $TMP/frames.mp4 public/fallback/frames --seg-frames=96
rm -rf $TMP
du -sh public/fallback/frames
