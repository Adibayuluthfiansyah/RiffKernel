import workletUrl from "../worklets/processor.ts?worker&url";
let compiled: Promise<WebAssembly.Module> | undefined;

function loadModule() {
  compiled ??= (async () => {
    const response = await fetch(new URL(`${import.meta.env.BASE_URL}riff-dsp.wasm`, window.location.href));
    if (!response.ok) throw new Error("WASM file missing. Build the Rust adapter before launching.");
    try {
      return await WebAssembly.compile(await response.arrayBuffer());
    } catch (cause) {
      throw new Error("Could not compile the WebAssembly audio engine. Reload the page or rebuild the app.", { cause });
    }
  })().catch((error: unknown) => {
    compiled = undefined;
    throw error;
  });
  return compiled;
}

export const engineAssets = { loadModule, workletUrl };
