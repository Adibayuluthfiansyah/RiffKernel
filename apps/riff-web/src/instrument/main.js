import "./shared/physical-hardware.css";
import "./hardware/hardware-v35.css";
import "./design-system.css";
import "./v4.css";
import "./home.css";
import "./navigation.css";
import { effects, MAX_EFFECTS } from "../audio/effects.ts";
import { createInstance, insert as insertStage, duplicate as duplicateStage, remove as removeStage,
  move as moveStage, place as placeStage, change as changeStage, audible as audibleChain } from "../studio/rig.ts";
import { decodePreset, encodePreset, PRESET_LIMIT } from "../studio/preset.ts";
import { routeHash as routeToHash, isToneFragment } from "../studio/router.ts";
import { shareFragment, readFragment, remix as remixTone } from "../tones/portable.ts";
import { save, deleteSaved, repairLibrary, libraryState, KEY } from "../studio/storage.ts";
import { MAX_TRACK_BYTES, loopRange, seekPosition, clock as fmtTime } from "../jam/transport.ts";
import { factoryRigs, mountCatalog } from "./catalog.ts";
import { InstrumentAudio } from "./audio.ts";
import guitarMetrics from "./assets/v36-guitar-metrics.json";
import { attachGuitarStringStage, attachSignalOscilloscope, attachPeakHistory } from "./guitar/guitar-interactive.js";
import { HARDWARE_SPECS } from "./materials/hardware-v2.js";
import { HARDWARE_PROFILES } from "./hardware/hardware-14.js";
import { buildHardwareUnit, renderRailCables } from "./hardware/pedalboard-v35.js";
import { createStudioKnob, createVoicingToggle, createStatusLamp } from "./shared/physical-hardware.js";
import { attachStudioRelight } from "./shared/studio-relight.js";
import { StudioStage3DV2 } from "./rendering/studio-pbr-v2.js";

document.body.removeAttribute("data-starting");

const library = {
  getItem(key) { return window.localStorage.getItem(key); },
  setItem(key, value) { window.localStorage.setItem(key, value); }
};
const $ = (id) => document.getElementById(id);
const near = new IntersectionObserver(entries => {
  for (const {target,isIntersecting} of entries) {
    if (!isIntersecting) continue;
    
    if (target.id === "groove-print") drawGroovePrint();
    target.classList.add("ready");
    near.unobserve(target);
  }
}, {rootMargin:"480px"});
document.querySelectorAll(".ch-closing,.library-strip,#groove-print").forEach(el => near.observe(el));

const effectById = new Map(effects.map((e, kind) => [e.id, { ...e, kind }]));
function readLibrary() {
  try { return { ...libraryState(library), blocked: false }; }
  catch { return { presets: [], damaged: false, blocked: true }; }
}
const factoryById = new Map(factoryRigs.map((f) => [f.id, f]));

const rigSwitches = document.querySelectorAll(".rig-switches button");

const COMMUNITY_FIXTURES = ["modern-metal-rhythm","warm-blues","ambient-clean","british-lead"];

function workspaceFromHash(hash) {
  const h = (hash || "").trim();
  if (isToneFragment(h)) return "shared";
  const clean = h.replace(/^#\/?/, "").split("?")[0].replace(/\/+$/, "").toLowerCase();
  if (clean === "studio") return "studio";
  if (clean === "explore") return "explore";
  if (clean === "jam") return "jam";
  if (clean === "my-tones" || clean === "mine") return "mine";
  if (clean === "sharing" || clean === "community") return "community";
  return "home";
}

let route = workspaceFromHash(location.hash);
let studioMode = "rig";
let mobileMode = "tactile";
let rig = structuredClone(factoryById.get("modern-metal-rhythm").preset);
let openedLocalId = null;
let savedSnapshot = encodePreset(rig);
let selectedId = rig.chain.find((s) => effects[s.kind].id === "riffkernel.amp")?.instance || rig.chain[0]?.instance;
let dry = false;
let draggedId = null;
let eqCat = "";
let exploreGenre = "";
let exploreSelectedId = factoryRigs[0].id;
let landAmpView = "photo";
let sharedTone = null;
let webglFailed = false;
let previewAudio = null;
let previewKey = null;
let toastTimer = 0;
let toastRoute;

function toast(msg, persist = false) {
  toastRoute = workspaceFromHash(location.hash);
  clearTimeout(toastTimer);
  $("v36-toast").textContent = msg;
  if (!persist && msg) toastTimer = setTimeout(() => { $("v36-toast").textContent = ""; }, 3800);
}

function isDirty() {
  return encodePreset(rig) !== savedSnapshot;
}

function protectBeforeUnload(e) {
  e.preventDefault();
  e.returnValue = "";
}

function syncDirtyState() {
  $("chain-count-label").textContent = `${rig.chain.length} / ${MAX_EFFECTS} stages`;
  if (!$("mt-share-box").hidden) {
    $("mt-share-box").hidden = true;
    $("mt-share-url").value = "";
  }
  const dirty = isDirty();
  syncHomeRig(dirty);
  if ($("unsaved-badge").hidden === dirty) $("unsaved-badge").hidden = !dirty;
  const empty = !rig.chain.length;
  function setPrimary(id, active) {
    const button = $(id);
    const name = active ? "btn-ember" : "btn-outline";
    if (button.className !== name) button.className = name;
  }
  setPrimary("btn-studio-save", dirty);
  setPrimary("btn-studio-demo", !dirty && !empty);
  setPrimary("btn-add-gear", empty);
  if (dirty) window.addEventListener("beforeunload", protectBeforeUnload);
  else window.removeEventListener("beforeunload", protectBeforeUnload);
}

const modal = $("unsaved-modal");
let dialogAction, returnFocus, drawerFocus;
function syncOverlay() {
  const top = modal.hidden ? document.querySelector(".v36-drawer:not([hidden])") : modal;
  for (const el of document.body.children) {
    el.inert = Boolean(top && el !== top && el.id !== "drawer-scrim" && el.id !== "v36-toast");
  }
  document.body.style.overflow = top ? "hidden" : "";
  $("drawer-scrim").hidden = !top;
  $("drawer-scrim").classList.toggle("is-modal-top", top === modal);
}
function closeUnsavedModal(choice = "cancel") {
  if (modal.hidden) return;
  modal.hidden = true;
  syncOverlay();
  returnFocus?.focus({preventScroll:true});
  if (!returnFocus?.isConnected) $("mt-save").focus({preventScroll:true});
  const action = dialogAction;
  dialogAction = null;
  action.resolve(choice !== "cancel");
}
function ask(title, detail, label, run, {name, discard=false}={}) {
  if (!modal.hidden) return Promise.resolve(false);
  returnFocus = document.activeElement;
  toast("");
  $("unsaved-h").textContent = title;
  $("unsaved-p").removeAttribute("role");
  $("unsaved-p").textContent = detail;
  $("unsaved-save").textContent = label;
  $("unsaved-discard").hidden = !discard;
  $("save-as-copy").hidden = true;
  $("unsaved-save").hidden = false;
  $("backup").hidden = true;
  $("edit-name").hidden = name == null;
  $("edit-name").value = name || "";
  modal.hidden = false;
  syncOverlay();
  $(name == null ? "unsaved-cancel" : "edit-name").focus();
  return new Promise(resolve => { dialogAction = {run, resolve, discard}; });
}
$("unsaved-cancel").onclick = () => closeUnsavedModal();
$("unsaved-discard").onclick = () => closeUnsavedModal("discard");
$("backup").onclick = () => exportRigFile(rig);
$("save-as-copy").onclick = () => submitDecision(true);
$("unsaved-save").onclick = () => submitDecision(false);
async function submitDecision(copy) {
  const action = dialogAction;
  if (!action || action.busy) return;
  action.busy = true;
  try {
    const saved = await (copy ? saveCurrentRig(true) : action.run());
    if (action !== dialogAction) return;
    if (saved !== false) return closeUnsavedModal("done");
  } catch (error) {
    $("unsaved-p").textContent = error.message;
    return;
  } finally { action.busy = false; }
  $("unsaved-h").textContent = "Couldn’t save this tone";
  $("unsaved-p").textContent = saveProblem;
  $("unsaved-p").role = "alert";
  $("backup").hidden = false;
  $("unsaved-discard").hidden = true;
  $("unsaved-save").textContent = "Retry";
};
function guardUnsavedChanges(actionLabel) {
  if (!isDirty()) return true;
  return ask("Save your changes?", `Save “${rig.name}” before you ${actionLabel}? Discard removes your latest edits.`, "Save & Continue", saveCurrentRig, {discard:true});
}
document.addEventListener("keydown", e => {
  const top = modal.hidden ? document.querySelector(".v36-drawer:not([hidden])") : modal;
  if (!top || e.key !== "Tab") return;
  const items = [...top.querySelectorAll("button,input,select,textarea,summary,a[href],[tabindex]")].filter(x => x.tabIndex >= 0 && !x.disabled && x.getClientRects().length);
  const i = items.indexOf(document.activeElement);
  if (i < 0 || (e.shiftKey ? !i : i === items.length-1)) {
    e.preventDefault();
    items.at(e.shiftKey ? -1 : 0)?.focus();
  }
});

function getSelected() {
  return rig.chain.find((s) => s.instance === selectedId) || rig.chain[0];
}
function getPrimaryAmp() {
  return rig.chain.find((s) => effects[s.kind].id === "riffkernel.amp");
}
function getPrimaryCab() {
  return rig.chain.find((s) => effects[s.kind].id === "riffkernel.cabinet");
}

async function writeExclusive(fn) {
  if (!navigator.locks) return fn();
  const action = dialogAction;
  const result = await navigator.locks.request("riffkernel.studio.library", {ifAvailable:true}, lock => {
    if (action && action !== dialogAction) return { error: new Error("Save cancelled.") };
    if (!lock) return { error: new Error("Another tab is saving. Try again.") };
    try { return { value: fn() }; }
    catch (error) { return { error }; }
  });
  if ("error" in result) throw result.error;
  return result.value;
}
function requireSnapshot(id, snapshot) {
  const { presets, damaged, blocked } = readLibrary();
  if (blocked || damaged) throw new Error("Check browser storage before saving.");
  const current = presets.find(p => p.id === id);
  if (!current || encodePreset(current) !== snapshot)
    throw new Error("This tone changed in another tab. Save your edits as a separate copy.");
}
let saveProblem = "";
async function saveCurrentRig(asCopy = false) {
  if (!$("drawer-rig").hidden && !$("rig-name-input").validity.valid) {
    saveProblem = "Cancel and enter a shorter, non-empty name.";
    if (modal.hidden) $("rig-name-input").reportValidity();
    return false;
  }
  const name = rig.name || "Custom Tone";
  const base = { ...structuredClone(rig), name:name || rig.name };
  const targetId = asCopy === true ? null : openedLocalId;
  const snapshot = savedSnapshot;
  if (asCopy === true) base.name = Array.from(base.name).slice(0,22).join("") + " copy";
  const toSave = targetId ? { ...base, id: openedLocalId, revision: (base.revision || 1) + 1 } : { ...base, id: crypto.randomUUID(), revision: 1 };
  let saved;
  try {
    const draft = JSON.stringify(rig);
    saved = await writeExclusive(() => {
      if (JSON.stringify(rig) !== draft || savedSnapshot !== snapshot) throw new Error("Your rig changed. Please save it again.");
      if (targetId) requireSnapshot(targetId, snapshot);
      return save(library, toSave, targetId);
    });
  } catch (err) {
    saveProblem = (err.name === "QuotaExceededError" ? "Browser storage is full." :
      err.name === "SecurityError" ? "Browser storage is blocked." : err.message) + " Your rig is still open. Retry or export a backup.";
    if (err.message === "Save cancelled.") return false;
    if (modal.hidden) void ask("Couldn’t save this tone", saveProblem, "Retry", saveCurrentRig);
    const conflict = err.message.includes("changed in another tab");
    $("save-as-copy").hidden = !conflict;
    $("unsaved-save").hidden = conflict;
    if (conflict) $("save-as-copy").focus();
    $("backup").hidden = false;
    return false;
  }
  rig = structuredClone(saved);
  openedLocalId = rig.id;
  savedSnapshot = encodePreset(rig);
  syncDirtyState();
  renderAllActive();
  toast(`Saved "${rig.name}" to My Tones.`);
  return true;
}

async function replaceRigGuarded(nextPreset, { localId = null, actionLabel = "switch rigs", statusMsg = "", listenWet = false } = {}) {
  const ok = await guardUnsavedChanges(actionLabel);
  if (!ok) return false;
  if (listenWet) dry = false;
  unitCache.clear();
  lastBoardOrderKey = null;
  rig = structuredClone(localId && openedLocalId === localId && !isDirty() ? rig : nextPreset);
  openedLocalId = localId;
  savedSnapshot = encodePreset(rig);
  selectedId = getPrimaryAmp()?.instance || rig.chain[0]?.instance;
  pushAudio();
  syncDirtyState();
  renderAllActive(true);
  if (statusMsg) toast(statusMsg);
  return true;
}

let studioRelight;
$("amp-room-stage").addEventListener("pointermove", (e) => {
  if (e.buttons || e.pointerType !== "mouse" || e.target.closest(".hero-amp-bay, .amp-stage-actions")) return;
  const r = e.currentTarget.getBoundingClientRect();
  studioRelight?.setMouse((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
});

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const arrivals = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (!isIntersecting) continue;
    if (!reduced.matches) target.classList.add("arriving");
    arrivals.unobserve(target);
  }
}, { rootMargin: "0px 0px -12% 0px" });
document.querySelectorAll("#ch-cable, #land-pedal-row, .amp-visual-frame, #ch-hood .rail, #groove-print, #ch-closing, .coda")
  .forEach(target => arrivals.observe(target));
const riffHistory = attachPeakHistory($("riff-history"));
let heroVisible = false;
const pickupLight = document.querySelector(".pickup-light");
new IntersectionObserver(([entry]) => {
  heroVisible = entry.isIntersecting;
  if (!heroVisible) {
    pickupLight.style.removeProperty("--signal");
    riffHistory.clear();
  }
}).observe($("ch-hero"));
const scopeDetails = $("pickup-scope").closest("details");
const pickupScope = attachSignalOscilloscope($("pickup-scope"));

