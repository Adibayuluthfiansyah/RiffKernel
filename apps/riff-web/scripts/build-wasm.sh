#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
if [ -n "${RIFF_RUST_STD_VENDOR:-}" ]; then
    RUSTC_BOOTSTRAP=1 cargo -Z build-std=std,panic_abort \
        --config 'source.crates-io.replace-with="riff-vendored"' \
        --config "source.riff-vendored.directory='$RIFF_RUST_STD_VENDOR'" \
        build --offline --locked -p riff-wasm --release --target wasm32-unknown-unknown
else
    cargo build --locked -p riff-wasm --release --target wasm32-unknown-unknown
fi
target=$(cargo metadata --no-deps --offline --locked --format-version 1 | node -p 'JSON.parse(require("node:fs").readFileSync(0,"utf8")).target_directory')
mkdir -p apps/riff-web/public
cp "$target/wasm32-unknown-unknown/release/riff_wasm.wasm" apps/riff-web/public/riff-dsp.wasm
