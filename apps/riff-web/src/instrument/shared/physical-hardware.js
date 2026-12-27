import { normParam, denormParam, startDialDrag } from "./parameter.js";
// RiffKernel V3 — Light-Accurate Physical Hardware Controls
// Real vertical drag, Shift fine adjust, double-click numeric entry (Shift+dblclick reset),
// keyboard arrows, scroll wheel, pointer capture, and full ARIA accessibility.

const SVG_NS = "http://www.w3.org/2000/svg";

function formatVal(v, unit) {
  if (unit === "dB") return `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`;
  if (unit === "mode") return ["Clean", "Crunch", "High gain"][Math.round(v)] || "Crunch";
  return `${v.toFixed(1)}${unit ? ` ${unit}` : ""}`;
}

export function createStudioKnob({
  label,
  min,
  max,
  value,
  initial = value,
  unit = "",
  style = "forged", // "brass" | "cnc" | "forged"
  size = 64,
  scaleTicks = true,
  onChange,
}) {
  const param = { min, max, unit };
  let cur = value;
  let hideTimer = 0;

  const wrap = document.createElement("div");
  wrap.className = "rk-knob-wrap";
  wrap.dataset.style = style;
  wrap.style.setProperty("--k-size", `${size}px`);

  const dial = document.createElement("div");
  dial.className = "rk-knob-dial";
  dial.tabIndex = 0;
  dial.setAttribute("role", "slider");
  dial.setAttribute("aria-label", label);
  dial.setAttribute("aria-valuemin", String(min));
  dial.setAttribute("aria-valuemax", String(max));

  // Engraved radial scale SVG (stays fixed on faceplate!)
  if (scaleTicks) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "rk-knob-scale");
    svg.setAttribute("viewBox", "-50 -50 100 100");
    svg.setAttribute("aria-hidden", "true");
    const tickCol = style === "cnc" ? "rgba(26, 30, 38, 0.72)" : "rgba(244, 236, 224, 0.56)";
    const accentCol = "#f47721";
    for (let i = 0; i <= 10; i++) {
      const deg = -135 + i * 27;
      const rad = ((deg - 90) * Math.PI) / 180;
      const major = i === 0 || i === 5 || i === 10;
      const r1 = major ? 37 : 39;
      const r2 = 44;
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("x1", (Math.cos(rad) * r1).toFixed(2));
      line.setAttribute("y1", (Math.sin(rad) * r1).toFixed(2));
      line.setAttribute("x2", (Math.cos(rad) * r2).toFixed(2));
      line.setAttribute("y2", (Math.sin(rad) * r2).toFixed(2));
      line.setAttribute("stroke", i === 10 ? accentCol : tickCol);
      line.setAttribute("stroke-width", major ? "1.7" : "1.1");
      line.setAttribute("stroke-linecap", "round");
      svg.append(line);
    }
    dial.append(svg);
  }

  const shadow = document.createElement("div");
  shadow.className = "rk-knob-shadow";

  const rotor = document.createElement("div");
  rotor.className = "rk-knob-rotor";
  const cap = document.createElement("div");
  cap.className = "rk-knob-cap";
  const pointer = document.createElement("div");
  pointer.className = "rk-knob-pointer";
  cap.append(pointer);
  rotor.append(cap);

  const spec = document.createElement("div");
  spec.className = "rk-knob-spec";

  const callout = document.createElement("div");
  callout.className = "rk-knob-callout";
  callout.setAttribute("aria-hidden", "true");

  const lbl = document.createElement("span");
  lbl.className = "rk-knob-label";
  lbl.textContent = label;

  dial.append(shadow, rotor, spec);
  wrap.append(callout, dial, lbl);

  function clamp(v) {
    return Math.max(min, Math.min(max, Math.round(v * 10) / 10));
  }

  function render() {
    const norm = normParam(param, cur);
    const deg = -135 + norm * 270;
    rotor.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    dial.setAttribute("aria-valuenow", String(cur));
    const display = formatVal(cur, unit);
    dial.setAttribute("aria-valuetext", display);
    callout.textContent = display;
  }

  function flashValue() {
    clearTimeout(hideTimer);
    wrap.classList.add("show-val");
    hideTimer = setTimeout(() => wrap.classList.remove("show-val"), 1100);
  }

  function commit(next) {
    const clamped = clamp(next);
    if (clamped === cur) return;
    cur = clamped;
    render();
    onChange?.(cur);
  }

  // Pointer drag (vertical drag + Shift fine precision + pointer capture)
  let drag;
  dial.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || drag) return;
    e.preventDefault();
    drag = { id: e.pointerId, read: startDialDrag(param, cur, e.clientY) };
    wrap.classList.add("dragging");
    dial.setPointerCapture(e.pointerId);
    dial.focus({ preventScroll: true });
  });
  dial.addEventListener("pointermove", (e) => {
    if (drag?.id === e.pointerId) commit(drag.read(e));
  });
  const endDrag = (e) => {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    wrap.classList.remove("dragging");
    flashValue();
  };
  dial.addEventListener("pointerup", endDrag);
  dial.addEventListener("pointercancel", endDrag);
  dial.addEventListener("lostpointercapture", endDrag);

  function nudge(amount) {
    const next = denormParam(param, normParam(param, cur) + amount);
    commit(next === cur ? cur + Math.sign(amount) * 0.1 : next);
    flashValue();
  }

  // Double-click: Shift+dblclick resets to default; normal dblclick opens crisp inline numeric input
  dial.addEventListener("dblclick", (e) => {
    if (e.shiftKey) { commit(initial); flashValue(); return; }
    const inp = document.createElement("input");
    inp.type = "number";
    inp.className = "rk-knob-inline-edit";
    inp.min = String(min);
    inp.max = String(max);
    inp.step = "0.1";
    inp.value = String(cur);
    inp.setAttribute("aria-label", `Set ${label} value`);
    wrap.append(inp);
    inp.focus();
    inp.select();
    let finished = false;
    const finish = (apply) => {
      if (finished) return;
      finished = true;
      if (apply && Number.isFinite(inp.valueAsNumber)) commit(inp.valueAsNumber);
      inp.remove();
      dial.focus();
      flashValue();
    };
    inp.addEventListener("keydown", (ke) => {
      if (ke.key === "Enter") { ke.preventDefault(); finish(true); }
      else if (ke.key === "Escape") { ke.preventDefault(); finish(false); }
    });
    inp.addEventListener("blur", () => finish(true), { once: true });
  });

  // Keyboard navigation
  dial.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); dial.dispatchEvent(new MouseEvent("dblclick", {shiftKey:e.shiftKey})); return; }
    const step = e.shiftKey ? 1 / 100 : 1 / 24;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") { e.preventDefault(); nudge(step); }
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") { e.preventDefault(); nudge(-step); }
    else if (e.key === "PageUp") { e.preventDefault(); nudge(0.15); }
    else if (e.key === "PageDown") { e.preventDefault(); nudge(-0.15); }
    else if (e.key === "Home") { e.preventDefault(); commit(min); flashValue(); }
    else if (e.key === "End") { e.preventDefault(); commit(max); flashValue(); }
  });

  // Safe wheel adjustment only while focused
  dial.addEventListener("wheel", (e) => {
    if (document.activeElement !== dial) return;
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    nudge(dir * (e.shiftKey ? 0.01 : 0.04));
  }, { passive: false });

  render();

  return {
    element: wrap,
    setValue(v) {
      if (cur === v) return;
      cur = v;
      render();
    },
    getValue() { return cur; },
  };
}

