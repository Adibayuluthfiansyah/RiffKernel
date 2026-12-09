# Third-party acknowledgements

This document supplements the [browser distribution notices](apps/riff-web/public/third-party-notices.txt), which include the applicable upstream copyright and license texts for browser assets and runtime components. [Source licensing](README.md#license) and [branding](BRAND.md) have separate terms.

## Guitar-TECHS

[Guitar-TECHS: An Electric Guitar Dataset Covering Techniques, Musical Excerpts, Chords and Scales Using a Diverse Array of Hardware](https://zenodo.org/records/14963133), version 1, by Hegel Emmanuel Pedroza Villalobos, Termeh Taheri, Wallace Abreu, Ryan Corey and Iran R. Roman, is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The three DI WAVs select one channel from Player 03 recordings, trim and fade the clips, adjust peaks to −12 dBFS, add one second of silence, and encode mono 48 kHz PCM16. The eight preview MP3s apply factory presets to those excerpts with RiffKernel DSP, then encode mono 48 kHz MP3. See the [source files, timestamps and preset mapping](README.md#guitar-demo-credits). Keep these credits, the source and license links, and the description of adaptations with any separately distributed copy of the audio.

The separate [academic paper](https://arxiv.org/abs/2501.03720) is by Hegel Pedroza, Wallace Abreu, Ryan M. Corey and Iran R. Roman.

## Software

- The static bundle includes the Vite modulepreload helper and Rust runtime code in WASM. The browser notices carry the Vite MIT text and the applicable Rust runtime, compiler-builtins, libm and Unicode notices.
- The [Cargo lockfile](Cargo.lock) pins native and build dependencies. Native binary redistribution requires notices for the linked components of each target. The [npm lockfile](apps/riff-web/package-lock.json) also records development dependencies, including Lightning CSS, which is used under MPL-2.0 at build time. Its executable is outside the static distribution.
- FFmpeg is an external preview-rendering tool. The application distribution includes the resulting credited MP3 files. It contains no FFmpeg or LAME executable or linked library.
