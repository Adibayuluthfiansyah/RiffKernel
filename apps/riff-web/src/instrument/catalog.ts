import { factoryCatalog } from "../tones/catalog.ts";
import { factoryOrder, factoryDescription } from "../studio/factory.ts";
import { decodePreset } from "../studio/preset.ts";
import { creatorName, decodeTone, encodeTone, remix, shareFragment, type Tone } from "../tones/portable.ts";

const files = import.meta.glob("../studio/factory/*.json", { eager: true, import: "default" });
const tones = factoryOrder.map(id => decodePreset(JSON.stringify(files[`../studio/factory/${id}.json`])));
export const factoryRigs = factoryCatalog(tones).map(({ tone, genre, artist, preview }) => ({
  id: tone.id, preset: tone, genre, artist, preview, mood: factoryDescription(tone).character,
}));

export function mountCatalog(current: () => Tone) {
  const panel = document.querySelector<HTMLDetailsElement>("#community-local")!;
  const actions = document.getElementById("community-actions")!;
  const status = document.getElementById("community-status")!;
  const list = document.getElementById("community-tones")!;
  const author = document.querySelector<HTMLInputElement>("#community-creator")!;
  const publish = document.querySelector<HTMLButtonElement>("#publish-tone")!;
  const api = new URL("api/tones", location.href);
  let revision = 0;
  function row(tone: Tone) {
    const link = document.createElement("a");
    link.className = "btn-outline";
    link.href = shareFragment(tone);
    link.textContent = tone.name + " · " + (tone.credits?.creator ?? "Uncredited");
    return link;
  }
  panel.ontoggle = async () => {
    const request = ++revision;
    actions.hidden = true;
    list.replaceChildren();
    if (!panel.open) return;
    status.textContent = "Checking this server…";
    try {
      const reply = await fetch(api, { cache: "no-store", signal: AbortSignal.timeout(3000) });
      if (!reply.ok || !reply.headers.get("content-type")?.startsWith("application/json")) throw new Error();
      const {version, tones} = await reply.json();
      if (version !== 1 || !Array.isArray(tones) || tones.length > 32) throw new Error();
      if (request !== revision) return;
      list.replaceChildren(...tones.map(text => row(decodeTone(text))));
      status.textContent = "Anyone using this server can see published tones and creator names.";
      actions.hidden = false;
    } catch {
      if (request === revision) status.textContent = "No catalog on this server. You can still share a portable link.";
    }
  };
  publish.onclick = async () => {
    if (actions.hidden || publish.disabled) return;
    const request = revision;
    publish.disabled = true;
    try {
      const tone = current();
      const creator = creatorName(author.value);
      const credits = tone.credits ? remix(tone, creator).credits : { creator, sources: [] };
      const reply = await fetch(api, {
        method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: encodeTone({...tone, credits}), signal: AbortSignal.timeout(5000),
      });
      const result = await reply.json();
      if (request !== revision) return;
      if (!reply.ok) throw new Error(result.error || "Publication failed.");
      list.append(row(decodeTone(result.tone)));
      status.textContent = "Published on this server.";
    } catch (error) {
      if (request === revision) status.textContent = error instanceof Error ? error.message : "Check the catalog before retrying.";
    } finally {
      publish.disabled = false;
    }
  };
}
