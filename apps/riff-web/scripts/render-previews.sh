#!/bin/sh
set -eu
# Run from apps/riff-web after building the release Rust workspace.
# Uses the curated, credited DI already shipped with Studio.
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
for preset in src/studio/factory/*.json; do
  id=$(basename "$preset" .json)
  case "$id" in
    *lead|warm-blues) clip=lead ;;
    *rhythm|seattle-grunge) clip=rhythm ;;
    *) clip=chords ;;
  esac
  report=$(../../target/release/riffkernel render "src/audio/guitar/guitar-$clip.wav" "$scratch/$id.wav" "$preset")
  printf '%s\n' "$report" | grep -qx 'Output clamped samples: 0'
  ffmpeg -v error -y -i "$scratch/$id.wav" -map_metadata -1 -c:a libmp3lame -b:a 64k "src/tones/previews/$id.mp3"
done
