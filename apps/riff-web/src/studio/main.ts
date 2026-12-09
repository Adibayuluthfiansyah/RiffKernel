import { downloadPreset, mountTones } from "../tones/panel.ts";
import type { Tone } from "../tones/portable.ts";
import starter from "../../../../examples/presets/offline-demo.json";
import { effects, MAX_EFFECTS } from "../audio/effects.ts";
import { StudioMix } from "../audio/mix.ts";
import { mountJam, type JamTransportSnapshot } from "../jam/panel.ts";
import { byId, mountAudio } from "../audio/panel.ts";
import { effectLibrary, pedalboard } from "./pedalboard.ts";
import { audible, change, createInstance, duplicate, insert, move, place, planUpdate, remove, type Instance } from "./rig.ts";
import { decodePreset, newPreset, PRESET_LIMIT } from "./preset.ts";
import { deleteSaved, libraryState, repairLibrary, save, saved } from "./storage.ts";
import { factoryDescription, factoryOrder } from "./factory.ts";
import { rotary } from "./rotary.ts";
import { isToneFragment, navigateTo, parseRoute, type WorkspaceRoute } from "./router.ts";
import "../style.css";
import "./style.css";

const list = byId("chain");
const inspector = byId("inspector");
const parameter = byId<HTMLInputElement>("parameter");
const bypass = byId<HTMLInputElement>("bypass");
const name = byId<HTMLInputElement>("preset-name");
const stored = byId<HTMLSelectElement>("stored");
const menu = stored.closest<HTMLDetailsElement>("details")!;
const file = byId<HTMLInputElement>("preset-file");
const dryButton = byId<HTMLButtonElement>("dry");
const button = (id: string) => byId<HTMLButtonElement>(id);

const factoryFiles = import.meta.glob<{ default: unknown }>("./factory/*.json", { eager: true });
const factory: Tone[] = factoryOrder.map((id) => ({
  ...decodePreset(JSON.stringify(factoryFiles[`./factory/${id}.json`].default)),
  credits: { creator: "RiffKernel", sources: [] },
}));
const factorySelect = byId<HTMLSelectElement>("factory-preset");
factorySelect.replaceChildren(...factory.map((item) => new Option(item.name, item.id)));
const jamFactorySelect = byId<HTMLSelectElement>("jam-factory-select");
jamFactorySelect.replaceChildren(...factory.map((item) => new Option(item.name, item.id)));
const factoryMenu = factorySelect.closest<HTMLDetailsElement>("details")!;
const factorySummary = factoryMenu.querySelector("summary")!;
const factoryPopup = factoryMenu.querySelector<HTMLElement>(".preset-popover")!;
const factoryDetails = factoryMenu.querySelector<HTMLElement>(".factory-description")!;
const safetyDock = byId("master-emergency").closest<HTMLElement>(".master-safety")!;
const studioHeader = safetyDock.closest("header")!;

function positionFactoryPopup() {
  if (!factoryMenu.open) {
    factoryPopup.style.removeProperty("--factory-top");
    factoryPopup.style.removeProperty("--factory-left");
    factoryPopup.style.removeProperty("--factory-height");
    return;
  }
  const gap = 8;
  const anchor = factorySummary.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth;
  const width = factoryPopup.offsetWidth;
  const dockTop = getComputedStyle(safetyDock).position === "fixed" ? safetyDock.getBoundingClientRect().top : innerHeight;
  const top = getComputedStyle(studioHeader).position === "sticky" ? studioHeader.getBoundingClientRect().bottom + gap : gap;
  const bottom = dockTop - gap;
  const available = Math.max(0, Math.floor(bottom - top));
  const height = Math.min(available, factoryPopup.offsetHeight + factoryDetails.scrollHeight - factoryDetails.clientHeight);
  const below = Math.max(top, anchor.bottom + gap);
  const y = Math.floor(Math.max(top, Math.min(below, bottom - height)));
  const preferredLeft = y < anchor.bottom && anchor.right + gap + width <= viewportWidth - gap
    ? anchor.right + gap : anchor.left;
  const x = Math.max(gap, Math.min(preferredLeft, viewportWidth - width - gap));
  factoryPopup.style.setProperty("--factory-left", x + "px");
  factoryPopup.style.setProperty("--factory-top", y + "px");
  factoryPopup.style.setProperty("--factory-height", available + "px");
}

