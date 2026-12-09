# Offline DSP and host

## API and processing lifecycle

| API | Contract |
| --- | --- |
| `riff_dsp::ProcessConfig::new` | Fixed mono rate of 44.1 or 48 kHz and a maximum block length of 1–4,096 samples |
| `riff_dsp::Chain::prepare` | Allocate and initialize at most 16 stages from validated `Effect` and `Stage` values |
| `Chain::process` | Process a mutable mono block in place and carry filter and ramp state across blocks. Oversized blocks leave both input and state intact |
| `Chain::set_gain`, `Chain::set_bypass`, `Chain::reset` | Single-owner gain/drive and dry/wet ramps of about 2 ms. Reset clears effect history and takes the most recent control targets immediately |
| `Chain::set_effect` | Update validated parameters in a stage of the same type without reallocating or clearing history |
| `riff_host::Audio`, `read_wav`, `write_wav`, `levels` | Finite samples, source encoding, and sample peak/RMS diagnostics |
| `riff_host::Preset::from_json` / `Preset::read`, `render`, `generate` | Load a validated built-in chain, render in bounded blocks from fresh effect state, or generate a deterministic one-second fixture |

Gain and drive accept −36 to +36 dB. Low-pass and high-pass use second-order Butterworth biquads with double-precision coefficients and state. Cutoff can be 10–20,000 Hz. Cutoff changes ramp over 10 ms. Topology changes require a prepared chain. The original soft-clip stage remains base-rate tanh for preset compatibility. The new overdrive, distortion and amp stages use 4× oversampling. An already bypassed stage is dry, including while a filter keeps its history current. Invalid DSP input samples and nonfinite stage outputs are replaced with silence. Finite headroom remains between DSP stages. The offline host clamps the final output to [−1, 1] and reports how many samples it clamped.

`Chain::process` uses bounded loops with no allocation, locks, logging or I/O in its steady-state code. The host reads and allocates whole files outside that path. Block partitioning is tested for exact repeatability within the same build and fixture. Cross-platform bit identity and physical round-trip latency have no Phase 4 validation.

## Files and presets

The WAV reader handles little-endian RIFF/WAVE with a single format chunk and a single data chunk. The supported encodings are signed PCM16, signed PCM24, and IEEE float32, including extensible variants with full valid bits and a mono or unspecified mask. The input file and resulting float32 WAV are each limited to 64 MiB. The CLI rejects unsupported rates, stereo, compression, misaligned data, and nonfinite samples. Output remains at the input rate. The host performs no resampling or channel conversion.

Use an unused output path. An unsuccessful write attempts to remove the partial file it created. Only the final render applies sample clipping. A waveform generated directly with the API can carry finite values above full scale for diagnostic use.

The [offline demo](../examples/presets/offline-demo.json) uses the schema v1 envelope. It contains a preset ID, revision and display name, followed by a serial list of instance ID, effect ID, effect version, bypass, and typed parameters. The reader requires UTF-8 JSON and accepts up to 128 KiB and 16 stages. Unknown fields, versions, invalid values, and duplicate instance IDs or parameters are errors. The [shared effect catalog](../crates/riff-dsp/effects.json) lists supported IDs, keys, ranges, and defaults. Current effects use version 1. The [factory presets](../apps/riff-web/src/studio/factory/) can be rendered directly by the CLI.

External resource references, code loading, device settings, and account functions have no representation in the reader. The current contract covers importing ready-to-render built-in presets. Use Studio to submit editable parameters and export portable JSON.

## Dependencies and maintenance

The host uses locked [Serde 1.0.229](https://docs.rs/crate/serde/1.0.229) for typed input and [serde_json 1.0.154](https://docs.rs/crate/serde_json/1.0.154) for JSON parsing. Both upstream crates declare MIT OR Apache-2.0. Locked dependency changes should be reviewed with `cargo tree --workspace --locked` and `cargo audit` where cargo-audit and the RustSec advisory database are available. Unavailable audits should be recorded.

The build uses a narrow local WAV adapter after [Hound 3.5.1](https://docs.rs/crate/hound/3.5.1) could not resolve in the offline environment. The supported layout follows [WAVE format documentation](https://www.mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/WAVE.html) and [Microsoft’s extensible format reference](https://learn.microsoft.com/en-us/windows/win32/api/mmreg/ns-mmreg-waveformatextensible). Revisit a general-purpose WAV library when the build environment can validate it or requirements extend beyond the current format set.

## Reproduce the offline baseline

```sh
cargo build --release --locked -p riff-dsp --example offline_baseline
target/release/examples/offline_baseline
valgrind --tool=dhat --dhat-out-file=target/dhat-warm.json target/release/examples/offline_baseline allocation 0000
valgrind --tool=dhat --dhat-out-file=target/dhat-steady.json target/release/examples/offline_baseline allocation 1000
```

The example times only in-place DSP after 1,000 warmup blocks, with 20,000 measurements per rate and block size. The four-stage fixture matches the demo's settings. Report timing distributions and compare the DHAT totals between runs. Standard CI runs functional tests and imposes no performance thresholds. Run `cargo run --release --locked -p riff-dsp --example tone_metrics` for the new circuit-independent shapers, synthetic cabinet spectrum, and eight-stage rig timing.

## Next milestone acceptance criteria

The [Browser Audio Lab](browser-audio-lab.md) shares this DSP. Its browser validation targets desktop Chromium and Firefox. Verify synthetic signal parity, render-thread memory behavior, muted setup and failure recovery before a permitted Hi-Z hardware session. Measure physical latency and observable discontinuities per browser/device configuration. See the [web architecture](web-architecture.md) for the target design and evidence boundaries.
