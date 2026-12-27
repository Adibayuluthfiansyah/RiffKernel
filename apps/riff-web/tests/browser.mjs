import assert from "node:assert/strict";
import { MixGraph, OUTPUT_LIMIT } from "../src/audio/mix.ts";
import { instrument } from "./instrument.mjs";
import { measureMix } from "./mix-browser.mjs";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const url = process.env.RIFF_URL || "http://127.0.0.1:5173/lab.html";
const instrumentUrl = process.env.RIFF_STUDIO_URL || new URL("./", url).href;
const studioUrl = new URL("?classic", instrumentUrl).href;
const results = process.env.RIFF_TEST_RESULTS || join(import.meta.dirname, "..", "test-results");
await mkdir(results, { recursive: true });

function wav() {
  const frames = 24000;
  const bytes = Buffer.alloc(44 + frames * 2);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(48000, 24);
  bytes.writeUInt32LE(96000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(frames * 2, 40);
  for (let index = 0; index < frames; index++) {
    bytes.writeInt16LE(Math.round(4000 * Math.sin(index * Math.PI / 48)), 44 + 2 * index);
  }
  return bytes;
}

async function waitForBrand(page) {
  await page.waitForFunction(() => {
    const img = document.querySelector("#brand, body:not(.studio):not([data-starting]) .brand-home-link img");
    return Boolean(img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0);
  });
  const sizes = await page.evaluate(async () => {
    const svgLink = document.querySelector('link[rel="icon"][type="image/svg+xml"]');
    if (!svgLink) throw Error("Missing SVG favicon link");
    const svgRes = await fetch(svgLink.href);
    if (!svgRes.ok) throw Error(`SVG favicon returned ${svgRes.status}`);
    const logo = document.querySelector("#brand, body:not(.studio):not([data-starting]) .brand-home-link img");
    const logoRes = await fetch(logo.currentSrc);
    if (!logoRes.ok) throw Error("Header artwork returned " + logoRes.status);
    const signature = (source) => {
      const svg = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
      return [svg.getAttribute("viewBox"), svg.querySelector("g")?.getAttribute("stroke"),
        ...Array.from(svg.querySelectorAll("path"), (path) => path.getAttribute("d"))];
    };
    const header = signature(await logoRes.text());
    const icon = signature(await svgRes.text());
    if (logo.naturalWidth !== logo.naturalHeight || icon[0] !== "0 0 256 256" || icon[1] !== "#F47721" ||
      JSON.stringify(header) !== JSON.stringify(icon)) throw Error("Header and favicon must use the same original icon");
    const out = {};
    for (const sel of ['link[rel="icon"][sizes="16x16"]', 'link[rel="icon"][sizes="32x32"]', 'link[rel="icon"][sizes="48x48"]', 'link[rel="apple-touch-icon"]']) {
      const link = document.querySelector(sel);
      if (!link) throw Error(`Missing icon link: ${sel}`);
      const res = await fetch(link.href);
      if (!res.ok) throw Error(`${sel} returned ${res.status}`);
      const bmp = await createImageBitmap(await res.blob());
      out[link.getAttribute("sizes") || "apple"] = [bmp.width, bmp.height];
      bmp.close();
    }
    return out;
  });
  assert.deepEqual(sizes, { "16x16": [16, 16], "32x32": [32, 32], "48x48": [48, 48], "180x180": [180, 180] });
}

async function lab({ page, click, text, name, markPhase }) {
  markPhase("synthetic demo and audio controls");
  await text("monitor-state", "muted");
  assert(await page.locator("#listen").isDisabled());
  await click("start");
  await text("status", "Engine ready");
  assert.equal(await page.evaluate(() => window.riffTestMonitor.value), 0);
  await page.waitForFunction(() => document.querySelector("#output-meter").value > 0);
  assert.match(await page.locator("#rate").textContent(), /44,100|48,000/);
  assert.match(await page.locator("#quantum").textContent(), /\d+ frames/);
  await page.locator("#gain").focus();
  await page.keyboard.press("End");
  await text("gain-value", "36");
  await page.locator("#bypass-0").check();
  await click("listen");
  await text("monitor-state", "enabled");
  await page.waitForFunction(() => window.riffTestMonitor.value > 0);
  await page.keyboard.press("Escape");
  await text("monitor-state", "muted");
  await page.waitForFunction(() => window.riffTestMonitor.value === 0);
  await click("listen");
  await page.locator("#highpass").focus();
  await page.keyboard.press("Home");
  await text("status", "Filter updated");
  await text("monitor-state", "enabled");
  assert(await page.evaluate(() => window.riffTestMonitor.value > 0));
  markPhase("context interruption and restart");
  await page.evaluate(async () => { await window.riffTestContext.suspend().catch(() => {}); });
  await text("status", "Audio was interrupted");
  await text("monitor-state", "muted");
  assert(await page.locator("#listen").isDisabled());
  await click("start");
  await text("status", "Engine ready");
  await page.waitForFunction(() => document.querySelector("#output-meter").value > 0);
  await page.screenshot({ path: join(results, `${name}-desktop.png`), fullPage: true });
  await writeFile(join(results, `${name}-lab-aria.txt`), await page.locator("body").ariaSnapshot());
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  await page.screenshot({ path: join(results, `${name}-narrow.png`), fullPage: true });
  await click("stop");
  markPhase("invalid local file and looped WAV");
  await page.getByLabel("Local file").check();
  await page.locator("#file").setInputFiles({
    name: "invalid.wav", mimeType: "audio/wav", buffer: Buffer.from("invalid audio"),
  });
  await click("start");
  await text("status", "could not decode");
  await page.locator("#file").setInputFiles({ name: "fixture.wav", mimeType: "audio/wav", buffer: wav() });
  await page.locator("#loop").check();
  await click("start");
  await text("status", "Engine ready");
  await page.waitForFunction(() => document.querySelector("#output-meter").value > 0);
  await page.waitForFunction(() => window.riffTestContext.currentTime - window.riffTestSourceStart > 0.6);
  await page.evaluate(() => {
    document.querySelector("#loop").click();
    document.querySelector("#pause").click();
  });
  await text("status", "paused");
  await click("pause");
  assert(await page.evaluate(() => window.riffTestSourceOffset < 0.5), "Resume should stay within the looped WAV");
  await click("stop");
  markPhase("mock capture errors and device loss");
  await page.getByLabel("Live input").check();
  await click("start");
  await text("status", "permission was denied");
  await click("start");
  await text("status", "selected input is unavailable");
  await click("start");
  await text("status", "another application is using it");
  await click("start");
  await text("status", "Engine ready");
  await page.waitForFunction(() => document.querySelector("#output-meter").value > 0);
  await click("listen");
  await text("monitor-state", "enabled");
  await page.evaluate(() => window.riffTestTrackEvents.dispatchEvent(new Event("ended")));
  await text("status", "The input device stopped");
  await text("monitor-state", "muted");
  assert.equal(await page.evaluate(() => window.riffTestTrack.readyState), "ended");

  for (const [body, diagnostic] of [
    ["invalid WASM", "Could not compile the WebAssembly audio engine"],
    [Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]), "rk_init"],
  ]) {
    markPhase(`WASM fault: ${diagnostic}`);
    await page.route("**/riff-dsp.wasm", (route) => route.fulfill({ body }));
    await page.goto(url);
    await waitForBrand(page);
    await click("start");
    await text("status", diagnostic);
    assert(await page.locator("#start").isEnabled());
    assert(await page.locator("#listen").isDisabled());
    await text("monitor-state", "muted");
    await page.unroute("**/riff-dsp.wasm");
  }
  markPhase("reload and recover with the valid module");
  await page.reload();
  await waitForBrand(page);
  await click("start");
  await text("status", "Engine ready");
  await text("monitor-state", "muted");
  await click("stop");
}