factoryMenu.addEventListener("toggle", positionFactoryPopup);
window.addEventListener("resize", positionFactoryPopup);
window.addEventListener("scroll", positionFactoryPopup, { passive: true });
const factoryLayout = new ResizeObserver(positionFactoryPopup);
factoryLayout.observe(safetyDock);
factoryLayout.observe(studioHeader);

function describeFactory() {
  const choice = factory.find((item) => item.id === factorySelect.value);
  if (!choice) return;
  const { character, input, signal } = factoryDescription(choice);
  byId("factory-character").textContent = character;
  byId("factory-input").textContent = input;
  byId("factory-signal").textContent = signal;
  positionFactoryPopup();
}
factorySelect.addEventListener("change", describeFactory);
describeFactory();
const extraParameters = byId("extra-parameters");
let drawnExtras = -1;
let extraControls: { input: HTMLInputElement; knob: ReturnType<typeof rotary> }[] = [];

let preset: Tone = decodePreset(JSON.stringify(starter));
let openedLocalId: string | undefined;
let selected = preset.chain[0]?.instance;
let dry = false;
let baseline = JSON.stringify(preset);
const audioMix = new StudioMix();
const audio = mountAudio(() => audible(preset.chain, dry), true, audioMix);
let activeRoute: WorkspaceRoute | "shared" = "studio";
let latestJam: JamTransportSnapshot = { loaded: false, playing: false, trackName: "No track loaded", now: "0:00", duration: "0:00" };
const miniTransport = byId("mini-transport");
const miniTrackName = byId("mini-track-name");
const miniTrackTime = byId("mini-track-time");
const miniPlay = byId<HTMLButtonElement>("mini-play");

function syncMiniTransport() {
  const visible = latestJam.loaded && activeRoute !== "jam";
  miniTransport.hidden = !visible;
  miniTrackName.textContent = latestJam.trackName;
  miniTrackTime.textContent = `${latestJam.now} / ${latestJam.duration}`;
  miniPlay.textContent = latestJam.playing ? "Pause" : "Play";
  miniTransport.dataset.playing = String(latestJam.playing);
}

const jamController = mountJam(audioMix, audio.muteGuitar, audio.refresh, (snapshot) => {
  latestJam = snapshot;
  syncMiniTransport();
});
miniPlay.addEventListener("click", () => jamController.togglePlay());
byId("jam-guitar-mute").addEventListener("click", audio.muteGuitar);
const showLibrary = effectLibrary(byId("effect-library"), (kind) => safely(() => {
  const stage = createInstance(kind);
  edit(insert(preset.chain, stage), stage.instance, true);
  announce(`${effects[kind].name} added.`);
}));
const category = byId<HTMLSelectElement>("effect-category");
const groups = [...new Set(effects.map((effect) => effect.category))];
category.append(...groups.map((group) => new Option(group, group)));
category.addEventListener("change", () => render());
const board = pedalboard(list, {
  select(id) {
    if (id !== selected) { selected = id; render(); }
  },
  parameter(id, value, index = 0) {
    safely(() => {
      if (!index) { edit(change(preset.chain, id, { value }), id); return; }
      const stage = preset.chain.find((entry) => entry.instance === id);
      if (!stage?.extra) return;
      const extra = [...stage.extra];
      extra[index - 1] = value;
      edit(change(preset.chain, id, { extra }), id);
    });
  },
  bypass(id) {
    const stage = preset.chain.find((item) => item.instance === id);
    if (stage) edit(change(preset.chain, id, { bypass: !stage.bypass }), id);
  },
  reorder(id, target, after) { reorder(place(preset.chain, id, target, after), id); },
  move(id, direction) { reorder(move(preset.chain, id, direction), id); },
});

function announce(message: string) { byId("board-status").textContent = message; }
function reorder(chain: Instance[], id: string) {
  if (chain === preset.chain) return;
  edit(chain, id, true);
  announce(`Pedal moved to position ${selectedIndex() + 1}.`);
}

