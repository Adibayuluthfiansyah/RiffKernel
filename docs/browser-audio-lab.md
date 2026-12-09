# Studio and Browser Audio Lab

The lab uses the same mono Rust DSP as the offline CLI. An AudioWorklet copies each input block into reusable WASM memory, calls Rust once, and copies bounded samples to the output. The fixed starter chain comes from the existing JSON v1 example. Gain, drive and bypass are smoothed. Filter cutoff updates retain history and ramp in Rust. Adding, removing, or reordering stages still mutes monitoring before the chain is replaced.

## Use and safety

Follow the [README](../README.md#run-studio) to launch on loopback. The configured preview URL for a production build is `http://127.0.0.1:4173`. A hosted build needs HTTPS and same-origin worklet and WASM files.

- **Guitar demo** is Studio’s default source. Choose a clip and a factory tone, then start audio. The demo uses the same effects chain as live input. [Recording credits](../README.md#guitar-demo-credits)
- **Synthetic demo** plays generated test tones without hardware. Audio Lab opens with this diagnostic source.
- **Local file** decodes a browser-supported file on the device. Select an audio file up to 32 MiB, three minutes and 96 MiB of decoded PCM. Play, pause, stop or loop. The renderer uses the first channel.
- **Live input** asks permission only after Start. System output is used. Available capture inputs and actually reported capture processing settings vary by browser. Use a compatible Hi-Z interface for guitar and wired headphones to reduce feedback risk.
- Guitar monitoring starts at zero. Enable it deliberately after checking the meter. The guitar monitor level defaults to −24 dB and is capped at −6 dB. Studio has a separate master fader that defaults to −3 dB. Emergency mute silences the Studio mix and disarms guitar monitoring. Escape first dismisses an open preset popup. Stop releases the guitar source and its capture tracks. Studio keeps the shared context available for Jam. Processed sample-peak meters are measured before the monitor gain.

The supported DSP rates are 44.1 and 48 kHz. Device rates may differ from the AudioContext rate. Demos and file playback need no capture permission. No account, backend, telemetry, CDN runtime dependency, or audio upload is used.

## Development and checks

```sh
# Repository root
cd apps/riff-web
npm run wasm
npm run lint
npm test
npm run build
npm run preview
```

`npm test` compares the optimized WASM output against Rust native fixtures at both rates and exercises the worklet code with a simulated host. It does not measure browser callback time or physical latency. The absolute native/WASM tolerance is `1e-5`.

For real browser smoke tests, keep the dev server running in another terminal. Use Playwright 1.65.2 or a verified compatible installation.

```sh
npm install --no-save --package-lock=false playwright@1.65.2
npx playwright install chromium firefox
npm run test:browser
```

Set `RIFF_URL=http://127.0.0.1:4173/lab.html` to test the static preview. Set `RIFF_STUDIO_URL` as well when testing a Studio hosted below the origin root. Screenshots written by the checks stay in ignored `test-results/`. Use a permitted real audio session and a wired loopback for device, dropout and latency validation. Node timings and simulated permissions provide no physical compatibility evidence.

The static build includes starter and factory preset data, the founder-selected logo and derived favicon, demo clips and previews, third-party notices, the worklet, stylesheets, HTML, WASM and the offline worker. Keep `public/` limited to approved build assets. The generated WASM is built locally. Client settings must be public values. [Architecture](web-architecture.md)

## Studio

Open the root route for Studio. The former `/studio.html` route redirects to Studio, and `/lab.html` opens the fixed diagnostic chain. Studio supports up to 16 serial stages. Drag a pedal title to reorder it, use Alt + Left/Right on the title, or use Move earlier and Move later. Drag a knob or use the arrow keys, Page Up/Down, and Home/End. Shift gives finer adjustments. Use the inspector for exact values and additional controls. The footswitch toggles bypass, and the LED follows the effective stage state. Listen dry temporarily bypasses the chain and preserves each effect's original setting.

Open Factory tones to read each preset’s character, input guidance and signal chain. The eight presets cover clean, blues, lead, grunge, metal and ambient rigs. The amp head offers clean, crunch and high-gain voicings with gain, three-band tone and master. Its speaker cabinet uses a synthesized 64-tap response. Both modules are original approximations. Delay, reverb and chorus are mono. Changing topology clears the replaced chain's effect tails and requires deliberate monitoring re-enable.

Import and export use the bounded JSON v1 format shared by Studio and the native CLI. Older RiffKernel builds can load only the effects they support. Studio stores up to 16 saved presets in local browser storage. Rename through the preset name field and save. Save as copy creates an independent local preset. Export and share the JSON file for backup or import on another device. If the local library has unreadable data, explicitly repair it to preserve valid entries. Clearing origin storage removes the saved library.

The Studio and Lab software paths were tested on Linux with Chromium 155 and Playwright Firefox 159, including guitar demo playback and preset reopen/import offline. Hardware suitability, analog latency and subjective tone quality require separate evaluation.

## Static hosting

Build release artifacts with Rust 1.97.1 and the `wasm32-unknown-unknown` target. Run `npm ci` and `npm run build` from `apps/riff-web`. Review the Rust runtime notices again if the release toolchain changes. Serve the contents of `dist/` from one HTTPS origin. Serve `riff-dsp.wasm` as `application/wasm`, JavaScript modules with a JavaScript MIME type, and the source license files and notices as UTF-8 plain text. Revalidate the HTML, service worker and other non-fingerprinted assets. Fingerprinted assets can use immutable caching. Keep the directory URL's trailing slash on nested mounts and serve the service worker from the application directory. An online visit installs the offline cache. A new cache version activates after earlier app tabs close. Check Studio and Audio Lab after the worker takes control, then reopen both offline. Publish only static files to the host.


## Play along in Jam

Load an MP3 or WAV in Studio’s Jam section. Files stay on the device and use the browser’s media decoder. Start the backing track independently, then start the guitar demo or select a compatible Hi-Z interface. On the guitar path, check Input peak and enable monitoring deliberately. Backing, guitar and master have independent level controls. Escape mutes the entire Studio mix and disarms guitar monitoring. Restore master output explicitly before re-enabling guitar monitoring.

Use the timeline to seek, or set A and B at least half a second apart to repeat a section. Playback speed is adjustable from 0.50× to 1.25×. Section loops use browser seeking and can include a gap. Jam transport state and backing files are independent of portable preset JSON.

## Explore, My Tones and sharing

Explore includes eight credited factory tones with previews rendered by the native RiffKernel DSP from the licensed Guitar-TECHS excerpts. Open a rig to inspect and play it in Studio, or choose Remix to retain its source revision in a new local copy. My Tones uses browser storage for presets and credits. A portable link contains a validated preset and provenance in a client-side fragment. Opening the link does not start audio. JSON export remains compatible with the native CLI and carries the rig only. Use a portable link to retain credits and remix lineage.

The Community tab uses an optional loopback-only Node server. Build the site, then run `npm run community` from `apps/riff-web` and open `http://127.0.0.1:4174/`. The server writes a bounded local catalog. Set `RIFF_COMMUNITY_FILE` to choose a separate storage file. Publications are immutable local posts with self-declared creator names. To publish a derivative, open the parent, remix, edit and publish again. The static build has no publishing backend. Browser storage is scoped to each server origin and port, so use a link or JSON export to move presets between dev and Community.