async function setDrawer(page, open) {
  const hidden = await page.locator("#audio-drawer").isHidden();
  if (open && hidden) await page.locator("#audio-setup-toggle").click();
  if (!open && !hidden) await page.locator("#audio-drawer-close").click();
}

async function studio({ page, click, text, name }) {
  await setDrawer(page, true);
  const guitarDemo = page.getByRole("radio", { name: "Guitar demo" });
  assert(await guitarDemo.isChecked());
  await setDrawer(page, false);
  await page.screenshot({ path: join(results, `${name}-studio-start.png`), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  await page.screenshot({ path: join(results, `${name}-studio-start-narrow.png`), fullPage: true });
  await page.setViewportSize({ width: 1250, height: 930 });
  await setDrawer(page, true);
  const chordsFile = /\/guitar-chords(?:-[^/]+)?\.wav$/;
  await page.route(chordsFile, (route) => route.fulfill({ body: "invalid demo" }));
  await click("start");
  await text("status", "Could not load the guitar demo");
  await text("monitor-state", "muted");
  await page.unroute(chordsFile);
  for (const [clip, duration] of [["chords", 11], ["rhythm", 10], ["lead", 9]]) {
    await page.getByLabel("Demo clip").selectOption(clip);
    await click("start");
    await text("status", "Engine ready");
    await page.waitForFunction(() => document.querySelector("#input-meter").value > 0 &&
      document.querySelector("#output-meter").value > 0);
    const { frames, rate } = await page.evaluate(() => window.riffTestSourceBuffer);
    const expectedFrames = duration * rate;
    // Browser resampling can round the decoded clip length by one output frame.
    if (rate === 48000) assert.equal(frames, expectedFrames, clip);
    else assert(Math.abs(frames - expectedFrames) <= 1, `${clip}: expected ${expectedFrames} frames at ${rate} Hz, got ${frames}`);
    await text("monitor-state", "muted");
    await click("pause");
    await text("status", "Playback paused");
    await click("pause");
    await text("status", "Playing");
    await click("stop");
  }
  await page.getByRole("radio", { name: "Synthetic demo" }).check();
  await setDrawer(page, false);
  const board = page.locator("#chain");
  const slots = board.locator(".pedal-slot");
  const gain = board.getByRole("slider", { name: "Gain 1: Gain" });
  await gain.focus();
  await page.keyboard.press("ArrowUp");
  assert.equal(await page.locator("#parameter").inputValue(), "-2.5");
  const knob = await gain.boundingBox();
  assert(knob);
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  await page.mouse.move(knob.x + knob.width / 2, knob.y - 20, { steps: 6 });
  await page.mouse.up();
  assert(Number(await page.locator("#parameter").inputValue()) > -2.5);
  await page.locator("#parameter").fill("1.25");
  await page.locator("#parameter").press("Enter");
  assert.equal(await gain.getAttribute("aria-valuetext"), "1.25 dB");
  const footswitch = board.getByRole("button", { name: "Bypass Gain 1" });
  await footswitch.click();
  assert.equal(await footswitch.getAttribute("aria-pressed"), "true");
  assert.equal(await slots.first().getAttribute("data-engaged"), "false");
  await footswitch.click();
  assert.equal(await slots.first().getAttribute("data-engaged"), "true");

  await setDrawer(page, true);
  await click("start");
  await text("status", "Engine ready");
  await page.waitForFunction(() => document.querySelector("#output-meter").value > 0);
  await setDrawer(page, false);
  await click("dry");
  await page.waitForFunction(() => {
    const input = document.querySelector("#input-db").textContent;
    const output = document.querySelector("#output-db").textContent;
    return !input.includes("∞") && input === output;
  });
  await click("dry");
  await setDrawer(page, true);
  await click("listen");
  await setDrawer(page, false);
  await page.getByRole("button", { name: "Add Gain", exact: true }).click();
  await text("status", "Rig updated");
  await text("monitor-state", "muted");
  await click("duplicate");
  assert.equal(await slots.count(), 6);
  await click("earlier");
  await text("board-status", "position 5");
  await click("remove");
  assert.equal(await slots.count(), 5);

  // The target's right side drops the original gain after the high-pass.
  const left = slots.first().locator(".pedal-title");
  const right = slots.nth(1).locator(".pedal-title");
  const target = await right.boundingBox();
  assert(target);
  await left.dragTo(right, { targetPosition: { x: target.width - 12, y: 18 } });
  assert.equal(await slots.first().locator(".pedal-title").getAttribute("aria-label"), "Select High-pass 1");
  await board.getByRole("button", { name: "Select Gain 2", exact: true }).press("Alt+ArrowLeft");
  assert.equal(await slots.first().locator(".pedal-title").getAttribute("aria-label"), "Select Gain 1");

  await click("save-rig");
  await text("preset-status", "saved on this device");
  const downloading = page.waitForEvent("download");
  await click("export-rig");
  const exportFile = await (await downloading).path();
  assert(exportFile);
  await click("new-rig");
  assert.equal(await slots.count(), 0);
  await page.locator("#preset-file").setInputFiles({
    name: "invalid.json", mimeType: "application/json", buffer: Buffer.from("invalid JSON"),
  });
  await text("preset-status", "valid JSON");
  assert.equal(await slots.count(), 0);
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#preset-file").setInputFiles({ name: "rig.json", mimeType: "application/json", buffer: await readFile(exportFile) });
  await text("preset-status", "Preset imported");
  await click("save-rig");
  await text("preset-status", "Preset copy saved");
  await page.getByText("Local presets", { exact: true }).click();
  assert.equal(await page.locator("#stored option").count(), 2);
  await page.getByText("Local presets", { exact: true }).click();
  assert.equal(await slots.count(), 5);
  await page.screenshot({ path: join(results, `${name}-studio-desktop.png`), fullPage: true });
  await writeFile(join(results, `${name}-studio-aria.txt`), await page.locator("body").ariaSnapshot());
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  await page.screenshot({ path: join(results, `${name}-studio-narrow.png`), fullPage: true });
  await slots.last().locator(".pedal-title").focus();
  await slots.last().getByRole("button", { name: "Bypass Gain 5" }).click();
  assert.equal(await slots.last().getAttribute("data-engaged"), "false");
  await setDrawer(page, true);
  await click("stop");
  await setDrawer(page, false);
  await page.reload();
  await waitForBrand(page);
  await text("monitor-state", "muted");
  await page.getByText("Local presets", { exact: true }).click();
  await click("load-rig");
  await text("preset-status", "Local preset loaded.");
  assert.equal(await slots.count(), 5);

  const factory = page.locator("#factory-preset");
  const factoryIds = await factory.locator("option").evaluateAll((options) => options.map((option) => option.value));
  assert.equal(factoryIds.length, 8);
  await setDrawer(page, true);
  await click("start");
  await text("status", "Engine ready");
  await setDrawer(page, false);
  for (const id of factoryIds) {
    await page.getByText("Factory tones", { exact: true }).click();
    await factory.selectOption(id);
    await text("factory-signal", "Speaker cabinet");
    await click("load-factory");
    await text("preset-status", "Factory preset loaded.");
    await text("monitor-state", "muted");
    await page.waitForFunction(() => !document.querySelector("#listen").disabled);
    const frames = await page.evaluate(() => window.riffTestLevels?.frames ?? 0);
    await page.waitForFunction((previous) => window.riffTestLevels?.frames > previous &&
      window.riffTestLevels.output > 0 && window.riffTestLevels.output <= 1, frames);
  }
  await setDrawer(page, true);
  await click("pause");
  await text("status", "Playback paused");
  await click("pause");
  await text("status", "Playing");
  await setDrawer(page, false);
  await page.getByText("Factory tones", { exact: true }).click();
  await factory.selectOption("modern-metal-rhythm");
  await click("load-factory");
  await page.getByRole("button", { name: /Select Amp head/ }).click();
  const amp = page.locator("#chain .shell-amp");
  for (const [width, height, zoom] of [[1440, 900, 1], [820, 1180, 1], [390, 844, 1], [1440, 900, 1.25]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((scale) => { document.documentElement.style.zoom = String(scale); }, zoom);
    assert(await amp.evaluate((element) => {
      const switchTop = element.querySelector(".footswitch").getBoundingClientRect().top;
      return [...element.querySelectorAll(".amp-dial > span")]
        .every((label) => label.getBoundingClientRect().bottom < switchTop);
    }), "Amp controls and bypass switch overlap");
  }
  await page.evaluate(() => { document.documentElement.style.zoom = ""; });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator("#inspector").getByRole("slider", { name: "Master", exact: true }).press("ArrowUp");
  await text("status", "Rig updated");
  await text("monitor-state", "muted");
  const masterBefore = await page.getByRole("spinbutton", { name: "Master (dB)" }).inputValue();
  await page.getByRole("spinbutton", { name: "Master (dB)" }).fill("-36");
  await page.getByRole("spinbutton", { name: "Master (dB)" }).press("Enter");
  assert.notEqual(masterBefore, "-36");
  await setDrawer(page, true);
  await click("listen");
  await text("monitor-state", "enabled");
  await setDrawer(page, false);
  const quietStart = await page.evaluate(() => window.riffTestLevels.frames);
  await page.waitForFunction((start) => window.riffTestLevels.frames > start + 8000 &&
    window.riffTestLevels.output > 0, quietStart);
  const quietDb = await page.evaluate(() => 20 * Math.log10(window.riffTestLevels.output));
  await page.getByRole("spinbutton", { name: "Master (dB)" }).fill("0");
  await page.getByRole("spinbutton", { name: "Master (dB)" }).press("Enter");
  await page.waitForFunction((quiet) => 20 * Math.log10(window.riffTestLevels.output) - quiet > 18, quietDb);
  await text("monitor-state", "enabled");
  await page.keyboard.press("Escape");
  await text("monitor-state", "muted");
  await setDrawer(page, true);
  await click("stop");
  await page.setViewportSize({ width: 1250, height: 930 });
  await guitarDemo.check();
  await page.getByLabel("Demo clip").selectOption("chords");
  await setDrawer(page, false);
  await page.screenshot({ path: join(results, `${name}-studio-mvp.png`), fullPage: true });
  await page.getByText("Local presets", { exact: true }).click();
  await click("save-as");
  await text("preset-status", "Preset copy saved");
  await page.reload();
  await page.getByText("Local presets", { exact: true }).click();
  assert.equal(await page.locator("#stored option").count(), 3);
  assert.equal(await page.evaluate(() => window.riffTestContext), undefined);
}

function backingWav(seconds = 6) {
  const frames = 48000 * seconds;
  const bytes = Buffer.alloc(44 + frames * 4);
  wav().copy(bytes, 0, 0, 44);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.writeUInt16LE(2, 22);
  bytes.writeUInt32LE(192000, 28);
  bytes.writeUInt16LE(4, 32);
  bytes.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) {
    bytes.writeInt16LE(Math.sin(i * Math.PI / 47) * 10000, 44 + i * 4);
    bytes.writeInt16LE(Math.cos(i * Math.PI / 19) * 7000, 46 + i * 4);
  }
  return bytes;
}

async function jam({ page, click, text, name }) {
  const mixing = await page.evaluate(`(async () => {
    const OUTPUT_LIMIT = ${OUTPUT_LIMIT};
    const MixGraph = ${MixGraph.toString()};
    return (${measureMix.toString()})(MixGraph);
  })()`);
  assert(Object.values(mixing).every(({ error }) => error <= 1e-5));
  assert.equal(mixing.masterMute.peak, 0);
  assert(Math.abs(mixing.overloaded.peak - 0.95) <= 1e-5);
  await writeFile(join(results, `${name}-jam-mixer.json`), JSON.stringify(mixing, null, 2));

  await page.getByRole("link", { name: "Jam", exact: true }).click();
  await page.screenshot({ path: join(results, `${name}-jam-empty.png`), fullPage: true });
  await page.locator("#jam-file").setInputFiles({
    name: "invalid.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("invalid audio"),
  });
  await text("jam-status", "could not read");
  await page.screenshot({ path: join(results, `${name}-jam-error.png`), fullPage: true });
  await page.locator("#jam-file").setInputFiles({
    name: "stereo-fixture.wav", mimeType: "audio/wav", buffer: backingWav(),
  });
  await text("jam-status", "Track ready");
  const seekTo = (fraction) => page.locator("#jam-seek").evaluate((slider, value) => {
    slider.value = String(Number(slider.max) * value);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  }, fraction);
  async function seekTrack(action, validate) {
    const media = await page.evaluateHandle(() => window.riffTestLastAudio);
    try {
      const before = await media.evaluate((audio) => audio.riffTestSeekCount);
      await action();
      await page.waitForFunction(({ audio, count }) => !audio.hasAttribute("src") || audio.error ||
        (audio.riffTestSeekCount > count && !audio.seeking), { audio: media, count: before });
      const state = await media.evaluate((audio) => ({
        time: audio.currentTime, duration: audio.duration,
        error: audio.error?.code ?? null, hasSource: audio.hasAttribute("src"),
      }));
      assert.equal(state.error, null, "The decoder rejected the seek");
      assert(state.hasSource, "Seeking removed the backing track");
      assert(validate(state), `Unexpected native media position: ${JSON.stringify(state)}`);
    } finally {
      await media.dispose();
    }
  }
  async function seekEnd(filename, action = () => seekTo(1)) {
    await seekTrack(action, ({ duration, time }) => duration > time && duration - time <= 0.07);
    await text("jam-name", filename);
  }
  await seekTrack(() => seekTo(0.5), ({ time }) => Math.abs(time - 3) < 0.05);
  await click("jam-a");
  await seekEnd("stereo-fixture.wav", () => click("jam-forward"));
  await click("jam-play");
  await text("jam-status", "Track ended");
  await seekTrack(() => click("jam-back"), ({ time }) => time === 0);
  await page.locator("#jam-repeat").check();
  await seekEnd("stereo-fixture.wav");
  await click("jam-play");
  await text("jam-status", "Playing backing");
  await page.waitForFunction(() => !window.riffTestLastAudio.paused && window.riffTestLastAudio.currentTime < 2);
  await text("monitor-state", "muted");
  await page.waitForFunction(() => document.querySelector("#backing-channel-meter").value > 0.1);
  await setDrawer(page, true);
  await click("start");
  await text("status", "Engine ready");
  await click("listen");
  await text("monitor-state", "enabled");
  await setDrawer(page, false);
  await page.waitForFunction(() => document.querySelector("#guitar-channel-meter").value > 0.1);
  // Navigate to Studio while Jam track plays: verifies audio continuity & mini-transport
  await page.getByRole("link", { name: "Studio", exact: true }).click();
  await page.locator("#mini-transport").waitFor({ state: "visible" });
  await page.getByText("Factory tones", { exact: true }).click();
  await page.locator("#factory-preset").press("Escape");
  assert.equal(await page.locator(".factory-menu").getAttribute("open"), null);
  assert.equal(await page.locator("#master-emergency").getAttribute("aria-pressed"), "false");
  await text("monitor-state", "enabled");
  await page.getByRole("button", { name: "Add Gain", exact: true }).click();
  await text("monitor-state", "muted");
  await page.getByRole("link", { name: "Jam", exact: true }).click();
  await text("jam-play", "Pause track");
  await page.locator("#jam-file").setInputFiles({
    name: "broken-replacement.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("invalid audio"),
  });
  await text("jam-status", "Previous track kept");
  await text("jam-name", "stereo-fixture.wav");
  await text("jam-play", "Pause track");
  await setDrawer(page, true);
  await click("stop");
  await setDrawer(page, false);
  await text("jam-play", "Pause track");
  await click("backing-mute");
  await page.waitForFunction(() => document.querySelector("#backing-channel-meter").value === 0);
  await click("backing-mute");
  await page.waitForFunction(() => document.querySelector("#backing-channel-meter").value > 0.1);
  await page.keyboard.press("Escape");
  await text("mix-status", "Master muted");
  await page.waitForFunction(() => window.riffTestMasterPeaks?.().every((peak) => peak === 0));
  await page.screenshot({ path: join(results, `${name}-jam-emergency.png`), fullPage: true });
  await click("restore-master");
  await text("mix-status", "Master output restored");
  await text("monitor-state", "muted");
  await click("jam-play");
  await text("jam-status", "Track paused");
  await click("jam-stop");
  await click("jam-a");
  await click("jam-forward");
  await click("jam-b");
  await page.locator("#jam-section").check();
  assert.equal(await page.locator("#jam-repeat").isChecked(), false);
  await page.locator("#jam-speed").selectOption("0.75");
  await click("jam-play");
  await text("jam-status", "Playing backing");
  await page.waitForFunction(() => Number(document.querySelector("#jam-seek").value) > 4);
  await page.waitForFunction(() => Number(document.querySelector("#jam-seek").value) < 1,
    undefined, { timeout: 12_000 });
  for (const [width, height] of [[1920, 1080], [1440, 900], [1366, 768], [820, 1180], [390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    await page.screenshot({ path: join(results, `${name}-jam-${width}.png`), fullPage: true });
    if (width === 390 || height === 390) {
      await page.locator("#jam-heading").scrollIntoViewIfNeeded();
      const safety = page.locator("#master-emergency");
      assert(await safety.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight &&
          button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }));
      await safety.click();
      await text("mix-status", "Master muted");
      await page.waitForFunction(() => document.querySelector("#mix-channel-meter").value === 0);
      await page.getByRole("button", { name: "Explore", exact: true }).click();
      await text("mix-status", "Master muted");
      await page.getByRole("button", { name: "My Tones", exact: true }).click();
      await text("mix-status", "Master muted");
      await click("restore-master");
      await text("mix-status", "Master output restored");
      await click("tone-return");
      await text("monitor-state", "muted");
      await page.getByRole("link", { name: "Jam", exact: true }).click();
    }
  }
  await page.locator("#jam-file").setInputFiles({
    name: "nine-second.wav", mimeType: "audio/wav", buffer: backingWav(9),
  });
  await text("jam-status", "Track ready");
  await click("jam-a");
  await seekEnd("nine-second.wav", () => click("jam-forward"));
  await seekTrack(() => click("jam-back"), ({ time }) => time === 0);
  const mp3 = await readFile(new URL("../src/tones/previews/crystal-clean.mp3", import.meta.url));
  await page.locator("#jam-file").setInputFiles({
    name: "preview.mp3", mimeType: "audio/mpeg", buffer: mp3,
  });
  await text("jam-status", "Track ready");
  await seekTrack(() => click("jam-forward"), ({ duration, time }) => Math.abs(time - Math.min(10, duration - 0.05)) < 0.07);
  if (Number(await page.locator("#jam-seek").getAttribute("max")) > 10.1) await seekEnd("preview.mp3");
  await page.locator("#jam-file").setInputFiles({
    name: "replacement.wav", mimeType: "audio/wav", buffer: backingWav(60),
  });
  await text("jam-name", "replacement.wav");
  await text("jam-status", "Track ready");
  await seekEnd("replacement.wav");
  await click("jam-stop");
  await click("jam-a");
  await click("jam-forward");
  await click("jam-b");
  await page.locator("#jam-section").check();
  await click("jam-play");
  await text("jam-status", "Playing backing");
  const intentionalAbort = await page.evaluate(() => {
    const media = window.riffTestMedia;
    if (media.error || media.paused || !media.src.startsWith("blob:")) throw Error("Expected healthy, playing local media");
    const url = media.src;
    const revoke = URL.revokeObjectURL;
    let revoked = false;
    URL.revokeObjectURL = (value) => {
      revoke.call(URL, value);
      if (value === url) revoked = true;
    };
    try {
      media.dispatchEvent(new Event("error"));
    } finally {
      URL.revokeObjectURL = revoke;
    }
    if (!revoked || !media.paused || media.hasAttribute("src")) throw Error("Synthetic decoder error did not dispose the track");
    return url;
  });
  await text("jam-name", "No track loaded");
  assert(await page.locator("#jam-play").isDisabled());
  assert(await page.locator("#jam-reset").isDisabled());
  assert.equal(await page.locator("#jam-section").isChecked(), false);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  await text("jam-status", "Choose or drop");
  return intentionalAbort;
}

async function factoryPopup({ page, click, text, name }) {
  const summary = page.getByText("Factory tones", { exact: true });
  const popup = page.locator(".factory-menu .preset-popover");
  const select = page.locator("#factory-preset");
  const load = page.locator("#load-factory");
  const details = page.getByRole("region", { name: "Preset details" });
  const bounds = () => popup.evaluate((panel) => {
    const dock = document.querySelector(".master-safety");
    const visibleBottom = getComputedStyle(dock).position === "fixed" ? dock.getBoundingClientRect().top : innerHeight;
    const box = panel.getBoundingClientRect();
    const reachable = (control) => {
      const b = control.getBoundingClientRect();
      return b.top >= 0 && b.bottom <= innerHeight &&
        control.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    };
    return {
      fits: box.top >= 0 && box.bottom <= visibleBottom && box.left >= 0 && box.right <= innerWidth,
      controls: ["#factory-preset", "#load-factory", "#master-emergency"]
        .every((id) => reachable(document.querySelector(id))),
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  const checkBounds = async () => {
    await popup.waitFor();
    await page.waitForFunction(() => document.querySelector(".factory-menu .preset-popover").style.getPropertyValue("--factory-top"));
    assert.deepEqual(await bounds(), { fits: true, controls: true, overflow: false });
  };
  await setDrawer(page, true);
  await click("start");
  await text("status", "Engine ready");
  await setDrawer(page, false);
  for (const [width, height] of [[844, 390], [390, 844], [667, 375], [820, 1180], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    await summary.press("Enter");
    await checkBounds();
    await page.screenshot({ path: join(results, name + "-factory-" + width + "x" + height + ".png") });
    await page.keyboard.press("Tab");
    assert(await select.evaluate((element) => element === document.activeElement));
    await page.keyboard.press("Tab");
    assert(await details.evaluate((element) => element === document.activeElement));
    if (height < 400) {
      await details.evaluate((element) => {
        const longer = document.createElement("p");
        longer.id = "test-long-description";
        longer.textContent = "A longer factory preset description. ".repeat(30);
        element.append(longer);
      });
      // A different choice repositions the panel for its new description.
      await select.selectOption("modern-metal-lead");
      await checkBounds();
      await details.press("PageDown");
      await page.waitForFunction(() => document.querySelector(".factory-description").scrollTop > 0);
      await details.locator("#test-long-description").evaluate((element) => element.remove());
    }
    await details.press("Escape");
    assert(await popup.isHidden());
    assert(await summary.evaluate((element) => element === document.activeElement));
    assert.equal(await page.locator("#master-emergency").getAttribute("aria-pressed"), "false");
    await summary.tap();
    await select.selectOption("british-lead");
    await checkBounds();
    await load.tap();
    await text("preset-status", "Factory preset loaded");
    assert.equal(await page.locator("#preset-name").inputValue(), "British Lead");
    assert(await page.locator("#preset-name").evaluate((element) => element === document.activeElement));
    await setDrawer(page, true);
    await click("listen");
    await setDrawer(page, false);
    await page.waitForFunction(() => window.riffTestMasterPeaks?.().every((peak) => peak > 0));
    await summary.tap();
    await checkBounds();
    await page.locator("#master-emergency").tap();
    assert(await popup.isHidden());
    await text("mix-status", "Master muted");
    await page.waitForFunction(() => window.riffTestMasterPeaks?.().every((peak) => peak === 0));
    await summary.tap();
    await checkBounds();
    await page.locator("#restore-master").press("Enter");
    await text("mix-status", "Master output restored");
    await text("monitor-state", "muted");
    await details.press("Escape");
  }
}

async function audioSafety({ page, click, text }) {
  const emergency = page.locator("#master-emergency");
  const armed = () => emergency.getAttribute("aria-pressed");
  const output = (silent) => page.waitForFunction((muted) => window.riffTestMasterPeaks?.()
    .every((peak) => muted ? peak === 0 : Number.isFinite(peak) && peak > 0), silent);

  await page.waitForFunction(() => document.body.dataset.route === "studio");
  await text("monitor-state", "muted");
  assert.equal(await armed(), "false");
  await setDrawer(page, true);
  await click("start");
  await text("status", "Engine ready");
  await page.waitForFunction(() => window.riffTestLevels?.frames > 0 && window.riffTestLevels.output > 0);
  await text("monitor-state", "muted");
  await output(true);

  await click("listen");
  await text("monitor-state", "enabled");
  await output(false);
  await click("master-emergency");
  await text("mix-status", "Master muted");
  assert.equal(await armed(), "true");
  await output(true);

  await click("restore-master");
  await text("mix-status", "Master output restored");
  assert.equal(await armed(), "false");
  await text("monitor-state", "muted");
  const frames = await page.evaluate(() => window.riffTestLevels.frames);
  await page.waitForFunction((previous) => window.riffTestLevels.frames > previous, frames);
  await output(true);
  assert(await page.evaluate(() => !window.riffTestTrack));
}

async function drawer({ page, click, text, name }) {
  const dialog = page.getByRole("dialog", { name: "Audio Setup" });
  const emergency = page.locator("#master-emergency");
  const focus = () => page.evaluate(() => document.activeElement.id);
  const monitor = () => page.locator("#monitor-state").textContent();
  const output = (silent) => page.waitForFunction((muted) => window.riffTestMasterPeaks?.()
    .every((peak) => muted ? peak === 0 : peak > 0), silent);
  const dismiss = async (opener) => {
    await page.keyboard.press("Escape");
    assert(await dialog.isHidden());
    assert.equal(await focus(), opener);
    assert.equal(await emergency.getAttribute("aria-pressed"), "false");
  };
  await click("quick-start-demo");
  assert.equal(await focus(), "audio-drawer-close");
  await dismiss("quick-start-demo");
  assert.match(await monitor(), /muted/);

  await page.locator('[data-route-link="jam"]').click();
  await page.locator("#jam-file").setInputFiles({
    name: "drawer-backing.wav", mimeType: "audio/wav", buffer: backingWav(),
  });
  await text("jam-status", "Track ready");
  await page.locator("#jam-repeat").check();
  await click("jam-play");
  await text("jam-status", "Playing backing");
  await click("audio-setup-toggle");
  await click("start");
  await text("status", "Engine ready");
  assert.match(await monitor(), /muted/);
  await click("listen");
  await text("monitor-state", "enabled");
  await dismiss("audio-setup-toggle");
  await output(false);
  const context = await page.evaluateHandle(() => window.riffTestContext);
  const backing = await page.evaluateHandle(() => window.riffTestMedia);

  for (const [width, height, zoom] of [[1440, 900, 1], [390, 844, 1], [844, 390, 1], [1440, 900, 1.25]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((scale) => { document.documentElement.style.zoom = String(scale); }, zoom);
    await click("audio-setup-toggle");
    assert.equal(await focus(), "audio-drawer-close");
    assert.equal(await dialog.getAttribute("aria-modal"), "true");
    assert.equal(await dialog.locator("#master-emergency").count(), 1);
    assert.equal(await emergency.getAttribute("aria-keyshortcuts"), null);
    assert(await emergency.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight &&
        button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }));
    await page.evaluate(() => document.getElementById("preset-name").focus());
    assert.equal(await focus(), "audio-drawer-close");
    for (const key of ["Tab", "Shift+Tab"]) {
      const visited = [];
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press(key);
        const target = await dialog.evaluate((element) => {
          const active = document.activeElement;
          if (!element.contains(active) || active.matches(":disabled") || !active.getClientRects().length) {
            throw Error("Focus left the active Audio Setup controls");
          }
          return active.id;
        });
        if (target === "audio-drawer-close") break;
        visited.push(target);
      }
      assert.equal(await focus(), "audio-drawer-close");
      assert(visited.includes("master-emergency"));
      assert(!visited.includes("restore-master"));
    }
    await page.screenshot({ path: join(results, name + "-audio-drawer-" + width + "x" + height + "-" + zoom + ".png") });
    await page.keyboard.down("Escape");
    assert(await dialog.isHidden());
    assert.equal(await focus(), "audio-setup-toggle");
    await page.keyboard.down("Escape"); // Held key is not a new emergency command.
    await page.keyboard.up("Escape");
    assert.equal(await emergency.getAttribute("aria-pressed"), "false");
    assert.equal(await emergency.getAttribute("aria-keyshortcuts"), "Escape");
    assert.match(await monitor(), /enabled/);
    await output(false);
    assert(await page.evaluate(({ audio, track }) =>
      audio.state === "running" && window.riffTestContext === audio && window.riffTestMedia === track && !track.paused,
    { audio: context, track: backing }));

    await page.keyboard.press("Escape");
    await text("mix-status", "Master muted");
    await output(true);
    await click("audio-setup-toggle");
    assert.equal(await focus(), "audio-drawer-close");
    await page.keyboard.press("Tab");
    assert.equal(await focus(), "master-emergency");
    await page.keyboard.press("Tab");
    assert.equal(await focus(), "restore-master");
    await page.keyboard.press("Enter");
    await output(false);
    assert.match(await monitor(), /muted/);
    await emergency.tap();
    assert(await dialog.isVisible());
    await output(true);
    await click("restore-master");
    await click("listen");
    await text("monitor-state", "enabled");
    await dismiss("audio-setup-toggle");
  }
  assert(await page.evaluate(() => !window.riffTestTrack));
}

async function tones({ page, click, text, name }) {
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll("#tone-results button").length === 8);
  assert.equal(await page.locator("#tone-results button").count(), 8);
  await page.locator("#tone-artist").selectOption("Queen");
  assert.equal(await page.locator("#tone-results button").count(), 1);
  await text("tone-title", "British Lead");
  await text("tone-credit", "RiffKernel");
  await text("tone-signal", "Speaker cabinet");
  await click("tone-preview");
  await text("tone-preview", "Stop preview");
  await page.waitForFunction(() => window.riffTestMasterPeaks?.().every((peak) => peak > 0));
  await page.keyboard.press("Escape");
  const masterStatus = page.locator(".master-safety").getByRole("status");
  assert.equal(await masterStatus.count(), 1);
  await text("mix-status", "Master muted");
  await page.waitForFunction(() => window.riffTestMasterPeaks?.().every((peak) => peak === 0));
  await click("restore-master");
  await text("mix-status", "Master output restored");
  await click("tone-preview");
  await click("tone-save");
  await text("tone-status", "Saved to My Tones");
  await page.getByRole("button", { name: "My Tones", exact: true }).click();
  await text("tone-title", "British Lead");
  await page.locator("#tone-rename").fill("QA lead");
  await click("tone-rename-apply");
  await text("tone-title", "QA lead");
  await click("tone-share");
  const url = await page.locator("#tone-link").inputValue();
  assert(url.includes("#tone-v1."));
  await page.goto(url);
  await text("tone-heading", "Shared tone");
  await text("tone-title", "QA lead");
  assert(await page.evaluate(() => !window.riffTestTrack));
  await click("tone-remix");
  assert.equal(await page.locator("#preset-name").inputValue(), "QA lead");
  await text("monitor-state", "muted");
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    await page.screenshot({ path: join(results, `${name}-explore-${width}.png`), fullPage: true });
  }
}

async function workspace({ page, click, text }) {
  const marker = await page.evaluate(() => { window.workspaceDocument = crypto.randomUUID(); return window.workspaceDocument; });
  const routeLink = (route) => page.locator('[data-route-link="' + route + '"]');
  const route = (value) => page.waitForFunction((expected) => document.body.dataset.route === expected, value);
  await route("studio");
  await page.locator("#preset-name").fill("Unsaved routing test");
  await routeLink("jam").click();
  await route("jam");
  await page.locator("#jam-file").setInputFiles({
    name: "workspace.wav", mimeType: "audio/wav", buffer: backingWav(),
  });
  await text("jam-status", "Track ready");
  await page.locator("#jam-repeat").check();
  await click("jam-play");
  await text("jam-status", "Playing backing");
  await text("monitor-state", "muted");
  const track = await page.evaluateHandle(() => window.riffTestMedia);
  const context = await page.evaluateHandle(() => window.riffTestContext);
  // Firefox can advance the media clock before the Web Audio output starts.
  await page.waitForFunction(({ audio, context }) =>
    !audio.paused && audio.currentTime > 0 && context.state === "running", { audio: track, context });
  for (const item of ["studio", "explore", "mine", "community", "jam"]) {
    await routeLink(item).click();
    await route(item);
    const continuity = await page.evaluate(({ audio, context, marker }) => ({
      sameDocument: window.workspaceDocument === marker,
      sameContext: window.riffTestContext === context,
      contextState: context.state,
      sameTrack: window.riffTestMedia === audio,
      paused: audio.paused,
    }), { audio: track, context, marker });
    assert.deepEqual(continuity, {
      sameDocument: true, sameContext: true, contextState: "running", sameTrack: true, paused: false,
    }, `Audio continuity after entering ${item}`);
    assert.equal(await page.locator("#mini-transport").isVisible(), item !== "jam");
    if (item === "community") {
      await text("tone-status", "no local community server");
      assert(await page.locator("#tone-publish-current").isDisabled());
    }
  }
  await page.goBack();
  await route("community");
  await page.goForward();
  await route("jam");
  assert.match(await page.locator("#jam-active-preset").textContent(), /Unsaved routing test/);
  assert(await page.evaluate(({ audio, marker }) =>
    window.workspaceDocument === marker && window.riffTestMedia === audio && !audio.paused, { audio: track, marker }));
  await track.dispose();
  await context.dispose();
}

async function community({ page, click, text, name }) {
  const origin = new URL(page.url()).origin;
  const endpoint = new URL("/api/tones", origin).href;
  const catalog = async () => {
    const response = await page.request.get(endpoint);
    assert(response.ok());
    return (await response.json()).tones;
  };
  const before = await catalog();
  const bad = await page.request.post(endpoint, {
    headers: { Origin: origin, "Content-Type": "text/plain;charset=UTF-8" },
    data: Buffer.from([0xc3, 0x28]),
  });
  assert.equal(bad.status(), 400);
  assert.deepEqual(await catalog(), before);
  const title = "Community smoke " + name;
  await page.locator("#preset-name").fill(title);
  await page.getByRole("button", { name: "Community", exact: true }).click();
  await text("tone-status", "Local catalog online");
  await page.locator("#tone-creator").fill("Browser CI");
  await click("tone-publish-current");
  await text("tone-status", "Published to the local community catalog");
  assert.equal((await catalog()).length, before.length + 1);
  await page.reload();
  await page.locator("#tone-results .tone-row-name").getByText(title, { exact: true }).click();
  await text("tone-credit", "Browser CI");
  await page.goto(new URL("./#/sharing", page.url()).href);
  await page.locator("#community-local summary").click();
  await page.locator("#community-tones a").filter({ hasText: title }).first().click();
  await text("shared-detail", title);
  await text("shared-detail", "Browser CI");
  console.log(`${name}: local Community rejected malformed UTF-8 and preserved publication after reload`);
  await waitForBrand(page);
}

async function runSurface(browser, name, surface, address, test) {
  const page = await browser.newPage({ viewport: { width: 1250, height: 930 }, serviceWorkers: "block", hasTouch: surface === "factory" || surface === "drawer" });
  const diagnostics = { consoleErrors: [], failedRequests: [], cancelledRequests: [], badResponses: [], pageErrors: [], outbound: [] };
  let phase = "load page";
  const markPhase = (label) => { phase = label; };
  page.on("pageerror", (error) => diagnostics.pageErrors.push({ phase, message: error.message, stack: error.stack }));
  page.on("console", (entry) => {
    if (entry.type() === "error") diagnostics.consoleErrors.push({
      phase, text: entry.text(), ...entry.location(),
    });
  });
  page.on("request", (request) => {
    const requested = new URL(request.url());
    if (["http:", "https:"].includes(requested.protocol) && requested.origin !== new URL(address).origin) {
      diagnostics.outbound.push(request.resourceType());
    }
  });
  page.on("requestfailed", (request) => {
    const failure = { url: request.url(), error: request.failure()?.errorText, type: request.resourceType() };
    // Firefox can cancel a superseded logo load on navigation. Verify the
    // replacement image after each navigation and keep the cancellation in the report.
    if (request.resourceType() === "image" &&
      /\/(?:riffkernel-logo-|logo\.svg|Logo RIFFKERNEL )[^/]*\.(?:png|svg)$/.test(decodeURIComponent(new URL(failure.url).pathname))
      && failure.error === "NS_BINDING_ABORTED") diagnostics.cancelledRequests.push(failure);
    else diagnostics.failedRequests.push(failure);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) diagnostics.badResponses.push({ url: response.url(), status: response.status() });
  });
  try {
    // Exercise permission and device faults with a browser-generated stream.
    await page.addInitScript(() => {
      window.Audio = new Proxy(window.Audio, {
        construct(target, args) {
          const audio = Reflect.construct(target, args);
          audio.riffTestSeekCount = 0;
          audio.addEventListener("seeked", () => { audio.riffTestSeekCount++; });
          window.riffTestLastAudio = audio;
          return audio;
        },
      });
      const createWaveShaper = AudioContext.prototype.createWaveShaper;
      AudioContext.prototype.createWaveShaper = function () {
        const output = createWaveShaper.call(this);
        const split = output.connect(this.createChannelSplitter(2));
        const channels = [0, 1].map((index) => {
          const analyser = this.createAnalyser();
          split.connect(analyser, index);
          return analyser;
        });
        const samples = new Float32Array(channels[0].fftSize);
        window.riffTestMasterPeaks = () => channels.map((analyser) => {
          analyser.getFloatTimeDomainData(samples);
          return samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
        });
        return output;
      };
      const createMediaElementSource = AudioContext.prototype.createMediaElementSource;
      AudioContext.prototype.createMediaElementSource = function (media) {
        window.riffTestMedia = media;
        return createMediaElementSource.call(this, media);
      };
      const sourceStart = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (when, offset) {
        window.riffTestSourceStart = this.context.currentTime;
        window.riffTestSourceOffset = offset;
        window.riffTestSourceBuffer = this.buffer && { frames: this.buffer.length, rate: this.buffer.sampleRate };
        return sourceStart.call(this, when, offset);
      };
      const OriginalWorkletNode = window.AudioWorkletNode;
      window.AudioWorkletNode = class extends OriginalWorkletNode {
        constructor(...args) {
          super(...args);
          this.port.addEventListener("message", ({ data }) => {
            if (data.type === "levels") window.riffTestLevels = data;
          });
        }
      };
      const createGain = AudioContext.prototype.createGain;
      AudioContext.prototype.createGain = function () {
        const node = createGain.call(this);
        window.riffTestMonitor = node.gain;
        window.riffTestContext = this;
        return node;
      };
      if (!navigator.mediaDevices) return;
      const failures = ["NotAllowedError", "NotFoundError", "NotReadableError"];
      navigator.mediaDevices.getUserMedia = async () => {
        const failure = failures.shift();
        if (failure) throw new DOMException("Simulated capture failure", failure);
        const context = window.riffTestContext;
        const destination = context.createMediaStreamDestination();
        const oscillator = context.createOscillator();
        oscillator.connect(destination);
        oscillator.start();
        const [track] = destination.stream.getAudioTracks();
        // Keep the real audio stream and inject hardware lifecycle events separately.
        const events = new EventTarget();
        track.addEventListener = events.addEventListener.bind(events);
        track.removeEventListener = events.removeEventListener.bind(events);
        window.riffTestTrack = track;
        window.riffTestTrackEvents = events;
        return destination.stream;
      };
    });
    await page.goto(address);
    if (surface !== "community") await waitForBrand(page);
    const click = (id) => page.locator(`#${id}`).click();
    const text = (id, part) => page.waitForFunction(([key, value]) =>
      document.getElementById(key).textContent.includes(value), [id, part]);
    const intentionalAbort = await test({ page, click, text, name, markPhase });
    // Chromium can cancel the request when the synthetic decoder error resets this playing track.
    diagnostics.failedRequests = diagnostics.failedRequests.filter((failure) => {
      if (failure.url !== intentionalAbort || failure.type !== "media" || failure.error !== "net::ERR_ABORTED") return true;
      diagnostics.cancelledRequests.push(failure);
      return false;
    });
    assert.deepEqual(diagnostics.consoleErrors, []);
    assert.deepEqual(diagnostics.failedRequests, []);
    assert.deepEqual(diagnostics.badResponses, []);
    assert.deepEqual(diagnostics.pageErrors, []);
    assert.deepEqual(diagnostics.outbound, []);
    console.log(`${name} ${browser.version()}: ${surface} smoke passed`);
  } catch (error) {
    console.error(`${name}: ${surface}: ${error.stack}`);
    process.exitCode = 1;
  } finally {
    await writeFile(join(results, `${name}-${surface}-diagnostics.json`), JSON.stringify(diagnostics, null, 2));
    await page.context().close();
  }
}

async function offlineRevisit(browser) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(new URL("LICENSE-MIT.txt", studioUrl).href);
    const scope = new URL("./", studioUrl).href;
    const obsolete = "riffkernel:" + scope + ":obsolete-ci";
    await page.evaluate(async (name) => {
      await caches.open(name);
      await caches.open("unrelated-ci");
    }, obsolete);
    await page.goto(studioUrl);
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
    const keys = await page.evaluate(() => caches.keys());
    assert(!keys.includes(obsolete));
    assert(keys.includes("unrelated-ci"));
    assert.equal(keys.filter((key) => key.startsWith("riffkernel:" + scope + ":")).length, 1);
    await page.locator("#preset-name").fill("Offline QA");
    await page.locator("#save-rig").click();
    await context.setOffline(true);
    assert(await page.evaluate(() => fetch("./riffkernel-offline-probe").then(() => false, () => true)));
    await page.reload();
    await waitForBrand(page);
    for (const route of ["jam", "explore", "mine", "community", "studio"]) {
      await page.locator('[data-route-link="' + route + '"]').click();
      await page.waitForFunction((expected) => document.body.dataset.route === expected, route);
    }
    const cachedAudio = await page.evaluate(async (prefix) => {
      const name = (await caches.keys()).find((key) => key.startsWith(prefix));
      const cache = await caches.open(name);
      return (await cache.keys()).filter((request) => /[.](wav|mp3)$/.test(new URL(request.url).pathname)).length;
    }, "riffkernel:" + scope + ":");
    assert(cachedAudio >= 11);
    const legalTexts = await page.evaluate(() => Promise.all(
      ["third-party-notices.txt", "LICENSE-MIT.txt", "LICENSE-APACHE.txt"].map(async (file) => {
        const response = await fetch(`./${file}`);
        if (!response.ok) throw Error(`${file} returned ${response.status}`);
        return response.text();
      }),
    ));
    assert.match(legalTexts[0], /Hegel Emmanuel Pedroza Villalobos/);
    assert.match(legalTexts[1], /Copyright \(c\) 2026 Adibayuluthfiansyah/);
    assert.match(legalTexts[2], /Apache License\s+Version 2\.0, January 2004/);
    await page.getByText("Local presets", { exact: true }).click();
    await page.locator("#load-rig").click();
    assert.equal(await page.locator("#preset-name").inputValue(), "Offline QA");
    const preset = await readFile(new URL("../../../examples/presets/offline-demo.json", import.meta.url));
    await page.locator("#preset-file").setInputFiles({ name: "offline.json", mimeType: "application/json", buffer: preset });
    await page.getByText("Preset imported.", { exact: true }).waitFor();
    await setDrawer(page, true);
    await page.locator("#start").click();
    await page.waitForFunction(() => document.querySelector("#output-meter").value > 0);
    await page.locator("#stop").click();
    await page.getByRole("link", { name: "Open Audio Lab" }).click();
    await page.getByRole("heading", { name: "Browser Audio Lab" }).waitFor();
    await waitForBrand(page);
    await page.goto(instrumentUrl + "#/my-tones");
    await page.locator("#mt-list").getByText("Offline QA", { exact: true }).waitFor();
    await page.locator('#mt-list button:has-text("Open in Studio")').first().click();
    await page.locator("#btn-studio-demo").click();
    await page.waitForFunction(() => document.querySelector("#chain-level").value > 0);
    await page.keyboard.press("Escape");
  } finally {
    await context.close();
  }
}

