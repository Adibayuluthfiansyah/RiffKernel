import { createServer } from "node:http";
import { readFileSync, mkdirSync, renameSync, writeFileSync, statSync, readdirSync, createReadStream } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { creatorName, decodeTone, encodeTone, TONE_LIMIT } from "../src/tones/portable.ts";

const PATH = "/api/tones";
const MAX_TONES = 32;
const DEFAULT_PORT = 4174;
const MAX_DB_BYTES = MAX_TONES * TONE_LIMIT * 2 + 1024;
const json = (data, status = 200) => ({ status, data });

export function communityStore(file) {
  function load() {
    try {
      if (statSync(file).size > MAX_DB_BYTES) throw new Error("Oversized community store.");
      const entries = JSON.parse(readFileSync(file, "utf8"));
      if (!Array.isArray(entries) || entries.length > MAX_TONES) throw new Error("Invalid community store.");
      entries.forEach(decodeTone);
      return entries;
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  function handle({ method, origin, host, type, body }, permittedHost) {
    if (host !== permittedHost) return json({ error: "Unexpected local host." }, 403);
    if (method === "GET") return json({ version: 1, tones: load() });
    if (method !== "POST") return json({ error: "Method unavailable." }, 405);
    if (origin !== `http://${permittedHost}`) return json({ error: "Publish from this local Studio origin." }, 403);
    if (type !== "text/plain;charset=UTF-8" && type !== "text/plain; charset=UTF-8") {
      return json({ error: "Expected a plain UTF-8 tone payload." }, 415);
    }
    if (Buffer.byteLength(body) > TONE_LIMIT) return json({ error: "Tone exceeds the publication limit." }, 413);
    let published;
    try {
      const tone = decodeTone(body);
      const creator = creatorName(tone.credits?.creator);
      published = encodeTone({
        ...tone, id: crypto.randomUUID(), revision: 1,
        credits: { creator, sources: tone.credits?.sources ?? [] },
      });
    } catch {
      return json({ error: "Invalid tone. Check the format, creator and effect parameters." }, 400);
    }
    const entries = load();
    if (entries.length >= MAX_TONES) return json({ error: "This local catalog is full." }, 409);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const staging = `${file}.${process.pid}.tmp`;
    writeFileSync(staging, JSON.stringify([...entries, published]), { mode: 0o600 });
    renameSync(staging, file);
    return json({ tone: published }, 201);
  }
  return { handle };
}

const types = new Map([
  [".html", "text/html; charset=utf-8"], [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"], [".wasm", "application/wasm"],
  [".wav", "audio/wav"], [".mp3", "audio/mpeg"], [".png", "image/png"],
  [".svg", "image/svg+xml"], [".webp", "image/webp"],
]);
const rootNotices = new Set(["robots.txt", "third-party-notices.txt", "LICENSE-MIT.txt", "LICENSE-APACHE.txt"]);

export function communityServer({ port = DEFAULT_PORT, dist, file }) {
  const host = `127.0.0.1:${port}`;
  const store = communityStore(file);
  const assets = new Set(readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && (types.has(extname(entry.name)) ||
      (entry.parentPath === dist && rootNotices.has(entry.name))))
    .map((entry) => "/" + join(entry.parentPath, entry.name).slice(dist.length + 1)));
  const send = (res, reply) => {
    res.writeHead(reply.status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(reply.data));
  };
  return createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.headers.host !== host) return send(res, json({ error: "Unexpected local host." }, 403));
    try {
      const route = req.url?.split("?")[0];
      if (route === PATH) {
        const chunks = [];
        let length = 0;
        if (req.method === "POST") {
          for await (const part of req.iterator({ destroyOnReturn: false })) {
            length += part.length;
            if (length > TONE_LIMIT) {
              res.setHeader("Connection", "close");
              return send(res, json({ error: "Tone exceeds the publication limit." }, 413));
            }
            chunks.push(part);
          }
        }
        let body;
        try {
          body = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
        } catch (error) {
          if (!(error instanceof TypeError)) throw error;
          return send(res, json({ error: "Tone must be encoded as UTF-8." }, 400));
        }
        return send(res, store.handle({
          method: req.method, origin: req.headers.origin, host: req.headers.host,
          type: req.headers["content-type"], body,
        }, host));
      }
      const path = route === "/" ? "/index.html" : route;
      if (!path || !assets.has(path) || !["GET", "HEAD"].includes(req.method)) {
        res.writeHead(404).end();
        return;
      }
      const target = join(dist, path);
      res.writeHead(200, {
        "Content-Type": types.get(extname(path)) ?? "text/plain; charset=utf-8", "Content-Length": statSync(target).size,
        "Cache-Control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
      });
      if (req.method === "HEAD") res.end();
      else createReadStream(target).on("error", () => res.destroy()).pipe(res);
    } catch {
      if (!res.headersSent) send(res, json({ error: "Local community request could not be completed." }, 500));
      else res.destroy();
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = fileURLToPath(new URL("../", import.meta.url));
  const file = process.env.RIFF_COMMUNITY_FILE ?? fileURLToPath(new URL("../../../.agent/community/tones.json", import.meta.url));
  const server = communityServer({ dist: join(app, "dist"), file });
  server.listen(DEFAULT_PORT, "127.0.0.1", () => console.log(`RiffKernel local community at http://127.0.0.1:${DEFAULT_PORT}/`));
}
