import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { mergeControl } from "../src/audio/protocol.ts";
import { audible, change, createInstance, duplicate, insert, move, place, planUpdate, remove } from "../src/studio/rig.ts";
import { decodePreset, encodePreset, newPreset } from "../src/studio/preset.ts";
import { effects } from "../src/audio/effects.ts";
import { atPosition, keyValue, position } from "../src/studio/rotary.ts";
import { factoryDescription, factoryOrder } from "../src/studio/factory.ts";
import { deleteSaved, libraryState, repairLibrary, save, saved } from "../src/studio/storage.ts";

const demo = readFileSync(new URL("../../../examples/presets/offline-demo.json", import.meta.url), "utf8");

test("add, duplicate, reorder and remove with persistent instance identity", () => {
  const gain = createInstance(0);
  const drive = createInstance(2);
  const chain = insert(insert([], gain), drive);
  const three = duplicate(chain, gain.instance);
  const copy = three[1];
  assert.notEqual(copy.instance, gain.instance);
  assert.equal(copy.kind, gain.kind);
  const tuned = change(three, copy.instance, { value: 8, bypass: true });
  assert.equal(tuned[0].value, 0);
  assert(tuned[1].bypass);
  const reordered = move(tuned, copy.instance, 1);
  assert.deepEqual(reordered.map((item) => item.instance), [gain.instance, drive.instance, copy.instance]);
  assert.deepEqual(remove(reordered, drive.instance).map((item) => item.instance), [gain.instance, copy.instance]);
  assert.throws(() => change(reordered, copy.instance, { value: Infinity }), /range/);
  assert.throws(() => insert(reordered, copy), /Duplicate/);
});

test("control coalescing isolates queued edits from replaced stage indices", () => {
  const preset = decodePreset(demo);
  const first = preset.chain;
  const second = change(first, first[0].instance, { value: -10 });
  const replaced = remove(second, second[0].instance);
  const third = change(replaced, replaced[1].instance, { value: 20 });
  const gain = planUpdate(first, second);
  assert.deepEqual(gain, { edits: { 0: { value: -10 } } });
  const topology = mergeControl(gain, planUpdate(second, replaced));
  assert.equal(topology.edits, undefined);
  const queued = mergeControl(topology, planUpdate(replaced, third));
  assert.equal(queued.stages[0].instance, replaced[0].instance);
  assert.deepEqual(queued.edits, { 1: { value: 20 } });
  const bypass = planUpdate(third, audible(third, true));
  assert.deepEqual(mergeControl(queued, bypass).edits[1], { value: 20, bypass: true });
  assert(first.every((stage) => !stage.bypass));
  const cutoff = change(first, first[1].instance, { value: 500 });
  assert.deepEqual(planUpdate(first, cutoff), { edits: { 1: { parameters: { kind: 1, values: [500] } } } });
  assert.equal(planUpdate(first, [...first]), undefined);
});

test("portable preset round-trip and native CLI fixture", () => {
  const preset = decodePreset(demo);
  const chain = duplicate(preset.chain, "trim");
  const order = move(change(chain, chain[1].instance, { bypass: true, value: 7 }), chain[1].instance, 1);
  const edited = { ...preset, chain: order };
  const exported = encodePreset(edited);
  assert.deepEqual(decodePreset(exported), edited);
  assert.deepEqual(decodePreset(encodePreset(newPreset())).chain, []);
  writeFileSync(process.env.RIFF_STUDIO_EXPORT, exported);
});

test("reject invalid schema, repeated fields, unknown effects and oversized rigs", () => {
  const edit = (fn) => { const raw = JSON.parse(demo); fn(raw); return JSON.stringify(raw); };
  assert.throws(() => decodePreset("["), /valid JSON/);
  assert.throws(() => decodePreset(edit((doc) => { doc.schema_major = 2; })), /schema/);
  assert.throws(() => decodePreset(demo.replace('"revision": 1', '"revision": 2, "revision": 1')), /repeated field/);
  assert.throws(() => decodePreset(edit((doc) => { doc.chain[0].effect = "unsupported_effect"; })), /Unsupported effect/);
  assert.throws(() => decodePreset(edit((doc) => { doc.chain[0].parameters.gain_db = 37; })), /range/);
  assert.throws(() => decodePreset(edit((doc) => { doc.chain[0].parameters.gain_db = null; })), /parameter/);
  assert.throws(() => decodePreset(edit((doc) => { doc.chain[1].instance = "trim"; })), /duplicate/);
  assert.throws(() => decodePreset(edit((doc) => { doc.chain = Array(17).fill(doc.chain[0]); })), /16 effects/);
  assert.throws(() => decodePreset(" ".repeat(128 * 1024 + 1)), /128 KiB/);
});

test("local library saves renamed versions independently and deletes only the requested ID", () => {
  const data = new Map();
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const preset = decodePreset(demo);
  const other = { ...preset, id: "separate" };
  save(storage, preset);
  save(storage, other);
  save(storage, { ...preset, name: "Renamed" }, preset.id);
  assert.deepEqual(saved(storage).map(({ id, name }) => [id, name]), [[other.id, other.name], [preset.id, "Renamed"]]);
  deleteSaved(storage, other.id);
  assert.equal(saved(storage).length, 1);
});

