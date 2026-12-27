// RiffKernel V3.5 — Complete 14-Effect Physical Hardware Units & Dynamic Rail Pedalboard
// Supports all 4 distinct industrial form factors, exact jack-to-jack SVG patch cables,
// drag-and-drop + Alt+Arrow keyboard reordering, double-click numeric entry, bypass, duplicate & 3D inspect.

import { HARDWARE_PROFILES } from "./hardware-14.js";
import { createStudioKnob, createFootswitch, createVoicingToggle, createStatusLamp } from "../shared/physical-hardware.js";

export function buildHardwareUnit({ stage, index, effect, selected, dry, touchLarge = false, actions }) {
  const prof = HARDWARE_PROFILES[effect.id] || HARDWARE_PROFILES["riffkernel.overdrive"];
  const li = document.createElement("li");
  li.className = `v35-hw-unit form-${prof.form}`;
  li.dataset.instance = stage.instance;
  li.dataset.effectId = effect.id;
  li.dataset.selected = String(Boolean(selected));
  li.dataset.bypass = String(Boolean(stage.bypass || dry));
  li.style.setProperty("--unit-bg", prof.finish);
  li.style.setProperty("--unit-accent", prof.accent);
  li.draggable = !touchLarge;

  // Exposed mechanical jack ports (exact anchors for live SVG patch cables!)
  const jackIn = document.createElement("span");
  jackIn.className = "v35-jack v35-jack-in";
  jackIn.setAttribute("aria-hidden", "true");
  const jackOut = document.createElement("span");
  jackOut.className = "v35-jack v35-jack-out";
  jackOut.setAttribute("aria-hidden", "true");

  // Chassis header (draggable handle + keyboard Alt+Arrow reorder + device focus)
  const head = document.createElement("div");
  head.className = "v35-unit-head";

  const titleBtn = document.createElement("button");
  titleBtn.type = "button";
  titleBtn.className = "v35-unit-title";
  titleBtn.innerHTML = `<span class="u-slot">${String(index + 1).padStart(2, "0")}</span><span class="u-code">${prof.code}</span><strong>${effect.name}</strong>`;
  titleBtn.addEventListener("click", () => actions.select(stage.instance));
  titleBtn.addEventListener("keydown", (e) => {
    if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); actions.move(stage.instance, -1); }
    else if (e.altKey && e.key === "ArrowRight") { e.preventDefault(); actions.move(stage.instance, 1); }
  });

  const lamp = createStatusLamp({ shape: prof.led, lit: !stage.bypass && !dry });
  const headRight = document.createElement("div");
  headRight.className = "v35-head-right";
  headRight.append(lamp.element);

  head.append(titleBtn, headRight);

  // Control Surface
  const face = document.createElement("div");
  face.className = "v35-unit-face";

  const knobSize = touchLarge ? 54 : (prof.form === "utility" ? 42 : prof.form === "amp" ? 40 : 44);
  const controls = [];

  effect.parameters.forEach((param, pIdx) => {
    const curVal = pIdx === 0 ? stage.value : stage.extra?.[pIdx - 1] ?? param.initial;
    if (param.unit === "mode") {
      const t = createVoicingToggle({
        value: curVal,
        onChange(v) { actions.param(stage.instance, pIdx, v); },
      });
      face.append(t.element);
      controls.push(t);
    } else {
      const k = createStudioKnob({
        label: param.label,
        min: param.min,
        max: param.max,
        value: curVal,
        initial: param.initial,
        unit: param.unit,
        style: prof.knobStyle,
        size: knobSize,
        scaleTicks: prof.form !== "utility" || touchLarge,
        onChange(v) { actions.param(stage.instance, pIdx, v); },
      });
      face.append(k.element);
      controls.push(k);
    }
  });

  if (prof.hasGrille) {
    const grille = document.createElement("div");
    grille.className = "v35-cab-mini-grille";
    grille.setAttribute("aria-hidden", "true");
    face.append(grille);
  }

  // Footer: Mechanical Footswitch (stomp) OR Precision Recessed Engage Switch (utility / rack / amp)
  const foot = document.createElement("div");
  foot.className = "v35-unit-foot";
  let sw;
  if (prof.form === "stomp") {
    sw = createFootswitch({
      label: `${effect.name} bypass`,
      active: !stage.bypass,
      size: touchLarge ? 62 : 48,
      onToggle() { actions.bypass(stage.instance); },
    });
    foot.innerHTML = `<span class="v35-silkscreen">${prof.title}</span>`;
    foot.append(sw.element);
  } else {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "v35-rack-engage";
    btn.setAttribute("aria-pressed", String(!stage.bypass));
    btn.textContent = stage.bypass ? "BYPASSED" : "ENGAGED";
    btn.addEventListener("click", () => actions.bypass(stage.instance));
    foot.append(btn);
    sw = { setActive(on) { btn.setAttribute("aria-pressed", String(on)); btn.textContent = on ? "ENGAGED" : "BYPASSED"; } };
  }

  // Quick Inspect 3D micro-action (quiet corner trigger, appears on hover/focus/select)
  if (prof.curve) {
    const mark = document.createElementNS("http://www.w3.org/2000/svg","svg");
    mark.setAttribute("viewBox","0 0 64 16");
    mark.setAttribute("class","curve");
    mark.setAttribute("aria-hidden","true");
    const path = document.createElementNS(mark.namespaceURI,"path");
    path.setAttribute("d",prof.curve);
    path.setAttribute("fill","none");
    path.setAttribute("stroke","currentColor");
    path.setAttribute("stroke-width","1.5");
    mark.append(path);
    foot.prepend(mark);
  }
  const actBar = document.createElement("div");
  actBar.className = "v35-unit-quick";
  const btn3d = document.createElement("button");
  btn3d.type = "button"; btn3d.textContent = "3D"; btn3d.title = `Inspect ${effect.name} in real-time 3D`;
  btn3d.addEventListener("click", (e) => { e.stopPropagation(); actions.inspect3d(stage.instance); });
  const btnCal = document.createElement("button");
  btnCal.type = "button"; btnCal.textContent = "Edit"; btnCal.title = `Calibrate ${effect.name}`;
  btnCal.addEventListener("click", (e) => { e.stopPropagation(); actions.calibrate(stage.instance); });
  actBar.append(btn3d, btnCal);

  // Corner 3D Phillips screws (authentic hardware craft on stompboxes & racks)
  const screws = document.createElement("div");
  screws.className = "v35-screws";
  screws.setAttribute("aria-hidden", "true");
  screws.innerHTML = "<span></span><span></span><span></span><span></span>";

  li.append(screws, jackIn, jackOut, head, face, foot, actBar);

  // Drag-and-drop reordering on desktop
  if (!touchLarge) {
    li.addEventListener("dragstart", (e) => {
      e.dataTransfer?.setData("text/plain", stage.instance);
      li.classList.add("dragging");
      actions.dragStart?.(stage.instance);
    });
    li.addEventListener("dragend", () => {
      li.classList.remove("dragging");
      actions.dragEnd?.();
    });
    li.addEventListener("dragover", (e) => {
      e.preventDefault();
      const r = li.getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      li.dataset.drop = after ? "after" : "before";
    });
    li.addEventListener("dragleave", () => { delete li.dataset.drop; });
    li.addEventListener("drop", (e) => {
      e.preventDefault();
      const after = li.dataset.drop === "after";
      delete li.dataset.drop;
      actions.drop?.(stage.instance, after);
    });
  }

  li.addEventListener("pointerdown", (e) => {
    if (li.draggable && li.dataset.selected !== "true" && !e.target.closest("button")) actions.select(stage.instance);
  });

  return {
    element: li,
    setParameter(index, value) { controls[index]?.setValue(value); },
    sync(nextStage, nextIdx, isSel, isDry) {
      li.dataset.selected = String(Boolean(isSel));
      li.dataset.bypass = String(Boolean(nextStage.bypass || isDry));
      titleBtn.querySelector(".u-slot").textContent = String(nextIdx + 1).padStart(2, "0");
      lamp.setLit(!nextStage.bypass && !isDry);
      sw.setActive(!nextStage.bypass);
      effect.parameters.forEach((p, pIdx) => {
        const val = pIdx === 0 ? nextStage.value : nextStage.extra?.[pIdx - 1] ?? p.initial;
        controls[pIdx]?.setValue(val);
      });
    },
  };
}