function status(message: string) { byId("preset-status").textContent = message; }
function errorMessage(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === "QuotaExceededError") return "Local storage is full. Export your rig before clearing or deleting saved presets.";
    if (error.name === "SecurityError") return "This browser blocks local storage. You can still import and export preset files.";
  }
  return error instanceof Error ? error.message : String(error);
}
function safely(action: () => void) {
  try { action(); } catch (error) { status(errorMessage(error)); }
}
function dirty() { return JSON.stringify(preset) !== baseline; }
function showDirty() {
  const changed = dirty();
  byId("dirty").textContent = changed ? "Unsaved changes" : "";
  if (changed) window.addEventListener("beforeunload", protectChanges);
  else window.removeEventListener("beforeunload", protectChanges);
}
function selectedIndex() { return preset.chain.findIndex((stage) => stage.instance === selected); }
function replaceable() { return !dirty() || confirm("Discard unsaved changes to the current rig?"); }

function render(focusSelection = false) {
  showDirty();
  const credit = byId("studio-credit");
  credit.hidden = !preset.credits;
  if (preset.credits) credit.textContent = `${preset.credits.creator} · Rev ${preset.revision}`;
  const index = selectedIndex();
  const stage = preset.chain[index];
  inspector.hidden = !stage;
  byId("inspector-empty").hidden = Boolean(stage);
  const full = preset.chain.length >= MAX_EFFECTS;
  byId("slots").textContent = `${preset.chain.length} / ${MAX_EFFECTS} effects`;
  showLibrary(full, category.value);
  button("earlier").disabled = index < 1;
  button("later").disabled = index < 0 || index === preset.chain.length - 1;
  button("duplicate").disabled = !stage || full;
  button("remove").disabled = !stage;
  dryButton.setAttribute("aria-pressed", String(dry));
  dryButton.textContent = dry ? "Return to processed" : "Listen dry";
  const jamDry = button("jam-dry-toggle");
  jamDry.setAttribute("aria-pressed", String(dry));
  jamDry.textContent = dry ? "Return to processed" : "Listen dry";
  byId("jam-active-preset").textContent = preset.name || "Untitled preset";
  byId("jam-active-chain").textContent = preset.chain.length
    ? preset.chain.map(({ kind, bypass: off }) => effects[kind].name + (off ? " (off)" : "")).join(" → ")
    : "Dry signal";

  board.update(preset.chain, selected, dry);
  if (focusSelection) {
    if (selected) board.focus(selected);
    else byId("effect-library").querySelector("button")?.focus();
  }

  if (!stage) return;
  const effect = effects[stage.kind];
  byId("effect-name").textContent = `${effect.name} · ${effect.category}`;
  byId("effect-description").textContent = effect.description;
  byId("parameter-label").textContent = effect.label;
  byId("parameter-unit").textContent = effect.unit;
  byId("parameter-range").textContent = `${effect.min} to ${effect.max} ${effect.unit}`;
  parameter.min = String(effect.min);
  parameter.max = String(effect.max);
  parameter.step = effect.unit === "mode" ? "1" : "any";
  if (effect.unit === "mode") {
    byId("parameter-unit").textContent = "";
    byId("parameter-range").textContent = "0 Clean · 1 Crunch · 2 High gain";
  }
  parameter.value = String(stage.value);
  bypass.checked = stage.bypass;
  renderExtra(stage);
}

function renderExtra(stage: Instance) {
  if (drawnExtras !== stage.kind) {
    drawnExtras = stage.kind;
    extraParameters.replaceChildren();
    extraControls = effects[stage.kind].parameters.slice(1).map((spec, index) => {
      const row = document.createElement("div");
      const label = document.createElement("label");
      label.textContent = `${spec.label} (${spec.unit})`;
      const input = document.createElement("input");
      input.id = `extra-parameter-${index}`;
      label.htmlFor = input.id;
      input.type = "number";
      input.step = "any";
      input.required = true;
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.title = `${spec.min} to ${spec.max} ${spec.unit}`;
      const commit = (value: number) => safely(() => {
        const current = preset.chain[selectedIndex()];
        if (!current?.extra) return;
        const extra = [...current.extra];
        extra[index] = value;
        edit(change(preset.chain, current.instance, { extra }));
      });
      const knob = rotary(spec.label, spec, undefined, commit);
      const update = () => { if (input.reportValidity()) commit(input.valueAsNumber); };
      input.addEventListener("change", update);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") { event.preventDefault(); update(); }
      });
      row.append(label, knob.element, input);
      extraParameters.append(row);
      return { input, knob };
    });
  }
  extraControls.forEach(({ input, knob }, index) => {
    const value = stage.extra![index];
    knob.update(value, effects[stage.kind].parameters[index + 1].label);
    if (input.value !== String(value)) input.value = String(value);
  });
}

