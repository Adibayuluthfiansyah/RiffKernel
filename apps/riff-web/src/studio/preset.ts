import { effects, MAX_EFFECTS, validateValue } from "../audio/effects.ts";
import { secondary, type Instance } from "./rig.ts";

export const PRESET_LIMIT = 128 * 1024;
export type Preset = { id: string; revision: number; name: string; chain: Instance[] };

const encoder = new TextEncoder();
const validId = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);

function fields(value: unknown, keys: string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) ||
    Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) {
    throw new Error("Unexpected or missing preset fields.");
  }
  return value as Record<string, unknown>;
}

export function decodePreset(text: string): Preset {
  if (encoder.encode(text).length > PRESET_LIMIT) throw new Error("Preset exceeds 128 KiB.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Preset is not valid JSON.");
  }

  // JSON.parse accepts repeated keys. Match the native decoder by rejecting
  // repeats before using the decoded values.
  const scopes: Set<string>[] = [];
  for (const [token, key] of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}]/gs)) {
    if (token === "{") scopes.push(new Set());
    if (token === "}") scopes.pop();
    if (key) {
      const name: string = JSON.parse(token.slice(0, -key.length));
      const scope = scopes.at(-1);
      if (scope?.has(name)) throw new Error("Preset contains a repeated field.");
      scope?.add(name);
    }
  }

  const root = fields(parsed, ["schema_major", "preset_id", "revision", "name", "chain"]);
  if (root.schema_major !== 1) throw new Error("Unsupported preset schema. Expected JSON v1.");
  const { preset_id: id, revision, name, chain } = root;
  if (!validId(id) || typeof revision !== "number" || !Number.isInteger(revision) ||
    revision < 1 || revision > 0xffffffff || typeof name !== "string" || !name.trim() ||
    encoder.encode(name).length > 100 || /\p{Cc}|[\uD800-\uDFFF]/u.test(name)) {
    throw new Error("Invalid preset ID, revision, or name.");
  }
  if (!Array.isArray(chain) || chain.length > MAX_EFFECTS) throw new Error("Preset must have zero to 16 effects.");
  const seen = new Set<string>();
  return {
    id, revision, name,
    chain: chain.map((entry) => {
      const stage = fields(entry, ["instance", "effect", "version", "bypass", "parameters"]);
      if (!validId(stage.instance) || seen.has(stage.instance)) throw new Error("Invalid or duplicate effect instance ID.");
      seen.add(stage.instance);
      const kind = effects.findIndex((effect) => effect.id === stage.effect);
      if (kind < 0 || stage.version !== 1) throw new Error("Unsupported effect or effect version.");
      if (typeof stage.bypass !== "boolean") throw new Error("Invalid bypass state.");
      const schema = effects[kind].parameters;
      const params = fields(stage.parameters, schema.map((parameter) => parameter.key));
      const values = schema.map(({ key }, index) => {
        const value = params[key];
        if (typeof value !== "number") throw new Error("Invalid effect parameter.");
        return validateValue(kind, value, index);
      });
      return { instance: stage.instance, kind, bypass: stage.bypass, value: values[0], ...secondary(values.slice(1)) };
    }),
  };
}

export function encodePreset(preset: Preset) {
  const text = JSON.stringify({
    schema_major: 1,
    preset_id: preset.id,
    revision: preset.revision,
    name: preset.name,
    chain: preset.chain.map(({ instance, kind, value, extra, bypass }) => ({
      instance,
      effect: effects[kind].id,
      version: 1,
      bypass,
      parameters: Object.fromEntries(effects[kind].parameters.map(({ key }, index) => [key, index === 0 ? value : extra?.[index - 1]])),
    })),
  }, null, 2);
  decodePreset(text);
  return text;
}

export function newPreset(name = "Untitled rig"): Preset {
  return { id: crypto.randomUUID(), revision: 1, name, chain: [] };
}
