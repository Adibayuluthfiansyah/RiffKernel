import assert from "node:assert/strict";
import { closeSync, openSync, writeSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const [engine, backingPath] = process.argv.slice(2);
const origin = process.env.RIFF_STUDIO_URL;
const results = process.env.RIFF_TEST_RESULTS;
const seconds = Number(process.env.RIFF_ENDURANCE_SECONDS ?? 600);
assert(["chromium", "firefox"].includes(engine) && backingPath && origin && results);
assert(Number.isInteger(seconds) && seconds >= 5 && seconds <= 600);

function makeBacking(path, duration) {
  const rate = 48000;
  const bytesPerSecond = rate * 4;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(duration * bytesPerSecond + 36, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(bytesPerSecond, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(duration * bytesPerSecond, 40);
  const stereo = Buffer.alloc(bytesPerSecond);
  for (let index = 0; index < rate; index++) {
    stereo.writeInt16LE(Math.round(3000 * Math.sin(2 * Math.PI * 223 * index / rate)), index * 4);
    stereo.writeInt16LE(Math.round(2600 * Math.sin(2 * Math.PI * 337 * index / rate)), index * 4 + 2);
  }
  const file = openSync(path, "wx");
  try {
    writeSync(file, header);
    for (let index = 0; index < duration; index++) writeSync(file, stereo);
  } finally {
    closeSync(file);
  }
}

makeBacking(backingPath, seconds + 15);
const executablePath = process.env["RIFF_" + engine.toUpperCase() + "_BIN"];
const browser = await playwright[engine].launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
  ...(engine === "chromium" ? { chromiumSandbox: process.env.RIFF_CHROMIUM_SANDBOX !== "0" } : {}),
});
const evidence = { browser: browser.version(), secondsRequested: seconds, errors: [], externalRequests: [] };
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.on("pageerror", (error) => evidence.errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") evidence.errors.push(message.text());
  });
  page.on("request", (request) => {
    const target = new URL(request.url());
    if (["http:", "https:"].includes(target.protocol) && target.origin !== new URL(origin).origin) {
      evidence.externalRequests.push(target.origin);
    }
  });
  await page.addInitScript(() => {
    window.captureRequests = 0;
    navigator.mediaDevices.getUserMedia = () => {
      window.captureRequests++;
      throw Error("Physical input is disabled in browser CI.");
    };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...options) {
      if (target instanceof AudioDestinationNode) {
        const silence = this.context.createGain();
        silence.gain.value = 0;
        connect.call(silence, target);
        connect.call(this, silence);
        return target;
      }
      return connect.call(this, target, ...options);
    };
    const waveShaper = AudioContext.prototype.createWaveShaper;
    AudioContext.prototype.createWaveShaper = function () {
      return window.measuredOutput = waveShaper.call(this);
    };
    const mediaSource = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = function (audio) {
      window.backingTrack = audio;
      return mediaSource.call(this, audio);
    };
    const Worklet = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends Worklet {
      constructor(context, name, ...options) {
        super(context, name, ...options);
        if (name !== "riff-processor") return;
        this.port.addEventListener("message", ({ data }) => {
          if (data.type === "error") window.processorError = data.message;
          if (data.type !== "levels") return;
          const previous = window.lastLevel;
          const interval = Math.ceil(context.sampleRate / 12 / data.quantum) * data.quantum;
          if (previous && data.frames - previous.frames !== interval) {
            window.telemetryGaps = (window.telemetryGaps ?? 0) + 1;
          }
          window.lastLevel = data;
        });
      }
    };
  });
  await page.goto(new URL("#/jam", origin).href);
  await page.locator("#jam-file").setInputFiles(backingPath);
  await page.locator("#jam-play").click();
  await page.waitForFunction(() => window.backingTrack?.currentTime > 0.1);
  await page.locator("#btn-global-audio").click();
  await page.locator("#aud-start").click();
  await page.waitForFunction(() => !document.querySelector("#aud-arm").disabled);
  assert(await page.locator("#aud-mute-mon").isDisabled());
  await page.locator("#aud-arm").click();
  await page.locator("#drawer-audio [data-close-drawers]").click();
  await page.waitForFunction(() => document.querySelector("#jam-g-meter").value > 0 && window.lastLevel);

  const monitor = page.evaluate(async (duration) => {
    const output = window.measuredOutput;
    const context = output.context;
    const source = URL.createObjectURL(new Blob([`
      class SampleObserver extends AudioWorkletProcessor {
        frames = 0; gaps = 0; invalid = 0; silent = 0; previous = 0; report = 0;
        peaks = [0, 0];
        process(inputs) {
          const [left, right] = inputs[0];
          if (!left || !right) return true;
          if (this.frames && this.previous !== currentFrame) this.gaps++;
          this.previous = currentFrame + left.length;
          this.frames += left.length;
          let blockPeak = 0;
          for (let i = 0; i < left.length; i++) {
            const l = Math.abs(left[i]), r = Math.abs(right[i]);
            if (!Number.isFinite(l) || !Number.isFinite(r) || l > 0.950001 || r > 0.950001) this.invalid++;
            this.peaks[0] = Math.max(this.peaks[0], l);
            this.peaks[1] = Math.max(this.peaks[1], r);
            blockPeak = Math.max(blockPeak, l, r);
          }
          if (this.frames > 4096 && blockPeak === 0) this.silent++;
          if (this.frames >= this.report) {
            this.report += sampleRate;
            this.port.postMessage({frames:this.frames,gaps:this.gaps,invalid:this.invalid,silent:this.silent,peaks:this.peaks});
          }
          return true;
        }
      }
      registerProcessor("ci-sample-observer", SampleObserver);
    `], { type: "text/javascript" }));
    try { await context.audioWorklet.addModule(source); }
    finally { URL.revokeObjectURL(source); }
    const observer = new AudioWorkletNode(context, "ci-sample-observer", {
      channelCount: 2, channelCountMode: "explicit",
    });
    output.connect(observer).connect(context.destination);
    const start = performance.now();
    const firstPosition = window.backingTrack.currentTime;
    let measured;
    try {
      await new Promise((resolve) => {
        const deadline = setTimeout(resolve, (duration + 25) * 1000);
        observer.port.onmessage = ({ data }) => {
          measured = data;
          if (data.frames >= context.sampleRate * duration && performance.now() - start >= duration * 1000) {
            clearTimeout(deadline);
            resolve();
          }
        };
      });
    } finally {
      output.disconnect(observer);
      observer.disconnect();
    }
    return { elapsed: (performance.now() - start) / 1000, sampleRate: context.sampleRate,
      mediaElapsed: window.backingTrack.currentTime - firstPosition, measured,
      telemetryGaps: window.telemetryGaps ?? 0, captureRequests: window.captureRequests,
      processorError: window.processorError ?? null };
  }, seconds);
  // Keep the observer promise handled even if the concurrent routing checks fail.
  monitor.catch(() => {});
  const visited = [];
  for (const route of ["studio", "explore", "mine", "community", "jam"]) {
    const link = page.locator('.global-nav [data-nav="' + route + '"]');
    await link.click();
    await page.locator('.global-nav [aria-current="page"][data-nav="' + route + '"]').waitFor();
    assert(await page.evaluate(() => !window.backingTrack.paused && window.measuredOutput.context.state === "running"));
    visited.push(route);
  }
  evidence.routes = visited;
  evidence.audio = await monitor;
  const { elapsed, sampleRate, measured, mediaElapsed, telemetryGaps, captureRequests, processorError } = evidence.audio;
  assert(elapsed >= seconds && measured?.frames >= seconds * sampleRate && mediaElapsed >= seconds - 1);
  assert(measured.peaks.every((peak) => peak > 0 && peak <= 0.950001));
  assert.equal(measured.gaps + measured.invalid + measured.silent + telemetryGaps + captureRequests, 0);
  assert.equal(processorError, null);
  await page.locator("#jam-remove").click();
  assert(await page.evaluate(() => window.backingTrack.paused && !window.backingTrack.hasAttribute("src")));
  assert.deepEqual(evidence.errors, []);
  assert.deepEqual(evidence.externalRequests, []);
  console.log(JSON.stringify(evidence));
} finally {
  await writeFile(join(results, engine + "-endurance.json"), JSON.stringify(evidence, null, 2));
  await browser.close();
}