const audio = new InstrumentAudio({
  onLevels(ev) {
    const fmt = (v) => (v > 0.00003 ? `${(20 * Math.log10(v)).toFixed(1)}` : "−∞");
    const meter = (v) => (v > 0.00003 ? Math.max(0, Math.min(1, (20 * Math.log10(v) + 60) / 60)) : 0);
    const inM = meter(ev.input);
    const outM = meter(ev.output);
    const outDbStr = `${fmt(ev.output)} dBFS`;

    $("m-in").value = inM;
    $("m-out").value = outM;
    $("chain-level").value = audio.monitoring && !audio.emergencyMuted ? outM : 0;
    $("m-in-db").textContent = `${fmt(ev.input)} dBFS`;
    $("m-out-db").textContent = outDbStr;
    $("aud-frames").textContent = ev.frames.toLocaleString();
    $("aud-quantum").textContent = String(ev.quantum);

    const s = audio.getState();
    $("scope-db").textContent = outDbStr;
    $("scope-label").textContent = s.emergencyMuted
      ? "OUTPUT WAVEFORM · MUTED"
      : (s.monitoring ? "OUTPUT · LIVE" : "OUTPUT WAVEFORM · ENGINE READY (MUTED)");
    const audible = s.monitoring && !s.emergencyMuted && !s.paused;
    if (route === "home" && scopeDetails.open) pickupScope.render(ev.wave, ev.output, audible);
    if (route === "home" && heroVisible && audible) {
      riffHistory.push(ev.output, reduced.matches);
      if (!reduced.matches) pickupLight.style.setProperty("--signal", Math.min(0.78, ev.output * 2.4).toFixed(2));
    }

    const pct = Math.min(100, Math.round(outM * 100));
    $("land-cab-fill").style.width = `${pct}%`;
    $("land-cab-db").textContent = outDbStr;
    $("cab-energy-halo").style.opacity = s.running && !s.emergencyMuted ? String(Math.min(0.9, outM * 0.95)) : "0";

    $("hero-signal-readout").textContent = s.emergencyMuted
      ? "Muted · Select Restore above"
      : (s.monitoring ? `Output ${outDbStr}` : `Engine Ready (Muted) · ${outDbStr}`);

    if (route === "studio" && studioMode === "rig" && !isMobileViewport()) studioRelight?.setAudio(s.monitoring && !s.emergencyMuted ? ev.output : 0);
  },
  onState: syncAudioUI,
  onInterrupt: triggerGlobalMute,
  onFault(msg) {
    $("aud-status").textContent = msg;
    toast(msg);
    syncAudioUI();
  },
});

function pushAudio() {
  audio.updateStages(audibleChain(rig.chain, dry));
}

function syncAudioUI() {
  const s = audio.getState();
  $("aud-start").disabled = s.running || audio.starting || s.emergencyMuted;
  $("aud-start").textContent = audio.starting ? "Starting…" : $("aud-source").value === "live" ? "Request guitar input" : "Start audio";
  $("aud-source").disabled = s.running || audio.starting;
  $("aud-device").disabled = s.running || audio.starting;
  $("aud-clip").disabled = s.running || audio.starting;
  $("aud-local-file").disabled = s.running || audio.starting;
  $("aud-stop").disabled = !s.running && !audio.starting;
  $("aud-rate").textContent = s.sampleRate ? s.sampleRate + " Hz ·" : "";
  $("aud-pause").disabled = !s.running || Boolean(audio.live) || s.sourceMode === "pluck";
  $("aud-pause").textContent = s.playing ? "Pause" : "Play";
  $("aud-arm").disabled = audio.arming || !s.running || (!s.playing && !audio.live && s.sourceMode !== "pluck") || s.monitoring || s.emergencyMuted;
  $("aud-mute-mon").disabled = !s.monitoring && !audio.arming;
  $("aud-restore").hidden = !s.emergencyMuted;

  $("btn-global-mute").setAttribute("aria-pressed", String(s.emergencyMuted));
  $("global-mute-label").textContent = s.emergencyMuted ? "Muted" : "Mute";
  $("btn-global-restore").hidden = !s.emergencyMuted;
  $("btn-global-mute").disabled = s.emergencyMuted;

  document.querySelectorAll(".panic").forEach(btn => btn.textContent = s.emergencyMuted ? "Muted" : "Mute");
  const dot = $("audio-live-dot");
  dot.dataset.state = s.emergencyMuted ? "muted" : (s.monitoring ? "armed" : (s.running ? "ready" : ""));
  $("audio-pill-text").textContent = s.emergencyMuted
    ? "Audio Setup"
    : (s.monitoring ? "Audio Live" : (s.running ? "Audio Ready" : "Audio Setup"));

  if (s.running && !s.emergencyMuted && !audio.starting) {
    $("aud-source").value = s.sourceMode === "pluck" ? "guitar" : s.sourceMode;
    $("aud-live-wrap").hidden = s.sourceMode !== "live";
    $("aud-file-wrap").hidden = s.sourceMode !== "file";
    $("aud-guitar-wrap").hidden = !["guitar", "pluck"].includes(s.sourceMode);
    if (s.sourceMode === "guitar") $("aud-clip").value = s.clipId;
  }
  const liveDemoPlaying = s.running && s.playing && s.monitoring && s.sourceMode !== "pluck";
  const activeSource = s.sourceMode === "file" ? "File" : s.sourceMode === "synthetic" ? "Test Tone" : "Demo";
  const demoAction = liveDemoPlaying ? "Pause " + activeSource : s.paused ? "Resume " + activeSource : "Play Demo";
  const clip = $("land-demo-clip");
  if (s.running && s.sourceMode === "guitar") clip.value = s.clipId;
  if (s.running && s.sourceMode === "synthetic") clip.value = "synthetic";
  const source = activeSource === "Demo" ? "riff" : activeSource === "File" ? "file" : "test";
  const action = audio.live ? "Live guitar" : liveDemoPlaying ? "Pause " + source :
    s.paused ? "Resume " + source : clip.value === "synthetic" ? "Play test" : "Play riff";
  for (const id of ["btn-hero-demo", "btn-ch2-play", "voice-demo"]) {
    const label = id === "btn-ch2-play" ? action.replace("riff", "clip") : action;
    $(id).textContent = audio.starting ? "Loading…" : label;
    $(id).disabled = audio.starting || Boolean(audio.live);
  }
  clip.disabled = audio.starting || Boolean(audio.live);
  syncTakeLabel();
  $("btn-hero-demo").classList.toggle("playing", liveDemoPlaying);
  if (!s.monitoring || s.emergencyMuted || s.paused) {
    pickupLight.style.removeProperty("--signal");
    riffHistory.clear();
    if (scopeDetails.open) pickupScope.render(null, 0, false);
  }
  $("btn-studio-demo").textContent = demoAction;
  if (!s.monitoring) $("chain-level").value = 0;

  if (!s.running) {
    $("m-in").value = $("m-out").value = 0;
    $("m-in-db").textContent = $("m-out-db").textContent = "−∞ dBFS";
    $("aud-frames").textContent = "0";
    $("aud-quantum").textContent = "—";
    $("hero-signal-readout").textContent = s.emergencyMuted ? "Muted · Select Restore above" : "Standby · Muted until you play";
    $("scope-label").textContent = "OUTPUT WAVEFORM · STANDBY";
    $("scope-db").textContent = "−∞ dBFS";
    $("land-cab-db").textContent = "−∞ dBFS";
    $("land-cab-fill").style.width = "0%";
    $("cab-energy-halo").style.opacity = "0";
  }
}

async function toggleHeroDemo() {
  if (audio.emergencyMuted) return toast("Use Restore before playing.");
  if (audio.live) return toast("Stop your guitar input in Audio Setup first.");
  if (previewAudio) stopMp3Preview();
  guitarStage.cancel();
  const clip = $("land-demo-clip").value;
  if (audio.getState().paused) return audio.togglePlay();
  if (!audio.running || !audio.monitoring || audio.sourceMode === "pluck") {
    const ok = await audio.start({
      mode: clip === "synthetic" ? "synthetic" : "guitar",
      clipId: clip === "synthetic" ? "guitar-rhythm.wav" : clip,
      stages: audibleChain(rig.chain, dry),
      armMonitoring: true,
    });
    if (ok) $("aud-status").textContent = "Demo playing through your rig.";

  } else {
    audio.togglePlay();
  }
}

$("btn-hero-demo").addEventListener("click", toggleHeroDemo);
$("btn-ch2-play").addEventListener("click", toggleHeroDemo);
$("btn-studio-demo").addEventListener("click", toggleHeroDemo);
$("land-demo-clip").addEventListener("change", async () => {
  if (audio.getState().paused) audio.stop();
  if (!audio.running || audio.sourceMode === "pluck") syncAudioUI();
  if (audio.running && audio.playing && !audio.live && audio.sourceMode !== "pluck") {
    guitarStage.cancel();
    const clip = $("land-demo-clip").value;
    await audio.start({
      mode: clip === "synthetic" ? "synthetic" : "guitar",
      clipId: clip === "synthetic" ? "guitar-rhythm.wav" : clip,
      stages: audibleChain(rig.chain, dry),
      armMonitoring: audio.monitoring,
    });
  }
});

const guitarStage = attachGuitarStringStage({
  canvas: $("hero-string-canvas"),
  img: $("hero-guitar-img"),
  metrics: guitarMetrics,
  onPluck({ index, note, freq, velocity }) {
    if (audio.live || audio.emergencyMuted) return toast(audio.live ? "Stop live input before playing the virtual guitar." : "Use Restore before playing.");
    const keyBtn = document.querySelector(`[data-pluck="${index}"]`);
    if (keyBtn) {
      keyBtn.classList.add("is-ringing");
      setTimeout(() => keyBtn.classList.remove("is-ringing"), 380);
    }
    if (previewAudio) stopMp3Preview();
    void audio.pluckString({ index, freq, velocity, stages: audibleChain(rig.chain, dry) });
    $("hero-signal-readout").textContent = `Plucked ${note} (${Math.round(freq)} Hz) `;
  },
});

$("btn-hero-strum").onclick = async () => {
  if (audio.live) return toast("Stop live input before playing the virtual guitar.");
  if (audio.emergencyMuted) return toast("Use Restore before playing.");
  if (previewAudio) stopMp3Preview();
  if (await audio.prepareStrings(audibleChain(rig.chain, dry)) && route === "home") guitarStage.strum(0.9);
};
document.querySelectorAll("[data-pluck]").forEach((btn) => {
  btn.addEventListener("click", () => guitarStage.pluck(Number(btn.dataset.pluck), 0.62, 0.9));
});

const landGuitarVol = createStudioKnob({
  label: "VOLUME", min: 0, max: 10, value: 8.8, initial: 8.8, unit: "",
  style: "forged", size: 54,
  onChange(v) { audio.setGuitarControls({ volume: v / 10 }); },
});
const landGuitarTone = createStudioKnob({
  label: "TONE", min: 0, max: 10, value: 7.2, initial: 7.2, unit: "",
  style: "forged", size: 54,
  onChange(v) { audio.setGuitarControls({ tone: v / 10 }); },
});
$("land-guitar-vol").append(landGuitarVol.element);
$("land-guitar-tone").append(landGuitarTone.element);

const LANDING_PEDAL_IDS = ["riffkernel.overdrive", "riffkernel.distortion", "riffkernel.delay", "riffkernel.reverb"];

let catalogView;
function previewPedal(effect, draft, inspect) {
  openDrawer("drawer-preview");
  const stage = structuredClone(draft);
  stage.bypass = false;
  $("preview-name").textContent = effect.name;
  const canvas = $("preview-canvas");
  canvas.hidden = !inspect;
  const host = $("preview-knobs");
  host.replaceChildren();
  const knobs = [];
  function update(i,v) {
    if (i) stage.extra[i-1] = v;
    else stage.value = v;
    knobs[i]?.setValue(v);
    catalogView?.setDevice(effect,stage,"signature",false,true);
  }
  effect.parameters.forEach((param,i) => {
    const knob = createStudioKnob({...param, value:i ? stage.extra[i-1] : stage.value, size:48,
      onChange:v=>update(i,v)});
    const x = HARDWARE_SPECS[effect.id].knobLayout[i]?.[0] ?? 0;
    knob.element.style.order = String(Math.round(x * 100));
    knobs.push(knob);
    host.append(knob.element);
  });
  if (inspect) {
    try {
      catalogView = new StudioStage3DV2(canvas,{envId:"signature",
        smoothSwitch:!matchMedia("(prefers-reduced-motion: reduce)").matches,
        onParameter:update,onFallback:()=>{canvas.hidden=true;}});
      catalogView.setDevice(effect,stage,"signature",false,false);
    } catch {
      canvas.hidden=true;
      toast("3D unavailable. Use the controls below.");
    }
  }
  $("preview-add").disabled = rig.chain.length >= MAX_EFFECTS;
  $("preview-add").textContent = $("preview-add").disabled ? "All 16 slots in use" : "Add to rig";
  $("preview-add").onclick = () => {
    closeAllDrawers();
    addEffectById(effect.id, stage);
  };
}

const pedalRow = $("land-pedal-row");
const pedalRail = pedalRow.parentElement;
const pedalNav = $("pedal-nav");
const [previousPedal, nextPedal] = pedalNav.children;
function syncPedalNav() {
  const end = pedalRail.scrollWidth - pedalRail.clientWidth;
  pedalNav.hidden = end <= 1;
  previousPedal.setAttribute("aria-disabled", String(pedalRail.scrollLeft <= 1));
  nextPedal.setAttribute("aria-disabled", String(pedalRail.scrollLeft >= end - 1));
}
for (const button of pedalNav.children) {
  button.addEventListener("click", () => {
    if (button.getAttribute("aria-disabled") === "true") return;
    const [first, second] = pedalRow.children;
    const step = second.offsetLeft - first.offsetLeft;
    pedalRail.scrollBy({ left: button === nextPedal ? step : -step, behavior: reduced.matches ? "instant" : "smooth" });
  });
}
pedalRail.addEventListener("scroll", syncPedalNav, { passive: true });
const pedalResize = new ResizeObserver(syncPedalNav);
pedalResize.observe(pedalRail);
pedalResize.observe(pedalRow);

const landingUnits = new Map();
function renderLandingPedals() {
  landingUnits.clear();
  const focused = pedalRow.querySelector(".rk-footswitch:focus")?.closest("[data-effect-id]")?.dataset.effectId;
  let restore;
  const pedals = document.createDocumentFragment();
  LANDING_PEDAL_IDS.forEach((eid, idx) => {
    const eff = effectById.get(eid);
    const existing = rig.chain.find((s) => effects[s.kind].id === eid);
    const displayStage = existing || { ...createInstance(eff.kind), bypass: true };
    const unit = buildHardwareUnit({
      stage: displayStage,
      index: idx,
      effect: eff,
      selected: false,
      dry,
      actions: {
        select() {
          const current = rig.chain.find(s => effects[s.kind].id === eid);
          if (current) { selectedId = current.instance; location.hash = "#/studio?edit"; }
          else toast("Tap the footswitch to add this pedal.");
        },
        param(_id, pIdx, val) {
          if (existing) return setStageParam(existing.instance,pIdx,val);
          if (pIdx) displayStage.extra[pIdx-1] = val;
          else displayStage.value = val;
          toast("Preview settings only. Press the footswitch to add this pedal.");
        },
        bypass() {
          if (existing) return toggleStageBypass(existing.instance);
          if (rig.chain.length >= MAX_EFFECTS) unit.sync(displayStage, idx, false, dry);
          addEffectById(eid, {...displayStage,bypass:false});
        },
        move() {},
        inspect3d() {
          if (!existing) return previewPedal(eff,displayStage,true);
          selectedId = existing.instance;
          location.hash = "#/studio?inspect";
        },
        calibrate() {
          if (!existing) return previewPedal(eff,displayStage,false);
          selectedId = existing.instance;
          location.hash = "#/studio?edit";
        },
        dragStart() {}, dragEnd() {}, drop() {},
      },
    });
    if (existing) landingUnits.set(existing.instance, unit);
    unit.element.draggable = false;
    const foot = unit.element.querySelector(".rk-footswitch");
    foot.setAttribute("aria-label", existing ? eff.name : "Add " + eff.name);
    if (focused === eid) restore = foot;
    pedals.append(unit.element);
  });
  pedalRow.replaceChildren(pedals);
  restore?.focus({ preventScroll: true });
}

