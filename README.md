<h1 align="center">RiffKernel</h1>

<p align="center">
  <img src="assets/banner-vector.png" alt="RiffKernel — The Core of Your Tone." width="640">
</p>

<p align="center"><strong>The Core of Your Tone.</strong></p>

<p align="center"><strong>RiffKernel v0.1.0 — Experimental Public Beta</strong></p>

<p align="center">RiffKernel is a browser-first guitar effects workstation with local Rust/WASM processing.</p>

<h2 align="center">Product Demo</h2>

<p align="center">
  <img src="assets/demo/riffkernel-preview.gif" alt="RiffKernel Studio loads a factory tone and adjusts the amplifier on a modular pedalboard">
</p>

<p align="center">
  <a href="https://github.com/Adibayuluthfiansyah/RiffKernel/releases/download/v0.1.0/riffkernel-demo-v0.1.0.mp4"><strong>Download the full demo with audio (MP4)</strong></a>
</p>

<p align="center">
  The preview shows factory tone selection and amp controls in Studio. The full demo also covers dry and processed guitar audio, backing-track practice in Jam, and finding and saving tones. <a href="assets/demo/ATTRIBUTION.md">Demo credits and audio licensing</a>.
</p>

<a name="volunteer-hardware-testing"></a>

## Community Hardware Testing — Help Wanted

Automated Rust, WASM, and browser tests have passed. Real electric guitar input and Hi-Z interface compatibility still need hands-on testing. Analog latency, driver XRuns, hardware stability, and tone impressions also remain unverified.

Guitarists and audio enthusiasts, try RiffKernel with a real electric guitar and an audio interface in Hi-Z (instrument) mode. Start at low output volume and follow the [browser audio safety guide](docs/browser-audio-lab.md). Please share setups that work as well as problems.

- Use the [Hardware Compatibility Report](.github/ISSUE_TEMPLATE/hardware_compatibility.yml) to share your OS, browser version, guitar and pickups, interface, input mode, and sample rate. Tell us about perceived latency, noise, dropouts, stability, and how the tones sound to you. Check monitoring, emergency mute, and safe restore. Include Jam observations if you tried it.
- File reproducible problems through **GitHub Issues → New issue → Bug report** using the [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.yml). Include expected and actual behavior and leave out personal information and private recordings.

## Workspaces and features

Five workspaces share one audio session. **Studio** has a modular pedalboard, original amp and cabinet models, and time-based effects. **Jam** mixes a local stereo backing track with the guitar signal and supports speed changes and A–B looping. **Explore** offers eight factory tones. **My Tones** holds saved and imported rigs. **Community** supports publishing and discovery with the optional local server. Export JSON for the native CLI or share a portable link to retain attribution and remix lineage. The CLI also generates test signals, inspects WAV files, and renders presets offline.

## Run Studio

Use Node 24+, npm, Rust 1.97+, and a browser with AudioWorklet support. Browser software was tested on Linux with Chromium 155.0.8059.84 and Playwright Firefox 159.0.

