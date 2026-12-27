import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { decodePreset, encodePreset } from "../src/studio/preset.ts";
import { save, saved } from "../src/studio/storage.ts";
import { decodeTone, encodeTone, LINK_PREFIX, readFragment, remix, shareFragment, TONE_LIMIT } from "../src/tones/portable.ts";
import { Readable, Writable } from "node:stream";
import { communityServer, communityStore } from "../scripts/community.mjs";

const original = {
  ...decodePreset(readFileSync(new URL("../src/studio/factory/crystal-clean.json", import.meta.url), "utf8")),
  credits: { creator: "RiffKernel", sources: [] },
};

test("portable tone preserves ordered DSP data, bypass, attribution and ancestry", () => {
  const fork = remix(original, "Dewi");
  const later = remix(fork, "Rama");
  assert.notEqual(fork.id, original.id);
  assert.deepEqual(readFragment(shareFragment(later)), later);
  assert.deepEqual(later.credits.sources, [
    { id: fork.id, revision: 1, creator: "Dewi" },
    { id: original.id, revision: original.revision, creator: "RiffKernel" },
  ]);
  assert.deepEqual(decodePreset(encodePreset(later)).chain, original.chain);
  assert.equal("credits" in decodePreset(encodePreset(later)), false);
});

test("share limits and invalid wrappers reject unknown data and unsupported versions", () => {
  assert.throws(() => readFragment(LINK_PREFIX + "A".repeat(TONE_LIMIT * 2)), /Invalid/);
  assert.throws(() => readFragment(LINK_PREFIX + "A==="), /Invalid/);
  assert.throws(() => readFragment("#tone-v2.ab"), /Invalid/);
  const wire = encodeTone(original);
  assert.throws(() => decodeTone(wire.replace('"version":1', '"version":2')), /Unsupported/);
  assert.throws(() => decodeTone(wire.replace('"version":1', '"version":1,"version":1')), /Malformed/);
  assert.throws(() => decodeTone(wire.replace('"version":1', '"version":1,"track":"file:///secret"')), /Invalid/);
  assert.throws(() => encodeTone({ ...original, credits: { creator: "  ", sources: [] } }), /creator/);
});

test("My Tones reads legacy entries and keeps remix attribution after reload and rename", () => {
  let value = JSON.stringify([encodePreset(original)]);
  const storage = { getItem: () => value, setItem: (_, next) => { value = next; } };
  const copy = remix(original, "New guitarist");
  save(storage, copy);
  save(storage, { ...copy, name: "Cleaner" }, copy.id);
  assert.equal(saved(storage)[0].credits, undefined);
  assert.deepEqual(saved(storage)[1], { ...copy, name: "Cleaner" });
});

test("local community persists posts and derivatives with server-assigned identities", () => {
  const area = mkdtempSync(join(tmpdir(), "riff-community-test."));
  try {
    const file = join(area, "tones.json");
    const host = "127.0.0.1:4174";
    const request = { method: "POST", host, origin: "http://" + host, type: "text/plain;charset=UTF-8" };
    const store = communityStore(file);
    const body = encodeTone(remix(original, "First creator"));
    assert.equal(store.handle({ ...request, origin: "https://example.com", body }, host).status, 403);
    assert.equal(store.handle({ ...request, body: "a".repeat(TONE_LIMIT + 1) }, host).status, 413);
    assert.equal(store.handle({ ...request, body: "{}" }, host).status, 400);
    const first = store.handle({ ...request, body }, host);
    assert.equal(first.status, 201);
    const published = decodeTone(first.data.tone);
    assert.notEqual(published.id, decodeTone(body).id);
    const restarted = communityStore(file);
    const next = restarted.handle({ ...request, body: encodeTone(remix(published, "Another guitarist")) }, host);
    assert.equal(next.status, 201);
    const found = restarted.handle({ method: "GET", host }, host);
    assert.deepEqual(found.data.tones, [first.data.tone, next.data.tone]);
    assert.equal(decodeTone(found.data.tones[1]).credits.sources[0].id, published.id);
  } finally { rmSync(area, { recursive: true, force: true }); }
});