// Chapter 05 & 06: Amp Voicing, 3 Key Knobs & Optional Live 3D Turntable
const landAmpKnobCtrls = [];
function mountLandingAmpDeck() {
  const ampEff = effectById.get("riffkernel.amp");
  const host = $("land-amp-knobs");
  host.replaceChildren();

  [0, 3, 4].forEach((extraIdx) => {
    const p = ampEff.parameters[extraIdx + 1];
    const k = createStudioKnob({
      label: p.label, min: p.min, max: p.max, value: p.initial, initial: p.initial, unit: p.unit,
      style: "brass", size: 52,
      onChange(v) {
        const amp = getPrimaryAmp();
        if (!amp) return;
        setStageParam(amp.instance, extraIdx + 1, v);
      },
    });
    landAmpKnobCtrls.push({ extraIdx, knob: k });
    host.append(k.element);
  });
}
mountLandingAmpDeck();
$("land-add-amp").onclick = () => addEffectById("riffkernel.amp");

function syncLandingAmpDeck() {
  const amp = getPrimaryAmp();
  $("land-amp-knobs").inert = !amp;
  $("land-amp-knobs").hidden = !amp;
  $("land-add-amp").hidden = Boolean(amp);
  const voice = amp ? amp.value : -1;
  $("voice-heading").textContent = amp ? "Amp channel" : "No amp in your rig";
  $("voice-guide").hidden = dry || !amp;
  $("voice-guide").textContent = [
    "Pick softly, then dig into the same chord. Listen for the attack.",
    "Play a chord and let it ring. Listen for the grit as the notes fade.",
    "Try the rhythm riff. Listen for the space between palm-muted notes."
  ][voice] || "";
  document.querySelectorAll("[data-voice]").forEach((b) => {
    b.disabled = !amp;
    b.setAttribute("aria-pressed", String(Number(b.dataset.voice) === voice));
  });
  if (amp) {
    landAmpKnobCtrls.forEach(({ extraIdx, knob }) => knob.setValue(amp.extra[extraIdx]));
  }
}

document.querySelectorAll("[data-voice]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const amp = getPrimaryAmp();
    if (!amp) return;
    setStageParam(amp.instance, 0, Number(btn.dataset.voice));
  });
});

