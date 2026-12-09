import { decodePreset, encodePreset, type Preset } from "../studio/preset.ts";

export const TONE_LIMIT = 8 * 1024;
export const LINK_PREFIX = "#tone-v1.";
export type Source = { id: string; revision: number; creator: string };
export type Credits = { creator: string; sources: Source[] };
export type Tone = Preset & { credits?: Credits };

const encoder = new TextEncoder();

function record(value: unknown, keys: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) {
    throw new Error("Invalid tone metadata.");
  }
  return value as Record<string, unknown>;
}

export function creatorName(value: unknown) {
  if (typeof value !== "string" || !value.trim() || encoder.encode(value).length > 80 ||
      /[\p{Cc}\p{Cf}\uD800-\uDFFF]/u.test(value)) {
    throw new Error("Enter a creator name within 80 bytes.");
  }
  return value.trim();
}

export function decodeCredits(value: unknown): Credits {
  const { creator, sources } = record(value, ["creator", "sources"]);
  if (!Array.isArray(sources) || sources.length > 8) throw new Error("Tone ancestry is too large.");
  const seen = new Set<string>();
  return {
    creator: creatorName(creator),
    sources: sources.map((item) => {
      const { id, revision, creator } = record(item, ["id", "revision", "creator"]);
      if (typeof id !== "string" || !/^[\w-]{1,64}$/.test(id) ||
          typeof revision !== "number" || !Number.isInteger(revision) || revision < 1 ||
          revision > 0xffffffff || seen.has(`${id}/${revision}`)) {
        throw new Error("Invalid tone ancestry.");
      }
      seen.add(`${id}/${revision}`);
      return { id, revision, creator: creatorName(creator) };
    }),
  };
}

export function remix(tone: Tone, creator = "Local guitarist"): Tone {
  const parent = { id: tone.id, revision: tone.revision, creator: tone.credits?.creator ?? "Uncredited" };
  const sources = [parent, ...tone.credits?.sources ?? []];
  if (sources.length > 8) throw new Error("This tone has reached the portable ancestry limit.");
  return { ...tone, id: crypto.randomUUID(), revision: 1, credits: decodeCredits({ creator, sources }) };
}

export function encodeTone(tone: Tone) {
  // Use compact, canonical JSON v1 inside the attribution envelope.
  const preset = JSON.stringify(JSON.parse(encodePreset(tone)));
  const data = JSON.stringify({ version: 1, preset, credits: tone.credits ? decodeCredits(tone.credits) : null });
  if (encoder.encode(data).length > TONE_LIMIT) throw new Error("Tone exceeds the portable size limit. Export JSON instead.");
  return data;
}

export function decodeTone(data: string): Tone {
  if (encoder.encode(data).length > TONE_LIMIT) throw new Error("Tone exceeds the portable size limit.");
  const { version, preset, credits } = record(JSON.parse(data), ["version", "preset", "credits"]);
  if (version !== 1 || typeof preset !== "string") throw new Error("Unsupported tone format.");
  const tone: Tone = { ...decodePreset(preset), ...(credits === null ? {} : { credits: decodeCredits(credits) }) };
  if (encodeTone(tone) !== data) throw new Error("Malformed tone payload.");
  return tone;
}

export function shareFragment(tone: Tone) {
  const bytes = encoder.encode(encodeTone(tone));
  return LINK_PREFIX + btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function readFragment(fragment: string) {
  const value = fragment.slice(LINK_PREFIX.length);
  if (!fragment.startsWith(LINK_PREFIX) || value.length > Math.ceil(TONE_LIMIT * 4 / 3) ||
      !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("Invalid shared tone link.");
  }
  const raw = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  const tone = decodeTone(new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))));
  if (shareFragment(tone) !== fragment) throw new Error("Invalid shared tone encoding.");
  return tone;
}
