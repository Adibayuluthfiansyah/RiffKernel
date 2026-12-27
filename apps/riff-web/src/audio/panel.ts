import brand from "../../../../assets/logo.svg";
import chords from "./guitar/guitar-chords.wav";
import rhythm from "./guitar/guitar-rhythm.wav";
import lead from "./guitar/guitar-lead.wav";
import { compatible, Session, type Input, type Levels } from "./session.ts";
import type { StudioMix } from "./mix.ts";
import { engineAssets } from "./assets.ts";
import panelMarkup from "./panel.html?raw";
import type { Stage } from "../wasm/engine.ts";
import type { Control } from "./protocol.ts";

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing control: ${id}`);
  return node as T;
}

const guitarClips = new Map(Object.entries({ chords, rhythm, lead }));

export function mountAudio(getStages: () => Stage[], guitarDemo = false, mixer?: StudioMix) {
  byId("audio-panel").outerHTML = panelMarkup;
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    void navigator.serviceWorker.register(new URL("riffkernel-sw.js", window.location.href)).catch(() => {});
  }
  const start = byId<HTMLButtonElement>("start");
  const stop = byId<HTMLButtonElement>("stop");
  const listen = byId<HTMLButtonElement>("listen");
  const mute = byId<HTMLButtonElement>("mute");
  const pause = byId<HTMLButtonElement>("pause");
  const status = byId("status");
  const monitorState = byId("monitor-state");
  const device = byId<HTMLSelectElement>("device");
  const file = byId<HTMLInputElement>("file");
  const loop = byId<HTMLInputElement>("loop");
  const master = byId<HTMLInputElement>("master");
  const trim = byId<HTMLInputElement>("input-trim");
  byId("input-trim-wrap").hidden = !mixer;
  if (mixer) {
    const gainLabel = document.querySelector<HTMLLabelElement>('label[for="master"]')!;
    gainLabel.textContent = "Guitar";
    byId("guitar-mix-channel").prepend(gainLabel.parentElement!, master);
  }
  const rate = byId("rate");
  const quantum = byId("quantum");
  const captureDetails = byId("capture-details");
  const guitarSource = byId("guitar-source");
  const guitarClip = byId<HTMLSelectElement>("guitar-clip");
  const guitarControls = byId("guitar-controls");
  const sourceToggles = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="source"]'));
  const guitarToggle = guitarSource.querySelector("input")!;
  const meters = ["input", "output"].map((name) => ({
    meter: byId<HTMLMeterElement>(`${name}-meter`),
    text: byId(`${name}-db`),
  }));
  let session: Session | undefined;
  const loopPreference = { demo: true, guitar: true, file: false };
  const supported = compatible();
  byId<HTMLImageElement>("brand").src = brand;
  guitarSource.hidden = !guitarDemo;
  if (guitarDemo) guitarToggle.checked = true;

  function mode() { return (sourceToggles.find((item) => item.checked)?.value ?? "demo") as Exclude<Input["mode"], "pluck">; }
  function say(message: string) { status.textContent = message; }

  function screen() {
    const running = Boolean(session);
    const source = mode();
    const live = source === "live";
    start.disabled = running || !supported || (live && !navigator.mediaDevices?.getUserMedia);
    stop.disabled = !running;
    listen.disabled = Boolean(mixer?.muted) || !session?.canConfigure || session.monitoring ||
      (session.input.mode !== "live" && !session.playing);
    mute.disabled = !session?.monitoring;
    if (mixer) byId<HTMLButtonElement>("jam-guitar-mute").disabled = mute.disabled;
    pause.hidden = !(session?.usable && session.input.mode !== "live");
    pause.textContent = session?.playing ? "Pause" : "Play";
    monitorState.textContent = session?.monitoring ? "Monitoring enabled" : "Monitoring muted";
    monitorState.dataset.armed = String(Boolean(session?.monitoring));
    sourceToggles.forEach((toggle) => { toggle.disabled = running || (toggle === guitarToggle && !guitarDemo); });
    device.disabled = running;
    file.disabled = running;
    byId("playback-controls").hidden = live;
    byId("file-controls").hidden = source !== "file";
    byId("live-controls").hidden = !live;
    guitarControls.hidden = source !== "guitar";
    guitarClip.disabled = running;
  }

  function setMeters(input = 0, output = 0) {
    [input, output].forEach((value, index) => {
      const { meter, text } = meters[index];
      const db = value > 0 ? 20 * Math.log10(value) : -Infinity;
      meter.value = Math.max(0, Math.min(1, (db + 60) / 60));
      text.textContent = `${Number.isFinite(db) ? db.toFixed(1) : "−∞"} dBFS`;
    });
  }

  function report(event: Levels) {
    setMeters(event.input, event.output);
    quantum.textContent = `${event.quantum} frames`;
    screen();
  }

  function readCapture(current: Session) {
    const actual = current.settings();
    if (!actual) return;
    const setting = (value: boolean | undefined) => value === undefined ? "unknown" : value ? "on" : "off";
    captureDetails.hidden = false;
    captureDetails.textContent = [
      actual.sampleRate ? `Capture ${actual.sampleRate.toLocaleString()} Hz` : "Capture rate unavailable",
      `echo cancellation ${setting(actual.echoCancellation)}`,
      `auto gain ${setting(actual.autoGainControl)}`,
      `noise suppression ${setting(actual.noiseSuppression)}`,
    ].join(" · ");
  }

  async function refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((item) => item.kind === "audioinput");
      const selected = device.value;
      device.replaceChildren(new Option("System default", ""));
      devices.forEach((item, index) => {
        if (item.deviceId && item.deviceId !== "default") {
          device.add(new Option(item.label || `Available input ${index + 1}`, item.deviceId));
        }
      });
      if ([...Array.from(device.options)].some((item) => item.value === selected)) device.value = selected;
    } catch {
      // Browsers may leave the system default as the only available route.
    }
  }

  function close(message = "Audio stopped. Monitoring is muted.") {
    const current = session;
    session = undefined;
    current?.close();
    rate.textContent = quantum.textContent = "—";
    captureDetails.hidden = true;
    setMeters();
    say(message);
    screen();
  }

  function messageFor(error: unknown) {
    if (error instanceof DOMException) {
      if (error.name === "NotAllowedError" || error.name === "SecurityError") return "Audio permission was denied. Update browser permissions or choose the synthetic demo.";
      if (error.name === "NotFoundError" || error.name === "OverconstrainedError") return "The selected input is unavailable. Check the connection or choose another device.";
      if (error.name === "NotReadableError") return "The input could not open. Check whether another application is using it.";
    }
    return error instanceof Error ? error.message : String(error);
  }

  start.addEventListener("click", async () => {
    let current: Session | undefined;
    try {
      let input: Input;
      const source = mode();
      if (source === "file") {
        if (!file.files?.[0]) { say("Choose a local audio file first."); return; }
        input = { mode: "file", file: file.files[0], loop: loop.checked };
      } else if (source === "live") {
        input = { mode: "live", device: device.value };
      } else if (source === "guitar") {
        const url = guitarClips.get(guitarClip.value);
        if (!url) { say("Choose a guitar demo clip first."); return; }
        input = { mode: "guitar", url, loop: loop.checked };
      } else {
        input = { mode: "demo", loop: loop.checked };
      }
      const graph = mixer?.start();
      current = new Session({
        shared: graph && { context: graph.context as AudioContext, guitar: graph.guitar },
        input, stages: getStages().map((stage) => ({ ...stage })), levels: report,
        changed: screen, assets: engineAssets,
        fault(message) {
          if (session !== current) return;
          if (!current?.usable) close(message);
          else { setMeters(); say(message); screen(); }
        },
      });
      session = current;
      current.setInputTrim(trim.valueAsNumber);
      say(input.mode === "live" ? "Waiting for input permission and engine setup." : "Starting the Rust audio engine.");
      screen();
      await current.start();
      if (session !== current) return;
      rate.textContent = `${current.rate.toLocaleString()} Hz`;
      current.setMaster(master.valueAsNumber);
      // The user may have edited controls while startup was pending.
      current.update({ stages: getStages() });
      readCapture(current);
      if (current.input.mode === "live") void refreshDevices();
      say("Engine ready. Check the signal, then enable monitoring when ready.");
      screen();
    } catch (error) {
      if (current === session) close(messageFor(error));
    }
  });

  for (const toggle of sourceToggles) {
    toggle.addEventListener("change", () => {
      const source = mode();
      if (source === "live") {
        say(typeof navigator.mediaDevices?.getUserMedia === "function"
          ? "Start audio to request access to the selected input."
          : "Live input is unavailable in this browser session.");
        void refreshDevices();
      } else if (source === "file") {
        say("Choose a local audio file. It stays on this device.");
      } else if (source === "guitar") {
        say("Choose a guitar clip and start audio. No input device is needed.");
      } else {
        say("Ready to play the synthetic demo. Microphone access is not needed.");
      }
      if (source !== "live") loop.checked = loopPreference[source];
      screen();
    });
  }

  stop.addEventListener("click", () => close());
  listen.addEventListener("click", () => { session?.enable(); screen(); });
  mute.addEventListener("click", () => { session?.mute(); screen(); });
  pause.addEventListener("click", () => {
    if (session?.playing) { session.pause(); setMeters(); say("Playback paused."); }
    else { session?.play(); say("Playing. Enable monitoring when ready."); }
    screen();
  });
  loop.addEventListener("change", () => {
    const source = mode();
    if (source !== "live") loopPreference[source] = loop.checked;
    session?.setLoop(loop.checked);
  });
  trim.addEventListener("input", () => {
    byId("input-trim-value").textContent = `${trim.value} dB`;
    session?.setInputTrim(trim.valueAsNumber);
  });
  master.addEventListener("input", () => {
    byId("master-value").textContent = `${master.value} dB`;
    session?.setMaster(master.valueAsNumber);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.repeat && !event.defaultPrevented && session?.monitoring) {
      session.mute();
      screen();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && session?.input.mode === "live") {
      close("Live input stopped when this tab was hidden.");
    }
  });
  window.addEventListener("pagehide", () => close());
  say(!supported ? "Browser audio needs WebAssembly and AudioWorklet on HTTPS or localhost." : guitarDemo
    ? "Try a factory tone with the guitar demo. Start audio, then enable monitoring when ready."
    : "Try the synthetic demo without hardware, or choose a local file or live input. Start audio, then enable monitoring when ready.");
  screen();
  return { refresh: screen, muteGuitar() { session?.mute(); screen(); }, apply(control: Control, message?: string) {
    if (!session?.usable) return;
    session.update(control);
    if (message) say(message);
    screen();
  } };
}