const surfaces = { instrument: [instrumentUrl, instrument], lab: [url, lab], studio: [studioUrl, studio], jam: [studioUrl, jam], tones: [studioUrl, tones], factory: [studioUrl, factoryPopup], drawer: [studioUrl, drawer], workspace: [studioUrl, workspace] };
if (process.env.RIFF_COMMUNITY_URL) surfaces.community = [new URL("?classic", process.env.RIFF_COMMUNITY_URL).href, community];
const selectedSurfaces = process.env.RIFF_TEST_SURFACES?.split(",") ?? Object.keys(surfaces);
surfaces["audio-safety"] = [studioUrl, audioSafety];
for (const surface of selectedSurfaces) assert(Object.hasOwn(surfaces, surface), "Unknown browser test surface: " + surface);
for (const name of process.argv.slice(2).length ? process.argv.slice(2) : ["chromium", "firefox"]) {
  try {
    const executablePath = process.env[`RIFF_${name.toUpperCase()}_BIN`];
    const browser = await playwright[name].launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      ...(name === "chromium" ? { chromiumSandbox: process.env.RIFF_CHROMIUM_SANDBOX !== "0" } : {}),
    });
    try {
      for (const surface of selectedSurfaces) await runSurface(browser, name, surface, ...surfaces[surface]);
      if (process.env.RIFF_TEST_OFFLINE === "1") {
        await offlineRevisit(browser);
        console.log(`${name} ${browser.version()}: offline save, reopen, import and guitar playback passed`);
      }
    } finally {
      await browser.close();
    }
  } catch (error) {
    console.error(`${name}: ${error.message}`);
    process.exitCode = 1;
  }
}
