import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Session } from "../src/audio/session.ts";

let context;
const contexts = [];
let capture;
const media = new EventTarget();
media.getSupportedConstraints = () => ({});
media.getUserMedia = () => capture();
class AudioContextFixture extends EventTarget {
  sampleRate = 48000;
  state = "suspended";
  currentTime = 0;
  destination = {};
  audioWorklet = { addModule: async () => {} };
  gain = {
    value: 1, cancelScheduledValues() {}, cancelAndHoldAtTime() {},
    setValueAtTime(value) { this.value = value; },
    linearRampToValueAtTime(value) { this.value = value; },
  };
  constructor() { super(); context = this; contexts.push(this); }
  createGain() { return { gain: this.gain, connect() {}, disconnect() {} }; }
  createBuffer(_, frames, rate) { return { duration: frames / rate, getChannelData: () => new Float32Array(frames) }; }
  createBufferSource() {
    this.source = { connect() {}, disconnect() {}, start(_, offset) { this.offset = offset; }, stop() {} };
    return this.source;
  }
  createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  async resume() { this.state = "running"; }
  async close() { this.state = "closed"; }
}
class WorkletFixture {
  messages = [];
  port = { postMessage: (data) => this.messages.push(data), close: () => { this.closed = true; } };
  constructor(ctx) {
    ctx.worklet = this;
    queueMicrotask(() => this.emit("ready"));
  }
  connect() {}
  disconnect() {}
  emit(type) { this.port.onmessage({ data: { type } }); }
}
const original = new Map();
before(() => {
  for (const [name, value] of Object.entries({
    isSecureContext: true, AudioContext: AudioContextFixture, AudioWorkletNode: WorkletFixture,
    navigator: { mediaDevices: media },
  })) {
    original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
});
after(() => {
  for (const [name, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});
const stages = [{ kind: 0, value: 0, bypass: false }];
const session = (options = {}) => new Session({
  input: { mode: "demo" }, stages, levels() {}, fault() {}, changed() {},
  assets: { workletUrl: "fixture-worklet.js", async loadModule() { return {}; } },
  ...options,
});

test("startup, one-message backpressure, emergency mute and restart", async () => {
  const studio = session();
  assert.equal(context.gain.value, 0);
  studio.enable();
  assert.equal(studio.monitoring, false);
  await studio.start();
  studio.enable();
  assert.equal(studio.monitoring, true);
  assert.equal(context.gain.value, 10 ** (-24 / 20));
  studio.update({ edits: { 0: { value: 1 } } });
  studio.update({ stages });
  studio.update({ edits: { 0: { value: 3 } } });
  assert.equal(context.gain.value, 0);
  assert.equal(context.worklet.messages.length, 1);
  context.worklet.emit("ack");
  assert.deepEqual(context.worklet.messages[1], { stages, edits: { 0: { value: 3 } } });
  studio.enable();
  assert.equal(studio.monitoring, false);
  context.worklet.emit("ack");
  studio.enable();
  studio.mute();
  assert.equal(context.gain.value, 0);
  studio.close();
  assert.equal(context.state, "closed");
  assert(context.worklet.closed);
  const restarted = session();
  assert.equal(context.gain.value, 0);
  await restarted.start();
  restarted.close();
  assert(contexts.length >= 2);
});

test("initialization failure and interrupted contexts stay muted", async () => {
  const broken = session({
    assets: { workletUrl: "missing", async loadModule() { throw new Error("WASM missing"); } },
  });
  await assert.rejects(broken.start(), /WASM missing/);
  assert.equal(context.gain.value, 0);
  broken.close();

  let fault;
  const studio = session({ fault(message) { fault = message; } });
  await studio.start();
  studio.enable();
  context.state = "suspended";
  context.onstatechange();
  assert.match(fault, /interrupted/);
  assert.equal(context.gain.value, 0);
  context.state = "running";
  studio.enable();
  assert.equal(context.gain.value, 0);
  studio.close();
});

test("capture denial and late permission results clean up without enabling monitoring", async () => {
  capture = async () => { throw new DOMException("Denied", "NotAllowedError"); };
  const denied = session({ input: { mode: "live", device: "" } });
  await assert.rejects(denied.start(), { name: "NotAllowedError" });
  assert.equal(context.gain.value, 0);
  denied.close();

  const track = { stopped: false, stop() { this.stopped = true; } };
  let allow;
  capture = () => new Promise((resolve) => { allow = resolve; });
  const late = session({ input: { mode: "live", device: "" } });
  const pending = late.start();
  late.close();
  allow({ getTracks: () => [track] });
  await pending;
  assert(track.stopped);
  assert.equal(context.gain.value, 0);
});

test("synthetic demo supports pause, resume and live loop changes while remaining muted after pause", async () => {
  const studio = session({ input: { mode: "demo", loop: false } });
  await studio.start();
  assert.equal(context.source.loop, false);
  studio.setLoop(true);
  assert.equal(context.source.loop, true);
  studio.enable();
  context.currentTime = 0.1;
  studio.pause();
  assert.equal(studio.playing, false);
  assert.equal(context.gain.value, 0);
  studio.play();
  assert.equal(context.source.loop, true);
  assert.equal(context.source.offset, 0.1);
  assert.equal(studio.monitoring, false);
  studio.close();
});

test("stopping or swapping the guitar rig leaves the shared mixer context running", async () => {
  const shared = new AudioContextFixture();
  const guitar = { connect() {} };
  const studio = session({ shared: { context: shared, guitar } });
  await studio.start();
  studio.enable();
  assert(studio.monitoring);
  studio.update({ stages: [{ kind: 0, value: 5, bypass: false }] });
  assert.equal(studio.monitoring, false);
  assert.equal(shared.gain.value, 0);
  studio.close();
  assert.equal(shared.state, "running");
  assert(shared.worklet.closed);
});
