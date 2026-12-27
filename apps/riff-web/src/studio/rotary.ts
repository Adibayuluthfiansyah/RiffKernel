type Range = { min: number; max: number; unit: string };

export function position(range: Range, value: number) {
  return range.unit === "Hz"
    ? Math.log(value / range.min) / Math.log(range.max / range.min)
    : (value - range.min) / (range.max - range.min);
}

export function atPosition(range: Range, fraction: number) {
  const span = Math.max(0, Math.min(1, fraction));
  if (range.unit === "mode") return Math.round(range.min + span * (range.max - range.min));
  if (range.unit === "Hz") {
    const scale = range.min < 1 ? 10 : 1;
    return Math.round(range.min * (range.max / range.min) ** span * scale) / scale;
  }
  return Math.round((range.min + span * (range.max - range.min)) * 2) / 2;
}

export function keyValue(range: Range, value: number, key: string, fine: boolean) {
  if (key === "Home") return range.min;
  if (key === "End") return range.max;
  const directions: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 1, PageDown: -1 };
  const direction = directions[key];
  if (!direction) return undefined;
  const steps = key.startsWith("Page") ? 10 : 1;
  if (range.unit === "Hz" && range.min < 1) {
    const delta = fine ? 0.1 : Math.max(0.1, value * 0.06);
    return Math.max(range.min, Math.min(range.max, Math.round((value + direction * steps * delta) * 10) / 10));
  }
  const next = range.unit === "mode" ? value + direction * steps : range.unit === "Hz"
    ? value + direction * steps * Math.max(1, Math.round(value * (fine ? 0.005 : 0.06)))
    : Math.round((value + direction * steps * (fine ? 0.1 : 0.5)) * 1000) / 1000;
  return Math.max(range.min, Math.min(range.max, next));
}

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
export function displayValue(value: number, unit: string) {
  if (unit === "mode") return ["Clean", "Crunch", "High gain"][value] ?? "Voicing";
  return `${number.format(value)} ${unit}`;
}

const face = `<svg class="dial-face" viewBox="0 0 96 96" aria-hidden="true">
  <g class="dial-ticks">
    <path d="M18 78l4-4M10 59l5-1M10 37l5 1M18 18l4 4M48 6v5M78 18l-4 4M86 37l-5 1M86 59l-5-1M78 78l-4-4"/>
  </g>
  <path class="dial-track" pathLength="100" d="M21 75a38 38 0 1 1 54 0"/>
  <path class="dial-progress" pathLength="100" d="M21 75a38 38 0 1 1 54 0"/>
  <circle class="dial-rim" cx="48" cy="48" r="30"/>
  <circle class="dial-cap" cx="48" cy="48" r="24"/>
  <circle class="dial-bevel" cx="48" cy="48" r="20"/>
  <g class="dial-pointer"><path d="M48 25v12"/></g>
</svg>`;

export function rotary(label: string, range: Range, select: (() => void) | undefined, commit: (value: number) => void) {
  const element = document.createElement("div");
  element.className = "rotary";
  element.innerHTML = face;
  const input = document.createElement("input");
  input.type = "range";
  input.min = String(range.min);
  input.max = String(range.max);
  input.step = range.unit === "mode" ? "1" : "any";
  input.setAttribute("aria-label", label);
  element.append(input);

  let model = range.min;
  let drag: { pointer: number; y: number; from: number; value: number; moved: boolean } | undefined;

  function paint(value: number) {
    const fraction = position(range, value);
    input.value = String(value);
    input.setAttribute("aria-valuetext", displayValue(value, range.unit));
    element.style.setProperty("--turn", `${-135 + fraction * 270}deg`);
    element.style.setProperty("--fill", `${(fraction * 100).toFixed(3)} 100`);
  }

  input.addEventListener("keydown", (event) => {
    const value = keyValue(range, model, event.key, event.shiftKey);
    if (value === undefined) return;
    event.preventDefault();
    select?.();
    commit(value);
  });
  // Native input events still work with assistive technologies.
  input.addEventListener("input", () => { select?.(); commit(input.valueAsNumber); });
  input.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    event.preventDefault();
    select?.();
    input.focus({ preventScroll: true });
    input.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, y: event.clientY, from: position(range, model), value: model, moved: false };
  });
  input.addEventListener("pointermove", (event) => {
    if (drag?.pointer !== event.pointerId) return;
    const displacement = drag.y - event.clientY;
    if (!drag.moved && Math.abs(displacement) < 2) return;
    drag.moved = true;
    drag.value = atPosition(range, drag.from + displacement / (event.shiftKey ? 680 : 170));
    paint(drag.value);
    if (drag.value !== model) commit(drag.value);
  });
  input.addEventListener("pointerup", (event) => {
    if (drag?.pointer !== event.pointerId) return;
    const { moved, value } = drag;
    drag = undefined;
    if (moved && value !== model) commit(value);
    else paint(model);
  });
  function cancel(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    drag = undefined;
    paint(model);
  }
  input.addEventListener("pointercancel", cancel);
  input.addEventListener("lostpointercapture", cancel);

  return {
    element,
    update(value: number, name: string) {
      model = value;
      input.setAttribute("aria-label", name);
      paint(drag?.value ?? model);
      return drag?.value ?? model;
    },
    input,
  };
}
