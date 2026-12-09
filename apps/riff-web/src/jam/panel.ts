import { byId } from "../audio/panel.ts";
import { StudioMix } from "../audio/mix.ts";
import { clock, loopRange, MAX_TRACK_BYTES, position, seekPosition, speeds } from "./transport.ts";

export type JamTransportSnapshot = {
  loaded: boolean;
  playing: boolean;
  trackName: string;
  now: string;
  duration: string;
};

export function mountJam(
  mixer: StudioMix,
  muteGuitar: () => void,
  refreshGuitar: () => void,
  onState?: (snapshot: JamTransportSnapshot) => void,
) {
  const play = byId<HTMLButtonElement>("jam-play");
  const file = byId<HTMLInputElement>("jam-file");
  const seek = byId<HTMLInputElement>("jam-seek");
  const repeat = byId<HTMLInputElement>("jam-repeat");
  const speed = byId<HTMLSelectElement>("jam-speed");
  const section = byId<HTMLInputElement>("jam-section");
  const results = byId("jam-status");
  const emergency = byId<HTMLButtonElement>("master-emergency");
  const restore = byId<HTMLButtonElement>("restore-master");
  const masterStatus = byId("mix-status");
  const backingGain = byId<HTMLInputElement>("backing-gain");
  const backingMute = byId<HTMLButtonElement>("backing-mute");
  const masterGain = byId<HTMLInputElement>("mix-gain");
  const mixerMeters = ["guitar", "backing", "mix"].map((channel) => ({
    meter: byId<HTMLMeterElement>(`${channel}-channel-meter`), value: byId(`${channel}-channel-level`),
  }));
  const stop = byId<HTMLButtonElement>("jam-stop");
  const back = byId<HTMLButtonElement>("jam-back");
  const forward = byId<HTMLButtonElement>("jam-forward");
  const markA = byId<HTMLButtonElement>("jam-a");
  const markB = byId<HTMLButtonElement>("jam-b");
  const clear = byId<HTMLButtonElement>("jam-reset");
  const remove = byId<HTMLButtonElement>("jam-remove");
  const controls = [play, stop, back, forward, seek, speed, repeat, markA, markB];
  type Track = { audio: HTMLAudioElement; url: string; controller: AbortController; source?: MediaElementAudioSourceNode };
  let current: Track | undefined;
  let candidate: Track | undefined;
  let a: number | undefined;
  let b: number | undefined;
  let frame = 0;
  let lastMeter = -Infinity;
  let expectedPlayback = false;
  let busy = false;

  function status(message: string) { results.textContent = message; }

  function render() {
    const audio = current?.audio;
    const duration = audio?.duration ?? 0;
    const ready = Number.isFinite(duration) && duration > 0;
    const time = position(audio?.currentTime ?? 0, duration);
    controls.forEach((control) => control.disabled = !ready);
    clear.disabled = a === undefined && b === undefined;
    remove.disabled = !current;
    section.disabled = !ready || !loopRange(a ?? NaN, b ?? NaN, duration);
    seek.max = String(ready ? duration : 0);
    seek.value = String(time);
    seek.setAttribute("aria-valuetext", `${clock(time)} of ${clock(duration)}`);
    seek.style.setProperty("--position", `${ready ? 100 * time / duration : 0}%`);
    byId("jam-now").textContent = clock(time);
    byId("jam-duration").textContent = clock(duration);
    byId("jam-marks").textContent = `A ${a === undefined ? "—" : clock(a, true)} · B ${b === undefined ? "—" : clock(b, true)}`;
    play.textContent = audio && !audio.paused ? "Pause track" : "Play track";
    byId("jam-player").dataset.playing = String(Boolean(audio && !audio.paused));
    onState?.({
      loaded: Boolean(current && ready),
      playing: Boolean(audio && !audio.paused),
      trackName: byId("jam-name").textContent || "No track loaded",
      now: clock(time),
      duration: clock(duration),
    });
  }

  function enforceLoop() {
    const audio = current?.audio;
    if (!audio || !expectedPlayback || audio.seeking || !section.checked) return;
    const range = loopRange(a ?? NaN, b ?? NaN, audio.duration);
    if (range && audio.currentTime >= range.b) {
      audio.currentTime = range.a;
      if (audio.paused) void audio.play().catch(() => {
        if (current?.audio !== audio || !expectedPlayback) return;
        expectedPlayback = false;
        status("Loop playback stopped. Press Play track to continue.");
      });
    }
  }

  function tick(time: number) {
    enforceLoop();
    if (mixer.active && time - lastMeter >= 80) {
      if (current && !current.audio.paused) render();
      lastMeter = time;
      mixerMeters.forEach(({ meter, value }, channel) => {
        const peak = mixer.level(channel);
        const db = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
        meter.value = Math.max(0, Math.min(1, (db + 60) / 60));
        value.textContent = Number.isFinite(db) ? `${db.toFixed(1)} dBFS` : "−∞ dBFS";
      });
    }
    frame = requestAnimationFrame(tick);
  }

  function dispose(track: Track) {
    track.controller.abort();
    track.audio.pause();
    track.source?.disconnect();
    track.audio.removeAttribute("src");
    track.audio.load();
    URL.revokeObjectURL(track.url);
  }

  function release() {
    const track = current;
    current = undefined;
    expectedPlayback = busy = false;
    if (track) dispose(track);
  }

  function discardCandidate() {
    const track = candidate;
    candidate = undefined;
    if (track) dispose(track);
  }

  function resetMarkers() {
    a = b = undefined;
    section.checked = false;
    if (current) current.audio.loop = repeat.checked;
  }

  function empty(message: string) {
    release();
    resetMarkers();
    byId("jam-name").textContent = "No track loaded";
    status(message);
    render();
  }

  function load(selected: File) {
    discardCandidate();
    if (!selected.size || selected.size > MAX_TRACK_BYTES) {
      status("Choose a nonempty audio file up to 256 MiB.");
      return;
    }
    const audio = new Audio();
    const track: Track = { audio, url: URL.createObjectURL(selected), controller: new AbortController() };
    candidate = track;
    audio.preload = "auto"; // Wait for the first decoded frame without buffering the whole file in JS.
    status("Checking backing track…");
    const { signal } = track.controller;
    const on = (event: string, callback: () => void) => audio.addEventListener(event, callback, { signal });
    function failed(message: string) {
      if (candidate !== track) return;
      discardCandidate();
      status(current ? `${message} Previous track kept.` : message);
      render();
    }
    const timeout = setTimeout(() => failed("The backing track did not become ready."), 15_000);
    signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
    on("error", () => {
      const message = "This browser could not read the track. Try an MP3 or WAV file.";
      if (candidate === track) failed(message);
      else if (current === track) empty(message);
    });
    audio.addEventListener("loadeddata", () => {
      if (candidate !== track) return;
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
        failed("This audio file has no playable duration.");
        return;
      }
      clearTimeout(timeout);
      release();
      resetMarkers();
      candidate = undefined;
      current = track;
      audio.preload = "metadata";
      audio.loop = repeat.checked;
      audio.playbackRate = Number(speed.value);
      audio.defaultPlaybackRate = audio.playbackRate;
      if ("preservesPitch" in audio) audio.preservesPitch = true;
      byId("jam-name").textContent = selected.name;
      status("Track ready.");
      on("timeupdate", () => { enforceLoop(); render(); });
      on("playing", () => { status("Playing backing track."); render(); });
      on("waiting", () => { if (expectedPlayback) status("Waiting for backing audio…"); });
      on("pause", () => {
        if (expectedPlayback && !audio.ended) {
          expectedPlayback = false;
          status("Track paused or interrupted.");
        }
        render();
      });
      on("ended", () => {
        enforceLoop();
        if (!section.checked) { expectedPlayback = false; status("Track ended."); }
        render();
      });
      render();
    }, { signal, once: true });
    audio.src = track.url;
    audio.load();
  }

  file.addEventListener("change", () => {
    if (file.files?.[0]) load(file.files[0]);
    file.value = "";
  });
  const drop = byId("jam-drop");
  drop.addEventListener("dragover", (event) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
  drop.addEventListener("drop", (event) => {
    const selected = event.dataTransfer?.files[0];
    if (!selected) return;
    event.preventDefault();
    load(selected);
  });

  play.addEventListener("click", async () => {
    const track = current;
    if (!track || busy) return;
    const { audio } = track;
    if (!audio.paused) {
      expectedPlayback = false;
      audio.pause();
      status("Track paused.");
      return;
    }
    busy = expectedPlayback = true;
    try {
      const graph = mixer.start();
      const context = graph.context as AudioContext;
      if (!track.source) {
        track.source = context.createMediaElementSource(audio);
        track.source.connect(graph.backing);
        let wasRunning = context.state === "running";
        context.addEventListener("statechange", () => {
          const running = context.state === "running";
          if (wasRunning && !running && current === track && expectedPlayback) {
            expectedPlayback = false;
            audio.pause();
            status("Backing audio was interrupted. Press Play track to resume.");
            render();
          }
          wasRunning = running;
        }, { signal: track.controller.signal });
      }
      const range = section.checked ? loopRange(a ?? NaN, b ?? NaN, audio.duration) : undefined;
      if (range && (audio.currentTime < range.a || audio.currentTime >= range.b)) audio.currentTime = range.a;
      await Promise.all([context.resume(), audio.play()]);
    } catch {
      if (current === track && expectedPlayback) {
        expectedPlayback = false;
        audio.pause();
        status("Playback could not start. Press Play track to retry or choose another file.");
      }
    } finally {
      if (current === track) { busy = false; render(); }
    }
  });

  function jump(time: number) {
    const audio = current?.audio;
    if (!audio) return;
    const value = position(time, audio.duration);
    if (section.checked && (value < (a ?? 0) || value >= (b ?? Infinity))) {
      section.checked = false;
      audio.loop = repeat.checked;
      status("Section loop off after seeking outside its markers.");
    }
    audio.currentTime = seekPosition(value, audio.duration);
    render();
  }
  stop.addEventListener("click", () => {
    if (!current) return;
    expectedPlayback = false;
    current.audio.pause();
    current.audio.currentTime = section.checked ? a ?? 0 : 0;
    status("Track stopped.");
    render();
  });
  back.addEventListener("click", () => jump((current?.audio.currentTime ?? 0) - 10));
  forward.addEventListener("click", () => jump((current?.audio.currentTime ?? 0) + 10));
  seek.addEventListener("input", () => jump(seek.valueAsNumber));
  speed.addEventListener("change", () => {
    const rate = Number(speed.value);
    if (current && speeds.includes(rate)) current.audio.playbackRate = rate;
  });
  repeat.addEventListener("change", () => {
    if (repeat.checked) section.checked = false;
    if (current) current.audio.loop = repeat.checked;
    render();
  });
  markA.addEventListener("click", () => {
    a = current?.audio.currentTime;
    if (!loopRange(a ?? NaN, b ?? NaN, current?.audio.duration ?? 0)) {
      b = undefined;
      section.checked = false;
      if (current) current.audio.loop = repeat.checked;
    }
    status("Loop start marked. Seek forward at least half a second and set B.");
    render();
  });
  markB.addEventListener("click", () => {
    const audio = current?.audio;
    if (!audio || a === undefined || !loopRange(a, audio.currentTime, audio.duration)) {
      status("Set A first, then set B at least half a second later.");
      return;
    }
    b = audio.currentTime;
    status("Loop end marked. Turn on A–B loop to practice this section.");
    render();
  });
  section.addEventListener("change", () => {
    if (!current) return;
    if (section.checked) repeat.checked = false;
    current.audio.loop = repeat.checked;
    if (section.checked && a !== undefined) current.audio.currentTime = a;
    render();
  });
  clear.addEventListener("click", () => { resetMarkers(); render(); status("Loop markers cleared."); });
  remove.addEventListener("click", () => {
    discardCandidate();
    empty("Track removed.");
  });

  function mixBacking() {
    const muted = backingMute.getAttribute("aria-pressed") === "true";
    mixer.setBacking(backingGain.valueAsNumber, muted);
    byId("backing-gain-value").textContent = `${backingGain.value} dB`;
  }
  backingGain.addEventListener("input", mixBacking);
  backingMute.addEventListener("click", () => {
    backingMute.setAttribute("aria-pressed", String(backingMute.getAttribute("aria-pressed") !== "true"));
    mixBacking();
  });
  masterGain.addEventListener("input", () => {
    mixer.setMaster(masterGain.valueAsNumber);
    byId("mix-gain-value").textContent = `${masterGain.value} dB`;
  });
  function globalMute(muted: boolean) {
    mixer.emergencyMute(muted);
    if (muted) muteGuitar();
    refreshGuitar();
    emergency.setAttribute("aria-pressed", String(muted));
    restore.hidden = !muted;
    const message = muted ? "Master muted. Guitar monitoring is disarmed." : "Master output restored.";
    if (masterStatus.textContent !== message) masterStatus.textContent = message;
  }
  emergency.addEventListener("click", () => globalMute(true));
  restore.addEventListener("click", () => { globalMute(false); emergency.focus(); });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.repeat && !event.defaultPrevented && mixer.active) globalMute(true);
  });
  window.addEventListener("pagehide", () => {
    cancelAnimationFrame(frame);
    discardCandidate();
    empty("Choose or drop an MP3 or WAV to play along.");
    mixer.close();
    mixerMeters.forEach(({ meter, value }) => { meter.value = 0; value.textContent = "−∞ dBFS"; });
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) frame = requestAnimationFrame(tick);
  });
  frame = requestAnimationFrame(tick);
  render();
  return {
    togglePlay() { play.click(); },
  };
}