let land3d = null;
function setLandingAmpView(view) {
  landAmpView = view;
  document.querySelectorAll("[data-ampview]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ampview === view)));
  const isPhoto = view === "photo";
  $("land-amp-photo").hidden = !isPhoto;
  $("land-3d-canvas").hidden = isPhoto;
  if (isPhoto) {
    land3d?.dispose(); land3d = null;
    return;
  }
  if (webglFailed) {
    toast("3D view unavailable in this browser context; studio photo view active.");
    setLandingAmpView("photo");
    return;
  }
  if (!land3d) {
    try {
      land3d = new StudioStage3DV2($("land-3d-canvas"), {
        onFallback() {
          setLandingAmpView("photo");
          toast("3D unavailable. Use the amp controls below.");
        },
        envId: "signature",
        smoothSwitch: !matchMedia("(prefers-reduced-motion: reduce)").matches,
        onParameter(pIdx, v) {
          const tgt = landAmpView === "overdrive" ? rig.chain.find((s) => effects[s.kind].id === "riffkernel.overdrive") : getPrimaryAmp();
          if (tgt) setStageParam(tgt.instance, pIdx, v);
        },
        onBypass() {
          const tgt = landAmpView === "overdrive" ? rig.chain.find((s) => effects[s.kind].id === "riffkernel.overdrive") : getPrimaryAmp();
          if (tgt) toggleStageBypass(tgt.instance);
        },
      });
    } catch {
      toast("3D unavailable. Use the amp controls below.");
      setLandingAmpView("photo");
      return;
    }
  }
  const amp = getPrimaryAmp() || createInstance(effectById.get("riffkernel.amp").kind);
  const cab = getPrimaryCab() || createInstance(effectById.get("riffkernel.cabinet").kind);
  const od = rig.chain.find((s) => effects[s.kind].id === "riffkernel.overdrive") || createInstance(effectById.get("riffkernel.overdrive").kind);
  if (view === "overdrive") {
    land3d.setDevice(effectById.get("riffkernel.overdrive"), od, "signature", dry, false);
  } else {
    land3d.setStack(effectById.get("riffkernel.amp"), amp, effectById.get("riffkernel.cabinet"), cab, "signature", dry, false);
    land3d.setCamera(0.30, 0.14, 8.25, [0, 0.28, 0], true);
  }
}

document.querySelectorAll("[data-ampview]").forEach((btn) => {
  btn.addEventListener("click", () => setLandingAmpView(btn.dataset.ampview));
});

// Chapter 07: Find Your Tone Mastering Console
function syncTakeLabel() {
  const current = audio.getState();
  const input = current.running && current.sourceMode === "file" ? "File" :
    current.running && current.sourceMode === "pluck" ? "RK-01 strings" :
    audio.live ? "Live guitar" : $("land-demo-clip").selectedOptions[0].text;
  const label = input + " · " + (dry ? "Dry" : rig.name);
  if ($("amp-take").textContent !== label) $("amp-take").textContent = label;
}

function syncHomeRig(dirty) {
  syncTakeLabel();
  const suffix = dirty ? " · Edited" : "";
  const label = (dry ? "Dry · " : "") + rig.name + suffix;
  if ($("take-name").textContent !== label) $("take-name").textContent = label;
  $("take-name").title = label;
  $("closing-name").textContent = dirty ? "Your rig · Unsaved edits" : openedLocalId ? "Saved in My Tones" : "Your rig";
  for (const button of rigSwitches) {
    button.setAttribute("aria-pressed", String(!dry && !openedLocalId && rig.id === button.dataset.rig));
  }
  $("home-explore").href = factoryById.has(rig.id) ? "#/explore?tone=" + rig.id : "#/explore";
}

for (const button of rigSwitches) {
  button.onclick = async () => {
    const {preset} = factoryById.get(button.dataset.rig);
    if (!openedLocalId && rig.id === preset.id) {
      if (dry) toggleDry();
      return;
    }
    await replaceRigGuarded(preset, { actionLabel: "switch to " + preset.name, listenWet: true });
  };
}

function buildSignalFlowLine(chain) {
  const wrap = document.createElement("div");
  wrap.className = "signal-flow-line";
  if (!chain.length) {
    wrap.innerHTML = `<span class="sig-node">Dry Guitar Signal (No effects)</span>`;
    return wrap;
  }
  chain.forEach((s, idx) => {
    if (idx > 0) {
      const ar = document.createElement("span");
      ar.className = "sig-arrow"; ar.textContent = "→"; ar.setAttribute("aria-hidden", "true");
      wrap.append(ar);
    }
    const eff = effects[s.kind];
    const prof = HARDWARE_PROFILES[eff.id];
    const chip = document.createElement("span");
    chip.className = "sig-node";
    chip.style.setProperty("--node-col", prof?.accent || "#f47721");
    chip.textContent = eff.name + (s.bypass ? " (off)" : "");
    wrap.append(chip);
  });
  return wrap;
}

function miniRig(chain, editable=false) {
  const strip = document.createElement("div");
  strip.className = "mini-rig";
  if (!editable) strip.setAttribute("aria-hidden","true");
  for (const stage of chain) {
    const effect = effects[stage.kind];
    const profile = HARDWARE_PROFILES[effect.id];
    const item = document.createElement(editable ? "button" : "span");
    item.style.setProperty("--case",profile.finish);
    item.style.setProperty("--mark",stage.bypass ? "#777" : profile.accent);
    item.className = profile.form;
    item.textContent = editable ? effect.name : profile.code.slice(3);
    const face = document.createElement("i");
    for (const parameter of effect.parameters) face.append(document.createElement("b"));
    item.append(face);
    if (editable) {
      item.dataset.order = strip.childElementCount + 1;
      item.setAttribute("aria-label", "Edit stage " + item.dataset.order + ", " + effect.name + (stage.bypass ? ", bypassed" : ""));
    }
    if (editable) item.onclick = () => {
      selectedId = stage.instance;
      location.hash = "#/studio?edit";
    };
    strip.append(item);
  }
  return strip;
}

function renderLandingActiveChain() {
  for (const tip of document.querySelectorAll(".rig-tip")) tip.hidden = dry;
  for (const tip of document.querySelectorAll(".dry-tip")) tip.hidden = !dry;
  $("land-active-chain-preview").replaceChildren(miniRig(rig.chain,true));
  $("home-name").textContent = rig.name;
  $("edit-stage-hint").hidden = !rig.chain.length;
  $("stage-total").textContent = dry ? "Dry" : rig.chain.filter(s=>!s.bypass).length + " active";
}
$("home-save").onclick = saveCurrentRig;
$("mob-save").onclick = saveCurrentRig;
$("mob-edit").onclick = () => openDrawer("drawer-cal");
$("connect").onclick = () => openDrawer("drawer-audio");
function stopMp3Preview() {
  if (previewAudio) {
    previewAudio.onerror = previewAudio.onended = null;
    previewAudio.pause();
    previewAudio.source?.disconnect();
    previewAudio.removeAttribute("src");
    previewAudio = null;
  }
  previewKey = null;
}

function toggleMp3Preview(presetId, key, onChange) {
  if (audio.emergencyMuted) return toast("Use Restore before playing.");
  if (previewKey === key && previewAudio) {
    stopMp3Preview();
    onChange?.();
    return;
  }
  stopMp3Preview();
  audio.cancelPendingStart();
  audio.muteMonitoring();
  guitarStage.cancel();

  jam.audio?.pause();
  syncJamUI();
  const el = new Audio(factoryById.get(presetId).preview);
  previewAudio = el;
  previewKey = key;
  el.onended = () => { stopMp3Preview(); onChange?.(); };
  el.onerror = () => { stopMp3Preview(); onChange?.(); toast("Preview audio unavailable."); };
  try {
    el.source = audio.connectTrack(el, false);
    void el.source.context.resume();
  } catch { return el.onerror(); }
  void el.play().catch(() => { if (el === previewAudio) el.onerror?.(); });
  onChange?.();
}

const heroAmpControls = { voicing: null, knobs: [], led: null };

function mountHeroAmpFaceplate() {
  const ampEff = effectById.get("riffkernel.amp");
  const amp = getPrimaryAmp();
  $("hero-amp-voicing").replaceChildren();
  $("hero-amp-knobs").replaceChildren();
  $("hero-amp-led").replaceChildren();

  heroAmpControls.voicing = createVoicingToggle({
    value: amp ? amp.value : 2,
    onChange(v) { const a = getPrimaryAmp(); if (a) setStageParam(a.instance, 0, v); },
  });
  $("hero-amp-voicing").append(heroAmpControls.voicing.element);

  heroAmpControls.knobs = ampEff.parameters.slice(1).map((p, idx) => {
    const k = createStudioKnob({
      label: p.label, min: p.min, max: p.max,
      value: amp ? amp.extra[idx] : p.initial, initial: p.initial, unit: p.unit,
      style: "brass", size: 54,
      onChange(v) { const a = getPrimaryAmp(); if (a) setStageParam(a.instance, idx + 1, v); },
    });
    $("hero-amp-knobs").append(k.element);
    return k;
  });

  heroAmpControls.led = createStatusLamp({ shape: "jewel", lit: Boolean(amp && !amp.bypass && !dry) });
  $("hero-amp-led").append(heroAmpControls.led.element);
}
mountHeroAmpFaceplate();

$("stage-cab-mix").addEventListener("input", (e) => {
  const cab = getPrimaryCab();
  if (!cab) return;
  const v = Number(e.target.value);
  $("stage-cab-val").textContent = `${v}%`;
  setStageParam(cab.instance, 0, v);
});

function syncHeroAmpFaceplate() {
  const amp = getPrimaryAmp();
  const cab = getPrimaryCab();
  $("hero-amp-cutout-wrap").hidden = !amp;
  $("cab-weave").hidden = !cab;
  $("btn-open-3d-stack").hidden = webglFailed || !amp;
  $("hero-amp-led").nextElementSibling.textContent = amp && !amp.bypass && !dry ? "ACTIVE" : "OFF";
  $("hero-amp-cutout-wrap").dataset.off = Boolean(amp?.bypass || dry);
  $("cab-weave").dataset.off = Boolean(cab?.bypass || dry);
  $("amp-stage-empty").hidden = Boolean(amp);
  $("stage-cab-mix-wrap").hidden = !cab;
  if (cab) {
    $("stage-cab-mix").value = String(Math.round(cab.value));
    $("stage-cab-val").textContent = `${Math.round(cab.value)}%`;
  }
  if (!amp) return;
  heroAmpControls.voicing.setValue(amp.value);
  heroAmpControls.knobs.forEach((k, idx) => k.setValue(amp.extra[idx]));
  heroAmpControls.led.setLit(!amp.bypass && !dry);
}

const unitCache = new Map();
let lastBoardOrderKey = "";

function setStageParam(instanceId, pIdx, val) {
  const st = rig.chain.find((s) => s.instance === instanceId);
  if (!st) return;
  const edit = pIdx === 0
    ? { value: val }
    : { extra: (st.extra || []).map((x, i) => (i === pIdx - 1 ? val : x)) };
  rig.chain = changeStage(rig.chain, instanceId, edit);
  pushAudio();
  syncDirtyState();
  const updated = rig.chain.find(s => s.instance === instanceId);
  const amp = getPrimaryAmp();
  if (route === "studio" && isMobileViewport()) {
    if (mobileMode === "3d") {
      mob3d?.updateStage(updated);
      $("mob-inspect-value").textContent = parameterText(effects[updated.kind].parameters[pIdx], val);
    }
    else if (!$("drawer-cal").hidden) renderMobileStage();
    return;
  }
  if (updated === amp) {
    if (pIdx === 0) heroAmpControls.voicing.setValue(val);
    else heroAmpControls.knobs[pIdx - 1].setValue(val);
  } else if (updated === getPrimaryCab()) {
    $("stage-cab-mix").value = String(val);
    $("stage-cab-val").textContent = Math.round(val) + "%";
  } else {
    const units = route === "home" ? landingUnits : unitCache;
    units.get(instanceId)?.setParameter(pIdx, val);
  }
  if (route === "home") {
    if (updated === amp) {
      if (pIdx === 0) syncLandingAmpDeck();
      else landAmpKnobCtrls.find(c => c.extraIdx === pIdx - 1)?.knob.setValue(val);
    }
    if (land3d?.stage?.instance === instanceId) land3d.updateStage(updated);
  } else if (studioMode === "3d") {
    focus3d?.updateStage(updated);
    const chip = $("focus-chips").children[pIdx];
    if (chip) chip.textContent = parameterText(effects[updated.kind].parameters[pIdx], val);
  }
}

function toggleStageBypass(instanceId) {
  const st = rig.chain.find((s) => s.instance === instanceId);
  if (!st) return;
  rig.chain = changeStage(rig.chain, instanceId, { bypass: !st.bypass });
  pushAudio();
  syncDirtyState();
  renderAllActive();
}

const studioActions = {
  select(id) { selectedId = id; renderStudio(); },
  param: setStageParam,
  bypass: toggleStageBypass,
  move(id, dir) {
    rig.chain = moveStage(rig.chain, id, dir);
    pushAudio();
    syncDirtyState();
    renderStudio(true);
  },
  inspect3d(id) {
    selectedId = id;
    setStudioMode("3d");
  },
  calibrate(id) {
    selectedId = id;
    renderStudio();
    openDrawer("drawer-cal");
  },
  dragStart(id) { draggedId = id; },
  dragEnd() { draggedId = null; },
  drop(targetId, after) {
    if (!draggedId || draggedId === targetId) return;
    rig.chain = placeStage(rig.chain, draggedId, targetId, after);
    draggedId = null;
    pushAudio();
    syncDirtyState();
    renderStudio(true);
  },
};

function isMobileViewport() {
  return window.innerWidth <= 920;
}

let focus3d = null;
let mob3d = null;

function disposeStudio3D() {
  focus3d?.dispose(); focus3d = null;
  mob3d?.dispose(); mob3d = null;
}

function activateWebglFallback() {
  disposeStudio3D();
  webglFailed = true;
  $("tab-3d").textContent = "2D Inspect";
  $("mob-mode-3d").disabled = true;
  $("btn-open-3d-stack").hidden = true;
  $("focus-dev-desc").textContent = "Use the knobs or select Edit stage for exact values.";
  if (isMobileViewport()) { $("mob-mode-tactile").click(); return toast("3D unavailable. Use the hardware controls."); }
  $("focus-3d-canvas").hidden = true;
  $("focus-fallback").hidden = false;
  $("focus-fallback-msg").textContent = "3D unavailable. You can keep editing in 2D.";
  const host = $("focus-fallback-host");
  host.replaceChildren();
  const st = getSelected();
  if (st) {
    const idx = rig.chain.findIndex((x) => x.instance === st.instance);
    host.append(buildHardwareUnit({
      stage: st, index: idx, effect: effects[st.kind], selected: true, dry, touchLarge: true,
      actions: studioActions,
    }).element);
  }
}

function chooseMobileCamera(view) {
  mob3d?.setCameraPreset(view);
  for (const btn of document.querySelectorAll("[data-mcam]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.mcam === view));
  }
}
for (const btn of document.querySelectorAll("[data-mcam]")) {
  btn.onclick = () => chooseMobileCamera(btn.dataset.mcam);
}
function renderMobileStage() {
  const host = $("mob-device-host");
  const pills = $("mob-chain-pills");
  pills.replaceChildren();
  let activePill = null;
  rig.chain.forEach((s, idx) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "sig-chip";
    b.textContent = `${String(idx + 1).padStart(2, "0")} ${effects[s.kind].name}`;
    const isSel = s.instance === selectedId;
    b.setAttribute("aria-current", String(isSel));
    b.dataset.bypass = String(Boolean(s.bypass || dry));
    b.addEventListener("click", () => { selectedId = s.instance; renderStudio(); });
    pills.append(b);
    if (isSel) activePill = b;
  });
  if (activePill) pills.scrollLeft = activePill.offsetLeft - pills.clientWidth/2 + activePill.offsetWidth/2;

  const st = getSelected();
  const idx = st ? rig.chain.findIndex((s) => s.instance === st.instance) : -1;
  $("mob-dev-name").textContent = st ? effects[st.kind].name : "Empty Chain";
  $("mob-dev-slot").textContent = st ? `Slot ${idx + 1} of ${rig.chain.length}` : "Tap + Add Effect";
  $("mob-prev").disabled = idx <= 0;
  $("mob-next").disabled = idx < 0 || idx >= rig.chain.length - 1;

  host.hidden = mobileMode !== "tactile";
  $("mob-3d-wrap").hidden = mobileMode !== "3d";

  $("mob-knob-help").hidden = !st || mobileMode === "3d";
  if (mobileMode === "3d" && (webglFailed || !st)) return $("mob-mode-tactile").click();
  if (mobileMode === "3d") {
    if (!mob3d && !webglFailed) {
      try { mob3d = new StudioStage3DV2($("mob-3d-canvas"), {
        envId: "signature",
        smoothSwitch: !matchMedia("(prefers-reduced-motion: reduce)").matches,
        onParameter: (pIdx, v) => getSelected() && setStageParam(selectedId, pIdx, v),
        onBypass: () => getSelected() && toggleStageBypass(selectedId),
        onFallback: (msg) => activateWebglFallback(msg),
      }); } catch { return activateWebglFallback("3D unavailable"); }
    }
    if (mob3d && st) {
      const same = mob3d.stage?.instance === st.instance;
      mob3d.setDevice(effects[st.kind], st, "signature", dry, same);
      if (!same) {
        $("mob-inspect-value").textContent = "Drag a knob to adjust";
        chooseMobileCamera("front");
      }
    }
    return;
  }

  host.replaceChildren();
  if (!st) {
    host.innerHTML = `<div style="padding:22px;text-align:center;color:var(--rk-muted);">No effects in chain. Tap <strong>+ Add Effect</strong> above.</div>`;
    return;
  }

  if (effects[st.kind].id === "riffkernel.amp") {
    const deck = document.createElement("div");
    deck.className = "mob-amp-deck";
    const controls = document.createElement("div");
    controls.className = "mob-amp-controls";
    const headRow = document.createElement("div");
    headRow.className = "mob-amp-headrow";
    headRow.innerHTML = `<div class="mob-amp-brand"><strong>RIFFKERNEL</strong><span>RK-AMP HEAD</span></div>`;
    headRow.append(createVoicingToggle({ value: st.value, onChange: (v) => setStageParam(st.instance, 0, v) }).element);

    const jewel = document.createElement("div");
    jewel.className = "mob-amp-jewel";
    jewel.append(createStatusLamp({ shape: "jewel", lit: !st.bypass && !dry }).element);
    jewel.insertAdjacentHTML("beforeend", "<span>"+(dry || st.bypass ? "OFF" : "ACTIVE")+"</span>");

    const knobs = document.createElement("div");
    knobs.className = "mob-amp-knobs";
    effects[st.kind].parameters.slice(1).forEach((p, kIdx) => {
      knobs.append(createStudioKnob({
        label: p.label, min: p.min, max: p.max, value: st.extra[kIdx], initial: p.initial, unit: p.unit,
        style: "brass", size: window.innerWidth <= 355 ? 40 : 48,
        onChange: (v) => setStageParam(st.instance, kIdx + 1, v),
      }).element);
    });

    controls.append(headRow, jewel, knobs);
    const cabImg = document.createElement("div");
    cabImg.className = "phone-cab";
    cabImg.innerHTML = "<span>RK &nbsp; 2 × 12</span>";
    deck.append(controls);
    if (!getPrimaryCab()) deck.style.gridTemplateColumns = "1fr";
    if (getPrimaryCab()) deck.append(cabImg);
    host.append(deck);
    return;
  }

  host.append(buildHardwareUnit({
    stage: st, index: idx, effect: effects[st.kind], selected: true, dry, touchLarge: true,
    actions: studioActions,
  }).element);
}

function renderStudio(forceCables = false) {
  if (!rig.chain.some((s) => s.instance === selectedId)) selectedId = rig.chain[0]?.instance;
  $("active-rig-name").textContent = rig.name || "Untitled Rig";
  $("btn-calibrate").disabled = $("mob-edit").disabled = !rig.chain.length;
  const stage = getSelected();
  $("btn-calibrate").textContent = stage ? "Edit " + effects[stage.kind].name.toLowerCase() : "Edit effect";
  $("tab-3d").disabled = !rig.chain.length;
  $("mob-mode-3d").disabled = webglFailed || !rig.chain.length;

  $("mob-dry").setAttribute("aria-pressed", String(dry));
  $("mob-dry").textContent = dry ? "Wet" : "Dry";
  $("btn-dry").setAttribute("aria-pressed", String(dry));
  $("btn-dry").textContent = dry ? "Return to Processed" : "Listen Dry";
  $("jam-dry-btn").setAttribute("aria-pressed", String(dry));
  $("jam-dry-btn").textContent = dry ? "Return to Processed" : "Listen Dry";
  $("btn-ch2-dry").setAttribute("aria-pressed", String(dry));
  $("btn-ch2-dry").textContent = dry ? "Hear rig" : "Listen Dry";
  $("compare-dry").textContent = $("btn-ch2-dry").textContent;
  $("compare-dry").setAttribute("aria-pressed", String(dry));

  if (route === "home") syncHeroAmpFaceplate();
  if (route !== "studio") return;

  if (isMobileViewport()) {
    renderMobileStage();
    renderCalibrateDrawer();
    return;
  }

  studioRelight ??= attachStudioRelight($("studio-relight"), {mode:0});
  syncHeroAmpFaceplate();

  // Complete Signal Chain Bar: Guitar -> [every stage in order] -> Output
  const strip = $("chain-strip");
  strip.replaceChildren();
  const inAnchor = document.createElement("span");
  inAnchor.className = "sig-anchor"; inAnchor.textContent = "GUITAR IN";
  strip.append(inAnchor);

  rig.chain.forEach((s, idx) => {
    const ar = document.createElement("span");
    ar.className = "sig-arrow"; ar.textContent = "→"; ar.setAttribute("aria-hidden", "true");
    strip.append(ar);

    const b = document.createElement("button");
    b.type = "button"; b.className = "sig-chip";
    b.textContent = `${String(idx + 1).padStart(2, "0")} · ${effects[s.kind].name}`;
    b.setAttribute("aria-current", String(s.instance === selectedId));
    b.dataset.bypass = String(Boolean(s.bypass || dry));
    b.addEventListener("click", () => { selectedId = s.instance; renderStudio(); });
    strip.append(b);
  });

  const outAr = document.createElement("span");
  outAr.className = "sig-arrow"; outAr.textContent = "→"; outAr.setAttribute("aria-hidden", "true");
  const outAnchor = document.createElement("span");
  outAnchor.className = "sig-anchor"; outAnchor.textContent = "SPEAKER OUT";
  strip.append(outAr, outAnchor);

  // Non-Duplicated Physical Rail Pedalboard:

  rig.chain.forEach((s, i) => { if (!s.instance) s.instance = `st-${i}-${crypto.randomUUID().slice(0, 6)}`; });
  const primaryAmp = getPrimaryAmp();
  const primaryCab = getPrimaryCab();
  const boardStages = rig.chain;

  const list = $("pedalboard-list");
  const liveIds = new Set(boardStages.filter(s=>s!==primaryAmp && s!==primaryCab).map(s=>s.instance));
  for (const [id, entry] of unitCache) {
    if (!liveIds.has(id)) { entry.element.remove(); unitCache.delete(id); }
  }
  const nodes = boardStages.map((s) => {
    const chainIdx = rig.chain.findIndex((x) => x.instance === s.instance);
    if (s === primaryAmp || s === primaryCab) {
      const link = document.createElement("li");
      link.className = "patch-port";
      link.dataset.bypass = String(s.bypass || dry);
      const button = document.createElement("button");
      button.type = "button";
      button.innerHTML = '<span>'+String(chainIdx+1).padStart(2,"0")+'</span><b>'+(s===primaryAmp?"AMP":"CAB")+'</b><small>'+(s.bypass||dry?"OFF":"↑")+'</small>';
      button.setAttribute("aria-label","Edit "+effects[s.kind].name);
      button.onclick = () => {selectedId = s.instance; renderStudio(); openDrawer("drawer-cal");};
      link.innerHTML = '<i class="v35-jack v35-jack-in"></i><i class="v35-jack v35-jack-out"></i>';
      link.append(button);
      return link;
    }
    let entry = unitCache.get(s.instance);
    if (!entry) {
      entry = buildHardwareUnit({
        stage: s, index: chainIdx, effect: effects[s.kind], selected: s.instance === selectedId, dry,
        actions: studioActions,
      });
      unitCache.set(s.instance, entry);
    } else {
      entry.sync(s, chainIdx, s.instance === selectedId, dry);
    }
    return entry.element;
  });

  const orderKey = boardStages.map(s => s.instance+((s===primaryAmp || s===primaryCab) ? String(s.bypass || dry) : "")).join(",");
  if (orderKey !== lastBoardOrderKey) {
    list.replaceChildren(...nodes);
    lastBoardOrderKey = orderKey;
  }

  if (studioMode === "3d") syncStudio3D();
  else if (forceCables || boardStages.length) {
    requestAnimationFrame(() => renderRailCables(list, $("board-cables"), dry));
  }
  renderCalibrateDrawer();
}

function setStudioMode(mode) {
  studioMode = mode;
  $("tab-rig").setAttribute("aria-selected", String(mode === "rig"));
  $("tab-3d").setAttribute("aria-selected", String(mode === "3d"));
  $("studio-rig-stage").hidden = mode !== "rig";
  $("studio-3d-stage").hidden = mode !== "3d";
  if (mode === "3d") {
    syncStudio3D(false);
  } else {
    disposeStudio3D();
    requestAnimationFrame(() => renderRailCables($("pedalboard-list"), $("board-cables"), dry));
  }
}

function parameterText(p, v) {
  return `${p.label.toUpperCase()} ${p.unit === "mode" ? (["CLEAN", "CRUNCH", "HI-GAIN"][Math.round(v)] || v) : `${Math.round(v * 10) / 10} ${p.unit}`}`;
}

function syncStudio3D(preserveCam = true) {
  const st = getSelected();
  if (!st) return setStudioMode("rig");
  const eff = effects[st.kind];
  $("focus-dev-name").textContent = eff.name;
  $("focus-dev-desc").textContent = "Drag a knob to adjust it. Drag the background to rotate.";
  $("btn-focus-bypass").textContent = st.bypass ? "Engage" : "Bypass";
  const hasStack = Boolean(getPrimaryAmp() && getPrimaryCab());
  $("btn-fcam-stack").hidden = !(hasStack && (eff.id === "riffkernel.amp" || eff.id === "riffkernel.cabinet"));

  const chips = $("focus-chips");
  chips.replaceChildren();
  eff.parameters.forEach((p, idx) => {
    const v = idx === 0 ? st.value : st.extra[idx - 1];
    const span = document.createElement("span");
    span.className = "focus-chip";
    span.textContent = parameterText(p, v);
    chips.append(span);
  });

  if (webglFailed) {
    activateWebglFallback("2D hardware fallback active — audio continues uninterrupted.");
    return;
  }
  if (!focus3d) {
    try {
      focus3d = new StudioStage3DV2($("focus-3d-canvas"), {
        envId: "signature",
        smoothSwitch: !matchMedia("(prefers-reduced-motion: reduce)").matches,
        onParameter(pIdx, v) { const cur = getSelected(); if (cur) setStageParam(cur.instance, pIdx, v); },
        onBypass() { const cur = getSelected(); if (cur) toggleStageBypass(cur.instance); },
        onFallback(msg) { activateWebglFallback(msg); },
      });
    } catch {
      activateWebglFallback("WebGL2 unavailable — switched safely to 2D hardware controls.");
      return;
    }
  }
  const keepStack = preserveCam && focus3d.mode === "stack" && st === getPrimaryAmp() && getPrimaryCab();
  if (keepStack) {
    const cab = getPrimaryCab();
    focus3d.setStack(eff, st, effects[cab.kind], cab, "signature", dry, true);
  } else {
    const sameDevice = preserveCam && focus3d.mode === "device" && focus3d.stage?.instance === st.instance;
    focus3d.setDevice(eff, st, "signature", dry, sameDevice);
    if (!sameDevice) markCamera(document.querySelector('[data-fcam="reset"]'));
  }
}

$("tab-rig").addEventListener("click", () => setStudioMode("rig"));
$("tab-3d").addEventListener("click", () => setStudioMode("3d"));
$("btn-focus-back").addEventListener("click", () => setStudioMode("rig"));
$("btn-open-3d-stack").addEventListener("click", () => {
  const amp = getPrimaryAmp();
  if (amp) selectedId = amp.instance;
  setStudioMode("3d");
  const cab = getPrimaryCab();
  if (focus3d && amp && cab) {
    focus3d.setStack(effects[amp.kind], amp, effects[cab.kind], cab, "signature", dry, false);
    markCamera($("btn-fcam-stack"));
  }
});
$("btn-focus-bypass").addEventListener("click", () => { const st = getSelected(); if (st) toggleStageBypass(st.instance); });
$("btn-focus-cal").addEventListener("click", () => openDrawer("drawer-cal"));
function markCamera(button) {
  document.querySelectorAll("[data-fcam], #btn-fcam-stack").forEach(b => b.setAttribute("aria-pressed", String(b === button)));
}
document.querySelectorAll("[data-fcam]").forEach((btn) => {
  btn.addEventListener("click", () => {
    markCamera(btn);
    focus3d?.setCameraPreset(btn.dataset.fcam);
  });
});
$("btn-fcam-stack").addEventListener("click", () => {
  const amp = getPrimaryAmp();
  const cab = getPrimaryCab();
  if (focus3d && amp && cab) {
    selectedId = amp.instance;
    renderStudio();
    focus3d.setStack(effects[amp.kind], amp, effects[cab.kind], cab, "signature", dry, false);
    markCamera($("btn-fcam-stack"));
  }
});

$("btn-pan-left").addEventListener("click", () => $("board-deck").scrollBy({ left: -280, behavior: "smooth" }));
$("btn-pan-right").addEventListener("click", () => $("board-deck").scrollBy({ left: 280, behavior: "smooth" }));
$("btn-quick-add-amp").addEventListener("click", () => addEffectById("riffkernel.amp"));
$("mob-prev").addEventListener("click", () => {
  const idx = rig.chain.findIndex((s) => s.instance === selectedId);
  if (idx > 0) { selectedId = rig.chain[idx - 1].instance; renderStudio(); }
});
$("mob-next").addEventListener("click", () => {
  const idx = rig.chain.findIndex((s) => s.instance === selectedId);
  if (idx >= 0 && idx < rig.chain.length - 1) { selectedId = rig.chain[idx + 1].instance; renderStudio(); }
});
$("mob-mode-tactile").addEventListener("click", () => {
  mobileMode = "tactile";
  $("mob-mode-tactile").setAttribute("aria-pressed", "true");
  $("mob-mode-3d").setAttribute("aria-pressed", "false");
  mob3d?.dispose(); mob3d = null;
  renderMobileStage();
});
$("mob-mode-3d").addEventListener("click", () => {
  mobileMode = "3d";
  $("mob-mode-tactile").setAttribute("aria-pressed", "false");
  $("mob-mode-3d").setAttribute("aria-pressed", "true");
  renderMobileStage();
});

function populateExploreArtistFilter() {
  const sel = $("explore-artist");
  const artists = [...new Set(factoryRigs.map((f) => f.artist).filter(Boolean))];
  artists.forEach((a) => sel.add(new Option(a, a)));
}
populateExploreArtistFilter();

function renderExplore() {
  const genres = ["", ...new Set(factoryRigs.map((f) => f.genre))];
  const bar = $("explore-filters");
  bar.replaceChildren();
  genres.forEach((g) => {
    const b = document.createElement("button");
    b.type = "button"; b.role = "tab";
    b.textContent = g || "All Styles";
    b.setAttribute("aria-selected", String(g === exploreGenre));
    b.addEventListener("click", () => { exploreGenre = g; renderExplore(); });
    bar.append(b);
  });

  const q = $("explore-search").value.trim().toLowerCase();
  const art = $("explore-artist").value;
  const visible = factoryRigs.filter((f) =>
    (!exploreGenre || f.genre === exploreGenre) &&
    (!art || f.artist === art) &&
    (!q || [f.preset.name, f.genre, f.artist, f.mood].some((t) => (t || "").toLowerCase().includes(q)))
  );
  if (!visible.some((f) => f.id === exploreSelectedId)) exploreSelectedId = visible[0]?.id || null;

  if (previewKey && previewKey !== "exp:"+exploreSelectedId) stopMp3Preview();
  const list = $("explore-index");
  list.replaceChildren();
  if (!visible.length) {
    list.innerHTML = `<li style="padding:18px;color:var(--rk-muted);font-size:0.86rem;">No tones match your search.</li>`;
    $("explore-feature").innerHTML = `<p style="color:var(--rk-muted);">Clear your filters to browse all 8 factory rigs.</p>`;
    return;
  }

  visible.forEach((f) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "explore-row-btn";
    btn.setAttribute("aria-current", String(f.id === exploreSelectedId));
    btn.innerHTML = `<div><strong>${f.preset.name}</strong><small>${f.genre} · ${f.preset.chain.length} stages</small></div><span style="color:var(--rk-accent-hi);font:700 0.72rem var(--rk-mono);">→</span>`;
    btn.addEventListener("click", () => { stopMp3Preview();
      const url = "#/explore?tone="+encodeURIComponent(f.id);
      if (location.hash !== url) history[location.hash.includes("?tone=") ? "replaceState" : "pushState"]({detail:true},"",url);
      exploreSelectedId = f.id;
      renderExplore();
      const detail = $("explore-feature");
      detail.focus({preventScroll:true});
      if (innerWidth <= 980) detail.scrollIntoView({block:"start",behavior:"instant"}); });
    li.append(btn);
    list.append(li);
  });

  const sel = visible.find((f) => f.id === exploreSelectedId) || visible[0];
  const feat = $("explore-feature");
  feat.style.setProperty("--feat-tint", sel.tint || "rgba(244,119,33,0.15)");
  feat.replaceChildren();

  feat.innerHTML = `
    <div>
      <span class="eyebrow">${sel.genre.toUpperCase()}</span>
      <h2>${sel.preset.name}</h2>
      <div class="explore-credit-line">${sel.artist ? "Inspired by " + sel.artist + " · " : ""}Factory tone</div>
    </div>
    <p style="margin:0;color:var(--rk-muted);font-size:0.95rem;">${sel.mood}</p>
  `;

  const sigWrap = document.createElement("div");
  sigWrap.innerHTML = `<div style="font:700 0.68rem var(--rk-mono);color:var(--rk-dim);margin-bottom:8px;letter-spacing:0.12em;">SIGNAL PATH</div>`;
  sigWrap.append(buildSignalFlowLine(sel.preset.chain));
  feat.append(sigWrap);

  const prevBar = document.createElement("div");
  prevBar.className = "explore-preview-bar";
  const prevBtn = document.createElement("button");
  prevBtn.type = "button"; prevBtn.className = "btn-outline";
  prevBtn.textContent = previewKey === `exp:${sel.id}` ? "Stop Preview" : "Play Preview";
  prevBtn.addEventListener("click", () => toggleMp3Preview(sel.id, "exp:"+sel.id, () => {
    prevBtn.textContent = previewKey === "exp:"+sel.id ? "Stop Preview" : "Play Preview";
  }));

  const openBtn = document.createElement("button");
  openBtn.type = "button"; openBtn.className = "btn-ember";
  openBtn.textContent = "Open in Studio";
  openBtn.addEventListener("click", async () => {
    const ok = await replaceRigGuarded(sel.preset, { actionLabel: `open "${sel.preset.name}"`, statusMsg: `Loaded "${sel.preset.name}" in Studio.` });
    if (ok) navigateTo("studio");
  });

  const remixBtn = document.createElement("button");
  remixBtn.type = "button"; remixBtn.className = "btn-ghost";
  remixBtn.textContent = "Remix Copy";
  remixBtn.addEventListener("click", async () => {
    const copy = remixTone(sel.preset, "Local guitarist");
    copy.name = `${sel.preset.name} (Remix)`;
    const ok = await replaceRigGuarded(copy, { actionLabel: `remix "${sel.preset.name}"`, statusMsg: `Opened remix of "${sel.preset.name}" in Studio.` });
    if (ok) { savedSnapshot = ""; syncDirtyState(); navigateTo("studio"); }
  });

  const saveBtn = document.createElement("button");
  saveBtn.type = "button"; saveBtn.className = "btn-ghost";
  saveBtn.textContent = "Save to My Tones";
  saveBtn.addEventListener("click", async () => {
    try {
      const copy = remixTone(sel.preset, "RiffKernel");
      await writeExclusive(() => save(library, copy));
      renderMyTones();
      toast(`Saved "${copy.name}" to My Tones.`);
    } catch (err) {
      toast(err.message);
    }
  });

  prevBar.append(prevBtn, openBtn, remixBtn, saveBtn);
  feat.append(prevBar);
  const back = document.createElement("button");
  back.textContent = "↑ All results";
  back.className = "btn-ghost results";
  back.onclick = () => {
    stopMp3Preview();
    if (history.state?.detail) return history.back();
    history.replaceState(null,"","#/explore");
    renderExplore();
    const row = list.querySelector('[aria-current="true"]');
    row.focus({preventScroll:true});
    row.scrollIntoView({block:"center",behavior:"instant"});
  };
  feat.prepend(back);
  feat.append(miniRig(sel.preset.chain));
}