export function createFootswitch({ label = "Overdrive bypass", active = true, size = 64, onToggle }) {
  let engaged = active;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "rk-footswitch";
  btn.style.setProperty("--sw-size", `${size}px`);
  btn.setAttribute("aria-label", label);
  btn.setAttribute("aria-pressed", String(engaged));

  btn.innerHTML = `
    <span class="rk-sw-washer" aria-hidden="true"></span>
    <svg class="rk-sw-hex" viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <linearGradient id="rk-hex-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#e8eef6"/>
          <stop offset="48%" stop-color="#8b93a0"/>
          <stop offset="100%" stop-color="#3c414a"/>
        </linearGradient>
      </defs>
      <polygon points="50,5 90,27 90,73 50,95 10,73 10,27" fill="url(#rk-hex-g)" stroke="#23272e" stroke-width="3"/>
      <circle cx="50" cy="50" r="29" fill="#2c3038" stroke="#c8d0dc" stroke-width="2"/>
    </svg>
    <span class="rk-sw-plunger" aria-hidden="true"></span>
  `;

  btn.addEventListener("click", () => {
    engaged = !engaged;
    btn.setAttribute("aria-pressed", String(engaged));
    btn.classList.add("pressing");
    setTimeout(() => btn.classList.remove("pressing"), 110);
    onToggle?.(engaged);
  });

  return {
    element: btn,
    setActive(v) {
      engaged = Boolean(v);
      btn.setAttribute("aria-pressed", String(engaged));
    },
  };
}

export function createVoicingToggle({ value = 1, onChange }) {
  const NAMES = ["CLEAN", "CRUNCH", "HI-GAIN"];
  let pos = Math.round(value);
  const wrap = document.createElement("div");
  wrap.className = "rk-toggle-wrap";
  wrap.dataset.pos = String(pos);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "rk-toggle-btn";
  btn.setAttribute("aria-label", `Amp voicing: ${NAMES[pos]}`);
  btn.innerHTML = `<span class="rk-toggle-nut" aria-hidden="true"></span><span class="rk-toggle-bat" aria-hidden="true"></span>`;

  const state = document.createElement("span");
  state.className = "rk-toggle-state";
  state.textContent = NAMES[pos];

  wrap.append(btn, state);

  function update(next) {
    pos = ((Math.round(next) % 3) + 3) % 3;
    wrap.dataset.pos = String(pos);
    state.textContent = NAMES[pos];
    btn.setAttribute("aria-label", `Amp voicing: ${NAMES[pos]}`);
  }

  btn.addEventListener("click", () => {
    update((pos + 1) % 3);
    onChange?.(pos);
  });

  return { element: wrap, setValue: update };
}

export function createStatusLamp({ shape = "jewel", lit = true } = {}) {
  const el = document.createElement("span");
  el.className = "rk-lamp";
  el.dataset.shape = shape;
  el.dataset.lit = String(Boolean(lit));
  el.setAttribute("aria-hidden", "true");
  return {
    element: el,
    setLit(v) { el.dataset.lit = String(Boolean(v)); },
  };
}