```sh
rustup target add wasm32-unknown-unknown
cd apps/riff-web
npm ci
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). In **Audio Setup**, select **Guitar demo**, choose a clip, and press **Start audio**. Set your device output volume low, check the meters, then explicitly select **Enable monitoring**. **Emergency mute** silences the master output. **Restore master output** leaves guitar monitoring disarmed until you enable it again.

For live input, use an electric guitar and a USB audio interface with an instrument (Hi-Z) input. Select **Live input** in Audio Setup and grant browser permission. Start at low volume, use wired headphones to reduce acoustic feedback, and follow the [browser audio safety guide](docs/browser-audio-lab.md). Opening standalone **Audio Lab** from Audio Setup can interrupt the active session.

From `apps/riff-web`, run `npm run build` then `npm run preview` for the local production build. On HTTPS or localhost, the service worker caches the workspaces, demo clips, and Audio Lab after installation. Presets and local audio files stay on the device. The static app supports curated tones and portable sharing. After building, run `npm run community` to enable local publishing on loopback only.

### Guitar demo credits

The demo uses original Player 03 electric guitar DI recordings from [Guitar-TECHS: An Electric Guitar Dataset Covering Techniques, Musical Excerpts, Chords and Scales Using a Diverse Array of Hardware](https://zenodo.org/records/14963133) (v1) by Hegel Emmanuel Pedroza Villalobos, Termeh Taheri, Wallace Abreu, Ryan Corey and Iran R. Roman, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Source files are in `P3_music/audio/directinput/`. The separate [Guitar-TECHS paper](https://arxiv.org/abs/2501.03720) by Hegel Pedroza, Wallace Abreu, Ryan M. Corey and Iran R. Roman describes the recordings and acknowledges guitarists David Pang and Rodolfo Samperio.

| Demo | Original track | Excerpt |
| --- | --- | --- |
| Clean chords | `directinput_11.wav` | 0–10 s |
| Picked rhythm | `directinput_02.wav` | 0–9 s |
| Lead phrase | `directinput_08.wav` | 16–24 s |

RiffKernel selected one of the identical channels, trimmed and faded the clips, adjusted peaks to −12 dBFS, added one second of silence for effect tails and converted to mono 48 kHz PCM16. The clips feed the same local effects chain as other sources. The eight factory tone previews render these excerpts through the named presets and encode the output as mono 48 kHz MP3. Crystal Clean and Ambient Clean use chords. Thrash Rhythm, Seattle Grunge and Modern Metal Rhythm use picked rhythm. Warm Blues, British Lead and Modern Metal Lead use the lead phrase. These adaptations retain the Guitar-TECHS attribution and CC BY 4.0 license.

See the [third-party acknowledgements](THIRD_PARTY_NOTICES.md) and the [full notices](apps/riff-web/public/third-party-notices.txt) shipped with the browser build.

## Try the offline CLI

Use Rust 1.97 or later with Cargo. CI is configured for Rust 1.97.1. A first build needs the locked crates from crates.io or a populated Cargo cache.

```sh
cargo build --release --workspace --locked
demo=$(mktemp -d)
target/release/riffkernel --help
target/release/riffkernel generate "$demo/input.wav" multitone 48000
target/release/riffkernel inspect "$demo/input.wav"
target/release/riffkernel render "$demo/input.wav" "$demo/processed.wav" examples/presets/offline-demo.json 128
target/release/riffkernel inspect "$demo/processed.wav"
```

The renderer creates a fresh file and reports peak, RMS, and the number of samples clamped at output. Supported input is mono PCM16, PCM24, or float32 WAV at 44.1 or 48 kHz. Output is mono float32 WAV at the input sample rate. Use the [example preset](examples/presets/offline-demo.json) to adjust gain, drive, filter cutoffs, order, or bypass.

## Workspace

| Path | Purpose |
| --- | --- |
| [crates/riff-dsp](crates/riff-dsp/) | Mono serial Rust DSP and shared effect parameter catalog |
| [crates/riff-host](crates/riff-host/) | WAV I/O, preset validation, offline render API, and the `riffkernel` CLI |
| [crates/riff-wasm](crates/riff-wasm/) | Bounded browser adapter for the shared DSP |
| [apps/riff-web](apps/riff-web/) | Studio, Audio Lab, AudioWorklet, and static build |

The [web architecture](docs/web-architecture.md) explains DSP ownership and audio routing. See the [static hosting instructions](docs/browser-audio-lab.md#static-hosting) to prepare the browser distribution.

## Validate

```sh
cargo fmt --all -- --check
cargo check --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo test --workspace --release --locked
cargo doc --workspace --no-deps --locked
```

Use `--offline` with Cargo build, check, test, Clippy, and doc commands when the cache is populated. See the [offline DSP guide](docs/offline-dsp.md) for the API, format limits, performance baseline commands, and the next live-audio acceptance criteria.

## Contribute

See the [contribution guide](CONTRIBUTING.md), [private security reporting policy](SECURITY.md), and [volunteer hardware testing checklist](#volunteer-hardware-testing).

Include reproduction steps and your browser, operating system, and sample rate with audio bug reports. Run the checks above and `npm run lint`, `npm test`, and `npm run build` from `apps/riff-web` when changing the browser application.

Submit only contributions you have the right to license. By submitting original source code, you offer it under MIT OR Apache-2.0. Preserve upstream copyright and license notices and identify separately licensed material and its source. Keep credentials, personal information, private recordings, and audio or artwork you lack permission to share out of submissions.

## License

Copyright (c) 2026 Adibayuluthfiansyah.

Original RiffKernel source code is dual-licensed under the [MIT License](LICENSE-MIT) or the [Apache License, Version 2.0](LICENSE-APACHE), at your option. The grant covers code the contributors are authorized to license. Third-party components and audio assets retain their respective licenses. [RiffKernel branding](BRAND.md) is governed separately. See the [asset register](ASSETS.md) for artwork origins and audio credits.