$("explore-search").addEventListener("input", renderExplore);
$("explore-artist").addEventListener("change", renderExplore);

const jam = { audio: null, name: "", a: null, b: null, loopAB: false, repeat: true, muted: false, backingDb: -14, peaks: [] };

function drawJamWaveform() {
  const c = $("jam-wave-canvas");
  if (!c) return;
  const ctx = c.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = Math.max(1, c.clientWidth || 500);
  const ch = Math.max(1, c.clientHeight || 112);
  if (c.width !== Math.round(cw * dpr) || c.height !== Math.round(ch * dpr)) {
    c.width = Math.round(cw * dpr);
    c.height = Math.round(ch * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);

  const dur = jam.audio?.duration || 0;
  const cur = jam.audio?.currentTime || 0;
  const progress = dur > 0 ? cur / dur : 0;

  // A-B loop highlight region
  if (dur > 0 && jam.a != null && jam.b != null && jam.b > jam.a) {
    const xA = (jam.a / dur) * cw;
    const xB = (jam.b / dur) * cw;
    ctx.fillStyle = jam.loopAB ? "rgba(244, 119, 33, 0.22)" : "rgba(244, 119, 33, 0.10)";
    ctx.fillRect(xA, 0, xB - xA, ch);
    ctx.strokeStyle = "#f47721";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(xA, 0); ctx.lineTo(xA, ch); ctx.moveTo(xB, 0); ctx.lineTo(xB, ch); ctx.stroke();
  }

  // Waveform bars (real decoded peaks when track loaded, clean center axis when empty)
  const bars = 96;
  const barW = cw / bars;
  for (let i = 0; i < bars; i++) {
    const amp = jam.peaks.length ? jam.peaks[i % jam.peaks.length] : 0.05;
    const h = Math.max(3, amp * ch * 0.84);
    const x = i * barW;
    ctx.fillStyle = (i / bars) <= progress ? "#f47721" : "rgba(218, 224, 236, 0.24)";
    ctx.fillRect(x + 1, (ch - h) * 0.5, Math.max(1.5, barW - 2), h);
  }

  // Playhead needle
  if (dur > 0) {
    const px = progress * cw;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, ch); ctx.stroke();
  }
}

function syncMiniTransport() {
  const loaded = Boolean(jam.audio);
  $("mini-transport").hidden = !loaded || route === "jam" || route === "home";
  $("home-pause-track").hidden = route !== "home" || !loaded || tapeVisible || jam.audio.paused;
  if (!loaded) return;
  $("mini-track-name").textContent = jam.name;
  $("mini-track-time").textContent = `${fmtTime(jam.audio.currentTime)} / ${fmtTime(jam.audio.duration || 0)}`;
  $("mini-play").textContent = jam.audio.paused ? "Play" : "Pause";
}

function syncJamUI() {
  const has = Boolean(jam.audio && !jam.audio.error);
  ["jam-seek", "jam-play", "jam-stop", "jam-back10", "jam-fwd10", "jam-speed", "jam-repeat", "jam-set-a", "jam-set-b", "jam-remove"].forEach((id) => {
    $(id).disabled = !has;
  });
  $("jam-remove").disabled = !jam.audio;
  $("jam-clear-ab").disabled = !(jam.a != null || jam.b != null);
  $("jam-ab-on").disabled = !(has && jam.a != null && jam.b != null && loopRange(jam.a, jam.b, jam.audio.duration));
  if ($("jam-ab-on").disabled) { jam.loopAB = false; $("jam-ab-on").checked = false; }
  $("jam-play").textContent = has && !jam.audio.paused ? "Pause" : "Play";
  $("jam-builtin-btn").className = has ? "btn-ghost" : "btn-ember";
  $("jam-builtin-btn").textContent = has ? "Reload 120 BPM" : "Load 120 BPM Groove";
  $("jam-ab-readout").textContent = `Loop A ${jam.a == null ? "—" : fmtTime(jam.a)} · B ${jam.b == null ? "—" : fmtTime(jam.b)}`;
  if (has) {
    const d = jam.audio.duration || 0;
    const t = jam.audio.currentTime || 0;
    $("jam-seek").max = String(d);
    $("jam-seek").value = String(t);
    $("jam-now").textContent = fmtTime(t);
    $("jam-dur").textContent = fmtTime(d);

  } else {
    $("jam-now").textContent = "0:00";
    $("jam-dur").textContent = "0:00";
    $("jam-b-meter").value = 0;
  }
  if (route === "jam") drawJamWaveform();
  syncHomeTrack();
  syncMiniTransport();
}