function send(previous: Instance[]) {
  const control = planUpdate(previous, audible(preset.chain, dry));
  if (control) audio.apply(control, control.stages ? "Rig updated. Enable monitoring again when ready." : undefined);
}

function edit(chain: Instance[], nextSelected = selected, focusSelection = false) {
  const previous = audible(preset.chain, dry);
  preset = { ...preset, chain };
  selected = nextSelected;
  send(previous);
  render(focusSelection);
}

function open(next: Tone, markDirty = false) {
  const previous = audible(preset.chain, dry);
  preset = next;
  openedLocalId = undefined;
  dry = false;
  baseline = markDirty ? "" : JSON.stringify(preset);
  name.value = preset.name;
  selected = preset.chain[0]?.instance;
  send(previous);
  render();
}

function library(preferred = stored.value) {
  const { presets: items, damaged } = libraryState(localStorage);
  stored.replaceChildren(...items.map((item) => new Option(item.name, item.id)));
  if (!items.length) stored.add(new Option("No saved presets", ""));
  if (items.some((item) => item.id === preferred)) stored.value = preferred;
  button("load-rig").disabled = !stored.value;
  button("delete-rig").disabled = damaged || !stored.value;
  button("repair-library").hidden = !damaged;
  if (damaged) status("Some local presets could not be read. Repair keeps valid presets. You can still load or export them.");
}

function on(id: string, action: () => void) {
  button(id).addEventListener("click", () => safely(action));
}

name.value = preset.name;
name.addEventListener("input", () => {
  preset = { ...preset, name: name.value };
  byId("jam-active-preset").textContent = preset.name || "Untitled preset";
  showDirty();
});

on("earlier", () => { if (selected) reorder(move(preset.chain, selected, -1), selected); });
on("later", () => { if (selected) reorder(move(preset.chain, selected, 1), selected); });
on("duplicate", () => {
  if (!selected) return;
  const index = selectedIndex();
  const chain = duplicate(preset.chain, selected);
  edit(chain, chain[index + 1]?.instance, true);
});
on("remove", () => {
  if (!selected) return;
  const index = selectedIndex();
  const chain = remove(preset.chain, selected);
  selected = chain[Math.min(index, chain.length - 1)]?.instance;
  edit(chain, selected, true);
});
on("dry", () => {
  const previous = audible(preset.chain, dry);
  dry = !dry;
  send(previous);
  render();
});
on("jam-dry-toggle", () => {
  const previous = audible(preset.chain, dry);
  dry = !dry;
  send(previous);
  render();
});
on("jam-load-factory", () => {
  const choice = factory.find((item) => item.id === jamFactorySelect.value);
  if (choice && replaceable()) {
    open(choice);
    status("Factory preset loaded.");
  }
});
on("default", () => {
  const stage = preset.chain[selectedIndex()];
  if (stage) {
    const [primary, ...rest] = effects[stage.kind].parameters;
    edit(change(preset.chain, stage.instance, { value: primary.initial, ...(rest.length ? { extra: rest.map((spec) => spec.initial) } : {}) }));
  }
});
function setPrecision() {
  safely(() => {
    if (!parameter.reportValidity() || !selected) return;
    edit(change(preset.chain, selected, { value: parameter.valueAsNumber }));
  });
}
parameter.addEventListener("change", setPrecision);
parameter.addEventListener("keydown", (event) => {
  if (event.key === "Enter") { event.preventDefault(); setPrecision(); }
});
bypass.addEventListener("change", () => safely(() => {
  if (selected) edit(change(preset.chain, selected, { bypass: bypass.checked }));
}));

