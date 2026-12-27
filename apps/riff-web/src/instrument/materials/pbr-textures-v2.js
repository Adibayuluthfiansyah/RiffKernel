// RiffKernel V2 Procedural PBR Surface Textures & Silkscreens
// Upgraded fine-grain Levant Tolex (eliminates V1 coarse grain), subtle powder-coat micro-pebble,
// anisotropic brushed aluminum, diamond knurling, realistic woven basketweave grille with dual 12" cones.

function seededNoise(x, y, seed = 1337) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function heightToNormalBytes(heights, size, strength = 2.0) {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      const nx = -dx, ny = -dy, nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const idx = (y * size + x) * 4;
      out[idx] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

// Fine electrostatic metallic powder-coat (tight micro-grain, never chunky plastic)
export function generatePowderCoatNormal(size = 128) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      h[y * size + x] =
        seededNoise(x, y, 17) * 0.48 +
        seededNoise(x >> 1, y >> 1, 91) * 0.34 +
        seededNoise(x >> 2, y >> 2, 233) * 0.18;
    }
  }
  return { data: heightToNormalBytes(h, size, 1.95), size };
}

// Anisotropic linear brushed aluminum micro-streaks
export function generateBrushedMetalNormal(size = 128) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const rowBase = seededNoise(0, y, 409) * 0.62 + seededNoise(0, y >> 1, 701) * 0.38;
    for (let x = 0; x < size; x++) {
      h[y * size + x] = rowBase * 0.58 + seededNoise(x >> 4, y, 811) * 0.30 + seededNoise(x >> 2, y, 919) * 0.12;
    }
  }
  return { data: heightToNormalBytes(h, size, 1.25), size };
}

// Diamond knurling for cylindrical machined aluminum knobs
export function generateKnurlNormal(size = 128) {
  const h = new Float32Array(size * size);
  const freq = 36;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const band = v > 0.15 && v < 0.79 ? 1.0 : 0.0;
    const fade = Math.min(1, Math.max(0, Math.min((v - 0.15) * 20, (0.79 - v) * 20)));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const d1 = Math.abs(Math.sin((u * freq + v * freq * 0.55) * Math.PI));
      const d2 = Math.abs(Math.sin((u * freq - v * freq * 0.55) * Math.PI));
      h[y * size + x] = Math.min(d1, d2) * band * fade;
    }
  }
  return { data: heightToNormalBytes(h, size, 3.6), size };
}

// V2 Fine-Grain Levant Tolex (higher pebble density + softer crease depth than V1)
export function generateFineTolexNormal(size = 128) {
  const pts = [];
  const cells = 24;
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      pts.push([
        cx + 0.18 + seededNoise(cx, cy, 501) * 0.64,
        cy + 0.18 + seededNoise(cx, cy, 733) * 0.64,
      ]);
    }
  }
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const gy = (y / size) * cells;
    const cy0 = Math.floor(gy);
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const cx0 = Math.floor(gx);
      let d1 = 9, d2 = 9;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const ncx = (cx0 + ox + cells) % cells;
          const ncy = (cy0 + oy + cells) % cells;
          const p = pts[ncy * cells + ncx];
          let dx = p[0] - gx, dy = p[1] - gy;
          if (dx > cells * 0.5) dx -= cells;
          if (dx < -cells * 0.5) dx += cells;
          if (dy > cells * 0.5) dy -= cells;
          if (dy < -cells * 0.5) dy += cells;
          const dist = Math.hypot(dx, dy);
          if (dist < d1) { d2 = d1; d1 = dist; }
          else if (dist < d2) { d2 = dist; }
        }
      }
      // Subtle satin leather pebble (never oversized chunky bubbles)
      const ridge = Math.min(1, (d2 - d1) * 2.1);
      h[y * size + x] = Math.pow(ridge, 0.85) * 0.72 + seededNoise(x, y, 42) * 0.08;
    }
  }
  return { data: heightToNormalBytes(h, size, 1.85), size };
}

