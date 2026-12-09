import assert from "node:assert/strict";
import { test } from "node:test";
import { clock, loopRange, position, seekPosition } from "../src/jam/transport.ts";
import { dbGain, MixGraph, OUTPUT_LIMIT, StudioMix } from "../src/audio/mix.ts";

class Gain {
  value = 1;
  linearRampToValueAtTime(value) { this.value = value; }
  cancelAndHoldAtTime() {}
  cancelScheduledValues() {}
  setValueAtTime(value) { this.value = value; }
}

class Node {
  gain = new Gain();
  edges = [];
  connect(node) { this.edges.push(node); return node; }
}

class Context {
  sampleRate = 48000;
  currentTime = 0;
  destination = new Node();
  createGain() { return new Node(); }
  createWaveShaper() { return new Node(); }
  createChannelSplitter() { return new Node(); }
  createAnalyser() { return new Node(); }
  async close() { this.closed = true; }
}

test("Jam positions and A–B markers stay finite and within playable bounds", () => {
  assert.equal(position(65, 60), 60);
  assert.equal(position(-12, 60), 0);
  assert.equal(position(5, Infinity), 0);
  assert.deepEqual(loopRange(2, 2.5, 10), { a: 2, b: 2.5 });
  assert.equal(loopRange(2, 2.49, 10), undefined);
  assert.equal(loopRange(2, 10.1, 10), undefined);
  assert.equal(loopRange(NaN, 2, 10), undefined);
  assert.equal(clock(61.2, true), "1:01.2");
});

test("manual endpoint seeks stay inside the stream without changing interior seeks", () => {
  assert.equal(seekPosition(3, 6), 3);
  assert.equal(seekPosition(6, 6), 5.95);
  assert.equal(seekPosition(70, 60), 59.95);
  assert.equal(seekPosition(1, 0.04), 0.02);
  assert.equal(seekPosition(1, NaN), 0);
});

test("mixer has two independent inputs and a stereo, unity-slope safety curve", () => {
  const graph = new MixGraph(new Context());
  assert(graph.guitar.edges.includes(graph.master));
  assert(graph.backing.edges.includes(graph.master));
  assert(!graph.backing.edges.includes(graph.guitar));
  assert.equal(graph.master.channelCount, 2);
  assert.equal(graph.master.channelCountMode, "explicit");
  assert.equal(graph.output.curve[1024], -0.5);
  assert.equal(graph.output.curve[3072], 0.5);
  assert(Math.abs(graph.output.curve.at(-1) - OUTPUT_LIMIT) < 1e-6);
});

test("mixer reuses the context and emergency mute overrides fader changes", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: Context });
  try {
    const studio = new StudioMix();
    studio.setBacking(-20, false);
    const graph = studio.start();
    assert.equal(studio.start(), graph);
    assert.equal(graph.backing.gain.value, 0.1);
    studio.setBacking(-20, true);
    assert.equal(graph.backing.gain.value, 0);
    assert.equal(graph.master.gain.value, dbGain(-3, 0));
    studio.emergencyMute(true);
    studio.setMaster(0);
    assert.equal(graph.master.gain.value, 0);
    studio.emergencyMute(false);
    assert.equal(graph.master.gain.value, 1);
    assert.equal(graph.backing.gain.value, 0);
    studio.close();
    assert(graph.context.closed);
  } finally {
    if (original) Object.defineProperty(globalThis, "AudioContext", original);
    else delete globalThis.AudioContext;
  }
});