test("community HTTP routes serve only build assets and enforce request limits", async () => {
  const root = mkdtempSync(join(tmpdir(), "riff-community-http."));
  const dist = join(root, "dist");
  mkdirSync(dist);
  writeFileSync(join(dist, "index.html"), "<title>Local Studio</title>");
  writeFileSync(join(dist, "robots.txt"), "User-agent: *");
  writeFileSync(join(dist, "guitar.webp"), "fixture");
  writeFileSync(join(dist, "third-party-notices.txt"), "Third-party notices");
  writeFileSync(join(dist, "LICENSE-MIT.txt"), "MIT license");
  writeFileSync(join(dist, "LICENSE-APACHE.txt"), "Apache license");
  const favicon = readFileSync(new URL("../public/riffkernel-favicon-v3.svg", import.meta.url));
  const logo = readFileSync(new URL("../../../assets/logo.svg", import.meta.url));
  writeFileSync(join(dist, "riffkernel-favicon-v3.svg"), favicon);
  writeFileSync(join(root, "private.svg"), "<svg/>");
  writeFileSync(join(dist, "private.txt"), "not a registered distribution asset");
  writeFileSync(join(root, "private.txt"), "not a build asset");
  const host = "127.0.0.1:4174";
  const server = communityServer({ dist, file: join(root, "private", "tones.json") });
  function request(url, method = "GET", body = "", headers = {}) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      const response = new Writable({
        write(chunk, _, done) { chunks.push(Buffer.from(chunk)); done(); },
      });
      let status;
      let responseHeaders;
      response.setHeader = () => {};
      response.writeHead = (code, headers) => { status = code; responseHeaders = headers; return response; };
      response.once("finish", () => resolve({
        status, body: Buffer.concat(chunks).toString(), headers: responseHeaders,
      }));
      response.once("error", reject);
      const stream = Readable.from(body ? [Buffer.from(body)] : []);
      Object.assign(stream, { url, method, headers: { host, ...headers } });
      server.emit("request", stream, response);
    });
  }
  try {
    for (const [url, expected] of [
      ["/", "<title>Local Studio</title>"],
      ["/robots.txt", "User-agent: *"],
      ["/third-party-notices.txt", "Third-party notices"],
      ["/LICENSE-MIT.txt", "MIT license"],
      ["/LICENSE-APACHE.txt", "Apache license"],
    ]) {
      const { status, body } = await request(url);
      assert.equal(status, 200);
      assert.equal(body, expected);
    }
    assert.equal((await request("/guitar.webp")).headers["Content-Type"], "image/webp");
    const icon = await request("/riffkernel-favicon-v3.svg");
    assert.equal(icon.status, 200);
    assert.equal(icon.headers["Content-Type"], "image/svg+xml");
    assert.equal(icon.headers["Content-Length"], logo.length);
    assert.deepEqual(Buffer.from(icon.body), logo);
    assert.equal((await request("/private.svg")).status, 404);
    assert.equal((await request("/private.txt")).status, 404);
    assert.equal((await request("/%2e%2e/private.txt")).status, 404);
    assert.equal((await request("/api/tones", "GET", "", { host: "foreign.invalid" })).status, 403);
    const settings = { origin: "http://" + host, "content-type": "text/plain;charset=UTF-8" };
    assert.equal((await request("/api/tones", "POST", "a".repeat(TONE_LIMIT + 1), settings)).status, 413);
    const before = await request("/api/tones");
    const invalid = await request("/api/tones", "POST", Buffer.from([0xc3, 0x28]), settings);
    assert.equal(invalid.status, 400);
    assert.match(JSON.parse(invalid.body).error, /UTF-8/);
    assert.deepEqual(await request("/api/tones"), before);
    assert.equal((await request("/api/tones", "POST", encodeTone(original), settings)).status, 201);
    const published = JSON.parse((await request("/api/tones")).body);
    assert.equal(decodeTone(published.tones[0]).name, original.name);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
