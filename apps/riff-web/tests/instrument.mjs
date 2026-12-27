import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { KEY } from "../src/studio/storage.ts";

export async function instrument({ page, click, text, markPhase }) {
  const select = (selector) => page.locator(selector).first().click();
  const navigate = (route) => select('.global-nav [data-nav="' + route + '"]');
  const close = (id) => select("#drawer-" + id + " [data-close-drawers]");
  const heard = () => page.waitForFunction(() => window.riffTestMasterPeaks?.().some(value => value > 0.001));
  const silent = async () => {
    await page.waitForFunction(() => window.riffTestMasterPeaks().every(value => value === 0));
    await page.waitForTimeout(160);
    assert.deepEqual(await page.evaluate(() => window.riffTestMasterPeaks()), [0, 0]);
  };
  const download = async (id) => {
    const [file] = await Promise.all([page.waitForEvent("download"), click(id)]);
    return JSON.parse(await readFile(await file.path(), "utf8"));
  };

  markPhase("strings to demo, output and emergency stop");
  await page.locator("body:not([data-starting])").waitFor();
  assert.equal(await page.evaluate(() => Boolean(window.riffTestContext)), false);
  await select('[data-pluck="0"]');
  await heard();
  assert.match(await page.locator("#amp-take").innerText(), /^RK-01 strings/);
  await click("btn-hero-strum");
  await click("btn-hero-demo");
  await text("btn-hero-demo", "Pause riff");
  await text("btn-ch2-play", "Pause clip");
  await heard();
  markPhase("one riff through three rigs and dry comparison");
  const session = await page.evaluateHandle(() => window.riffTestContext);
  const started = await page.evaluate(() => window.riffTestSourceStart);
  for (const [id, label] of [["crystal-clean", "Crystal Clean"], ["warm-blues", "Warm Blues"], ["modern-metal-rhythm", "Modern Metal Rhythm"]]) {
    await select('[data-rig="' + id + '"]');
    await text("take-name", label);
    await text("home-name", label);
    await page.waitForTimeout(180);
    await heard();
    assert(await page.evaluate(context => context === window.riffTestContext, session));
    assert.equal(await page.evaluate(() => window.riffTestSourceStart), started);
  }
  await click("btn-ch2-dry");
  await text("take-name", "Dry · Modern Metal Rhythm");
  await heard();
  assert(await page.locator("#amp-hear-rig").isVisible());
  assert(await page.locator("#voice-guide").isHidden());
  await click("pedals-hear-rig");
  await text("take-name", "Modern Metal Rhythm");
  const overdrive = page.locator('#land-pedal-row [data-effect-id="riffkernel.overdrive"] .rk-footswitch');
  await overdrive.focus();
  for (const active of ["false", "true"]) {
    await page.keyboard.press("Space");
    assert(await overdrive.evaluate(button => button === document.activeElement));
    assert.equal(await overdrive.getAttribute("aria-pressed"), active);
  }
  await click("btn-ch2-dry");
  await click("amp-hear-rig");
  assert(await page.locator("#voice-guide").isVisible());
  assert.equal(await page.evaluate(() => window.riffTestSourceStart), started);
  await select('.rig-strip a[data-nav="studio"]');
  await text("active-rig-name", "Modern Metal Rhythm");
  await click("btn-global-audio");
  await page.keyboard.press("Escape");
  await silent();
  await click("btn-global-restore");
  await silent();
  await click("btn-global-audio");
  assert(await page.locator("#aud-mute-mon").isDisabled());
  await click("aud-arm");
  await close("audio");
  await heard();

  markPhase("failed save, backup, focus containment and retry");
  await click("btn-add-gear");
  await select('#eq-grid button:has-text("Overdrive")');
  await close("eq");
  await click("btn-rig-menu");
  const expected = await download("rig-export");
  assert.equal(expected.chain.length, 8);
  await select('#rig-factory-list button:has-text("Warm Blues")');
  await page.evaluate(() => {
    window.originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException("Storage full", "QuotaExceededError"); };
  });
  await click("unsaved-save");
  await text("unsaved-save", "Retry");
  assert.equal(await page.evaluate(key => localStorage.getItem(key), KEY), null);
  assert.deepEqual(await download("backup"), expected);
  await heard();
  for (const key of ["Shift+Tab", "Tab", "Tab", "Tab", "Tab"]) {
    await page.keyboard.press(key);
    assert(await page.evaluate(() => document.activeElement.closest("#unsaved-modal") !== null));
  }
  await page.keyboard.press("Escape");
  await silent();
  assert(await page.evaluate(() => document.activeElement.textContent.includes("Warm Blues")));
  assert(await page.evaluate(() => !document.querySelector("#unsaved-badge").hidden));
  await select('#rig-factory-list button:has-text("Warm Blues")');
  await click("unsaved-save");
  await text("unsaved-save", "Retry");
  await page.evaluate(() => { Storage.prototype.setItem = window.originalSetItem; });
  await click("unsaved-save");
  await text("active-rig-name", "Warm Blues");
  markPhase("library artwork, reload and reopen the saved rig");
  const checkArtwork = async () => {
    const strip = page.locator("#view-mine .library-strip.ready");
    await strip.waitFor();
    await strip.evaluate(async (element) => {
      const image = new Image();
      const background = getComputedStyle(element).backgroundImage;
      const source = background.match(/url\("([^"]+)"\)/)?.[1];
      if (!source) throw Error("Missing library artwork");
      image.src = source;
      await image.decode();
    });
  };
  await navigate("mine");
  await checkArtwork();
  await page.reload();
  await checkArtwork();
  await select('#mt-list button:has-text("Open in Studio")');
  await click("btn-rig-menu");
  assert.deepEqual((await download("rig-export")).chain, expected.chain);
  await close("rig");

  markPhase("local input, stop and return to the effects catalog");
  await click("btn-global-audio");
  await page.selectOption("#aud-source", "file");
  await page.locator("#aud-local-file").setInputFiles(fileURLToPath(new URL("../src/audio/guitar/guitar-chords.wav", import.meta.url)));
  await click("aud-start");
  await page.waitForFunction(() => document.querySelector("#m-in").value > 0);
  await silent();
  await click("aud-arm");
  await heard();
  await click("aud-stop");
  await silent();
  await close("audio");
  await navigate("home");
  markPhase("play groove on home and continue with the same transport in Jam");
  await page.selectOption("#track-speed", "0.75");
  await click("track-loop");
  await click("track-play");
  await heard();
  await page.waitForFunction(() => window.riffTestMedia.currentTime > 0.25);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator("#home-pause-track").waitFor();
  assert(await page.locator("#mini-transport").isHidden());
  await click("home-pause-track");
  await silent();
  assert(await page.evaluate(() => window.riffTestMedia.paused));
  await click("track-play");
  await heard();
  await click("practice");
  await page.locator("#view-jam").waitFor();
  assert.equal(await page.inputValue("#jam-speed"), "0.75");
  assert.equal(await page.isChecked("#jam-repeat"), false);
  assert(await page.evaluate(() => !window.riffTestMedia.paused && window.riffTestMedia.playbackRate === 0.75));
  await click("jam-play");
  await silent();
  await navigate("home");
  await select('footer a[href="#/studio?effects"]');
  await page.locator("#drawer-eq").waitFor();
  assert.equal(await page.locator("#eq-grid button").count(), 14);
}
