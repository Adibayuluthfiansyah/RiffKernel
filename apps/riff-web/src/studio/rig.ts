import type { Control } from "../audio/protocol.ts";
import type { Stage } from "../wasm/engine.ts";

import { effects, MAX_EFFECTS, validateValue } from "../audio/effects.ts";

export type Instance = Stage & { instance: string };

export function createInstance(kind: number): Instance {
  const effect = effects[kind];
  if (!effect) throw new Error("Unsupported effect.");
  return { instance: crypto.randomUUID(), kind, value: effect.initial, ...secondary(effect.parameters.slice(1).map((parameter) => parameter.initial)), bypass: false };
}

export function insert(chain: Instance[], stage: Instance, index = chain.length) {
  if (chain.length >= MAX_EFFECTS) throw new Error("A rig supports up to 16 effects.");
  if (chain.some((item) => item.instance === stage.instance)) throw new Error("Duplicate effect instance.");
  return [...chain.slice(0, index), stage, ...chain.slice(index)];
}

export function duplicate(chain: Instance[], id: string) {
  const index = chain.findIndex((stage) => stage.instance === id);
  if (index < 0) return chain;
  const source = chain[index];
  return insert(chain, { ...source, ...secondary(source.extra?.slice() ?? []), instance: crypto.randomUUID() }, index + 1);
}

export function remove(chain: Instance[], id: string) {
  return chain.filter((stage) => stage.instance !== id);
}

export function move(chain: Instance[], id: string, direction: -1 | 1) {
  const from = chain.findIndex((stage) => stage.instance === id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= chain.length) return chain;
  const next = [...chain];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export function change(chain: Instance[], id: string, edit: Partial<Pick<Stage, "value" | "extra" | "bypass">>) {
  return chain.map((stage) => {
    if (stage.instance !== id) return stage;
    if (edit.value !== undefined) validateValue(stage.kind, edit.value);
    if (edit.extra) edit.extra.forEach((value, index) => validateValue(stage.kind, value, index + 1));
    return { ...stage, ...edit };
  });
}

export function audible(chain: Instance[], dry: boolean) {
  return dry ? chain.map((stage) => ({ ...stage, bypass: true })) : chain;
}

export function planUpdate(previous: Instance[], next: Instance[]): Control | undefined {
  if (previous.length !== next.length || next.some((stage, index) => {
    const old = previous[index];
    return old.instance !== stage.instance || old.kind !== stage.kind;
  })) {
    return { stages: next };
  }
  const edits: NonNullable<Control["edits"]> = {};
  next.forEach((stage, index) => {
    const old = previous[index];
    const changed = old.value !== stage.value || stage.extra?.some((value, i) => old.extra?.[i] !== value);
    if (changed || old.bypass !== stage.bypass) {
      edits[index] = {
        ...(changed ? stage.kind === 0 || stage.kind === 2 ? { value: stage.value }
          : { parameters: { kind: stage.kind, values: [stage.value, ...stage.extra ?? []] } } : {}),
        ...(old.bypass !== stage.bypass ? { bypass: stage.bypass } : {}),
      };
    }
  });
  if (Object.keys(edits).length) return { edits };
}

export function place(chain: Instance[], id: string, target: string, after: boolean) {
  if (id === target) return chain;
  const item = chain.find((stage) => stage.instance === id);
  if (!item || !chain.some((stage) => stage.instance === target)) return chain;
  const next = remove(chain, id);
  const index = next.findIndex((stage) => stage.instance === target) + Number(after);
  if (index === chain.findIndex((stage) => stage.instance === id)) return chain;
  return insert(next, item, index);
}

export function secondary(values: number[]) {
  return values.length ? { extra: values } : {};
}
