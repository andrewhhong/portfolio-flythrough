#!/bin/bash
# Encode public/assets/tex/*.jpg → public/assets/tex/ktx2/*.ktx2 (Basis Universal, mipmapped).
# colour: ETC1S (sRGB); normals: UASTC + RDO, normal-map mode, max 512 px; roughness: ETC1S linear.
set -euo pipefail
cd public/assets/tex
mkdir -p ktx2
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
for j in *.jpg; do
  out="ktx2/${j%.jpg}.ktx2"
  # basisu can't read ffmpeg's full-range JPEGs: go through a lossless PNG
  f="$TMP/${j%.jpg}.png"
  # normals at most 512 px (round nov26a: the 1K ground normals were 1.3 MB each; under the tilt-shift
  # blur and the low normalScale the extra detail never shows)
  case "$j" in
    *_normal.jpg) ffmpeg -loglevel error -y -i "$j" -vf "scale='min(512,iw)':-2:flags=lanczos" -pix_fmt rgb24 "$f" ;;
    *) ffmpeg -loglevel error -y -i "$j" -pix_fmt rgb24 "$f" ;;
  esac
  case "$j" in
    *_normal.jpg) basisu -ktx2 -mipmap -uastc -uastc_level 2 -uastc_rdo_l 1.0 -normal_map -linear "$f" -output_file "$out" > /dev/null ;;
    *_roughness.jpg) basisu -ktx2 -mipmap -q 160 -linear "$f" -output_file "$out" > /dev/null ;;
    *) basisu -ktx2 -mipmap -q 190 "$f" -output_file "$out" > /dev/null ;;
  esac
done
ls -la ktx2 | awk '{s+=$5} END {print "ktx2 total bytes", s}'
