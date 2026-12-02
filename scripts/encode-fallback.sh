#!/bin/bash
# Encode the prerendered full-flight fallback from .asset-cache/flight (see scripts/capture-flight.mjs).
# Outputs public/fallback/{flight.webm,flight.mp4,flight.gif,poster.webp,stills/<beat>.webp}
set -euo pipefail
F=${1:-.asset-cache/flight}
O=public/fallback
mkdir -p $O/stills
# video first-choice (served via <video>, scrubbed by scroll; bugs.md #65): mobile-sized 1152x720,
# a keyframe every 4 frames (each seek decodes <= 4 frames; the default ~6-10 s GOP froze scrubbing on
# phones), no B-frames. H.264 Main@4.0 MP4 first (hardware decode everywhere, iOS), VP9 WebM second.
# Both must stay under Cloudflare Pages' 25 MiB per-file limit.
ffmpeg -loglevel error -y -framerate 24 -i $F/%05d.jpg -vf scale=1152:720:flags=lanczos -c:v libx264 -profile:v main -level 4.0 -preset slow -crf 32 -g 4 -keyint_min 4 -sc_threshold 0 -bf 0 -pix_fmt yuv420p -movflags +faststart -an $O/flight.mp4
ffmpeg -loglevel error -y -framerate 24 -i $F/%05d.jpg -vf scale=1152:720:flags=lanczos -c:v libvpx-vp9 -b:v 0 -crf 48 -g 4 -keyint_min 4 -row-mt 1 -deadline good -cpu-used 2 -pix_fmt yuv420p -an $O/flight.webm
for f in $O/flight.mp4 $O/flight.webm; do [ $(stat -f%z $f 2>/dev/null || stat -c%s $f) -lt 25000000 ] || { echo "$f is over the Pages 25 MiB limit" >&2; exit 1; }; done
# guaranteed fallback: a real full-length GIF (smaller via res/fps/palette + denoise of the film grain — never fewer beats)
ffmpeg -loglevel error -y -framerate 24 -i $F/%05d.jpg -vf "fps=6,scale=400:250:flags=lanczos,hqdn3d=5:4:8:6,split[a][b];[a]palettegen=max_colors=80:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" $O/flight.gif
cwebp -quiet -q 80 -resize 1280 800 $F/00000.jpg -o $O/poster.webp
# per-beat stills (reduced motion / no-JS-video): the frame at each hold's midpoint
node -e '
const s = require("./'"$F"'/story.json"); const n = s.seconds * s.fps;
for (const b of s.beats) console.log(b.id, String(Math.round(b.holdMid * (n - 1))).padStart(5, "0"));
' | while read id f; do cwebp -quiet -q 78 $F/$f.jpg -o $O/stills/$id.webp; done
ls -la $O $O/stills
