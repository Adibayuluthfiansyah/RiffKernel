import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { effects } from "../src/audio/effects.ts";
import { Dsp } from "../src/wasm/engine.ts";

const module = new WebAssembly.Module(readFileSync(new URL("../public/riff-dsp.wasm", import.meta.url)));
const stage = (kind, value, bypass = false) => ({ kind, value, bypass });
const serial = [stage(0, -3), stage(1, 120), stage(2, 9), stage(3, 3200)];
const cases = {
  silence: serial, unity: [stage(0, 0)], gain: [stage(0, 6)], bypass: [stage(2, 9, true)],
  highpass: [stage(1, 120)], lowpass: [stage(3, 3200)], softclip: [stage(2, 9)],
  "empty-rig": [],
  duplicates: [stage(0, 6), stage(2, 9), stage(0, -4)],
  reordered: [stage(0, -4), stage(0, 6, true), stage(2, 9)],
  serial, smoothing: [stage(0, -3)], nonfinite: serial,
};

for (let kind = 4; kind < effects.length; kind++) {
  const [value, ...extra] = effects[kind].parameters.map((parameter) => parameter.initial);
  cases[`tone-${kind}`] = [{ kind, value, extra, bypass: false }];
}
cases["full-tone"] = [4, 5, 6, 9, 10, 11, 12, 13].map((kind) => cases[`tone-${kind}`][0]);

function render(fixture, size) {
  const { rate, case: name, bits } = fixture;
  const data = new Float32Array(Uint32Array.from(bits).buffer);
  const dsp = new Dsp(module, rate, 257);
  dsp.configure(cases[name]);
  const run = (start, end) => {
    for (let offset = start; offset < end; offset += size) {
      const length = Math.min(size, end - offset);
      dsp.samples.set(data.subarray(offset, offset + length));
      assert.equal(dsp.exports.rk_process(length), 0);
      data.set(dsp.samples.subarray(0, length), offset);
    }
  };
  if (name === "smoothing") {
    run(0, 33);
    dsp.gain(0, 9);
    dsp.bypass(0, true);
    run(33, data.length);
  } else run(0, data.length);
  assert(dsp.stable());
  return data;
}

test("native/WASM parity and exact WASM partition invariance", () => {
  const samples = readFileSync(process.env.RIFF_NATIVE_FIXTURE, "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(samples.length, 46);
  let maximum = 0;
  for (const fixture of samples) {
    const output = render(fixture, 127);
    assert.deepEqual(output, render(fixture, 257));
    for (let index = 0; index < output.length; index++) {
      const error = Math.abs(output[index] - fixture.output[index]);
      maximum = Math.max(maximum, error);
      assert(error <= 1e-5, `${fixture.rate} Hz ${fixture.case} frame ${index}: ${error}`);
    }
  }
  console.log(`${samples.length} fixtures, maximum native/WASM error ${maximum.toExponential(5)}`);
});

test("ABI rejects invalid shape, rates, parameters and indices", () => {
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  assert.throws(() => new Dsp(module, 96000, 4096), /initialization/);
  assert.throws(() => new Dsp(module, 48000, 4097), /initialization/);
  const dsp = new Dsp(module, 48000, 257);
  dsp.configure(serial);
  assert.throws(() => dsp.configure([stage(3, Infinity)]), /validation/);
  assert.throws(() => dsp.gain(4, 1), /gain update/);
  assert.equal(dsp.exports.rk_process(258), 1);
  assert.equal(dsp.exports.rk_reset(), 0);
  assert.equal(dsp.exports.rk_process(0), 0);
  assert.equal(dsp.samples.length, 257);
});

test("worklet code runs actual WASM, meters and fails closed in a simulated host", async () => {
  let Processor;
  const messages = [];
  globalThis.sampleRate = 48000;
  globalThis.AudioWorkletProcessor = class { port = { postMessage: (message) => messages.push(message) }; };
  globalThis.registerProcessor = (name, processor) => {
    assert.equal(name, "riff-processor");
    Processor = processor;
  };
  await import(process.env.RIFF_WORKLET_BUNDLE || "../src/worklets/processor.ts");

  const worklet = new Processor({ processorOptions: { module, stages: [stage(0, 6)] } });
  assert.equal(messages[0].type, "ready");
  const input = new Float32Array(257).fill(0.125);
  const output = new Float32Array(257);
  worklet.process([[input]], [[output]]);
  assert(Math.abs(output[0] - 0.2494078) < 1e-5);
  worklet.port.onmessage({ data: { gain: -6 } });
  assert.equal(messages.at(-1).type, "ack");
  worklet.process([[input]], [[output]]);
  assert(Math.abs(output.at(-1) - 0.0626484) < 1e-5);
  for (let n = 0; n < 20; n++) worklet.process([[input]], [[output]]);
  const levels = messages.find((value) => value.type === "levels");
  assert.equal(levels.quantum, 257);
  assert(levels.frames > 0);
  assert.equal(levels.input, 0.125);
  assert(Math.abs(levels.output - 0.2494078) < 1e-5);
  worklet.process([], [[output]]);
  assert(output.every((sample) => sample === 0));
  const dynamic = new Processor({ processorOptions: { module, stages: cases.duplicates } });
  dynamic.process([[input]], [[output]]);
  const original = output[0];
  dynamic.port.onmessage({ data: { edits: { 2: { value: 4 } } } });
  dynamic.process([[input]], [[output]]);
  assert(output.at(-1) > original);
  dynamic.port.onmessage({ data: { stages: cases.reordered } });
  dynamic.process([[input]], [[output]]);
  assert.notEqual(output[0], original);
  dynamic.port.onmessage({ data: { edits: { 0: { bypass: true }, 2: { bypass: true } } } });
  dynamic.process([[input]], [[output]]);
  assert(Math.abs(output.at(-1) - input[0]) < 1e-6);
  const delay = { kind: 11, value: 30, extra: [70, 100], bypass: false };
  dynamic.port.onmessage({ data: { stages: [delay] } });
  const impulse = new Float32Array(257);
  impulse[0] = 0.25;
  dynamic.process([[impulse]], [[output]]);
  impulse.fill(0);
  for (let block = 0; block < 4; block++) dynamic.process([[impulse]], [[output]]);
  dynamic.port.onmessage({ data: { edits: { 0: { parameters: { kind: 11, values: [30, 70, 100] } } } } });
  dynamic.process([[impulse]], [[output]]);
  assert.equal(output[1440 % 257], 0.25);
  dynamic.port.onmessage({ data: { stages: [delay] } });
  for (let block = 0; block < 12; block++) {
    dynamic.process([[impulse]], [[output]]);
    assert(output.every((sample) => sample === 0));
  }
  dynamic.port.onmessage({ data: { edits: { 0: { parameters: { kind: 9, values: [0, 8, 0, 0, 0, -10] } } } } });
  assert.equal(messages.at(-1).type, "error");
  const invalid = new Processor({ processorOptions: { module: new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)), stages: [] } });
  assert.equal(messages.at(-1).type, "error");
  invalid.process([[input]], [[output]]);
  assert(output.every((sample) => sample === 0));
  const tooLong = new Float32Array(4097).fill(1);
  worklet.process([[tooLong]], [[tooLong]]);
  assert(tooLong.every((sample) => sample === 0));
  assert.equal(messages.at(-1).type, "error");
  output.fill(1);
  worklet.process([[input]], [[output]]);
  assert(output.every((sample) => sample === 0));
});