// Recomputes accurate jack-to-jack rubber patch cables across ALL units on the physical rail pedalboard!
export function renderRailCables(listEl, svgEl, dry = false) {
  if (!listEl || !svgEl) return;
  const host = listEl.parentElement?.getBoundingClientRect();
  if (!host || host.width < 10) return;

  const units = [...listEl.querySelectorAll(".v35-hw-unit,.patch-port")];
  const fullW = Math.max(host.width, listEl.scrollWidth);
  const fullH = Math.max(host.height, listEl.scrollHeight);
  svgEl.setAttribute("width", String(Math.ceil(fullW)));
  svgEl.setAttribute("height", String(Math.ceil(fullH)));
  svgEl.setAttribute("viewBox", `0 0 ${fullW.toFixed(1)} ${fullH.toFixed(1)}`);

  if (units.length < 2) { svgEl.innerHTML = ""; return; }

  const parts = [`<defs><filter id="pb-sh" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="8" stdDeviation="4" flood-color="#000" flood-opacity="0.72"/></filter></defs>`];

  for (let i = 0; i < units.length - 1; i++) {
    const a = units[i].querySelector(".v35-jack-out")?.getBoundingClientRect();
    const b = units[i + 1].querySelector(".v35-jack-in")?.getBoundingClientRect();
    if (!a || !b || a.width === 0 || b.width === 0) continue;

    const x1 = a.left + a.width * 0.5 - host.left + listEl.parentElement.scrollLeft;
    const y1 = a.top + a.height * 0.5 - host.top;
    const x2 = b.left + b.width * 0.5 - host.left + listEl.parentElement.scrollLeft;
    const y2 = b.top + b.height * 0.5 - host.top;

    const active = !dry && units[i].dataset.bypass !== "true";
    const span = Math.max(24, Math.abs(x2 - x1));
    const sag = Math.min(48, 18 + span * 0.25);
    const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + span * 0.35).toFixed(1)} ${(y1 + sag).toFixed(1)}, ${(x2 - span * 0.35).toFixed(1)} ${(y2 + sag).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;

    parts.push(`<path d="${d}" fill="none" stroke="#111318" stroke-width="7.5" stroke-linecap="round" filter="url(#pb-sh)"/>`);
    parts.push(`<path d="${d}" fill="none" stroke="${active ? "#f47721" : "#3a404c"}" stroke-width="${active ? "1.6" : "1.1"}" stroke-linecap="round" opacity="${active ? "0.82" : "0.45"}"/>`);
    parts.push(`<rect x="${(x1 - 3).toFixed(1)}" y="${(y1 - 6).toFixed(1)}" width="10" height="12" rx="2" fill="#707886" stroke="#151820" stroke-width="1"/>`);
    parts.push(`<rect x="${(x2 - 7).toFixed(1)}" y="${(y2 - 6).toFixed(1)}" width="10" height="12" rx="2" fill="#707886" stroke="#151820" stroke-width="1"/>`);
  }
  svgEl.innerHTML = parts.join("");
}