on("load-factory", () => {
  const choice = factory.find((item) => item.id === factorySelect.value);
  if (choice && replaceable()) {
    open(choice);
    factoryMenu.open = false;
    name.focus();
    status("Factory preset loaded.");
  }
});
on("new-rig", () => { if (replaceable()) open(newPreset(), true); });
on("import-rig", () => file.click());
file.addEventListener("change", async () => {
  const selection = file.files?.[0];
  file.value = "";
  if (!selection) return;
  try {
    if (selection.size > PRESET_LIMIT) throw new Error("Preset exceeds 128 KiB.");
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await selection.arrayBuffer());
    const loaded = decodePreset(text);
    if (replaceable()) { open(loaded); status("Preset imported."); }
  } catch (error) {
    status(errorMessage(error));
  }
});
on("export-rig", () => { downloadPreset(preset); status("Preset exported."); });
on("share-rig", () => tones.share(preset));
function saveCurrent(asCopy: boolean) {
  const target = asCopy || factory.some(({ id }) => id === preset.id)
    ? { ...preset, id: crypto.randomUUID(), revision: 1 }
    : preset;
  const storedPreset = save(localStorage, target, openedLocalId);
  preset = storedPreset;
  openedLocalId = storedPreset.id;
  baseline = JSON.stringify(preset);
  library(preset.id);
  showDirty();
  status(asCopy || storedPreset.id !== target.id
    ? "Preset copy saved on this device."
    : "Preset saved on this device.");
}

on("save-rig", () => saveCurrent(false));
on("save-as", () => {
  saveCurrent(true);
  menu.open = false;
  name.focus();
});
on("repair-library", () => {
  if (!confirm("Discard unreadable local preset data and keep the presets that can be opened?")) return;
  repairLibrary(localStorage);
  library();
  status("Local presets repaired.");
});
on("load-rig", () => {
  const target = saved(localStorage).find((item) => item.id === stored.value);
  if (target && replaceable()) {
    open(target);
    openedLocalId = target.id;
    menu.open = false;
    status("Local preset loaded.");
    name.focus();
  }
});
on("duplicate-rig", () => {
  open({ ...preset, id: crypto.randomUUID(), revision: 1 }, true);
  menu.open = false;
  name.focus();
  status("Preset duplicated. Enter a name and save locally.");
});
on("delete-rig", () => {
  if (!stored.value || !confirm("Delete the selected saved preset?")) return;
  deleteSaved(localStorage, stored.value);
  library("");
  status("Saved preset deleted.");
});

function protectChanges(event: BeforeUnloadEvent) {
  event.preventDefault();
}
for (const panel of [menu, factoryMenu]) {
  document.addEventListener("pointerdown", (event) => {
    if (panel.open && event.target instanceof Node && !panel.contains(event.target)) panel.open = false;
  });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && panel.open) {
      event.preventDefault();
      panel.open = false;
      panel.querySelector("summary")?.focus();
    }
  });
}
button("load-rig").disabled = true;
button("delete-rig").disabled = true;
safely(() => library());
render();

const tones = mountTones(factory, audioMix, {
  open(tone, workingCopy, local) {
    if (!replaceable()) return false;
    open(tone, workingCopy);
    if (local) openedLocalId = tone.id;
    status(workingCopy ? "Remix loaded in Studio." : "Tone loaded in Studio.");
    return true;
  },
  current: () => preset,
  changed: () => library(),
  onRouteRequest(route) {
    if (route === "shared") {
      applyWorkspace("shared", false);
      return;
    }
    navigateTo(route);
  },
  onImport() {
    file.click();
  },
  onNewRig() {
    if (replaceable()) {
      open(newPreset(), true);
      navigateTo("studio");
    }
  },
});

// --- Audio Setup Drawer ---
const audioDrawer = byId("audio-drawer");
const audioBackdrop = byId("audio-drawer-backdrop");
const audioTrigger = byId<HTMLButtonElement>("audio-setup-toggle");
const audioClose = byId<HTMLButtonElement>("audio-drawer-close");
const drawerHeader = audioClose.closest(".drawer-header")!;
const drawerLab = audioDrawer.querySelector<HTMLAnchorElement>(".drawer-lab-link a")!;
const emergencyShortcut = byId("master-emergency");
let drawerOpener: HTMLElement = audioTrigger;
let drawerBackground: HTMLElement[] = [];

