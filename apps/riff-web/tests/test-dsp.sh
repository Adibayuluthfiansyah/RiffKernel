#!/bin/sh
set -eu
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
cargo run --manifest-path ../../Cargo.toml --locked --offline -q -p riff-wasm --example parity_reference > "$fixture/native.jsonl"
RIFF_NATIVE_FIXTURE="$fixture/native.jsonl" RIFF_STUDIO_EXPORT="$fixture/studio.json" \
  node --test --test-isolation=none tests/dsp.test.mjs tests/studio.test.mjs tests/session.test.mjs tests/jam.test.mjs tests/tones.test.mjs
cargo run --manifest-path ../../Cargo.toml --locked --offline -q -p riff-host --bin riffkernel -- \
  generate "$fixture/input.wav"
cargo run --manifest-path ../../Cargo.toml --locked --offline -q -p riff-host --bin riffkernel -- \
  render "$fixture/input.wav" "$fixture/output.wav" "$fixture/studio.json"
for preset in src/studio/factory/*.json; do
  report=$(cargo run --manifest-path ../../Cargo.toml --locked --offline -q -p riff-host --bin riffkernel -- \
    render "$fixture/input.wav" "$fixture/$(basename "$preset" .json).wav" "$preset")
  printf '%s\n' "$report"
  printf '%s\n' "$report" | grep -qx 'Output clamped samples: 0'
done