function renderJamRigBar() {
  const sel = $("jam-rig-select");
  const savedList = readLibrary().presets;
  sel.replaceChildren();
  const fGroup = document.createElement("optgroup"); fGroup.label = "Factory Rigs";
  factoryRigs.forEach((f) => fGroup.append(new Option(f.preset.name, `factory:${f.id}`)));
  sel.append(fGroup);
  if (savedList.length) {
    const sGroup = document.createElement("optgroup"); sGroup.label = "My Tones";
    savedList.forEach((p) => sGroup.append(new Option(p.name, `saved:${p.id}`)));
    sel.append(sGroup);
  }
  const activeKey = openedLocalId ? `saved:${openedLocalId}` : `factory:${rig.id}`;
  if (![...sel.options].some(o => o.value === activeKey)) sel.add(new Option(rig.name, activeKey));
  sel.value = activeKey;

  const chainEl = $("jam-active-chain");
  chainEl.replaceChildren();
  chainEl.append(buildSignalFlowLine(rig.chain));
}

$("jam-rig-select").addEventListener("change", async (e) => {
  const val = e.target.value;
  if (val.startsWith("factory:")) {
    const f = factoryById.get(val.slice(8));
    if (f) await replaceRigGuarded(f.preset, { actionLabel: `switch Jam rig to "${f.preset.name}"` });
  } else if (val.startsWith("saved:")) {
    const p = readLibrary().presets.find((x) => x.id === val.slice(6));
    if (p) await replaceRigGuarded(p, { localId: p.id, actionLabel: `switch Jam rig to "${p.name}"` });
  }
  renderJamRigBar();
});

const grooveGuide = $("practice-guide").textContent;
let practiceGroove;
function buildGrooveWavBlob() {
  if (practiceGroove) return practiceGroove;
  const sr = 44100, secs = 8, len = sr * secs;
  const buf = new ArrayBuffer(44 + len * 2);
  const view = new DataView(buf);
  const wStr = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
  wStr(0, "RIFF"); view.setUint32(4, 36 + len * 2, true); wStr(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sr, true); view.setUint32(28, sr * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  wStr(36, "data"); view.setUint32(40, len * 2, true);
  const peaks = [];
  const step = Math.ceil(len / 96);
  for (let i = 0; i < len; i++) {
    const t = i / sr, beat = (t * 2) % 4, dt = beat % 1;
    const kick = (Math.floor(beat) === 0 || Math.floor(beat) === 2) ? Math.sin(2 * Math.PI * (120 * Math.exp(-dt * 18) + 46) * dt) * Math.exp(-dt * 9) * 0.48 : 0;
    const snare = (Math.floor(beat) === 1 || Math.floor(beat) === 3) ? (Math.sin(2 * Math.PI * 195 * dt) + ((Math.sin(i * 12.9898) * 43758.5453) % 1) * 0.5) * Math.exp(-dt * 14) * 0.25 : 0;
    const bassFreq = [55, 55, 65.41, 73.42][Math.floor(t / 2) % 4];
    const bass = Math.sin(2 * Math.PI * bassFreq * t) * Math.exp(-dt * 3.5) * 0.24;
    const s = Math.max(-0.95, Math.min(0.95, kick + snare + bass));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
    const bin = Math.floor(i/step);
    peaks[bin] = Math.max(peaks[bin] || 0, Math.abs(s));
  }
  practiceGroove = { blob: new Blob([buf], { type: "audio/wav" }), peaks };
  return practiceGroove;
}

let tapeVisible = false;
new IntersectionObserver(([entry]) => {
  tapeVisible = entry.isIntersecting;
  syncMiniTransport();
}).observe($("track-play"));

function drawGroovePrint() {
  const print = $("groove-print");
  if (print.childElementCount) print.classList.remove("arriving");
  $("practice-guide").textContent = jam.audio && !jam.peaks.length
    ? "Slow your track down here, or open Jam to loop the part you want to practice."
    : grooveGuide;
  print.replaceChildren();
  const peaks = jam.audio ? jam.peaks : buildGrooveWavBlob().peaks;
  for (const [index, peak] of peaks.entries()) {
    const bar = document.createElement("i");
    bar.style.setProperty("--arrival", (index * 6) + "ms");
    bar.style.height = Math.max(4,peak*100)+"%";
    print.append(bar);
  }
}

function syncHomeTrack() {
  const player = jam.audio;
  const action = !player ? "Play groove" : player.paused ? "Play" : "Pause";
  if ($("track-play").textContent !== action) $("track-play").textContent = action;
  $("track-time").textContent = fmtTime(player?.currentTime || 0);
  $("track-loop").checked = jam.repeat;
  $("track-speed").value = $("jam-speed").value;
  const progress = player?.duration ? player.currentTime / player.duration : 0;
  $("groove-print").style.setProperty("--position", (progress * 100) + "%");
}

$("track-speed").replaceChildren(...Array.from($("jam-speed").options, option => option.cloneNode(true)));
$("track-speed").onchange = () => {
  $("jam-speed").value = $("track-speed").value;
  $("jam-speed").dispatchEvent(new Event("change"));
};
$("track-loop").onchange = () => {
  $("jam-repeat").checked = $("track-loop").checked;
  $("jam-repeat").dispatchEvent(new Event("change"));
};
$("track-play").onclick = () => {
  if (audio.emergencyMuted) return toast("Use Restore before playing.");
  if (pendingTrack) return toast("Checking the new track. Try again in a moment.");
  if (!jam.audio) {
    const { blob, peaks } = buildGrooveWavBlob();
    activateTrack(new Audio(URL.createObjectURL(blob)), "Built-in 120 BPM Practice Groove (Am)", peaks);
  }
  toggleJamPlay();
};
syncHomeTrack();

let pendingTrack;
function releaseTrack(track) {
  if (!track) return;
  track.oncanplay = track.onerror = track.ontimeupdate = track.onended = null;
  track.pause();
  track.source?.disconnect();
  URL.revokeObjectURL(track.src);
  track.removeAttribute("src");
  track.load();
}
function discardTrack() {
  releaseTrack(pendingTrack);
  pendingTrack = null;
}
function loadJamBlob(blob, title, customPeaks = null) {
  discardTrack();
  if (blob.size > MAX_TRACK_BYTES) return toast("Choose a track under 256 MiB.");
  const a = pendingTrack = new Audio(URL.createObjectURL(blob));
  $("jam-status").textContent = "Checking track…";
  a.onerror = () => {
    if (pendingTrack !== a) return;
    discardTrack();
    $("jam-status").textContent = jam.audio ? "Can’t play that file. Your previous track is still loaded." : "Can’t play that file. Choose another track.";
  };
  a.oncanplay = () => {
    if (pendingTrack !== a) return;
    pendingTrack = null;
    a.oncanplay = null;
    activateTrack(a,title,customPeaks);
  };
}
function activateTrack(a,title,customPeaks) {
  releaseTrack(jam.audio);
  jam.name = title;
  jam.a = null; jam.b = null; jam.loopAB = false;
  $("jam-ab-on").checked = false;
  jam.peaks = customPeaks || [];
  $("track-name").textContent = customPeaks ? "A minor · 120 BPM" : title;

  a.playbackRate = Number($("jam-speed").value);
  a.onerror = () => { if (a === jam.audio) { $("jam-status").textContent = "Can’t play this file. Choose another track."; syncJamUI(); } };
  a.loop = jam.repeat;
  syncMix();
  a.ontimeupdate = () => {
    if (jam.loopAB && jam.a != null && jam.b != null && a.currentTime >= jam.b) a.currentTime = jam.a;
    syncJamUI();
  };
  a.onended = syncJamUI;
  jam.audio = a;
  drawGroovePrint();
  $("jam-track-title").textContent = title;
  $("jam-status").textContent = "Track ready. Press Play to practice.";
  syncJamUI();
}

$("jam-builtin-btn").addEventListener("click", () => {
  const { blob, peaks } = buildGrooveWavBlob();
  loadJamBlob(blob, "Built-in 120 BPM Practice Groove (Am)", peaks);
});
$("jam-file").addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  if (f) loadJamBlob(f, f.name);
  e.target.value = "";
});
const jamDrop = $("jam-drop");
jamDrop.addEventListener("dragover", (e) => { e.preventDefault(); jamDrop.classList.add("is-dragover"); });
jamDrop.addEventListener("dragleave", () => jamDrop.classList.remove("is-dragover"));
jamDrop.addEventListener("drop", (e) => {
  e.preventDefault(); jamDrop.classList.remove("is-dragover");
  const f = e.dataTransfer?.files?.[0];
  if (f) loadJamBlob(f, f.name);
});
$("jam-wave-canvas").addEventListener("click", (e) => {
  if (!jam.audio || !jam.audio.duration) return;
  const r = e.currentTarget.getBoundingClientRect();
  jam.audio.currentTime = seekPosition(((e.clientX - r.left) / r.width) * jam.audio.duration, jam.audio.duration);
  syncJamUI();
});
function syncMix() {
  audio.mix.setBacking(jam.backingDb, jam.muted);
}
setInterval(() => {
  if (document.hidden) return;
  if (!$("drawer-audio").hidden) {
    const level = audio.mix.level(2);
    $("master-meter").value = level > 0 ? Math.max(0,1 + Math.log10(level)/3) : 0;
    $("master-level").textContent = level > .00003 ? (20*Math.log10(level)).toFixed(1)+" dBFS" : "−∞ dBFS";
  }
  if (route !== "jam") return;
  ["jam-g-meter","jam-b-meter","jam-m-meter"].forEach((id,i) => {
    $(id).value = Math.max(0, 1 + Math.log10(audio.mix.level(i))/3);
  });
}, 100);
function toggleJamPlay() {
  if (audio.emergencyMuted) return toast("Use Restore before playing.");
  if (!jam.audio) return;
  if (jam.audio.error) return toast("Choose a playable track first.");
  if (jam.audio.paused) {
    try {
      jam.audio.source ??= audio.connectTrack(jam.audio,true);
      void jam.audio.source.context.resume();
    } catch { return toast("Couldn’t connect the backing track. Reload it and try again."); }
    void jam.audio.play().catch(() => { syncJamUI(); toast("Couldn’t play the backing track."); });
  } else jam.audio.pause();
  syncJamUI();
}
$("jam-play").addEventListener("click", toggleJamPlay);
$("mini-play").addEventListener("click", toggleJamPlay);
$("home-pause-track").addEventListener("click", () => {
  jam.audio?.pause();
  syncJamUI();
  $("btn-global-audio").focus({ preventScroll: true });
});
$("jam-stop").addEventListener("click", () => { if (!jam.audio) return; jam.audio.pause(); jam.audio.currentTime = 0; syncJamUI(); });
$("jam-back10").addEventListener("click", () => { if (!jam.audio) return; jam.audio.currentTime = Math.max(0, jam.audio.currentTime - 10); syncJamUI(); });
$("jam-fwd10").addEventListener("click", () => { if (!jam.audio) return; jam.audio.currentTime = seekPosition(jam.audio.currentTime + 10, jam.audio.duration); syncJamUI(); });
$("jam-seek").addEventListener("input", (e) => { if (!jam.audio) return; jam.audio.currentTime = seekPosition(Number(e.target.value), jam.audio.duration); syncJamUI(); });
$("jam-speed").addEventListener("change", (e) => { if (jam.audio) jam.audio.playbackRate = Number(e.target.value); });
$("jam-repeat").addEventListener("change", (e) => { jam.repeat = e.target.checked; if (jam.audio) jam.audio.loop = jam.repeat; });
$("jam-set-a").addEventListener("click", () => { if (!jam.audio) return; jam.a = jam.audio.currentTime; syncJamUI(); });
$("jam-set-b").addEventListener("click", () => { if (!jam.audio) return; jam.b = jam.audio.currentTime; syncJamUI(); });
$("jam-ab-on").addEventListener("change", (e) => { jam.loopAB = e.target.checked; syncJamUI(); });
$("jam-clear-ab").addEventListener("click", () => { jam.a = null; jam.b = null; jam.loopAB = false; $("jam-ab-on").checked = false; syncJamUI(); });
$("jam-remove").addEventListener("click", () => {
  discardTrack();
  releaseTrack(jam.audio);
  $("track-name").textContent = "A minor · 120 BPM";
  jam.audio = null; jam.name = ""; jam.a = null; jam.b = null; jam.peaks = [];
  drawGroovePrint();
  $("jam-track-title").textContent = "No backing track loaded";
  $("jam-status").textContent = "Track removed. Drop a file or load the 120 BPM groove.";
  syncJamUI();
});
$("jam-b-mute").addEventListener("click", (e) => {
  jam.muted = !jam.muted;
  e.currentTarget.setAttribute("aria-pressed", String(jam.muted));
  e.currentTarget.textContent = jam.muted ? "Unmute" : "Mute";
  syncMix();
  syncJamUI();
});
$("jam-g-fader").addEventListener("input", (e) => {
  const v = Number(e.target.value);
  $("jam-g-db").textContent = `${v} dB`;
  audio.setGuitarDb(v);
});
$("jam-b-fader").addEventListener("input", (e) => {
  jam.backingDb = Number(e.target.value);
  $("jam-b-db").textContent = `${jam.backingDb} dB`;
  syncMix();
});
$("jam-m-fader").addEventListener("input", (e) => {
  const v = Number(e.target.value);
  $("jam-m-db").textContent = `${v} dB`;
  $("aud-master").value = String(v);
  $("aud-master-val").textContent = `${v} dB`;
  audio.setMasterDb(v);
  syncMix();
});
$("jam-focus-btn").addEventListener("click", (e) => {
  const on = !document.body.classList.contains("jam-focus");
  document.body.classList.toggle("jam-focus", on);
  e.currentTarget.setAttribute("aria-pressed", String(on));
  e.currentTarget.textContent = on ? "Exit Focus" : "Focus Mode";
});

function exportRigFile(targetRig) {
  const json = encodePreset(targetRig);
  const safeId = (targetRig.id || "riffkernel-rig").replace(/[^a-zA-Z0-9_-]/g, "_");
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeId}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast(`Downloaded “${targetRig.name}” as JSON.`);
}

async function importRigFromJsonText(rawText) {
  try {
    const decoded = decodePreset(rawText);
    const ok = await replaceRigGuarded(decoded, { actionLabel: `import "${decoded.name}"`, statusMsg: `Imported "${decoded.name}" (JSON v1 verified).` });
    if (ok) { closeAllDrawers(); navigateTo("studio"); }
  } catch (err) {
    toast(`Import rejected: ${err.message}`);
  }
}

function showShareBox(targetRig) {
  try {
    const frag = shareFragment(targetRig);
    const full = `${location.origin}${location.pathname}${frag}`;
    $("share-name").textContent = targetRig.name + " · Revision " + targetRig.revision;
    $("mt-share-url").value = full;
    $("mt-share-box").hidden = false;
    requestAnimationFrame(() => {
      if (route === "mine") {
        $("mt-share-url").select();
        $("mt-share-box").scrollIntoView({block:"nearest"});
      }
    });

    toast("Portable tone link ready.");
    return full;
  } catch (err) {
    toast(`Share link error: ${err.message}`);
    return null;
  }
}