test("release WASM throughput and memory stability in Node", () => {
  const dsp = new Dsp(module, 48000, 128);
  dsp.configure(serial);
  dsp.samples.fill(0.1);
  for (let index = 0; index < 1000; index++) dsp.exports.rk_process(128);
  const samples = Float32Array.from({ length: 128 }, (_, index) => Math.sin(index * 0.27) * 0.33);
  const start = performance.now();
  for (let index = 0; index < 20_000; index++) {
    dsp.samples.set(samples);
    dsp.exports.rk_process(128);
  }
  const elapsed = performance.now() - start;
  assert(dsp.stable());
  console.log(`20,000 × 128 frames: ${elapsed.toFixed(2)} ms, ${(elapsed / 20).toFixed(3)} µs/block; WASM memory ${dsp.samples.buffer.byteLength} bytes`);
});

test("simulated ten minutes of WASM audio keeps memory stable", () => {
  const dsp = new Dsp(module, 48000, 128);
  dsp.configure(serial);
  const source = Float32Array.from({ length: 128 }, (_, index) => 0.2 * Math.sin(index * 0.3));
  for (let block = 0; block < 225_000; block++) {
    dsp.samples.set(source);
    if (dsp.exports.rk_process(source.length) !== 0) assert.fail(`DSP failed at block ${block}`);
    if (block % 1024 === 0) assert(dsp.samples.every(Number.isFinite));
  }
  assert(dsp.stable());
});

test("Phase 7 guitar rig timing and buffer identity in Node", () => {
  const dsp = new Dsp(module, 48000, 128);
  const stages = cases["full-tone"];
  dsp.configure(stages);
  const input = Float32Array.from({ length: 128 }, (_, index) => 0.2 * Math.sin(index * 0.3));
  for (let block = 0; block < 1000; block++) {
    dsp.samples.set(input);
    dsp.exports.rk_process(128);
  }
  const start = performance.now();
  for (let block = 0; block < 20_000; block++) {
    dsp.samples.set(input);
    if (dsp.exports.rk_process(128) !== 0) assert.fail("Dynamic rig processing failed");
  }
  const elapsed = performance.now() - start;
  assert(dsp.stable());
  assert(dsp.samples.every(Number.isFinite));
  console.log(`${stages.length} stages: ${(elapsed / 20).toFixed(3)} µs/block mean, memory ${dsp.samples.buffer.byteLength} bytes`);
});
