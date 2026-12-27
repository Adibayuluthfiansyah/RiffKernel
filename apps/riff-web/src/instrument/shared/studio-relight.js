// RiffKernel V3 — Real-Time WebGL2 Studio Relighting, Specular Sheen & Audio-Reactive Glow
// Runs strictly on-demand (0 active RAF loops when idle!). Graceful no-op fallback if WebGL2 fails.

const VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FS = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform vec2 uMouse;
uniform float uAudio;
uniform float uTime;
uniform int uMode; // 0=Recording Studio warm tungsten, 1=Precision Lab 5600K sweep, 2=Signal Forge molten ember
out vec4 fragColor;

void main() {
  vec2 uv = vUv;
  vec2 m = uMouse;
  vec3 col = vec3(0.0);

  if (uMode == 0) {
    // Warm tungsten studio lamp sheen reacting subtly to cursor & tube warmth
    float d = length((uv - m) * vec2(1.2, 1.6));
    float sheen = exp(-d * d * 5.2) * 0.22;
    float tube = exp(-length((uv - vec2(0.5, 0.28)) * vec2(2.2, 5.8)) * 2.2) * (0.14 + uAudio * 0.34);
    col = vec3(1.0, 0.66, 0.30) * (sheen + tube);
  } else if (uMode == 1) {
    // Crisp architectural 5600K softbox specular glint gliding along machined aluminum
    float diag = abs((uv.x - m.x) * 0.65 + (uv.y - m.y) * 0.35);
    float band = exp(-diag * diag * 28.0) * 0.16;
    float dotGlow = exp(-length((uv - vec2(0.84, 0.34)) * vec2(4.0, 4.0)) * 3.0) * (0.12 + uAudio * 0.28);
    col = vec3(0.74, 0.86, 1.0) * band + vec3(0.96, 0.46, 0.12) * dotGlow;
  } else {
    // Signal Forge: molten ember floor bounce + cursor rim specular
    float d = length((uv - m) * vec2(1.3, 1.5));
    float spec = exp(-d * d * 6.0) * 0.20;
    float forge = exp(-length((uv - vec2(0.45, 0.72)) * vec2(1.4, 3.2)) * 2.4) * (0.16 + uAudio * 0.48);
    float pulse = 0.92 + 0.08 * sin(uTime * 3.0);
    col = vec3(0.98, 0.45, 0.10) * forge * pulse + vec3(0.55, 0.72, 1.0) * spec * 0.55;
  }

  fragColor = vec4(col, clamp(length(col), 0.0, 0.65));
}`;

export function attachStudioRelight(canvas, { mode = 2 } = {}) {
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: false, antialias: false });
  if (!gl) {
    return { setMouse() {}, setAudio() {}, isRafActive: () => false, dispose() {} };
  }

  const mk = (t, s) => {
    const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
    return sh;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, mk(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const uMouse = gl.getUniformLocation(prog, "uMouse");
  const uAudio = gl.getUniformLocation(prog, "uAudio");
  const uTime = gl.getUniformLocation(prog, "uTime");
  const uMode = gl.getUniformLocation(prog, "uMode");

  let curX = 0.5, curY = 0.55, tgtX = 0.5, tgtY = 0.55;
  let curA = 0, tgtA = 0;
  let rafId = 0;
  let disposed = false;

  function resize() {
    const r = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width * 0.5));
    const h = Math.max(1, Math.round(r.height * 0.5));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
  }

  function draw(now = 0) {
    if (disposed) return;
    resize();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uMouse, curX, curY);
    gl.uniform1f(uAudio, curA);
    gl.uniform1f(uTime, now * 0.001);
    gl.uniform1i(uMode, mode);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function schedule() {
    if (disposed || rafId) return;
    if (reduced) { curX = tgtX; curY = tgtY; curA = tgtA; draw(0); return; }
    rafId = requestAnimationFrame(tick);
  }

  function tick(now) {
    rafId = 0;
    if (disposed) return;
    curX += (tgtX - curX) * 0.14;
    curY += (tgtY - curY) * 0.14;
    curA += (tgtA - curA) * 0.22;
    draw(now);
    const moving = Math.abs(tgtX - curX) > 0.002 || Math.abs(tgtY - curY) > 0.002 || Math.abs(tgtA - curA) > 0.004;
    if (moving) rafId = requestAnimationFrame(tick);
  }

  draw(0);

  return {
    setMouse(nx, ny) { tgtX = nx; tgtY = 1 - ny; schedule(); },
    setAudio(level) {
      const next = Math.min(1, level * 1.8);
      if (Math.abs(next - tgtA) < 0.004) return;
      tgtA = next;
      schedule();
    },
    isRafActive() { return Boolean(rafId); },
    dispose() {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    },
  };
}