function setAudioDrawer(openState: boolean, opener: HTMLElement = audioTrigger) {
  if (openState) {
    const stickyHeader = getComputedStyle(studioHeader).position === "sticky";
    const topOffset = stickyHeader ? Math.round(studioHeader.getBoundingClientRect().bottom) : 0;
    audioDrawer.style.setProperty("--drawer-top", `${topOffset}px`);
  }
  audioDrawer.hidden = !openState;
  audioBackdrop.hidden = !openState;
  audioTrigger.setAttribute("aria-expanded", String(openState));
  if (openState) {
    drawerOpener = opener;
    menu.open = factoryMenu.open = false;
    drawerHeader.after(safetyDock);
    emergencyShortcut.removeAttribute("aria-keyshortcuts");
    drawerBackground = Array.from(document.body.children).filter((element): element is HTMLElement =>
      element instanceof HTMLElement && !element.inert && element !== audioDrawer && element !== audioBackdrop);
    drawerBackground.forEach((element) => { element.inert = true; });
    audioClose.focus();
  } else {
    audioTrigger.after(safetyDock);
    emergencyShortcut.setAttribute("aria-keyshortcuts", "Escape");
    drawerBackground.forEach((element) => { element.inert = false; });
    drawerBackground = [];
    (drawerOpener.getClientRects().length ? drawerOpener : audioTrigger).focus();
  }
}

audioTrigger.addEventListener("click", () => setAudioDrawer(audioDrawer.hidden));
audioClose.addEventListener("click", () => setAudioDrawer(false));
audioBackdrop.addEventListener("click", () => setAudioDrawer(false));
document.addEventListener("keydown", (event) => {
  if (audioDrawer.hidden) return;
  if (event.key === "Escape") {
    event.preventDefault();
    setAudioDrawer(false);
  }
  if (event.key === "Tab") {
    const edge = event.shiftKey ? audioClose : drawerLab;
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? drawerLab : audioClose).focus();
    }
  }
}, { capture: true });

// Quick-start bar
const quickStart = byId("quick-start");
const quickStartDemo = byId("quick-start-demo");
quickStartDemo.addEventListener("click", () => setAudioDrawer(true, quickStartDemo));
byId("quick-start-factory").addEventListener("click", () => navigateTo("explore"));
byId("quick-start-dismiss").addEventListener("click", () => { quickStart.hidden = true; });
byId("start").addEventListener("click", () => { quickStart.hidden = true; });

// --- Namespaced Hash Router (#/studio, #/jam, #/explore, #/my-tones, #/community) ---
const studioView = byId("workspace-studio");
const jamView = byId("workspace-jam");
const headerTitle = byId("header-workspace-title");
const routeLinks = Array.from(document.querySelectorAll<HTMLElement>("[data-route-link]"));

const workspaceTitles: Record<WorkspaceRoute | "shared", string> = {
  studio: "Studio",
  jam: "Jam",
  explore: "Explore",
  mine: "My Tones",
  community: "Community",
  shared: "Shared Tone",
};

function applyWorkspace(route: WorkspaceRoute | "shared", moveFocus: boolean) {
  activeRoute = route;
  document.body.dataset.route = route;
  headerTitle.textContent = workspaceTitles[route];
  document.title = `${workspaceTitles[route]} · RiffKernel`;
  routeLinks.forEach((el) => {
    const active = el.dataset.routeLink === route;
    if (el.tagName === "A") {
      if (active) el.setAttribute("aria-current", "page");
      else el.removeAttribute("aria-current");
    } else {
      el.setAttribute("aria-pressed", String(active));
    }
  });
  studioView.hidden = route !== "studio";
  jamView.hidden = route !== "jam";
  if (route === "studio" || route === "jam") {
    tones.close();
    if (moveFocus) {
      byId(route === "studio" ? "board-heading" : "jam-heading").focus();
    }
  } else if (route !== "shared") {
    tones.show(route, moveFocus);
  }
  syncMiniTransport();
}

function syncFromHash(moveFocus = true) {
  if (isToneFragment(location.hash)) {
    tones.checkLink();
    return;
  }
  const route = parseRoute(location.hash);
  if (location.hash && location.hash !== `#/${route === "mine" ? "my-tones" : route}`) {
    navigateTo(route, true);
    return;
  }
  applyWorkspace(route, moveFocus);
}

window.addEventListener("hashchange", () => syncFromHash(true));
syncFromHash(false);
