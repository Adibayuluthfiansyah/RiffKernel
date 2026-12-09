import catalog from "../../../../crates/riff-dsp/effects.json" with { type: "json" };

export const MAX_EFFECTS = 16;
export const effects = catalog.map((item) => ({ ...item, ...item.parameters[0] }));

export function validateValue(kind: number, value: number, index = 0) {
  const parameter = effects[kind]?.parameters[index];
  if (!parameter || !Number.isFinite(value) || value < parameter.min || value > parameter.max ||
    (parameter.unit === "mode" && !Number.isInteger(value))) {
    throw new Error("Parameter is outside the supported range.");
  }
  return value;
}
