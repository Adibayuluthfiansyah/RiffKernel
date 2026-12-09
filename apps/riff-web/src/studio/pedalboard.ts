import { effects } from "../audio/effects.ts";
import { displayValue, rotary } from "./rotary.ts";
import type { Instance } from "./rig.ts";

const artwork = [
  { shell: "gain", detail: "LEVEL", path: "M6 21h5V15h5v6m4 0V10h5v11m4 0V5h5v16" },
  { shell: "high", detail: "LOW CUT", path: "M4 21h6c7 0 7-13 15-13h12" },
  { shell: "drive", detail: "DRIVE", path: "M4 22h7q3 0 5-4l8-10q2-4 5-4h7" },
  { shell: "low", detail: "HIGH CUT", path: "M4 8h12c8 0 8 13 15 13h6" },
  { shell: "gate", detail: "DYNAMICS", path: "M4 21h12V6h18m-13 10h10" },
  { shell: "comp", detail: "DYNAMICS", path: "M5 21l12-12h16m-11 5h11" },
  { shell: "overdrive", detail: "SATURATION", path: "M4 22c12 0 11-17 30-17" },
  { shell: "distortion", detail: "HARD CLIP", path: "M4 21h9L27 5h9" },
  { shell: "eq", detail: "TONE STACK", path: "M9 4v18m11-18v18m11-18v18M5 11h8m3 6h8m3-9h8" },
  { shell: "amp", detail: "AMPLIFIER", path: "M4 6h32v15H4zM9 11h11m-11 5h11m5-4h2m4 0h2m-9 5h9" },
  { shell: "cab", detail: "SYNTHETIC FIR", path: "M7 3h26v20H7zM26 13a6 6 0 1 1-12 0a6 6 0 1 1 12 0z" },
  { shell: "delay", detail: "ECHO", path: "M6 22V5m9 17V9m9 13V13m9 9v-5" },
  { shell: "reverb", detail: "ROOM", path: "M8 21c0-16 24-16 24 0M14 21c0-8 12-8 12 0m-8 0h4" },
  { shell: "chorus", detail: "MODULATION", path: "M4 13c5-12 11-12 16 0s11 12 16 0M4 19c5-8 11-8 16 0s11 8 16 0" },
] as const;

function glyph(kind: number) {
  return `<svg viewBox="0 0 40 26" aria-hidden="true"><path d="${artwork[kind].path}"/></svg>`;
}

export function effectLibrary(list: HTMLElement, add: (kind: number) => void) {
  const buttons = effects.map((effect, kind) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `library-effect shell-${artwork[kind].shell}`;
    button.setAttribute("aria-label", `Add ${effect.name}`);
    button.innerHTML = `<span class="library-icon">${glyph(kind)}</span>
      <span class="library-label"><strong>${effect.name}</strong><small>${effect.category}</small></span>
      <span class="add-symbol" aria-hidden="true">+</span>`;
    button.addEventListener("click", () => add(kind));
    list.append(button);
    return button;
  });
  return (full: boolean, category: string) => {
    buttons.forEach((button, index) => {
      button.disabled = full;
      button.hidden = Boolean(category && effects[index].category !== category);
    });
  };
}

type Actions = {
  select: (id: string) => void;
  parameter: (id: string, value: number, index?: number) => void;
  bypass: (id: string) => void;
  reorder: (id: string, target: string, after: boolean) => void;
  move: (id: string, direction: -1 | 1) => void;
};

