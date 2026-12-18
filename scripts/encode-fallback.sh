#!/bin/bash
# Encode the prerendered full-flight fallback from .asset-cache/flight (see scripts/capture-flight.mjs).
# Outputs public/fallback/{flight.webm,flight.mp4,flight.gif,poster.webp,stills/<beat>.webp}
set -euo pipefail
F=${1:-.asset-cache/flight}
O=public/fallback
mkdir -p $O/stills
W=960 H=600 G=6 CRF_MP4=${CRF_MP4:-35} CRF_WEBM=${CRF_WEBM:-55}
# video first-choice (served via <video>, scrubbed by scroll; bugs.md #65): phone-sized 960x600, a keyframe every
# 6 frames (Dec 14, visual-perf: was 1152x720 / every 4; the same worst-case decode work per seek, 1.5x the frames
# at 0.69x the pixels; the default ~6-10 s GOP froze scrubbing on phones), no B-frames. H.264 Main@4.0 MP4 first (hardware decode everywhere, iOS), VP9 WebM second.
# Both must stay under Cloudflare Pages' 25 MiB per-file limit.
# Round 11: the round 11 look carries more fine detail (foliage / facade variation): CRF 33 → 35 (MP4) and 50 → 55 (WebM),
# GIF 64 → 40 colours with a little more denoise, stills q78 → q72 -m 6, to stay at or under the round 8 cut's sizes.
ffmpeg -loglevel error -y -framerate 24 -i $F/%05d.jpg -vf scale=$W:$H:flags=lanczos -c:v libx264 -profile:v main -level 4.0 -preset veryslow -crf $CRF_MP4 -g $G -keyint_min $G -sc_threshold 0 -bf 0 -pix_fmt yuv420p -movflags +faststart -an $O/flight.mp4
ffmpeg -loglevel error -y -framerate 24 -i $F/%05d.jpg -vf scale=$W:$H:flags=lanczos -c:v libvpx-vp9 -b:v 0 -crf $CRF_WEBM -g $G -keyint_min $G -row-mt 1 -deadline good -cpu-used 1 -pix_fmt yuv420p -an $O/flight.webm
for f in $O/flight.mp4 $O/flight.webm; do [ $(stat -f%z $f 2>/dev/null || stat -c%s $f) -lt 25000000 ] || { echo "$f is over the Pages 25 MiB limit" >&2; exit 1; }; done
# guaranteed fallback: a real full-length GIF (smaller via res/fps/palette + denoise of the film grain — never fewer beats)
ffmpeg -loglevel error -y -framerate 24 -i $F/%05d.jpg -vf "fps=5,scale=352:220:flags=lanczos,hqdn3d=6:4:8:6,split[a][b];[a]palettegen=max_colors=40:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" $O/flight.gif
# poster: frame 0 (round 11: of the 48 fps capture's even frames, .asset-cache/flight24-r11; round 10b re-cut alone from the round 9/10 look (capture-flight --seconds 90 --fps 48 --limit 1 --query grain=0), q77 -m 6
cwebp -quiet -q 77 -m 6 -resize 1280 800 $F/00000.jpg -o $O/poster.webp
# per-beat stills (reduced motion / no-JS-video): the frame at each hold's midpoint
node -e '
const s = require("./'"$F"'/story.json"); const n = s.seconds * s.fps;
for (const b of s.beats) console.log(b.id, String(Math.round(b.holdMid * (n - 1))).padStart(5, "0"));
' | while read id f; do cwebp -quiet -q 72 -m 6 $F/$f.jpg -o $O/stills/$id.webp; done
ls -la $O $O/stills