test("rotary travel respects linear gain, logarithmic cutoff and keyboard bounds", () => {
  const gain = effects[0], filter = effects[1];
  assert.equal(position(gain, 0), 0.5);
  assert.equal(atPosition(gain, 2), 36);
  assert.equal(atPosition(gain, -1), -36);
  assert.equal(atPosition(filter, 0.5), 447);
  assert.equal(atPosition(filter, position(filter, 3200)), 3200);
  assert.equal(keyValue(gain, 0, "ArrowUp", false), 0.5);
  assert.equal(keyValue(gain, 0, "PageDown", true), -1);
  assert.equal(keyValue(filter, 10, "ArrowDown", false), 10);
  assert.equal(keyValue(filter, 200, "ArrowRight", true), 201);
  assert.equal(keyValue(filter, 200, "End", false), 20_000);
  assert.equal(keyValue(filter, 200, "Tab", false), undefined);
});

test("pedal drops preserve instance identities and avoid rebuild on no-op placement", () => {
  const { chain } = decodePreset(demo);
  const ids = (stages) => stages.map((stage) => stage.instance);
  const dropped = place(chain, "trim", "drive", true);
  assert.deepEqual(ids(dropped), ["rumble", "drive", "trim", "tone"]);
  assert.equal(dropped[2], chain[0]);
  assert.deepEqual(ids(place(dropped, "trim", "rumble", false)), ids(chain));
  assert.equal(place(chain, "trim", "rumble", false), chain);
  assert.equal(place(chain, "trim", "trim", true), chain);
  assert.equal(place(chain, "absent", "trim", false), chain);
  assert.equal(place(chain, "trim", "absent", false), chain);
});

test("factory presets round-trip through the shared catalog and secondary edits stay live", () => {
  const directory = new URL("../src/studio/factory/", import.meta.url);
  const files = readdirSync(directory);
  assert.equal(files.length, 8);
  assert.deepEqual([...factoryOrder].sort(), files.map((file) => file.replace(/\.json$/, "")).sort());
  for (const file of files) {
    const preset = decodePreset(readFileSync(new URL(file, directory), "utf8"));
    assert.deepEqual(decodePreset(encodePreset(preset)), preset);
    assert(preset.chain.some((item) => item.kind === 9));
    assert(preset.chain.some((item) => item.kind === 10));
    assert.match(factoryDescription(preset).signal, /Amp head.*Speaker cabinet/);
  }
  const amp = createInstance(9);
  const extra = [...amp.extra];
  extra[0] = 18;
  const edited = change([amp], amp.instance, { extra, bypass: true });
  assert.deepEqual(planUpdate([amp], edited), {
    edits: { 0: { parameters: { kind: 9, values: [amp.value, ...extra] }, bypass: true } },
  });
  assert.throws(() => change([amp], amp.instance, { value: 1.5 }), /range/);
});

test("damaged local storage preserves healthy entries and requires explicit repair", () => {
  const good = decodePreset(demo);
  let raw = JSON.stringify([demo, "{broken", demo]);
  const storage = { getItem: () => raw, setItem: (_, value) => { raw = value; } };
  assert.deepEqual(libraryState(storage), { presets: [good], damaged: true });
  assert.throws(() => save(storage, newPreset()), /Repair local presets/);
  assert.throws(() => deleteSaved(storage, good.id), /Repair local presets/);
  assert.equal(JSON.parse(raw).length, 3);
  repairLibrary(storage);
  assert.deepEqual(libraryState(storage), { presets: [good], damaged: false });
  raw = "{";
  assert.deepEqual(libraryState(storage), { presets: [], damaged: true });
  repairLibrary(storage);
  assert.equal(raw, "[]");
});


test("saving an imported preset with a matching ID keeps the original local preset", () => {
  let raw = null;
  const storage = { getItem: () => raw, setItem: (_, value) => { raw = value; } };
  const original = decodePreset(demo);
  save(storage, original);
  const imported = { ...original, revision: 2, name: "Imported variation" };
  const copy = save(storage, imported);
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.revision, 1);
  assert.deepEqual(saved(storage), [original, copy]);
  const renamed = save(storage, { ...copy, name: "My variation" }, copy.id);
  assert.equal(renamed.id, copy.id);
  assert.deepEqual(saved(storage), [original, renamed]);
});

test("Chorus rate retains sub-hertz steps across the dial", () => {
  const rate = { min: 0.1, max: 5, unit: "Hz" };
  for (const value of [0.1, 0.3, 0.8, 1.5, 5]) {
    assert.equal(atPosition(rate, position(rate, value)), value);
  }
  assert.equal(keyValue(rate, 0.1, "ArrowUp", true), 0.2);
});

test("a duplicate has independent secondary parameters", () => {
  const amp = createInstance(effects.findIndex(effect => effect.id === "riffkernel.amp"));
  const [, copy] = duplicate([amp], amp.instance);
  const original = amp.extra[0];
  copy.extra[0] += 1;
  assert.equal(amp.extra[0], original);
});

test("a silent storage write failure cannot count as saved", () => {
  const storage = { getItem: () => null, setItem() {} };
  assert.throws(() => save(storage, newPreset()), /confirm the save/);
});
