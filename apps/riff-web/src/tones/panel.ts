import { byId } from "../audio/panel.ts";
import { dbGain, type StudioMix } from "../audio/mix.ts";
import { effects } from "../audio/effects.ts";
import { deleteSaved, save, saved } from "../studio/storage.ts";
import { encodePreset } from "../studio/preset.ts";
import { factoryCatalog, type Entry } from "./catalog.ts";
import { creatorName, decodeTone, encodeTone, LINK_PREFIX, readFragment, remix, shareFragment, type Tone } from "./portable.ts";

export type ToneMode = "explore" | "mine" | "community" | "shared";
type Callbacks = {
  open: (tone: Tone, workingCopy: boolean, local: boolean) => boolean;
  current: () => Tone;
  changed: () => void;
  onRouteRequest?: (route: "studio" | "explore" | "mine" | "community" | "shared") => void;
  onImport?: () => void;
  onNewRig?: () => void;
};

export function downloadPreset(tone: Tone) {
  const url = URL.createObjectURL(new Blob([encodePreset(tone)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${tone.id}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mountTones(factory: Tone[], mixer: StudioMix, callbacks: Callbacks) {
  const catalog = factoryCatalog(factory);
  const workspace = byId("tone-workspace");
  const root = workspace.closest("main")!;
  const heading = byId("tone-heading");
  const search = byId<HTMLInputElement>("tone-search");
  const genre = byId<HTMLSelectElement>("tone-genre");
  const artist = byId<HTMLSelectElement>("tone-artist");
  const creator = byId<HTMLInputElement>("tone-creator");
  const rename = byId<HTMLInputElement>("tone-rename");
  const link = byId<HTMLInputElement>("tone-link");
  const list = byId("tone-results");
  const nav = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-tone-view]"));
  const publish = byId<HTMLButtonElement>("tone-publish-current");
  const previewButton = byId<HTMLButtonElement>("tone-preview");
  const api = new URL("api/tones", window.location.href);
  let mode: ToneMode = "explore";
  let selected: Entry | undefined;
  let shared: Entry | undefined;
  let community: Entry[] = [];
  let communityOnline = false;
  let revision = 0;
  let posting = false;
  let preview: { audio: HTMLAudioElement; source: MediaElementAudioSourceNode; gain: GainNode } | undefined;
  const say = (message: string) => { byId("tone-status").textContent = message; };
  const message = (error: unknown) => error instanceof Error ? error.message : "The tone could not be loaded.";

  function stopPreview() {
    const track = preview;
    preview = undefined;
    if (track) {
      track.audio.onended = track.audio.onerror = null;
      track.audio.pause();
      track.audio.removeAttribute("src");
      track.audio.load();
      track.source.disconnect();
      track.gain.disconnect();
    }
    previewButton.textContent = "Play preview";
  }

  function openStudio(notify = true) {
    stopPreview();
    revision++;
    workspace.hidden = true;
    root.removeAttribute("data-tone-workspace");
    nav.forEach((button) => button.setAttribute("aria-pressed", "false"));
    if (notify) callbacks.onRouteRequest?.("studio");
  }

  function updateDetails() {
    byId("tone-details").hidden = !selected;
    byId("tone-link-wrap").hidden = true;
    if (!selected) return;
    const { tone, genre, artist, description, preview } = selected;
    byId("tone-title").textContent = tone.name;
    byId("tone-credit").textContent = [
      tone.credits?.creator ?? "Uncredited", `Revision ${tone.revision}`, genre,
      artist && `Inspired by ${artist} (unofficial)`,
    ].filter(Boolean).join(" · ");
    byId("tone-description").textContent = description ?? "";
    const signalEl = byId("tone-signal");
    signalEl.replaceChildren();
    if (tone.chain.length) {
      tone.chain.forEach(({ kind, bypass }, idx) => {
        if (idx > 0) {
          const arrow = document.createElement("span");
          arrow.className = "chain-sep";
          arrow.setAttribute("aria-hidden", "true");
          arrow.textContent = "→";
          signalEl.append(arrow);
        }
        const chip = document.createElement("span");
        chip.className = bypass ? "chain-chip is-bypassed" : "chain-chip";
        chip.textContent = effects[kind].name + (bypass ? " (bypassed)" : "");
        signalEl.append(chip);
      });
    } else {
      signalEl.textContent = "Dry signal. No effects in this tone.";
    }
    byId("tone-ancestry").replaceChildren(...(tone.credits?.sources ?? []).map((source) => {
      const item = document.createElement("li");
      item.textContent = `Remix source: ${source.creator} · ${source.id} · revision ${source.revision}`;
      return item;
    }));
    byId("tone-preview-block").hidden = !preview;
    byId("tone-manage").hidden = mode !== "mine";
    byId("tone-save").hidden = mode === "mine";
    rename.value = tone.name;
  }

  function showResults() {
    const rows: Entry[] = mode === "explore" ? catalog :
      mode === "community" ? community :
      mode === "shared" ? (shared ? [shared] : []) :
      saved(localStorage).map((tone) => ({ tone }));
    const query = search.value.trim().toLowerCase();
    const visible = rows.filter(({ tone, genre: group, artist: inspiration }) =>
      [tone.name, tone.credits?.creator, group, inspiration].some((value) => value?.toLowerCase().includes(query)) &&
      (mode !== "explore" || ((!genre.value || group === genre.value) && (!artist.value || inspiration === artist.value))));
    const matching = visible.find(({ tone }) => tone.id === selected?.tone.id);
    const next = matching ?? visible[0];
    if (next?.tone.id !== selected?.tone.id) stopPreview();
    selected = next;
    list.replaceChildren(...visible.map((entry) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tone-row-btn";
      const titleSpan = document.createElement("span");
      titleSpan.className = "tone-row-name";
      titleSpan.textContent = entry.tone.name;
      const metaSpan = document.createElement("small");
      metaSpan.className = "tone-row-meta";
      metaSpan.textContent = entry.genre
        ? `${entry.genre} · ${entry.tone.chain.length} fx`
        : `${entry.tone.chain.length} fx · Rev ${entry.tone.revision}`;
      button.append(titleSpan, metaSpan);
      button.setAttribute("aria-pressed", String(entry === selected));
      button.addEventListener("click", () => {
        if (entry !== selected) {
          stopPreview();
          selected = entry;
          list.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
          button.setAttribute("aria-pressed", "true");
          updateDetails();
        }
        if (matchMedia("(max-width: 680px)").matches) {
          const title = byId("tone-title");
          title.focus({ preventScroll: true });
          title.scrollIntoView({ block: "start" });
        }
      });
      item.append(button);
      return item;
    }));
    if (!visible.length) {
      const empty = document.createElement("li");
      empty.className = "tone-empty";
      empty.textContent = query || genre.value || artist.value
        ? "No tones match your filters."
        : mode === "mine"
          ? "No saved tones yet. Save a rig in Studio or import a preset JSON."
          : mode === "community"
            ? "No community tones available."
            : "No tones in this library yet.";
      list.append(empty);
    }
    updateDetails();
  }

  async function refreshCommunity() {
    const request = ++revision;
    communityOnline = false;
    publish.disabled = true;
    say("Checking the local community catalog…");
    try {
      const response = await fetch(api, { cache: "no-store", signal: AbortSignal.timeout(3000) });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("application/json")) throw new Error();
      const { version, tones } = await response.json();
      if (version !== 1 || !Array.isArray(tones) || tones.length > 32) throw new Error();
      if (revision !== request) return;
      community = tones.map((item: string) => ({ tone: decodeTone(item) }));
      communityOnline = true;
      say("Local catalog online. Publications are shared only within this server.");
      showResults();
      publish.disabled = posting;
    } catch {
      if (revision !== request) return;
      community = [];
      say("This site has no local community server. Use a portable link to share a tone.");
      showResults();
    }
  }

  function show(next: ToneMode, focusHeading = true) {
    revision++;
    stopPreview();
    mode = next;
    selected = undefined;
    search.value = genre.value = artist.value = "";
    workspace.hidden = false;
    workspace.dataset.toneMode = mode;
    root.dataset.toneWorkspace = "";
    nav.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.toneView === mode)));
    heading.textContent = { explore: "Explore Tones", mine: "My Tones", community: "Community", shared: "Shared tone" }[mode];
    byId("tone-intro").textContent = {
      explore: "Curated factory rigs with representative guitar previews.",
      mine: "Personal presets saved in this browser. Export useful rigs as a backup.",
      community: "Discover and publish presets on the optional local loopback server. Creator names are self-declared.",
      shared: "Inspect this portable preset before opening it in Studio.",
    }[mode];
    byId("tone-publish").hidden = mode !== "community";
    byId("tone-genre-wrap").hidden = byId("tone-artist-wrap").hidden = mode !== "explore";
    byId("tone-import").hidden = mode !== "mine";
    byId("tone-new").hidden = mode !== "mine";
    say("");
    if (focusHeading) heading.focus();
    try { showResults(); } catch (error) { list.replaceChildren(); updateDetails(); say(message(error)); }
    if (mode === "community") void refreshCommunity();
  }

  function showLink(tone: Tone) {
    const copy = new URL(window.location.href);
    copy.hash = shareFragment(tone);
    copy.search = copy.searchParams.has("classic") ? "?classic" : "";
    link.value = copy.href;
    byId("tone-link-wrap").hidden = false;
    link.focus();
    link.select();
    say("Copy the portable link. It contains the preset and credits, with no audio.");
    if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(copy.href).then(
      () => { if (!workspace.hidden && link.value === copy.href) say("Portable link copied."); },
      () => {},
    );
  }

  const dispatch = (id: string, action: (entry: Entry) => void) => {
    byId(id).addEventListener("click", () => {
      try { if (selected) action(selected); } catch (error) { say(message(error)); }
    });
  };
  function openTone(tone: Tone, workingCopy: boolean) {
    if (!callbacks.open(tone, workingCopy, mode === "mine" && !workingCopy)) return;
    openStudio();
    byId("preset-name").focus();
  }
  dispatch("tone-open", ({ tone }) => openTone(tone, false));
  dispatch("tone-remix", ({ tone }) => openTone(remix(tone), true));
  dispatch("tone-save", ({ tone }) => {
    const copy = tone.credits ? remix(tone, tone.credits.creator) : { ...tone, id: crypto.randomUUID() };
    save(localStorage, copy);
    callbacks.changed();
    say("Saved to My Tones.");
  });
  dispatch("tone-share", ({ tone }) => showLink(tone));
  dispatch("tone-export", ({ tone }) => { downloadPreset(tone); say("Preset JSON exported."); });
  dispatch("tone-rename-apply", ({ tone }) => {
    save(localStorage, { ...tone, name: rename.value }, tone.id);
    callbacks.changed();
    showResults();
    say("Tone renamed.");
  });
  dispatch("tone-duplicate", ({ tone }) => {
    const copy = save(localStorage, { ...tone, id: crypto.randomUUID(), revision: 1 });
    callbacks.changed();
    selected = { tone: copy };
    showResults();
    say("Tone duplicated.");
  });
  dispatch("tone-delete", ({ tone }) => {
    if (!confirm(`Delete “${tone.name}” from My Tones?`)) return;
    deleteSaved(localStorage, tone.id);
    callbacks.changed();
    showResults();
    say("Tone deleted.");
  });

  previewButton.addEventListener("click", async () => {
    if (preview) { stopPreview(); return; }
    if (!selected?.preview) return;
    try {
      const graph = mixer.start();
      const context = graph.context as AudioContext;
      const audio = new Audio();
      const source = context.createMediaElementSource(audio);
      const gain = context.createGain();
      gain.gain.value = dbGain(-16, -16);
      source.connect(gain).connect(graph.master);
      const track = preview = { audio, source, gain };
      audio.onended = () => { if (preview === track) stopPreview(); };
      audio.onerror = () => { if (preview === track) { stopPreview(); say("Preview unavailable."); } };
      audio.src = selected.preview;
      previewButton.textContent = "Stop preview";
      try { await Promise.all([context.resume(), audio.play()]); } catch {
        if (preview === track) { stopPreview(); say("Preview could not start."); }
      }
    } catch (error) { stopPreview(); say(message(error)); }
  });

  publish.addEventListener("click", async () => {
    if (!communityOnline || posting) return;
    const request = revision;
    posting = publish.disabled = true;
    try {
      const tone = callbacks.current();
      const author = creatorName(creator.value);
      const credits = tone.credits ? remix(tone, author).credits! : { creator: author, sources: [] };
      const response = await fetch(api, {
        method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: encodeTone({ ...tone, credits }), signal: AbortSignal.timeout(5000),
      });
      const reply = await response.json();
      if (!response.ok) throw new Error(reply.error || "Publication failed.");
      if (revision !== request) return;
      const published = decodeTone(reply.tone);
      community.push({ tone: published });
      selected = { tone: published };
      showResults();
      say("Published to the local community catalog.");
    } catch (error) {
      if (revision === request) say(message(error));
    } finally {
      posting = false;
      publish.disabled = !communityOnline;
    }
  });

  function checkLink(): boolean {
    if (!location.hash.startsWith("#tone-")) return false;
    try {
      if (!location.hash.startsWith(LINK_PREFIX)) throw new Error("Unsupported shared tone version.");
      shared = { tone: readFragment(location.hash) };
      callbacks.onRouteRequest?.("shared");
      show("shared");
    } catch (error) {
      shared = undefined;
      callbacks.onRouteRequest?.("shared");
      show("shared");
      say(message(error));
    }
    return true;
  }

  function choices(select: HTMLSelectElement, label: string, values: (string | undefined)[]) {
    select.replaceChildren(new Option(label, ""), ...[...new Set(values.filter((value): value is string => Boolean(value)))]
      .sort().map((value) => new Option(value, value)));
  }
  choices(genre, "All genres", catalog.map((row) => row.genre));
  choices(artist, "All artists", catalog.map((row) => row.artist));
  for (const [control, event] of [[search, "input"], [genre, "change"], [artist, "change"]] as const) {
    control.addEventListener(event, () => { try { showResults(); } catch (error) { say(message(error)); } });
  }
  nav.forEach((button) => button.addEventListener("click", () => {
    const view = button.dataset.toneView as "explore" | "mine" | "community";
    if (callbacks.onRouteRequest) callbacks.onRouteRequest(view);
    else show(view);
  }));
  byId("tone-return").addEventListener("click", () => { openStudio(true); byId("preset-name").focus(); });
  byId("tone-import").addEventListener("click", () => callbacks.onImport?.());
  byId("tone-new").addEventListener("click", () => callbacks.onNewRig?.());
  window.addEventListener("pagehide", stopPreview);
  return {
    show,
    close() { openStudio(false); },
    checkLink,
    share(tone: Tone) {
      shared = { tone };
      callbacks.onRouteRequest?.("shared");
      show("shared");
      showLink(tone);
    },
  };
}
