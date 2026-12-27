# RiffKernel assets

This register covers the artwork and audio used by the browser app and the README. The [source code license](README.md#license), [branding policy](BRAND.md) and [third-party notices](THIRD_PARTY_NOTICES.md) describe the terms for their respective materials.

## Studio and Home

These files live in [`apps/riff-web/src/instrument/assets/`](apps/riff-web/src/instrument/assets/).

| Files | What they contain | Origin |
| --- | --- | --- |
| `rk01.webp`, `rk01-small.webp` | The RK-01 electric guitar | Generated for RiffKernel with OpenAI image generation in Codex. The smaller file is a 1024-pixel-wide version of the same image. |
| `output.webp` | Microphone in front of a speaker cabinet | A second image generated for RiffKernel with the same tool. |
| `v35-room-backdrop.webp` | Studio room | WebP conversion of a local procedural render of the room and lighting. |
| `v36-amp-cabinet-stage.webp`, `v36-jack-cable.webp` | Amplifier stack and instrument cable | WebP conversions of local procedural renders of RiffKernel hardware. |
| `one-riff.svg` | “One riff. Three rigs.” headline | Custom lettering drawn with SVG paths. |
| `grain.svg` | Surface texture | Procedural SVG noise. |
| `v36-guitar-metrics.json` | Six string positions and tuning data | Alignment data for the playable guitar. Keep it in sync with both sizes of the RK-01 image. |

The two generated scenes used text prompts without reference images. The project verified all three WebP exports against the original outputs by reproducing the conversions byte for byte. This records their origin without claiming exclusive rights to generated imagery or endorsement by OpenAI.

The source licenses apply to original code, including the rendering code. This register makes no separate license grant for the images. For reuse of the artwork outside RiffKernel, contact the [maintainer](https://github.com/Adibayuluthfiansyah).

## Identity and product demo

- The pick, waveform, wordmark, banner and favicons are covered by [BRAND.md](BRAND.md).
- The [README preview](assets/demo/riffkernel-preview.gif) shows an earlier Studio build. The [demo credits](assets/demo/ATTRIBUTION.md) describe the silent GIF and the soundtrack of the accompanying video.

## Audio

The three [guitar demo clips](apps/riff-web/src/audio/guitar/) and eight [factory previews](apps/riff-web/src/tones/previews/) derive from Player 03 recordings in [Guitar-TECHS v1](https://zenodo.org/records/14963133), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [demo credits](README.md#guitar-demo-credits) list the creators, source recordings, excerpt times and edits. Keep the attribution, source, license link and modification details with redistributed copies.

The interactive strings and built-in Jam practice groove are synthesized by the app. The [browser notices](apps/riff-web/public/third-party-notices.txt) travel with the static build.
