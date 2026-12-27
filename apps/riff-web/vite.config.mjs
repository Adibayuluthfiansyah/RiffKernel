import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { defineConfig } from "vite";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const brandFile = "logo.svg";

const offlineShell = {
  name: "riffkernel-offline-shell",
  apply: "build",
  enforce: "post",
  generateBundle: {
    order: "post",
    async handler(_, bundle) {
      const worker = await readFile(path("./src/offline-worker.js"), "utf8");
      const files = Object.values(bundle).map((entry) => [entry.fileName, entry.type === "chunk" ? entry.code : entry.source]);
      for (const name of ["LICENSE-MIT", "LICENSE-APACHE"]) {
        const source = await readFile(path(`../../${name}`));
        const fileName = `${name}.txt`;
        this.emitFile({ type: "asset", fileName, source });
        files.push([fileName, source]);
      }
      for (const name of [
        "riff-dsp.wasm",
        "riffkernel-favicon-v3.svg",
        "riffkernel-favicon-16.png",
        "riffkernel-favicon-32.png",
        "riffkernel-favicon-48.png",
        "riffkernel-icon.svg",
        "riffkernel-icon.png",
        "apple-touch-icon.png",
        "robots.txt",
        "third-party-notices.txt",
      ]) {
        files.push([name, await readFile(path(`./public/${name}`))]);
      }
      const manifest = files.sort(([left], [right]) => left.localeCompare(right)).map(([name, data]) => [
        name, `sha256-${createHash("sha256").update(data).digest("base64")}`,
      ]);
      const assets = JSON.stringify(manifest);
      const version = createHash("sha256").update(worker).update(assets).digest("hex");
      this.emitFile({ type: "asset", fileName: "riffkernel-sw.js", source: `const build = ${JSON.stringify(version)};\nconst assets = ${assets};\n${worker}` });
    },
  },
};

export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [offlineShell],
  envDir: false,
  envPrefix: "RIFF_PUBLIC_",
  server: {
    host: "127.0.0.1", port: 5173, strictPort: true,
    fs: {
      allow: [
        path("."),
        path(`../../assets/${brandFile}`),
        path("../../crates/riff-dsp/effects.json"),
        path("../../examples/presets/offline-demo.json"),
      ],
    },
  },
  preview: { host: "127.0.0.1", port: 4173, strictPort: true },
  build: {
    sourcemap: false,
    ...(mode === "studio-preview" ? { outDir: "dist/studio-preview" } : {}),
    rollupOptions: {
      input: { studio: path("./index.html"), lab: path("./lab.html"), legacy: path("./studio.html") },
      output: {
        assetFileNames: ({ names }) => names.includes(brandFile)
          ? "assets/riffkernel-logo-[hash][extname]"
          : "assets/[name]-[hash].[ext]",
      },
    },
  },
  worker: { format: "es" },
}));