$("saved-search").oninput = renderMyTones;
function renderMyTones() {
  $("current-name").textContent = rig.name + (isDirty() ? " · Unsaved" : "");
  $("current-path").replaceChildren(buildSignalFlowLine(rig.chain));
  const { presets, damaged, blocked } = readLibrary();
  $("mt-corrupt-banner").hidden = !damaged;
  const list = $("mt-list");
  list.replaceChildren();
  if (blocked) { list.textContent = "Browser storage is blocked. Use Export tone to back up the current rig."; return; }
  if (!presets.length) {
    list.innerHTML = `<div class="saved-row"><div><h3>No saved tones yet</h3><p>Click "Save Current Rig" above or "Save Tone" in Studio to store rigs locally in this browser.</p></div></div>`;
    return;
  }
  const query = $("saved-search").value.trim().toLowerCase();
  const matches = presets.filter(p => [p.name,p.credits?.creator].some(t => t?.toLowerCase().includes(query)));
  if (!matches.length) list.textContent = "No matches. Try another name.";
  matches.forEach((p) => {
    const row = document.createElement("div");
    row.className = "saved-row";
    const info = document.createElement("div");
    info.innerHTML = `<h3></h3><p>${p.chain.length} stages · Rev ${p.revision} · ${p.chain.map((s) => effects[s.kind].name).join(" → ") || "Dry"}</p>`;
    info.querySelector("h3").textContent = p.name;
    if (p.credits) info.querySelector("p").prepend(p.credits.creator + " · ");
    const acts = document.createElement("div");
    acts.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center;";

    const openB = document.createElement("button");
    openB.type = "button"; openB.className = "btn-ember"; openB.textContent = "Open in Studio";
    openB.addEventListener("click", async () => {
      const ok = await replaceRigGuarded(p, { localId: p.id, actionLabel: `open "${p.name}"`, statusMsg: `Opened "${p.name}".` });
      if (ok) navigateTo("studio");
    });

    const renameB = document.createElement("button");
    renameB.type = "button"; renameB.className = "btn-ghost"; renameB.textContent = "Rename";
    renameB.onclick = () => ask("Rename tone", "Choose a name for your saved rig.", "Rename", async () => {
      const name = $("edit-name").value.trim();
      if (!name) throw new Error("Enter a tone name.");
      const updated = {...p, name, revision:p.revision+1};
      await writeExclusive(() => { requireSnapshot(p.id, encodePreset(p)); save(library, updated, p.id); });
      if (openedLocalId === p.id) {
        rig.name = name;
        rig.revision = updated.revision;
        savedSnapshot = encodePreset(updated);
      }
      renderAllActive();
      toast("Tone renamed.");
    }, {name:p.name});
    const duplicate = document.createElement("button");
    duplicate.className = "btn-ghost";
    duplicate.textContent = "Duplicate";
    duplicate.onclick = async () => {
      try {
        await writeExclusive(() => save(library, {...p, id:crypto.randomUUID(), name:Array.from(p.name).slice(0,22).join("")+" copy", revision:1}));
        renderMyTones();
        toast("Copy saved.");
      } catch (e) { toast(e.message); }
    };

    const expB = document.createElement("button");
    expB.type = "button"; expB.className = "btn-outline"; expB.textContent = "Export";
    expB.addEventListener("click", () => exportRigFile(p));

    const shareB = document.createElement("button");
    shareB.type = "button"; shareB.className = "btn-ghost"; shareB.textContent = "Share Link";
    shareB.addEventListener("click", () => showShareBox(p));

    const delB = document.createElement("button");
    delB.type = "button"; delB.className = "btn-danger"; delB.textContent = "Delete";
    delB.onclick = () => ask("Delete saved tone?", p.name + " will be removed from this browser. Export first to keep a backup.", "Delete", async () => {
      await writeExclusive(() => { requireSnapshot(p.id, encodePreset(p)); deleteSaved(library, p.id); });
      if (openedLocalId === p.id) { openedLocalId = null; savedSnapshot = ""; syncDirtyState(); }
      renderMyTones();
      toast(`Deleted "${p.name}".`);
    });

    acts.append(openB, renameB, duplicate, expB, shareB, delB);
    row.append(info, acts);
    list.append(row);
  });
}

$("mt-save").addEventListener("click", () => { saveCurrentRig(); renderMyTones(); });
$("mt-new").addEventListener("click", async () => {
  const empty = { id: crypto.randomUUID(), name: "New Empty Rig", revision: 1, chain: [] };
  const ok = await replaceRigGuarded(empty, { actionLabel: "create a new empty rig", statusMsg: "Started a new empty rig." });
  if (ok) navigateTo("studio");
});
$("mt-export").addEventListener("click", () => exportRigFile(rig));
$("mt-import-file").addEventListener("change", async (e) => {
  const f = e.target.files?.[0];
  if (f?.size > PRESET_LIMIT) toast("Import rejected: Preset exceeds 128 KiB.");
  else if (f) await importRigFromJsonText(await f.text());
  e.target.value = "";
});
$("mt-share").addEventListener("click", () => showShareBox(rig));
$("mt-share-copy").addEventListener("click", () => {
  $("mt-share-url").select();
  if (!navigator.clipboard) return toast("Select and copy the link above.");
  navigator.clipboard.writeText($("mt-share-url").value)
    .then(() => toast("Link copied."), () => toast("Select and copy the link above."));
});
$("mt-share-open").addEventListener("click", () => {
  const url = $("mt-share-url").value;
  const idx = url.indexOf("#tone-v1.");
  if (idx >= 0) location.hash = url.slice(idx);
});
$("mt-repair-btn").onclick = async () => {
  let snapshot;
  try { snapshot = library.getItem(KEY); }
  catch { return toast("Browser storage is blocked. Your library has not changed."); }
  if (snapshot == null || !readLibrary().damaged) return renderMyTones();
  const a = document.createElement("a");
  a.download = "library-backup.json";
  a.href = URL.createObjectURL(new Blob([snapshot], { type: "application/json" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  await ask("Keep only readable tones?", "Check that library-backup.json downloaded before continuing. Repair removes unreadable entries from this browser.", "Repair library", async () => {
    await writeExclusive(() => {
      if (library.getItem(KEY) !== snapshot) throw new Error("The library changed. Cancel and download a fresh backup.");
      repairLibrary(library);
    });
    renderMyTones();
    toast("Library repaired.");
  });
};

function renderCommunity() {
  $("share-rig-name").textContent = rig.name;
  $("share-rig").replaceChildren(miniRig(rig.chain));
  const list = $("comm-list");
  list.replaceChildren();
  COMMUNITY_FIXTURES.forEach((item) => {
    const f = factoryById.get(item);
    const row = document.createElement("div");
    row.className = "saved-row";
    row.innerHTML = `<div><span class="eyebrow" style="margin-bottom:4px;">${f.genre} · FACTORY</span><h3>${f.preset.name}</h3><p>${f.mood}</p></div>`;
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "btn-outline"; btn.textContent = "Open in Studio";
    btn.addEventListener("click", async () => {
      const ok = await replaceRigGuarded(f.preset, { actionLabel: `open "${f.preset.name}"`, statusMsg: `Loaded example rig "${f.preset.name}".` });
      if (ok) navigateTo("studio");
    });
    row.append(btn);
    list.append(row);
  });
}

$("comm-share-current").addEventListener("click", () => {
  navigateTo("mine");
  showShareBox(rig);
});
$("comm-open-link").addEventListener("click", () => {
  const raw = $("comm-paste-link").value.trim();
  const idx = raw.indexOf("#tone-v1.");
  if (idx < 0) { toast("Paste a link containing #tone-v1."); return; }
  location.hash = raw.slice(idx);
});

function renderSharedToneView() {
  const box = $("shared-detail");
  box.replaceChildren();
  if (!sharedTone) {
    box.innerHTML = `<p style="color:var(--rk-muted);">This shared tone link could not be decoded. Verify the full link and try again.</p>`;
    return;
  }
  const t = sharedTone;
  const creator = t.credits?.creator || "Uncredited";
  box.innerHTML = `
    <div>
      <span class="eyebrow">PORTABLE TONE LINK · REV ${t.revision}</span>
      <h2></h2>
      <div class="explore-credit-line"><span></span> · ${t.chain.length} stages</div>
    </div>
  `;
  box.querySelector("h2").textContent = t.name;
  box.querySelector(".explore-credit-line span").textContent = "Shared by " + creator;
  box.append(buildSignalFlowLine(t.chain));
  if (t.credits?.sources?.length) {
    const ul = document.createElement("ul");
    ul.style.cssText = "margin:0;padding-left:18px;font:600 0.76rem var(--rk-mono);color:var(--rk-muted);";
    t.credits.sources.forEach((s) => {
      const li = document.createElement("li");
      li.textContent = `Remix source: ${s.creator} · ${s.id} · rev ${s.revision}`;
      ul.append(li);
    });
    box.append(ul);
  }
  const acts = document.createElement("div");
  acts.style.cssText = "display:flex;gap:10px;flex-wrap:wrap;";
  const openB = document.createElement("button");
  openB.type = "button"; openB.className = "btn-ember"; openB.textContent = "Open in Studio";
  openB.addEventListener("click", async () => {
    const ok = await replaceRigGuarded(t, { actionLabel: `open shared tone "${t.name}"`, statusMsg: `Opened shared tone "${t.name}".` });
    if (ok) navigateTo("studio");
  });
  const saveB = document.createElement("button");
  saveB.type = "button"; saveB.className = "btn-outline"; saveB.textContent = "Save to My Tones";
  saveB.addEventListener("click", async () => {
    try {
      const copy = remixTone(t, creator);
      await writeExclusive(() => save(library, copy));
      toast(`Saved "${copy.name}" to My Tones.`);
    } catch (err) {
      toast(err.message);
    }
  });
  const remix = document.createElement("button");
  remix.className = "btn-ghost";
  remix.textContent = "Remix copy";
  remix.onclick = async () => {
    try {
      const copy = remixTone(t);
      if (await replaceRigGuarded(copy, {actionLabel:"remix this shared rig"})) {
        savedSnapshot = "";
        syncDirtyState();
        navigateTo("studio");
      }
    } catch (error) { toast(error.message); }
  };
  const download = document.createElement("button");
  download.textContent = "Export tone";
  download.className = "btn-ghost";
  download.onclick = () => exportRigFile(t);
  acts.append(openB, saveB,remix,download);
  box.append(acts);
}

const DRAWER_IDS = ["drawer-preview", "drawer-audio", "drawer-rig", "drawer-eq", "drawer-cal"];
function hasOpenDrawer() { return DRAWER_IDS.some((id) => !$(id).hidden); }

function closeAllDrawers() {
  catalogView?.dispose(); catalogView = null;
  DRAWER_IDS.forEach((id) => { $(id).hidden = true; });
  syncOverlay();
  drawerFocus?.focus({preventScroll:true});
  drawerFocus = null;
}

function openDrawer(id) {
  drawerFocus ??= document.activeElement;
  DRAWER_IDS.forEach((d) => { $(d).hidden = d !== id; });
  $("drawer-scrim").hidden = false;
  if (id === "drawer-rig") renderRigDrawer();
  if (id === "drawer-eq") renderEqDrawer();
  if (id === "drawer-cal") renderCalibrateDrawer();
  syncOverlay();
  $(id).querySelector("[data-close-drawers]").focus();
}

$("drawer-scrim").addEventListener("click", () => {
  if (!$("unsaved-modal").hidden) closeUnsavedModal("cancel");
  else closeAllDrawers();
});
document.querySelectorAll("[data-close-drawers]").forEach((b) => b.addEventListener("click", closeAllDrawers));

$("btn-global-audio").addEventListener("click", () => openDrawer("drawer-audio"));
$("foot-audio-open").addEventListener("click", (e) => { e.preventDefault(); openDrawer("drawer-audio"); });
$("btn-rig-menu").addEventListener("click", () => openDrawer("drawer-rig"));
$("btn-add-gear").addEventListener("click", () => openDrawer("drawer-eq"));
$("btn-calibrate").addEventListener("click", () => openDrawer("drawer-cal"));
$("btn-studio-save").addEventListener("click", () => saveCurrentRig());

function addEffectById(effectId, draft) {
  if (rig.chain.length >= MAX_EFFECTS) {
    toast(`Signal chain is full (${MAX_EFFECTS}/${MAX_EFFECTS}).`);
    return;
  }
  const eff = effectById.get(effectId);
  const st = draft || createInstance(eff.kind);
  rig.chain = insertStage(rig.chain, st);
  selectedId = st.instance;
  pushAudio();
  syncDirtyState();
  renderAllActive(true);
  renderEqDrawer();
  toast(`Added ${eff.name}.`);
}

$("rig-name-input").oninput = e => {
  const name = e.target.value.trim();
  if (!name || /\p{Cc}/u.test(name) || new TextEncoder().encode(name).length > 100) {
    e.target.setCustomValidity("Choose a shorter, non-empty name.");
    e.target.reportValidity();
    return;
  }
  e.target.setCustomValidity("");
  rig.name = name;
  $("active-rig-name").textContent = name;
  syncDirtyState();
};
function renderRigDrawer() {
  $("rig-name-input").setCustomValidity("");
  $("rig-name-input").value = rig.name || "";
  $("rig-credit").textContent = [rig.credits?.creator, "Revision " + rig.revision].filter(Boolean).join(" · ");
  const list = $("rig-factory-list");
  list.replaceChildren();
  factoryRigs.forEach((f) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn-ghost";
    b.style.cssText = "justify-content:space-between;width:100%;";
    b.innerHTML = `<span>${f.preset.name}</span><span style="font:600 0.68rem var(--rk-mono);color:var(--rk-dim);">${f.preset.chain.length} fx</span>`;
    b.addEventListener("click", async () => {
      const ok = await replaceRigGuarded(f.preset, { actionLabel: `switch to "${f.preset.name}"`, statusMsg: `Loaded "${f.preset.name}".` });
      if (ok) closeAllDrawers();
    });
    list.append(b);
  });
}

$("rig-save").addEventListener("click", async () => { if (await saveCurrentRig()) closeAllDrawers(); });
$("rig-copy").onclick = async () => { if (await saveCurrentRig(true)) closeAllDrawers(); };
$("rig-export").addEventListener("click", () => exportRigFile(rig));
$("rig-share").addEventListener("click", () => { closeAllDrawers(); navigateTo("mine"); showShareBox(rig); });
$("rig-clear").addEventListener("click", async () => {
  const empty = { id: crypto.randomUUID(), name: "New Empty Rig", revision: 1, chain: [] };
  const ok = await replaceRigGuarded(empty, { actionLabel: "clear your current rig", statusMsg: "Cleared rig." });
  if (ok) closeAllDrawers();
});
$("rig-import-file").addEventListener("change", async (e) => {
  const f = e.target.files?.[0];
  if (f?.size > PRESET_LIMIT) toast("Import rejected: Preset exceeds 128 KiB.");
  else if (f) await importRigFromJsonText(await f.text());
  e.target.value = "";
});
$("rig-import-btn").addEventListener("click", async () => {
  await importRigFromJsonText($("rig-import-text").value);
});

function renderEqDrawer() {
  const cats = ["", ...new Set(effects.map((e) => e.category))];
  const catBar = $("eq-cats");
  catBar.replaceChildren();
  cats.forEach((c) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = c || "All (14)";
    b.setAttribute("aria-selected", String(c === eqCat));
    b.addEventListener("click", () => { eqCat = c; renderEqDrawer(); });
    catBar.append(b);
  });

  const full = rig.chain.length >= MAX_EFFECTS;
  $("eq-h").textContent = full ? "Chain full · 16 of 16" : "Add effect · " + rig.chain.length + " of 16";
  const grid = $("eq-grid");
  grid.replaceChildren();
  effects.filter((e) => !eqCat || e.category === eqCat).forEach((e) => {
    const prof = HARDWARE_PROFILES[e.id];
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "eq-item"; btn.disabled = full;
    btn.innerHTML = `<strong style="color:${prof?.accent || "#f47721"}">${prof?.code || ""} · ${e.name}</strong><span>${e.category} · ${e.parameters.length} param${e.parameters.length > 1 ? "s" : ""}</span>`;
    btn.addEventListener("click", () => addEffectById(e.id));
    grid.append(btn);
  });
}

function renderCalibrateDrawer() {
  if ($("drawer-cal").hidden) return;
  const body = $("cal-body");
  body.replaceChildren();
  const st = getSelected();
  if (!st) {
    body.innerHTML = `<p style="color:var(--rk-muted);">Select an effect in your signal chain to calibrate exact values.</p>`;
    return;
  }
  const eff = effects[st.kind];
  const idx = rig.chain.findIndex((s) => s.instance === st.instance);
  body.innerHTML = `<div style="display:grid;gap:4px;"><strong>${eff.name}</strong><span style="font-size:0.82rem;color:var(--rk-muted);">${eff.description}</span></div>`;

  eff.parameters.forEach((p, pIdx) => {
    let val = pIdx === 0 ? st.value : st.extra[pIdx - 1];
    const row = document.createElement("div");
    row.className = "cal-row";
    row.innerHTML = `<div class="cal-row-top"><span>${p.label}</span><span>${p.min} to ${p.max} ${p.unit}</span></div>`;
    const inp = document.createElement("input");
    inp.type = "number"; inp.className = "v36-input";
    inp.min = String(p.min); inp.max = String(p.max);
    inp.step = p.unit === "mode" ? "1" : "any";
    inp.value = String(val);
    inp.setAttribute("aria-label", `${eff.name} ${p.label}`);
    inp.addEventListener("change", () => {
      const n = inp.valueAsNumber;
      if (!Number.isFinite(n)) { inp.value = String(val); return; }
      const value = Math.max(p.min, Math.min(p.max, p.unit === "mode" ? Math.round(n) : n));
      val = value;
      inp.value = String(value);
      setStageParam(st.instance, pIdx, value);
    });
    const reset = document.createElement("button");
    reset.className = "btn-ghost";
    reset.textContent = "Reset " + p.label;
    reset.onclick = () => {
      val = p.initial;
      inp.value = String(p.initial);
      setStageParam(st.instance,pIdx,p.initial);
    };
    row.append(inp,reset);
    body.append(row);
  });

  const actRow = document.createElement("div");
  actRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;padding-top:6px;";
  const mkBtn = (lbl, cls, dis, fn) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = cls; b.textContent = lbl; b.disabled = dis;
    b.addEventListener("click", fn);
    return b;
  };
  actRow.append(
    mkBtn("Move Earlier", "btn-ghost", idx <= 0, () => studioActions.move(st.instance, -1)),
    mkBtn("Move Later", "btn-ghost", idx >= rig.chain.length - 1, () => studioActions.move(st.instance, 1)),
    mkBtn("Duplicate", "btn-outline", rig.chain.length >= MAX_EFFECTS, () => {
      const next = duplicateStage(rig.chain, st.instance);
      if (next !== rig.chain) { rig.chain = next; selectedId = next[idx + 1].instance; pushAudio(); syncDirtyState(); renderAllActive(true); toast(`Duplicated ${eff.name}.`); }
    }),
    mkBtn(st.bypass ? "Engage" : "Bypass", "btn-ghost", false, () => toggleStageBypass(st.instance)),
    mkBtn("Remove", "btn-danger", false, () => {
      rig.chain = removeStage(rig.chain, st.instance);
      selectedId = rig.chain[0]?.instance;
      pushAudio(); syncDirtyState(); renderAllActive(true);
      toast(`Removed ${eff.name}.`);
    }),
  );
  body.append(actRow);
}

