import type { Tone } from "./portable.ts";
import { factoryDescription } from "../studio/factory.ts";

const genres: Record<string, [string, string?]> = {
  "crystal-clean": ["Clean"],
  "warm-blues": ["Blues"],
  "british-lead": ["Classic rock", "Queen"],
  "thrash-rhythm": ["Thrash", "Metallica"],
  "seattle-grunge": ["Grunge", "Nirvana"],
  "modern-metal-rhythm": ["Modern metal", "Avenged Sevenfold"],
  "modern-metal-lead": ["Modern metal", "Avenged Sevenfold"],
  "ambient-clean": ["Ambient"],
};
const clips = import.meta.glob<string>("./previews/*.mp3", { eager: true, query: "?url", import: "default" });

export type Entry = { tone: Tone; genre?: string; artist?: string; description?: string; preview?: string };

export function factoryCatalog(tones: Tone[]): Entry[] {
  return tones.map((tone) => {
    const [genre, artist] = genres[tone.id];
    const { character, input } = factoryDescription(tone);
    return {
      tone: { ...tone, credits: { creator: "RiffKernel", sources: [] } },
      genre, artist, description: `${character} ${input}`,
      preview: clips[`./previews/${tone.id}.mp3`],
    };
  });
}