export function pedalboard(list: HTMLElement, actions: Actions) {
  const items = new Map<string, ReturnType<typeof pedal>>();
  let dragged: string | undefined;
  let target: HTMLElement | undefined;

  function jack(label: string) {
    const item = document.createElement("li");
    item.className = "board-jack";
    item.innerHTML = `<span class="jack-hole" aria-hidden="true"></span><span>${label}</span>`;
    return item;
  }
  const input = jack("IN");
  const output = jack("OUT");
  list.replaceChildren(input, output);

  function pedal(stage: Instance) {
    const { instance, kind } = stage;
    const effect = effects[kind];
    const art = artwork[kind];
    const row = document.createElement("li");
    row.className = `pedal-slot shell-${art.shell}`;
    row.dataset.family = effect.category.toLowerCase();
    row.innerHTML = `<div class="pedal-face">
      <button class="pedal-title" type="button" draggable="true" aria-describedby="board-help">
        <span class="pedal-model">${art.detail}</span><strong>${effect.name}</strong>
      </button>
      <div class="pedal-parameter"></div>
      <span class="parameter-caption">${effect.label}</span>
      <span class="pedal-value"></span>
      <span class="pedal-glyph">${glyph(kind)}</span>
      <button class="footswitch" type="button">
        <span class="pedal-led" aria-hidden="true"></span>
        <span class="switch-metal" aria-hidden="true"></span>
        <span class="switch-label"></span>
      </button>
    </div>`;
    const title = row.querySelector<HTMLButtonElement>(".pedal-title")!;
    const footswitch = row.querySelector<HTMLButtonElement>(".footswitch")!;
    const value = row.querySelector<HTMLElement>(".pedal-value")!;
    const label = row.querySelector<HTMLElement>(".switch-label")!;
    const knob = rotary(effect.label, effect, () => actions.select(instance), (next) => actions.parameter(instance, next));
    row.querySelector(".pedal-parameter")!.append(knob.element);
    knob.input.addEventListener("pointermove", () => { value.textContent = knob.input.getAttribute("aria-valuetext"); });
    for (const event of ["pointercancel", "lostpointercapture"]) {
      knob.input.addEventListener(event, () => { value.textContent = knob.input.getAttribute("aria-valuetext"); });
    }

    const ampDials = art.shell === "amp" ? [1, 5].map((index) => {
      const spec = effect.parameters[index];
      const control = rotary(spec.label, spec, () => actions.select(instance),
        (next) => actions.parameter(instance, next, index));
      const wrapper = document.createElement("div");
      wrapper.className = "amp-dial";
      const caption = document.createElement("span");
      caption.textContent = spec.label;
      wrapper.append(control.element, caption);
      return { control, index, wrapper };
    }) : [];
    if (ampDials.length) {
      const strip = document.createElement("div");
      strip.className = "amp-strip";
      strip.append(...ampDials.map(({ wrapper }) => wrapper));
      row.querySelector(".pedal-glyph")!.replaceWith(strip);
    }

    title.addEventListener("click", () => actions.select(instance));
    footswitch.addEventListener("click", () => actions.bypass(instance));
    title.addEventListener("keydown", (event) => {
      if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
      event.preventDefault();
      actions.move(instance, event.key === "ArrowLeft" ? -1 : 1);
    });
    title.addEventListener("dragstart", (event) => {
      if (!event.dataTransfer) return;
      dragged = instance;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", instance);
      row.dataset.dragging = "true";
    });
    title.addEventListener("dragend", () => {
      dragged = undefined;
      target?.removeAttribute("data-drop");
      target = undefined;
      row.removeAttribute("data-dragging");
    });
    const after = (event: DragEvent) => {
      const rect = row.getBoundingClientRect();
      return event.clientX > rect.left + rect.width / 2;
    };
    row.addEventListener("dragover", (event) => {
      if (!dragged || dragged === instance) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      if (target !== row) target?.removeAttribute("data-drop");
      target = row;
      row.dataset.drop = after(event) ? "after" : "before";
    });
    row.addEventListener("dragleave", (event) => {
      if (event.relatedTarget instanceof Node && row.contains(event.relatedTarget)) return;
      row.removeAttribute("data-drop");
    });
    row.addEventListener("drop", (event) => {
      if (!dragged || dragged === instance) return;
      event.preventDefault();
      row.removeAttribute("data-drop");
      actions.reorder(dragged, instance, after(event));
    });

    return {
      row, title, kind,
      update(current: Instance, index: number, selected: boolean, dry: boolean) {
        const name = `${effect.name} ${index + 1}`;
        row.dataset.selected = String(selected);
        row.dataset.engaged = String(!current.bypass && !dry);
        title.setAttribute("aria-pressed", String(selected));
        title.setAttribute("aria-label", `Select ${name}`);
        footswitch.setAttribute("aria-label", `Bypass ${name}`);
        footswitch.setAttribute("aria-pressed", String(current.bypass));
        label.textContent = current.bypass ? "Bypassed" : dry ? "Dry" : "Active";
        value.textContent = displayValue(knob.update(current.value, `${name}: ${effect.label}`), effect.unit);
        ampDials.forEach(({ control, index }) =>
          control.update(current.extra![index - 1], `${name}: ${effect.parameters[index].label}`));
      },
    };
  }

  return {
    update(chain: Instance[], selected: string | undefined, dry: boolean) {
      const keep = new Set(chain.map((stage) => stage.instance));
      for (const [id, item] of items) {
        if (!keep.has(id)) { item.row.remove(); items.delete(id); }
      }
      let cursor = input.nextElementSibling;
      chain.forEach((stage, index) => {
        let item = items.get(stage.instance);
        if (!item || item.kind !== stage.kind) {
          if (item) {
            if (cursor === item.row) cursor = item.row.nextElementSibling;
            item.row.remove();
          }
          item = pedal(stage);
          items.set(stage.instance, item);
        }
        if (item.row !== cursor) list.insertBefore(item.row, cursor);
        item.update(stage, index, stage.instance === selected, dry);
        cursor = item.row.nextElementSibling;
      });
    },
    focus(id: string) {
      const title = items.get(id)?.title;
      title?.focus();
      title?.scrollIntoView({ block: "nearest", inline: "nearest" });
    },
  };
}
