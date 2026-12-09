# Web-first architecture

The first public RiffKernel application runs in a browser with Rust DSP and local audio. The offline Rust CLI remains available to contributors. Linux is the current development environment. Chromium and Firefox desktop are the first browser validation targets. Support is published per tested browser, OS, interface, route and sample rate. Native desktop and mobile depend on evidence of demand.

## Components and repository layout

| Path | Responsibility | Dependency direction |
| --- | --- | --- |
| `crates/riff-dsp/` | Existing safe, dependency-free mono DSP, effect IDs, typed parameters and prepared serial chains | Rust standard library only |
| `crates/riff-host/` | Existing native WAV I/O, JSON preset import, offline render and diagnostic CLI | `riff-dsp`; current native host packages |
| `crates/riff-wasm/` | Browser adapter exposing a prepared chain, fixed sample storage and bounded control calls | `riff-dsp`; direct Cargo WASM ABI |
| `apps/riff-web/` | TypeScript audio controller, AudioWorklet, diagnostic UI, and Studio | Generated WASM, Web Audio, TypeScript and Vite |

The browser build compiles the adapter for `wasm32-unknown-unknown`. Node and browser automation are development tools. Users need a supported browser and, for live playing, compatible guitar hardware.

The existing DSP uses scalar floats, math, slices and a stage vector allocated at preparation. The review found no device, filesystem, threading or native library dependency in the crate. The Rust WASM target supports these categories. The linked release artifact has no WASM host imports. It uses direct Cargo compilation and a small numeric ABI, with no binding generator. Native/WASM parity passed in Node. Browser execution and physical timing are separate checks. [Rust target support](https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-unknown.html) · [Lab guide](browser-audio-lab.md)

## Browser data and control paths

```mermaid
flowchart LR
  G[Guitar and Hi-Z interface] --> I[Permitted audio input]
  D[Authorized dry demo clip] --> X[Source selection]
  I --> X
  X --> W[AudioWorklet and riff-wasm serial DSP]
  W --> L[Protected guitar monitor gain]
  L --> M[Studio stereo master mixer and safety limit]
  J[Local Jam backing or tone preview] --> M
  M --> O[Browser system output]
  U[Web controller] -->|Bounded controls and setup| W
  W -->|Meters and status at low rate| U
  U --> P[Local browser storage and portable presets]
  U -->|Explicit local publication| H[Optional loopback Community catalog]
```

- **Control thread.** The page owns device permission, source selection, context state, setup, preset inspection and storage. Fetch and compile WASM off the render path. Load the same-origin worklet module via `audioWorklet.addModule()`. Pass a compiled `WebAssembly.Module` through `processorOptions` and instantiate it in worklet setup. This path needs browser execution tests. Require worker readiness before input connection and monitor enable. Serve version-matched JS/WASM with correct MIME types from HTTPS or trustworthy loopback during development. Test the built output and content security policy with the actual hosting configuration. [Web Audio specification](https://www.w3.org/TR/webaudio-1.0/) · [Chrome worklet design patterns](https://developer.chrome.com/blog/audio-worklet-design-pattern)
- **Render thread.** One worklet owns one Rust chain. Prepare filters, allocate owned sample storage, and cache typed views before rendering. Read each quantum's actual channel and frame lengths. Copy the selected input channel into the reusable WASM buffer once, process that slice in place, then copy once into the browser-owned output. Keep one bounded call per supported block and silence/report missing input, invalid frames, or capacity overflow without hardcoding 128 or growing memory. Verify the buffer identity/size stays stable during playback. Avoid slice-marshalling allocations, per-block JS views, logging and messages. Profile JS glue and WASM separately before considering shared memory, rings, fixed-quantum adapters or zero-copy designs. [AudioWorkletProcessor.process](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletProcessor/process)
- **Updates.** Send coalesced, generation-tagged bounded controls via `MessagePort` with a capped update rate and acknowledgement. Apply the latest validated gain, drive or bypass at a block boundary and use Rust smoothing. Keep continuous audio out of the port. Send decimated meters and bounded fault/status counts. The Lab and Studio send validated parameter changes to the existing processor. Rust smooths cutoff and tone updates while retaining effect history. Studio mutes before topology changes, prepares the new chain in a separate worklet message handler, and waits for acknowledgement before deliberate re-enable. Replacing the chain clears effect tails and can consume render-thread time. A browser `AudioParam` is appropriate for the final gain ramp. Evaluate sample-accurate effect automation later.
- **Clock and rate.** Studio shares one interactive-hint `AudioContext` for guitar, Jam and previews. The DSP uses its actual `sampleRate` at 44.1 or 48 kHz. If the default rate is unsupported, the app requests a supported rate. Capture settings are reported separately because the browser may resample before the worklet. [AudioContext construction](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/AudioContext) · [Track settings](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/getSettings)
- **Permissions and routing.** Use a top-level secure page. Request `getUserMedia({ audio: … })` only after the user selects live input. Refresh device labels after permission and use a selected `deviceId` where available. Handle parked prompts, denied/revoked permission, device busy/absent, device change, track ended/mute and stale results after cancellation. Request echo cancellation, automatic gain and noise suppression off where exposed. Compare supported constraints and actual track settings. Report unknown or enforced processing as a compatibility caveat. Record the interface's exposed channel mapping. Verify input choice in hardware because browser/OS downmixing can occur before the worklet. Start with the system output. Offer explicit sink selection only after feature detection and successful permission and routing checks. [Capture](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) · [Device enumeration](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/enumerateDevices) · [Constraints](https://developer.mozilla.org/en-US/docs/Web/API/MediaTrackConstraints) · [Output routing](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/setSinkId)
- **Safety and lifecycle.** Offer demo and live capture as separate user actions. Create or resume the context from a gesture and observe its actual state. Start with monitor gain zero and bounded finite DSP output. After signal check, the user explicitly enables a low-level ramp with wired headphones. Recommend disabling parallel hardware direct monitoring during app playback and avoid speakers near capture. On suspend/interruption, route change, failed DSP, or loss of app control, mute and disarm. Recheck on visibility and state changes. End the session by stopping tracks and disconnecting or closing the graph. Switching routes or recovering after a fault requires a fresh action. Browser-managed routing faults may be exposed differently and must be tested. [Autoplay](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay) · [Context state](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/state)

## Storage and deployment

Studio stores its preset library in localStorage. The browser and offline CLI share the bounded bundled-effect JSON v1 contract. Studio validates imported data outside processing and leaves the active rig unchanged when validation fails. Portable links carry preset data and attribution in the URL fragment. Users can export a preset to recover it if browser storage is cleared or unavailable. Presets cannot select an audio route, enable monitoring, execute code or fetch assets.

The static HTTPS build includes a versioned service worker cache for the shell, WASM/worklet, branding, notices, presets and demo audio. Installed workers serve a verified asset manifest while a new worker waits for earlier app tabs to close. Explore ships a curated catalog. The optional Community server is loopback-only. See [static hosting](browser-audio-lab.md#static-hosting) for deployment and cache checks.

Use mainstream Chromium and Firefox on Linux for the initial automated and headed manual checks. Real devices and browser release builds are required alongside automated checks. A supported-browser list needs evidence, per combination, for permission, routing, stability and latency. Later evaluate Safari/iOS and Android with their own media-session, interruption, interface power/routing, and background behavior checks. [Playwright browser coverage](https://playwright.dev/docs/browsers)
