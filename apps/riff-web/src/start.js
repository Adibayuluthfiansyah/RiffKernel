async function start() {
  if (new URLSearchParams(location.search).has("classic")) {
    const { default: markup } = await import("./studio/classic.html?raw");
    document.body.className = "studio";
    document.body.dataset.route = "studio";
    document.body.innerHTML = markup;
    await import("./studio/main.ts");
  } else {
    await import("./instrument/main.js");
    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register(new URL("riffkernel-sw.js", location.href)).catch(() => {});
    }
  }
}

start().catch(error => {
  console.error(error);
  document.body.innerHTML = '<main><h1>Couldn’t load the rig.</h1><p>Check your connection and reload.</p><a href="">Reload</a> · <a href="./?classic">Classic Studio</a></main>';
}).finally(() => document.body.removeAttribute('data-starting'));