// Woven acoustic speaker grille cloth with realistic recessed dual 12" driver silhouettes
export function generateGrilleTextures(size = 512, envId = "signature", aspect = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  const warm = envId === "recording_room";
  const cool = envId === "precision_lab";

  ctx.fillStyle = warm ? "#251c16" : cool ? "#171c23" : "#1c1a1b";
  ctx.fillRect(0, 0, size, size);

  const step = 8;
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const parity = ((x / step) + (y / step)) & 1;
      ctx.fillStyle = parity
        ? (warm ? "rgba(202,168,124,0.48)" : cool ? "rgba(130,146,166,0.38)" : "rgba(166,150,134,0.44)")
        : (warm ? "rgba(134,102,68,0.40)" : cool ? "rgba(78,90,104,0.34)" : "rgba(104,92,82,0.38)");
      if (parity) ctx.fillRect(x + 1, y + 2, step - 2, step - 4);
      else ctx.fillRect(x + 2, y + 1, step - 4, step - 2);
    }
  }
  for (let y = 0; y < size; y++) {
    const wy = Math.sin((y / step) * Math.PI);
    for (let x = 0; x < size; x++) {
      const wx = Math.sin((x / step) * Math.PI);
      h[y * size + x] = (((Math.floor(x / step) + Math.floor(y / step)) & 1) ? wx * 0.8 + wy * 0.2 : wy * 0.8 + wx * 0.2) * 0.5 + 0.5;
    }
  }

  const drawCone = (cx, cy, r) => {
    ctx.save();
    ctx.translate(0, cy);
    ctx.scale(1, aspect);
    ctx.translate(0, -cy);
    const g = ctx.createRadialGradient(cx, cy, r * 0.05, cx, cy, r);
    g.addColorStop(0.0, "rgba(0,0,0,0.84)");
    g.addColorStop(0.24, "rgba(0,0,0,0.78)");
    g.addColorStop(0.28, "rgba(42,38,36,0.30)");
    g.addColorStop(0.70, "rgba(6,6,8,0.58)");
    g.addColorStop(0.84, "rgba(44,40,38,0.22)");
    g.addColorStop(0.95, "rgba(0,0,0,0.62)");
    g.addColorStop(1.0, "rgba(0,0,0,0.0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  drawCone(size * 0.275, size * 0.54, size * 0.225);
  drawCone(size * 0.725, size * 0.54, size * 0.225);

  // Forged RIFFKERNEL emblem plate
  ctx.save();
  ctx.translate(size / 2, 0);
  ctx.scale(1 / aspect, 1);
  ctx.translate(-size / 2, 0);
  const bw = size * 0.34, bh = size * 0.085;
  const bx = (size - bw) * 0.5, by = size * 0.085;
  ctx.fillStyle = "rgba(10,11,13,0.94)";
  ctx.strokeStyle = warm ? "#d4a459" : cool ? "#7898be" : "#f47721";
  ctx.lineWidth = 3;
  ctx.fillRect(bx, by, bw, bh);
  ctx.strokeRect(bx, by, bw, bh);
  ctx.fillStyle = warm ? "#ecd7a8" : "#f2eee8";
  ctx.font = `800 ${Math.round(size * 0.042)}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("RIFFKERNEL", size * 0.5, by + bh * 0.52);
  ctx.restore();

  const vig = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.28, size * 0.5, size * 0.5, size * 0.7);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.55)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, size, size);

  return { canvas, normal: { data: heightToNormalBytes(h, size, 2.2), size } };
}

export function generateFaceplateCanvas(spec, effect, envId = "signature") {
  const isAmp = spec.form === "amp_head";
  const isCab = spec.form === "cabinet";
  const W = isAmp ? 1024 : 512;
  const H = isAmp ? 384 : 720;
  const font = envId === "recording_room" ? 'Georgia, "Times New Roman", serif' : 'system-ui, -apple-system, "Segoe UI", sans-serif';
  const mono = 'ui-monospace, "Cascadia Code", "JetBrains Mono", Menlo, monospace';

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, spec.plateColor);
  grad.addColorStop(1, "#0b0d10");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = "rgba(255,255,255,0.025)";
  for (let y = 0; y < H; y += 3) {
    if (seededNoise(1, y, 77) > 0.45) ctx.fillRect(0, y, W, 1);
  }

  const pad = isAmp ? 18 : 20;
  ctx.strokeStyle = spec.accent;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(pad, pad, W - pad * 2, H - pad * 2);
  ctx.globalAlpha = 1;

  if (isAmp) {
    ctx.fillStyle = spec.plateText;
    ctx.font = `800 32px ${font}`;
    ctx.textAlign = "left";
    ctx.fillText("RIFFKERNEL", 38, 66);

    ctx.fillStyle = spec.accent;
    ctx.font = `700 16px ${mono}`;
    ctx.fillText(`${spec.code} · ${spec.series}`, 38, 94);

    ctx.strokeStyle = spec.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(38, 112);
    ctx.lineTo(W - 38, 112);
    ctx.stroke();

    // Voicing switch legend cleanly separated left of GAIN
    const vx = W * 0.16;
    const vy = H * 0.55;
    ctx.fillStyle = spec.plateText;
    ctx.font = `700 15px ${mono}`;
    ctx.textAlign = "center";
    ctx.fillText("VOICING", vx + 16, vy - 74);
    ctx.font = `700 13px ${mono}`;
    ctx.textAlign = "left";
    ctx.fillStyle = envId === "recording_room" ? "rgba(28,18,10,0.9)" : "rgba(245,235,220,0.92)";
    ctx.fillText("HI-GAIN", vx + 30, vy - 30);
    ctx.fillText("CRUNCH", vx + 30, vy + 4);
    ctx.fillText("CLEAN", vx + 30, vy + 38);

    const params = effect.parameters.slice(1);
    const xs = [0.33, 0.45, 0.57, 0.69, 0.82];
    params.forEach((p, idx) => {
      const kx = W * xs[idx];
      const ky = H * 0.54;
      drawKnobTicks(ctx, kx, ky, 52, spec.plateText, spec.accent, p.min < 0 && p.max > 0, true);
      ctx.fillStyle = spec.plateText;
      ctx.font = `700 19px ${mono}`;
      ctx.textAlign = "center";
      ctx.fillText(p.label.toUpperCase(), kx, ky + 104);
    });

    ctx.fillStyle = spec.plateText;
    ctx.font = `700 13px ${mono}`;
    ctx.textAlign = "center";
    ctx.fillText("ACTIVE", W * 0.925, H * 0.72);
    return canvas;
  }

  if (isCab) {
    ctx.fillStyle = spec.plateText;
    ctx.font = `800 30px ${font}`;
    ctx.textAlign = "center";
    ctx.fillText("SPEAKER CABINET", W * 0.5, 92);
    return canvas;
  }

  // Stompbox silkscreen — zero occlusion behind 3D knobs or 3PDT footswitch!
  const [bw, , bd] = spec.dims;
  const plateW = bw * 0.86;
  const plateD = bd * 0.88;
  effect.parameters.forEach((param, i) => {
    const layout = spec.knobLayout[i];
    if (!layout) return;
    const [lx, lz, kr] = layout;
    const px = W * (0.5 + lx / plateW);
    const py = H * (0.5 + lz / plateD);
    const tickR = (kr / plateW) * W * 1.32;
    drawKnobTicks(ctx, px, py, tickR, spec.plateText, spec.accent, param.min < 0 && param.max > 0, false);
    const sameAsTitle = effect.parameters.length === 1 && param.label.toUpperCase() === effect.name.toUpperCase();
    if (!sameAsTitle) {
      ctx.fillStyle = spec.plateText;
      ctx.font = `700 18px ${mono}`;
      ctx.textAlign = "center";
      ctx.fillText(param.label.toUpperCase(), px, py + tickR + 20);
    }
  });

  const titleY = H * 0.615;
  ctx.fillStyle = spec.plateText;
  ctx.font = `800 30px ${font}`;
  ctx.textAlign = "center";
  ctx.fillText(effect.name.toUpperCase(), W * 0.5, titleY);

  ctx.fillStyle = spec.accent;
  ctx.font = `700 14px ${mono}`;
  ctx.fillText(`${spec.code} · ${spec.series}`, W * 0.5, titleY + 24);

  ctx.strokeStyle = spec.accent;
  ctx.globalAlpha = 0.68;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W * 0.24, titleY + 38);
  ctx.lineTo(W * 0.76, titleY + 38);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = "rgba(242,238,232,0.72)";
  ctx.font = `700 13px ${mono}`;
  ctx.fillText("BYPASS", W * 0.5, H * 0.942);
  ctx.fillStyle = spec.accent;
  ctx.font = `700 12px ${mono}`;
  ctx.fillText("RIFFKERNEL", W * 0.5, H * 0.974);
  return canvas;
}

function drawKnobTicks(ctx, cx, cy, r, ink, accent, bipolar, numbered = false) {
  const count = 11;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const frac = i / (count - 1);
    const angle = (-225 + frac * 270) * (Math.PI / 180);
    const major = i === 0 || i === count - 1 || (bipolar && i === 5);
    const inner = r * (major ? 0.95 : 1.02);
    const outer = r * (major ? 1.18 : 1.12);
    ctx.strokeStyle = major ? accent : ink;
    ctx.globalAlpha = major ? 0.94 : 0.58;
    ctx.lineWidth = major ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.stroke();
    if (numbered && (i === 0 || i === 5 || i === 10)) {
      const nr = r * 1.38;
      ctx.fillStyle = ink;
      ctx.globalAlpha = 0.72;
      ctx.font = '700 11px ui-monospace, Menlo, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(i), cx + Math.cos(angle) * nr, cy + Math.sin(angle) * nr);
    }
  }
  ctx.globalAlpha = 0.45;
  ctx.fillStyle = "#050608";
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