async function listInputs() {
  const select = $("aud-device");
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    select.replaceChildren(new Option("Default audio input",""));
    for (const d of devices) if (d.kind === "audioinput" && d.deviceId) select.add(new Option(d.label || "Audio input " + select.length,d.deviceId));
    if (audio.live) select.value = audio.device?.deviceId || "";
  } catch { $("aud-status").textContent = "Input selection unavailable."; }
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden && audio.live) {
    audio.stop();
    $("aud-status").textContent = "Input stopped when you left this tab. Start again to reconnect.";
  }
});
window.addEventListener("pagehide", e => {
  triggerGlobalMute();
  void audio.stop();
  if (!e.persisted) {
    discardTrack();
    releaseTrack(jam.audio);
    audio.mix.close();
  }
});
let selectedLocalAudioFile = null;

$("aud-source").addEventListener("change", (e) => {
  const m = e.target.value;
  $("aud-guitar-wrap").hidden = m !== "guitar";
  $("aud-file-wrap").hidden = m !== "file";
  $("aud-live-wrap").hidden = m !== "live";
  syncAudioUI();
  if (m === "live") listInputs();
});
$("aud-local-file").addEventListener("change", (e) => {
  selectedLocalAudioFile = e.target.files?.[0] || null;
  $("aud-file-name").textContent = selectedLocalAudioFile ? selectedLocalAudioFile.name : "No file chosen yet.";
});
$("aud-loop").addEventListener("change", (e) => audio.setLoop(e.target.checked));
$("aud-trim").addEventListener("input", (e) => {
  const v = Number(e.target.value);
  $("aud-trim-val").textContent = `${v > 0 ? "+" : ""}${v} dB`;
  audio.setInputTrimDb(v);
});
$("aud-master").addEventListener("input", (e) => {
  const v = Number(e.target.value);
  $("aud-master-val").textContent = `${v} dB`;
  $("jam-m-fader").value = String(v);
  $("jam-m-db").textContent = `${v} dB`;
  audio.setMasterDb(v);
  syncMix();
});

$("aud-start").addEventListener("click", async () => {
  const mode = $("aud-source").value;
  if (mode === "file" && !selectedLocalAudioFile) {
    $("aud-status").textContent = "Choose a local audio file first.";
    return;
  }
  const ok = await audio.start({
    mode, device:$("aud-device").value,
    clipId: $("aud-clip").value,
    file: selectedLocalAudioFile,
    stages: audibleChain(rig.chain, dry),
    armMonitoring: false, // Production invariant: ALWAYS starts muted!
  });
  if (!ok) return;
  if (mode === "live") listInputs();
  $("aud-status").textContent = "Audio ready. Check the pre-mute level, then click Enable Monitoring.";
});
$("aud-pause").addEventListener("click", () => audio.togglePlay());
$("aud-stop").addEventListener("click", async () => {
  guitarStage.cancel();
  await audio.stop();
  $("aud-source").dispatchEvent(new Event("change"));
  $("aud-status").textContent = "Engine stopped. Monitoring is muted.";
});
$("aud-arm").addEventListener("click", () => {
  if (previewAudio) { stopMp3Preview(); if (route === "explore") renderExplore(); }
  audio.enableMonitoring();
  $("aud-status").textContent = audio.monitoring ? "Monitoring active. Press Esc or Mute to silence output." : "Monitoring is muted.";
});
$("aud-mute-mon").addEventListener("click", () => {
  guitarStage.cancel();
  audio.muteMonitoring();
  $("aud-status").textContent = "Monitoring muted. Engine remains ready.";
});

document.querySelectorAll(".panic").forEach(btn => btn.onclick = triggerGlobalMute);
function triggerGlobalMute() {
  guitarStage.cancel?.();
  audio.triggerEmergencyMute();
  jam.audio?.pause();
  stopMp3Preview();
  if (route === "explore") renderExplore();
  syncJamUI();
  $("aud-status").textContent = "Master muted. Restore keeps monitoring off.";
  toast("Emergency Mute active.");
}
function triggerSafeRestore() {
  audio.restoreMaster();
  $("aud-status").textContent = "Master restored. Enable monitoring to hear your guitar.";
  toast("Restored safely — monitoring remains muted.");
}

$("btn-global-mute").addEventListener("click", () => {
  if (!audio.emergencyMuted) triggerGlobalMute();
});
$("btn-global-restore").addEventListener("click", triggerSafeRestore);
$("aud-emerg").addEventListener("click", triggerGlobalMute);
$("aud-restore").addEventListener("click", triggerSafeRestore);

function toggleDry() {
  dry = !dry;
  pushAudio();
  renderAllActive();
  if (route !== "home") toast(dry ? "Listening dry (effects bypassed)." : "Returned to processed rig.");
}
$("compare-dry").onclick = toggleDry;
$("voice-demo").onclick = toggleHeroDemo;
$("mob-dry").onclick = toggleDry;
$("btn-dry").addEventListener("click", toggleDry);
$("jam-dry-btn").addEventListener("click", toggleDry);
$("btn-ch2-dry").addEventListener("click", toggleDry);
for (const button of document.querySelectorAll(".hear-rig")) {
  button.addEventListener("click", () => {
    if (!dry) return;
    toggleDry();
    button.closest("section").querySelector("h2").focus({ preventScroll: true });
  });
}

// Global Escape safety key (Emergency Mute when audio monitoring is active, or close modal/drawer)
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (e.repeat) return;
    if (!audio.emergencyMuted && (audio.monitoring || audio.arming || audio.starting || previewAudio || (jam.audio && !jam.audio.paused))) triggerGlobalMute();
    if (!modal.hidden) { closeUnsavedModal(); return; }
    if (hasOpenDrawer()) { closeAllDrawers(); return; }
    
  }
});

function navigateTo(nextRoute) {
  const targetHash = nextRoute === "home" ? "#/" : routeToHash(nextRoute);
  if (location.hash !== targetHash) location.hash = targetHash;
  else applyRoute();
}

function renderAllActive(forceCables = false) {
  syncDirtyState();
  renderStudio(forceCables);
  renderLandingPedals();
  syncLandingAmpDeck();
  renderLandingActiveChain();
  renderJamRigBar();
  if (route === "mine") renderMyTones();
  if (route === "explore") renderExplore();
}

function applyRoute() {
  if (!modal.hidden) closeUnsavedModal();
  if (hasOpenDrawer()) closeAllDrawers();
  window.scrollTo({top:0, behavior:"instant"});
  const prevRoute = route;
  route = workspaceFromHash(location.hash);
  const titles = {home:"Guitar amps, pedals and practice",studio:"Studio",explore:"Explore",jam:"Jam",mine:"My Tones",community:"Sharing",shared:"Shared tone"};
  document.title = titles[route] + " · RiffKernel";

  if (route === "shared") {
    try { sharedTone = readFragment(location.hash); }
    catch { sharedTone = null; }
  }

  if (prevRoute !== route) {
    if (toastRoute !== route && !audio.emergencyMuted) toast("");
    stopMp3Preview();
    if (route !== "home") { guitarStage.cancel(); setLandingAmpView("photo"); }
    if (route !== "studio") disposeStudio3D();
    document.body.classList.remove("jam-focus");
    $("jam-focus-btn").textContent = "Focus Mode";
    $("jam-focus-btn").setAttribute("aria-pressed", "false");
  }

  $("view-landing").hidden = route !== "home";
  $("view-studio").hidden = route !== "studio";
  $("view-explore").hidden = route !== "explore";
  $("view-jam").hidden = route !== "jam";
  $("view-mine").hidden = route !== "mine";
  $("view-community").hidden = route !== "community";
  $("view-shared").hidden = route !== "shared";

  document.querySelectorAll("[data-nav]").forEach((el) => {
    el.setAttribute("aria-current", el.dataset.nav === route ? "page" : "false");
  });

  const face = $("hero-amp-cutout-wrap");
  if (route === "home") {
    syncHomeTrack();
    $("land-amp-photo").append(face);
    syncHeroAmpFaceplate();
    renderLandingPedals();
    syncLandingAmpDeck();
    renderLandingActiveChain();
  } else if (route === "studio") {
    $("amp-room-stage").append(face);
    renderStudio(true);
    if (location.hash.endsWith("?effects")) openDrawer("drawer-eq");
    if (location.hash.endsWith("?edit")) openDrawer("drawer-cal");
    if (location.hash.endsWith("?inspect")) {
      if (isMobileViewport()) $("mob-mode-3d").click();
      else setStudioMode("3d");
    }
  } else if (route === "explore") {
    const id = new URLSearchParams(location.hash.split("?")[1]).get("tone");
    if (factoryById.has(id)) {
      exploreSelectedId = id;
      exploreGenre = $("explore-search").value = $("explore-artist").value = "";
    }
    renderExplore();
    if (innerWidth <= 980 && id) $("explore-feature").scrollIntoView({block:"start",behavior:"instant"});
    if (!id && prevRoute === "explore") {
      stopMp3Preview();
      renderExplore();
      const row = $("explore-index").querySelector('[aria-current="true"]');
      row?.focus({preventScroll:true});
      row?.scrollIntoView({block:"center",behavior:"instant"});
    }
  } else if (route === "jam") {
    renderJamRigBar();
    syncJamUI();
  } else if (route === "mine") {
    renderMyTones();
  } else if (route === "community") {
    renderCommunity();
  } else if (route === "shared") {
    renderSharedToneView();
  }
  syncMiniTransport();
  if (!hasOpenDrawer() && prevRoute !== route) {
    const title = document.querySelector(".app-main > :not([hidden]) h1") || $("btn-rig-menu");
    if (title.id !== "btn-rig-menu") title.tabIndex = -1;
    title.focus({preventScroll:true});
  }
}

window.addEventListener("hashchange", applyRoute);
window.addEventListener("resize", () => {
  if (route === "studio" && !hasOpenDrawer()) {
    if (isMobileViewport()) { focus3d?.dispose(); focus3d = null; }
    else { mob3d?.dispose(); mob3d = null; }
    renderStudio(true);
  }
  if (route === "jam") drawJamWaveform();
}, { passive: true });

mountCatalog(() => rig);
document.querySelector(".skip-workspace").onclick = event => {
  event.preventDefault();
  $("main-content").focus();
};
syncAudioUI();
syncDirtyState();
applyRoute();
