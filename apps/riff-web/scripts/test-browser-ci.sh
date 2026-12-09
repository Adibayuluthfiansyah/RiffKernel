#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
engine="${1:?Usage: bash scripts/test-browser-ci.sh chromium|firefox [smoke|full]}"
case "$engine" in chromium|firefox) ;; *) echo "Unsupported browser: $engine" >&2; exit 2 ;; esac
suite="${2:-full}"
case "$suite" in smoke|full) ;; *) echo "Unsupported browser suite: $suite" >&2; exit 2 ;; esac

test -f dist/riff-dsp.wasm || { echo 'Run npm run build before browser CI.' >&2; exit 1; }
umask 077
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
preview_port="${RIFF_CI_PREVIEW_PORT:-4173}"
export RIFF_STUDIO_URL="http://127.0.0.1:$preview_port/"
export RIFF_URL="${RIFF_STUDIO_URL}lab.html"
export RIFF_TEST_RESULTS="${RIFF_TEST_RESULTS:-$PWD/test-results}"
mkdir -p "$RIFF_TEST_RESULTS"

node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port "$preview_port" --strictPort > "$RIFF_TEST_RESULTS/$engine-preview.log" 2>&1 &
server_pids=("$!")
cleanup() {
  kill "${server_pids[@]}" 2>/dev/null || true
  wait "${server_pids[@]}" 2>/dev/null || true
  rm -rf "$scratch"
}
trap cleanup EXIT

ready() {
  for _ in {1..40}; do
    kill -0 "$1" 2>/dev/null || break
    if curl --noproxy '*' -fsS --max-time 1 "${2}riff-dsp.wasm" 2>/dev/null | cmp -s - dist/riff-dsp.wasm; then
      return
    fi
    sleep .25
  done
  echo "Server $2 failed readiness or served a different build. See logs in $RIFF_TEST_RESULTS." >&2
  return 1
}
ready "${server_pids[0]}" "$RIFF_STUDIO_URL"
if [[ "$suite" == smoke ]]; then
  unset RIFF_COMMUNITY_URL RIFF_TEST_OFFLINE
  RIFF_TEST_SURFACES=audio-safety npm run test:browser -- "$engine"
  exit 0
fi

export RIFF_COMMUNITY_URL=http://127.0.0.1:4174/
export RIFF_TEST_OFFLINE=1
RIFF_COMMUNITY_FILE="$scratch/tones.json" node scripts/community.mjs > "$RIFF_TEST_RESULTS/$engine-community.log" 2>&1 &
server_pids+=("$!")
ready "${server_pids[1]}" "$RIFF_COMMUNITY_URL"

status=0
npm run test:browser -- "$engine" || status=1
if [[ "${RIFF_CI_ENDURANCE:-0}" == 1 ]]; then
  node tests/endurance.mjs "$engine" "$scratch/backing.wav" || status=1
fi
exit "$status"
