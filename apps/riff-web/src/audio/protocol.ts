import type { Stage } from "../wasm/engine.ts";

export type Pluck = { type: "pluck"; index: number; freq: number; velocity: number };
export type Strings = Pluck | { type: "guitarControls"; volume: number; tone: number } | { type: "damp" };
export type Setup = { strings?: boolean; module: WebAssembly.Module; stages: Stage[] };

export type Control = {
  gain?: number;
  drive?: number;
  bypass?: boolean[];
  stages?: Stage[];
  edits?: Record<number, { value?: number; parameters?: { kind: number; values: number[] }; bypass?: boolean }>;
};

export type Report =
  | { type: "ready" | "ack" }
  | { type: "error"; message: string }
  | { type: "levels"; input: number; output: number; frames: number; quantum: number; wave?: Float32Array };

// A replacement establishes a new index map and supersedes queued changes
// addressed to the old rig. Acknowledgements preserve FIFO for in-flight work.
export function mergeControl(pending: Control | undefined, update: Control): Control {
  const previous = update.stages ? undefined : pending;
  const next = { ...previous, ...update };
  if (update.edits) {
    next.edits = { ...previous?.edits };
    for (const [index, edit] of Object.entries(update.edits)) {
      const key = Number(index);
      next.edits[key] = { ...next.edits[key], ...edit };
    }
  }
  if (update.stages) next.stages = update.stages.map((stage) => ({ ...stage }));
  return next;
}
