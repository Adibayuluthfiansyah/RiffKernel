import { decodePreset, encodePreset } from "./preset.ts";
import { decodeTone, encodeTone, type Tone } from "../tones/portable.ts";

export const KEY = "riffkernel.studio.presets.v1";
const LIMIT = 16;
const MAX_LIBRARY = 512 * 1024;
type Local = Pick<Storage, "getItem" | "setItem">;

export function libraryState(storage: Local): { presets: Tone[]; damaged: boolean } {
  const text = storage.getItem(KEY);
  if (text === null) return { presets: [], damaged: false };
  if (text.length > MAX_LIBRARY) return { presets: [], damaged: true };

  let items: unknown;
  try {
    items = JSON.parse(text);
  } catch {
    return { presets: [], damaged: true };
  }
  if (!Array.isArray(items) || items.length > LIMIT) return { presets: [], damaged: true };

  const presets: Tone[] = [];
  let damaged = false;
  for (const item of items) {
    try {
      if (typeof item !== "string") throw new Error("Invalid entry.");
      const preset = item.startsWith('{"version":') ? decodeTone(item) : decodePreset(item);
      if (presets.some(({ id }) => id === preset.id)) throw new Error("Duplicate preset.");
      presets.push(preset);
    } catch {
      damaged = true;
    }
  }
  return { presets, damaged };
}

export function saved(storage: Local): Tone[] {
  return libraryState(storage).presets;
}

function editable(storage: Local) {
  const { presets, damaged } = libraryState(storage);
  if (damaged) throw new Error("Repair local presets before saving or deleting. You can still export your current rig.");
  return presets;
}

function write(storage: Local, presets: Tone[]) {
  const text = JSON.stringify(presets.map((preset) => preset.credits ? encodeTone(preset) : encodePreset(preset)));
  if (text.length > MAX_LIBRARY) throw new Error("Local library is too large. Export or delete a saved preset first.");
  storage.setItem(KEY, text);
  if (storage.getItem(KEY) !== text) throw new Error("The browser could not confirm the save.");
}

export function save(storage: Local, preset: Tone, openedLocalId?: string) {
  const existing = editable(storage);
  const collision = existing.some((item) => item.id === preset.id);
  const target = collision && openedLocalId !== preset.id
    ? { ...preset, id: crypto.randomUUID(), revision: 1 }
    : preset;
  const items = existing.filter((item) => item.id !== target.id);
  if (items.length === LIMIT) throw new Error("Local library is full. Export or delete a saved preset first.");
  write(storage, [...items, target]);
  return target;
}

export function deleteSaved(storage: Local, id: string) {
  write(storage, editable(storage).filter((item) => item.id !== id));
}

export function repairLibrary(storage: Local) {
  write(storage, libraryState(storage).presets);
}
