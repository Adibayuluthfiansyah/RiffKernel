// RiffKernel V4 — Interactive 6-String Physics Canvas & Real AudioWorklet Signal Oscilloscope
// Sub-pixel aligned to assets/rk01.webp via assets/v36-guitar-metrics.json.
// Zero idle RAF burn: stops automatically once string vibration decays.

export function attachGuitarStringStage({ canvas, img, metrics, onPluck, onActiveChange }) {
  const ctx = canvas.getContext("2d");
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches || false;
  const strings = metrics.strings.map((s) => ({
    ...s,
    amp: 0,
    amp0: 0,
    startTime: 0,
    phase: 0,
    pluckT: 0.62,
    glow: 0,
    visFreq: 28 + s.index * 9,
  }));

  let pickupGlow = 0;
  let pickupGlow0 = 0;
  let pickupStartTime = 0;
  let rafId = 0;
  let lastTs = 0;
  let pointerDown = false;
  let prevPt = null;
  let driveIntensity = 0.65;
  let rectCache = null;

  // Map normalized image [u,v] -> canvas CSS pixel coordinates accounting for object-fit: cover
  function computeImageTransform() {
    const cw = canvas.clientWidth || 1;
    const ch = canvas.clientHeight || 1;
    const imgRatio = metrics.width / metrics.height;
    const boxRatio = cw / ch;
    let drawW, drawH, offX, offY;
    if (boxRatio > imgRatio) {
      drawW = cw;
      drawH = cw / imgRatio;
      offX = 0;
      offY = (ch - drawH) * 0.5;
    } else {
      drawH = ch;
      drawW = ch * imgRatio;
      offX = (cw - drawW) * 0.5;
      offY = 0;
    }
    return { cw, ch, drawW, drawH, offX, offY };
  }

  function uvToPx(pt, tf) {
    return { x: tf.offX + pt.u * tf.drawW, y: tf.offY + pt.v * tf.drawH };
  }

  function syncCanvasSize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, canvas.clientWidth);
    const ch = Math.max(1, canvas.clientHeight);
    const w = Math.round(cw * dpr);
    const h = Math.round(ch * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return computeImageTransform();
  }

  function triggerString(idx, pluckT = 0.62, velocity = 0.88) {
    const s = strings[idx];
    if (!s) return;
    const now = performance.now();
    s.amp0 = Math.max(s.amp, 9.5 * velocity * (1.15 - idx * 0.08));
    s.amp = s.amp0;
    s.startTime = now;
    s.phase = 0;
    s.pluckT = Math.max(0.15, Math.min(0.88, pluckT));
    s.glow = 1.0;
    pickupGlow0 = Math.min(1.35, pickupGlow + 0.55 * velocity);
    pickupGlow = pickupGlow0;
    pickupStartTime = now;
    onPluck?.({ index: s.index, note: s.note, freq: s.freq, velocity });
    startLoop();
  }

  let timers = [];
  function cancel() { timers.forEach(clearTimeout); timers = []; }
  function strumChord(velocity = 0.85) {
    cancel();
    strings.forEach((s, idx) => {
      timers.push(setTimeout(() => triggerString(idx, 0.58 + idx * 0.03, velocity), idx * 42));
    });
  }

  function segIntersect(a, b, c, d) {
    const ccw = (p1, p2, p3) => (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
    return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
  }

  function distToSeg(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    return { dist: Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)), t };
  }

  function getLocalPt(e) {
    const r = rectCache || canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function checkPluckPoint(pt, prev) {
    const tf = computeImageTransform();
    let nearest = 14, target;
    for (let i = 0; i < strings.length; i++) {
      const a = uvToPx(strings[i].start, tf);
      const b = uvToPx(strings[i].end, tf);
      if (prev && segIntersect(prev, pt, a, b)) {
        const hit = distToSeg(pt, a, b);
        const speed = Math.min(1.0, Math.max(0.42, Math.hypot(pt.x - prev.x, pt.y - prev.y) / 28));
        triggerString(i, hit.t, speed);
      } else if (!prev) {
        const hit = distToSeg(pt, a, b);
        if (hit.dist < nearest) {
          nearest = hit.dist; target = {i,t:hit.t};
        }
      }
    }
    if (target) triggerString(target.i,target.t,0.88);
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    rectCache = canvas.getBoundingClientRect();
    const pt = getLocalPt(e);
    pointerDown = true;
    prevPt = pt;
    canvas.setPointerCapture?.(e.pointerId);
    if (e.pointerType !== "touch") checkPluckPoint(pt, null);
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!pointerDown || !e.isPrimary) return;
    const pt = getLocalPt(e);
    if (e.pointerType === "touch") {
      if (Math.hypot(pt.x-prevPt.x,pt.y-prevPt.y)>7) endPtr();
      return;
    }
    if (prevPt && Math.hypot(pt.x - prevPt.x, pt.y - prevPt.y) >= 3) {
      checkPluckPoint(pt, prevPt);
      prevPt = pt;
    }
  });

  const endPtr = () => { pointerDown = false; prevPt = null; rectCache = null; };
  canvas.addEventListener("pointerup", e => {
    if (!e.isPrimary) return;
    const pt = getLocalPt(e);
    if (e.pointerType === "touch" && pointerDown && Math.hypot(pt.x-prevPt.x,pt.y-prevPt.y)<=7) checkPluckPoint(pt, null);
    endPtr();
  });
  canvas.addEventListener("pointercancel", endPtr);

  function draw(ts) {
    const now = performance.now();
    const dt = lastTs ? Math.min(0.1, Math.max(0.008, (ts - lastTs) / 1000)) : 0.016;
    lastTs = ts;
    const tf = syncCanvasSize();
    ctx.clearRect(0, 0, tf.cw, tf.ch);

    let anyActive = false;

    // 1. Subtle magnetic pickup field illumination reactive to string energy (true wall-clock decay)
    const pAge = pickupStartTime ? (now - pickupStartTime) / 1000 : 99;
    pickupGlow = pAge < 1.35 ? pickupGlow0 * Math.exp(-pAge * 3.6) : 0;
    if (pickupGlow > 0.025) {
      anyActive = true;
      for (const pk of metrics.pickups) {
        const c = uvToPx(pk.center, tf);
        const r = Math.max(36, tf.drawW * 0.055);
        const g = ctx.createRadialGradient(c.x, c.y, 2, c.x, c.y, r);
        const a = Math.min(0.42, pickupGlow * (0.18 + driveIntensity * 0.24));
        g.addColorStop(0, `rgba(255, 146, 56, ${a.toFixed(3)})`);
        g.addColorStop(0.55, `rgba(244, 119, 33, ${(a * 0.35).toFixed(3)})`);
        g.addColorStop(1, "rgba(244, 119, 33, 0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      pickupGlow = 0;
    }

    // 2. Physical vibrating strings drawn sub-pixel over the raytraced strings (true wall-clock decay)
    for (let i = 0; i < strings.length; i++) {
      const s = strings[i];
      if (!s.startTime) continue;
      const age = (now - s.startTime) / 1000;
      s.amp = age < 1.45 ? s.amp0 * Math.exp(-age * (3.2 + i * 0.22)) : 0;
      s.glow = age < 1.45 ? Math.exp(-age * 3.3) : 0;
      if (s.amp < 0.14 && s.glow < 0.03) { s.amp = 0; s.glow = 0; s.startTime = 0; continue; }
      anyActive = true;
      s.phase += dt * s.visFreq * Math.PI * 2;

      const a = uvToPx(s.start, tf);
      const b = uvToPx(s.end, tf);
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const disp = reducedMotion ? s.amp * 0.28 : Math.sin(s.phase) * s.amp;

      // Soft harmonic vibration envelope ghost (gives authentic high-speed vibrating string blur!)
      if (!reducedMotion && s.amp > 0.6) {
        for (const sign of [-1, 1]) {
          ctx.beginPath();
          const steps = 28;
          for (let k = 0; k <= steps; k++) {
            const u = k / steps;
            const env = Math.sin(Math.PI * u) * (0.72 + 0.28 * Math.sin(Math.PI * 2 * u));
            const off = sign * s.amp * 0.72 * env;
            const px = a.x + dx * u + nx * off;
            const py = a.y + dy * u + ny * off;
            if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.strokeStyle = `rgba(255, 168, 92, ${(0.22 * s.glow).toFixed(3)})`;
          ctx.lineWidth = s.gauge * 1.45;
          ctx.stroke();
        }
      }

      // Main luminous metallic core string displacement
      ctx.beginPath();
      const steps = 32;
      for (let k = 0; k <= steps; k++) {
        const u = k / steps;
        const env = Math.sin(Math.PI * u);
        const off = disp * env;
        const px = a.x + dx * u + nx * off;
        const py = a.y + dy * u + ny * off;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = `rgba(255, 232, 206, ${(0.55 + 0.45 * s.glow).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.2, s.gauge * 0.85);
      ctx.shadowColor = "rgba(244, 119, 33, 0.85)";
      ctx.shadowBlur = 8 * s.glow;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    if (anyActive) {
      rafId = requestAnimationFrame(draw);
    } else {
      rafId = 0;
      lastTs = 0;
      onActiveChange?.(false);
    }
  }

  function startLoop() {
    if (!rafId) {
      lastTs = 0;
      onActiveChange?.(true);
      rafId = requestAnimationFrame(draw);
    }
  }

  window.addEventListener("resize", () => { if (rafId) syncCanvasSize(); }, { passive: true });

  return {
    cancel, pluck: triggerString,
    strum: strumChord,
    setDriveIntensity(v) { driveIntensity = Math.max(0, Math.min(1, v)); },
    isActive() { return Boolean(rafId); },
    dispose() { cancelAnimationFrame(rafId); rafId = 0; },
  };
}

// Real AudioWorklet Output Oscilloscope (Draws ONLY actual AudioWorklet samples — zero fake motion!)
export function attachSignalOscilloscope(canvas) {
  const ctx = canvas.getContext("2d");

  function render(wave, rms, active) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, canvas.clientWidth || 320);
    const ch = Math.max(1, canvas.clientHeight || 110);
    const w = Math.round(cw * dpr), h = Math.round(ch * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    // Subtle mastering graticule
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, ch * 0.5); ctx.lineTo(cw, ch * 0.5);
    ctx.moveTo(0, ch * 0.25); ctx.lineTo(cw, ch * 0.25);
    ctx.moveTo(0, ch * 0.75); ctx.lineTo(cw, ch * 0.75);
    ctx.stroke();

    if (!active || !wave || wave.length < 2) {
      ctx.strokeStyle = "rgba(244, 119, 33, 0.35)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, ch * 0.5);
      ctx.lineTo(cw, ch * 0.5);
      ctx.stroke();
      return;
    }

    // Real waveform from riff-dsp.wasm AudioWorklet output
    ctx.beginPath();
    const n = wave.length;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * cw;
      const y = ch * 0.5 - Math.max(-0.98, Math.min(0.98, wave[i] * 1.15)) * (ch * 0.42);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = rms > 0.002 ? "#ff9244" : "rgba(244,119,33,0.45)";
    ctx.lineWidth = 2;
    ctx.shadowColor = "rgba(244, 119, 33, 0.55)";
    ctx.shadowBlur = rms > 0.002 ? 8 : 0;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  render(null, 0, false);
  return { render };
}

export function attachPeakHistory(canvas) {
  const ctx = canvas.getContext("2d");
  const peaks = new Float32Array(36);
  function clear() {
    peaks.fill(0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  function push(peak, reduced) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(canvas.clientWidth * dpr);
    const height = Math.round(canvas.clientHeight * dpr);
    if (!width || !height) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#ffa257";
    const level = Math.sqrt(Math.max(0, Math.min(1, peak)));
    if (reduced) {
      ctx.fillRect(0, height / 2 - dpr, width * level, 2 * dpr);
      return;
    }
    peaks.copyWithin(0, 1);
    peaks[peaks.length - 1] = level;
    const step = width / peaks.length;
    for (let i = 0; i < peaks.length; i++) {
      const size = Math.round(peaks[i] * height);
      ctx.fillRect(Math.round(i * step), (height - size) / 2, Math.max(1, Math.round(step * .67)), size);
    }
  }
  return { clear, push };
}
