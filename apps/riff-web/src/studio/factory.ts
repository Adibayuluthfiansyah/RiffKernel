import { effects } from "../audio/effects.ts";
import type { Preset } from "./preset.ts";

const presets = {
  "crystal-clean": ["Clear and controlled for open chords and arpeggios.", "Suited to a clean DI with moderate pickup output."],
  "warm-blues": ["Soft breakup for blues phrasing and expressive picking.", "Start with a moderate DI. Roll back the guitar volume for a cleaner response."],
  "british-lead": ["Bright midrange and sustain for classic rock leads.", "Try a bridge pickup at a moderate level."],
  "thrash-rhythm": ["Tight, fast attack for palm-muted thrash riffs.", "Start with a bridge humbucker and leave headroom at the interface."],
  "seattle-grunge": ["Raw distortion for power chords and alternative rock.", "A clean DI with strong pick attack works well."],
  "modern-metal-rhythm": ["Focused low end for tight modern metal rhythm.", "Try a bridge humbucker and set the gate to suit your noise floor."],
  "modern-metal-lead": ["Saturated sustain and echo for melodic metal leads.", "Use a clear DI with enough headroom for accented notes."],
  "ambient-clean": ["Modulated repeats and reverb for clean ambient parts.", "Try a lower-output pickup and leave space between notes."],
} as const;

export const factoryOrder = Object.keys(presets);
export function factoryDescription(preset: Preset) {
  const [character, input] = presets[preset.id as keyof typeof presets];
  return {
    character,
    input,
    signal: preset.chain.map(({ kind }) => effects[kind].name).join(" → "),
  };
}
