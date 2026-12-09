import type { Stage } from "../wasm/engine.ts";
import offlineDemo from "../../../../examples/presets/offline-demo.json";

import { effects, validateValue } from "./effects.ts";

// The lab exposes this one bundled rig. Rust validates values again at the ABI.
export function starter(): Stage[] {
  if (offlineDemo.schema_major !== 1 || offlineDemo.chain.length !== 4) {
    throw new Error("Unsupported bundled preset schema.");
  }

  return offlineDemo.chain.map((stage, kind) => {
    const { id, key } = effects[kind];
    const params: Record<string, unknown> = stage.parameters;
    const value = params[key];
    if (stage.version !== 1 || stage.effect !== id || Object.keys(params).length !== 1 ||
      typeof value !== "number") {
      throw new Error("Unsupported effect in the bundled preset.");
    }
    return { kind, value: validateValue(kind, value), bypass: stage.bypass };
  });
}
